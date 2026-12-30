import { Peer, type DataConnection } from 'peerjs';
import {
  act,
  addPlayer,
  createGame,
  removePlayer,
  RuleError,
  viewFor,
  type Action,
  type GameState,
  type View,
} from './engine';

/**
 * 방장 브라우저가 심판을 맡는 P2P 연결.
 * PeerJS 공용 서버는 서로를 찾을 때만 쓰고, 게임 내용은 브라우저끼리 직접 주고받는다.
 */

const PEER_PREFIX = 'clue-p2p-room-';
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;

const PING_EVERY = 4_000;
/** 이 시간 동안 소식이 없으면 끊긴 것으로 본다. */
const SILENCE = 15_000;
/** 대기실에서 끊긴 사람을 내보내기까지의 시간 */
const LOBBY_GRACE = 30_000;

type ToHost =
  | { t: 'hello'; token: string; sameTab: boolean; name: string }
  | { t: 'action'; action: Action }
  | { t: 'ping' }
  | { t: 'bye' };

type ToGuest =
  | { t: 'welcome'; token: string }
  | { t: 'reject'; text: string }
  | { t: 'view'; view: View }
  | { t: 'error'; text: string }
  | { t: 'pong' };

export interface Snapshot {
  code: string;
  status: 'connecting' | 'open' | 'reconnecting' | 'failed';
  view: View | null;
  /** 실패 사유 */
  reason?: string;
  /** 거부된 행동 안내. id가 바뀌면 새 안내다. */
  notice?: { id: number; text: string };
}

const random = (max: number) => {
  // 나머지 연산으로 생기는 치우침을 없앤다.
  const limit = Math.floor(2 ** 32 / max) * max;
  const buffer = new Uint32Array(1);
  do crypto.getRandomValues(buffer);
  while (buffer[0] >= limit);
  return buffer[0] % max;
};

const newCode = () =>
  Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[random(CODE_LETTERS.length)]).join('');
const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

export const cleanCode = (text: string) =>
  text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH);

function readStore<T>(storage: () => Storage, key: string): T | null {
  try {
    return JSON.parse(storage().getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function writeStore(storage: () => Storage, key: string, value: unknown) {
  try {
    if (value === null) storage().removeItem(key);
    else storage().setItem(key, JSON.stringify(value));
  } catch {
    // 저장하지 못해도 게임은 계속할 수 있다. 새로고침하면 이어지지 않을 뿐이다.
  }
}

const local = () => localStorage;
const tab = () => sessionStorage;

const TAB_KEY = 'clue-online-tab';
const HOST_KEY = 'clue-online-host';
const tokenKey = (code: string) => `clue-online-token:${code}`;

export abstract class Session {
  snapshot: Snapshot;
  private listeners = new Set<() => void>();

  constructor(code: string) {
    this.snapshot = { code, status: 'connecting', view: null };
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  protected update(change: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...change };
    this.listeners.forEach((l) => l());
  }

  protected notify(text: string) {
    this.update({ notice: { id: (this.snapshot.notice?.id ?? 0) + 1, text } });
  }

  abstract send(action: Action): void;
  /** 방을 나간다. */
  abstract leave(): void;
}

// ── 방장 ──

interface SavedHost {
  code: string;
  hostId: number;
  state: GameState;
  tokens: [string, number][];
}

interface Guest {
  conn: DataConnection | null;
  heard: number;
}

export class HostSession extends Session {
  private peer!: Peer;
  private state: GameState;
  private hostId: number;
  /** 재접속 열쇠 → 플레이어 id */
  private tokens: Map<string, number>;
  private guests = new Map<number, Guest>();
  private timer: ReturnType<typeof setInterval>;
  private closed = false;
  private attempts = 0;
  private lastConnected = '';
  private resumed: boolean;

  constructor(from: { name: string } | SavedHost) {
    super('code' in from ? from.code : newCode());
    this.resumed = 'code' in from;
    if ('code' in from) {
      this.state = from.state;
      this.hostId = from.hostId;
      this.tokens = new Map(from.tokens);
    } else {
      this.state = createGame();
      this.hostId = addPlayer(this.state, from.name);
      this.tokens = new Map();
    }
    this.listen();
    this.timer = setInterval(() => this.tick(), PING_EVERY);
  }

  static saved = () => readStore<SavedHost>(local, HOST_KEY);

  private listen() {
    const peer = new Peer(PEER_PREFIX + this.snapshot.code);
    this.peer = peer;
    peer.on('open', () => {
      this.attempts = 0;
      this.resumed = true;
      this.update({ status: 'open' });
      this.publish();
    });
    peer.on('connection', (conn) => this.accept(conn));
    peer.on('disconnected', () => {
      // 이미 연결된 사람과는 계속할 수 있고, 새로 들어올 사람을 위해 다시 접속한다.
      if (this.closed || this.peer !== peer || peer.destroyed) return;
      setTimeout(() => {
        if (!this.closed && this.peer === peer && !peer.destroyed && peer.disconnected) peer.reconnect();
      }, 3_000);
    });
    peer.on('error', (error) => {
      if (this.closed || this.peer !== peer) return;
      const type = error.type as string;
      if (type === 'unavailable-id') {
        peer.destroy();
        if (!this.resumed) {
          this.update({ code: newCode() });
          this.listen();
        } else if (++this.attempts <= 20) {
          // 새로고침 직후에는 서버에 이전 접속이 잠시 남아 있다.
          setTimeout(() => !this.closed && this.listen(), 3_000);
        } else {
          this.update({ status: 'failed', reason: '이 방이 다른 탭에서 이미 열려 있습니다.' });
        }
      } else if (type === 'browser-incompatible') {
        this.update({ status: 'failed', reason: '이 브라우저는 P2P 연결을 지원하지 않습니다.' });
      } else if (this.snapshot.status === 'connecting') {
        peer.destroy();
        if (++this.attempts <= 5) setTimeout(() => !this.closed && this.listen(), 3_000);
        else this.update({ status: 'failed', reason: '연결 서버에 접속하지 못했습니다. 인터넷 연결을 확인해 주세요.' });
      }
    });
  }

  private accept(conn: DataConnection) {
    let id: number | null = null;
    const isCurrent = () => id !== null && this.guests.get(id)?.conn === conn;

    conn.on('data', (data) => {
      let message: ToHost;
      try {
        message = JSON.parse(String(data));
      } catch {
        return;
      }
      if (message?.t === 'hello' && id === null) {
        try {
          id = this.admit(conn, message);
        } catch (e) {
          this.post(conn, { t: 'reject', text: e instanceof RuleError ? e.message : '입장하지 못했습니다.' });
          setTimeout(() => conn.close(), 1_000);
          return;
        }
        this.publish();
        return;
      }
      if (id === null || !isCurrent()) return;
      this.guests.get(id)!.heard = Date.now();
      if (message?.t === 'ping') this.post(conn, { t: 'pong' });
      else if (message?.t === 'action') this.perform(id, message.action, (text) => this.post(conn, { t: 'error', text }));
      else if (message?.t === 'bye') this.drop(id, true);
    });
    const lost = () => {
      if (isCurrent()) this.drop(id!, false);
    };
    conn.on('close', lost);
    conn.on('error', lost);
  }

  private admit(conn: DataConnection, hello: Extract<ToHost, { t: 'hello' }>): number {
    let token = String(hello.token ?? '');
    let id = this.tokens.get(token);
    // 같은 브라우저의 다른 탭이 열쇠를 함께 쓰는 경우는 새 플레이어로 받는다.
    if (id !== undefined && !hello.sameTab && this.isConnected(id)) id = undefined;
    if (id === undefined) {
      id = addPlayer(this.state, String(hello.name ?? ''));
      token = newToken();
      this.tokens.set(token, id);
    }
    const old = this.guests.get(id)?.conn;
    this.guests.set(id, { conn, heard: Date.now() });
    if (old && old !== conn) old.close();
    this.post(conn, { t: 'welcome', token });
    return id;
  }

  private drop(id: number, left: boolean) {
    const guest = this.guests.get(id);
    if (!guest) return;
    const { conn } = guest;
    guest.conn = null;
    conn?.close();
    if (left && this.state.phase === 'lobby') this.remove(id);
    this.publish();
  }

  private remove(id: number) {
    removePlayer(this.state, id);
    this.guests.delete(id);
    for (const [token, owner] of this.tokens) if (owner === id) this.tokens.delete(token);
  }

  private isConnected = (id: number) => {
    if (id === this.hostId) return true;
    const guest = this.guests.get(id);
    return !!guest?.conn && Date.now() - guest.heard < SILENCE;
  };

  private tick() {
    if (this.state.phase === 'lobby') {
      for (const p of [...this.state.players]) {
        if (p.id === this.hostId) continue;
        const guest = this.guests.get(p.id);
        // 방장이 새로고침한 직후에는 기록이 없으므로 지금부터 기다린다.
        if (!guest) this.guests.set(p.id, { conn: null, heard: Date.now() });
        else if (Date.now() - guest.heard > LOBBY_GRACE) this.remove(p.id);
      }
    }
    if (this.connectedKey() !== this.lastConnected) this.publish();
  }

  private connectedKey = () => this.state.players.map((p) => `${p.id}${this.isConnected(p.id)}`).join();

  private perform(id: number, action: Action, onError: (text: string) => void) {
    try {
      this.state = act(this.state, id, id === this.hostId, action, random);
    } catch (e) {
      onError(e instanceof RuleError ? e.message : '처리하지 못한 행동입니다.');
      return;
    }
    this.publish();
  }

  private post(conn: DataConnection, message: ToGuest) {
    if (conn.open) conn.send(JSON.stringify(message));
  }

  private publish() {
    if (this.closed) return;
    this.lastConnected = this.connectedKey();
    const view = (id: number) => viewFor(this.state, id, this.hostId, this.isConnected);
    for (const [id, { conn }] of this.guests) if (conn) this.post(conn, { t: 'view', view: view(id) });
    this.update({ view: view(this.hostId) });
    const saved: SavedHost = {
      code: this.snapshot.code,
      hostId: this.hostId,
      state: this.state,
      tokens: [...this.tokens],
    };
    writeStore(local, HOST_KEY, saved);
    writeStore(tab, TAB_KEY, { role: 'host' });
  }

  send(action: Action) {
    this.perform(this.hostId, action, (text) => this.notify(text));
  }

  leave() {
    this.closed = true;
    clearInterval(this.timer);
    this.peer.destroy();
    writeStore(tab, TAB_KEY, null);
  }
}

// ── 참가자 ──

export class GuestSession extends Session {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private heard = Date.now();
  private joined = false;
  private closed = false;
  private attempts = 0;
  private timer: ReturnType<typeof setInterval>;

  constructor(
    code: string,
    private name: string,
  ) {
    super(code);
    this.connect();
    this.timer = setInterval(() => this.tick(), PING_EVERY);
  }

  private connect() {
    this.peer?.destroy();
    this.heard = Date.now();
    this.attempts++;
    const peer = new Peer();
    this.peer = peer;
    this.conn = null;
    const current = () => !this.closed && this.peer === peer;

    peer.on('open', () => {
      if (!current() || this.conn) return;
      const conn = peer.connect(PEER_PREFIX + this.snapshot.code, { reliable: true });
      this.conn = conn;
      conn.on('open', () => {
        const mine = readStore<string>(tab, tokenKey(this.snapshot.code));
        const token = mine ?? readStore<string>(local, tokenKey(this.snapshot.code)) ?? '';
        this.post({ t: 'hello', token, sameTab: mine !== null, name: this.name });
      });
      conn.on('data', (data) => current() && this.receive(JSON.parse(String(data)) as ToGuest));
      conn.on('close', () => current() && this.retry());
    });
    peer.on('error', (error) => {
      if (!current()) return;
      const type = error.type as string;
      if (type === 'browser-incompatible') this.fail('이 브라우저는 P2P 연결을 지원하지 않습니다.');
      else if (type === 'peer-unavailable' && !this.joined) this.fail('방을 찾을 수 없습니다. 방 코드를 확인해 주세요.');
      else this.retry();
    });
  }

  private receive(message: ToGuest) {
    this.heard = Date.now();
    switch (message.t) {
      case 'welcome':
        this.joined = true;
        this.attempts = 0;
        writeStore(tab, tokenKey(this.snapshot.code), message.token);
        writeStore(local, tokenKey(this.snapshot.code), message.token);
        writeStore(tab, TAB_KEY, { role: 'guest', code: this.snapshot.code, name: this.name });
        break;
      case 'view':
        this.update({ status: 'open', view: message.view });
        break;
      case 'error':
        this.notify(message.text);
        break;
      case 'reject':
        this.fail(message.text);
        break;
    }
  }

  private retrying = false;

  private retry() {
    if (this.closed || this.retrying) return;
    if (!this.joined && this.attempts >= 3) {
      this.fail('방장과 연결하지 못했습니다. 다른 네트워크에서 다시 시도해 주세요.');
      return;
    }
    if (this.joined) this.update({ status: 'reconnecting' });
    this.retrying = true;
    setTimeout(() => {
      this.retrying = false;
      if (!this.closed) this.connect();
    }, 2_000);
  }

  private tick() {
    if (this.closed || this.retrying) return;
    if (Date.now() - this.heard > SILENCE) this.retry();
    else this.post({ t: 'ping' });
  }

  private fail(reason: string) {
    this.stop();
    this.update({ status: 'failed', reason });
  }

  private stop() {
    this.closed = true;
    clearInterval(this.timer);
    this.peer?.destroy();
    writeStore(tab, TAB_KEY, null);
  }

  private post(message: ToHost) {
    if (this.conn?.open) this.conn.send(JSON.stringify(message));
  }

  send(action: Action) {
    if (this.conn?.open) this.post({ t: 'action', action });
    else this.notify('방장과 다시 연결하는 중입니다.');
  }

  leave() {
    this.post({ t: 'bye' });
    // 작별 인사가 전달될 시간을 준다.
    const peer = this.peer;
    this.peer = null;
    setTimeout(() => peer?.destroy(), 500);
    this.stop();
  }
}

/** 새로고침한 탭이면 하던 게임에 다시 들어간다. */
export function resumeTab(): Session | null {
  const last = readStore<{ role: string; code?: string; name?: string }>(tab, TAB_KEY);
  // 다른 방의 초대 링크로 들어왔으면 예전 방으로 돌아가지 않는다.
  const invited = cleanCode(location.hash);
  if (last?.role === 'host') {
    const saved = HostSession.saved();
    if (saved && (!invited || invited === saved.code)) return new HostSession(saved);
  }
  if (last?.role === 'guest' && last.code && (!invited || invited === last.code)) {
    return new GuestSession(last.code, last.name ?? '');
  }
  return null;
}
