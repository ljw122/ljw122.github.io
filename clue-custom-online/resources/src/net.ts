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
import { hostRelay, joinRelay, type Link } from './relay';

/**
 * 방장 브라우저가 심판을 맡는 P2P 연결.
 * PeerJS 공용 서버는 서로를 찾을 때만 쓰고, 게임 내용은 브라우저끼리 직접 주고받는다.
 * 네트워크가 직접 연결을 막으면 relay.ts의 암호화된 중계로 넘어간다.
 */

const PEER_PREFIX = 'clue-p2p-room-';
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;

/** PeerJS 기본값에 든 TURN 서버는 없어졌으므로 직접 지정한다. */
const PEER_OPTIONS = {
  config: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] },
};

/** 직접 연결을 이만큼 기다린 뒤 중계도 함께 시도한다. */
const DIRECT_WAIT = 5_000;
/** 직접 연결과 중계를 모두 합친 한 번의 시도 시간 */
const ATTEMPT = 25_000;
/** 방을 못 찾았다는 답을 받은 뒤 중계의 답을 기다리는 시간 */
const RELAY_WAIT = 9_000;
/** 주소에 ?relay를 붙이면 처음부터 중계로만 접속한다. */
const RELAY_ONLY = new URLSearchParams(location.search).has('relay');

const PING_EVERY = 4_000;
/** 이 시간 동안 소식이 없으면 끊긴 것으로 본다. */
const SILENCE = 15_000;
/** 대기실에서 끊긴 사람을 내보내기까지의 시간 */
const LOBBY_GRACE = 30_000;

type ToHost =
  | { t: 'hello'; token: string; sameTab: boolean; name: string }
  | { t: 'action'; action: Action }
  | { t: 'ping' }
  /** 놓친 화면을 다시 보내 달라는 요청 */
  | { t: 'sync' }
  | { t: 'bye' };

type ToGuest =
  | { t: 'welcome'; token: string }
  | { t: 'reject'; text: string }
  | { t: 'view'; rev: number; view: View }
  | { t: 'error'; text: string }
  | { t: 'pong'; rev: number };

export interface Snapshot {
  code: string;
  status: 'connecting' | 'open' | 'reconnecting' | 'failed';
  view: View | null;
  /** 직접 연결이 막혀 중계로 이어져 있다. */
  relayed: boolean;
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
    this.snapshot = { code, status: 'connecting', view: null, relayed: false };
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

/** PeerJS 연결을 Link 모양으로 감싼다. */
function directLink(conn: DataConnection): Link {
  let closed = false;
  const link: Link = {
    send: (text) => {
      if (conn.open) conn.send(text);
    },
    close: () => {
      closed = true;
      conn.close();
    },
    onData: () => {},
    onClose: () => {},
  };
  const lost = () => {
    if (closed) return;
    closed = true;
    link.onClose();
  };
  conn.on('data', (data) => link.onData(String(data)));
  conn.on('close', lost);
  conn.on('error', lost);
  return link;
}

interface Guest {
  conn: Link | null;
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
  private stopRelay: (() => void) | null = null;
  /** 화면을 보낼 때마다 늘어난다. 참가자가 놓친 화면을 알아채는 데 쓴다. */
  private rev = 0;

  constructor(from: { name: string } | SavedHost) {
    super('code' in from ? from.code : newCode());
    this.resumed = 'code' in from;
    if ('code' in from) {
      // 이전 버전에서 저장한 게임에는 없는 항목을 채운다.
      this.state = { ...createGame(), ...from.state };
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
    const peer = new Peer(PEER_PREFIX + this.snapshot.code, PEER_OPTIONS);
    this.peer = peer;
    let online = false;
    peer.on('open', () => {
      online = true;
      this.attempts = 0;
      this.opened();
      this.startRelay();
    });
    peer.on('connection', (conn) => this.accept(directLink(conn)));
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
      } else if (!online) {
        // PeerJS 서버에 닿지 않아도 중계만으로 방을 열 수 있다.
        this.startRelay();
        peer.destroy();
        this.attempts++;
        if (this.attempts <= 5 || this.snapshot.status === 'open') {
          setTimeout(() => !this.closed && this.listen(), Math.min(this.attempts * 3_000, 30_000));
        } else this.update({ status: 'failed', reason: '연결 서버에 접속하지 못했습니다. 인터넷 연결을 확인해 주세요.' });
      }
    });
  }

  private opened() {
    this.resumed = true;
    if (this.snapshot.status === 'open') return;
    this.update({ status: 'open' });
    this.publish();
  }

  private startRelay() {
    this.stopRelay ??= hostRelay(
      this.snapshot.code,
      (link) => this.accept(link),
      () => !this.closed && this.opened(),
    );
  }

  private accept(conn: Link) {
    let id: number | null = null;
    const isCurrent = () => id !== null && this.guests.get(id)?.conn === conn;

    conn.onData = (data) => {
      let message: ToHost;
      try {
        message = JSON.parse(data);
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
      if (message?.t === 'ping') this.post(conn, { t: 'pong', rev: this.rev });
      else if (message?.t === 'sync') this.post(conn, this.viewMessage(id));
      else if (message?.t === 'action') this.perform(id, message.action, (text) => this.post(conn, { t: 'error', text }));
      else if (message?.t === 'bye') this.drop(id, true);
    };
    conn.onClose = () => {
      if (isCurrent()) this.drop(id!, false);
    };
  }

  private admit(conn: Link, hello: Extract<ToHost, { t: 'hello' }>): number {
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

  private post(conn: Link, message: ToGuest) {
    conn.send(JSON.stringify(message));
  }

  private viewFor = (id: number) => viewFor(this.state, id, this.hostId, this.isConnected);
  private viewMessage = (id: number): ToGuest => ({ t: 'view', rev: this.rev, view: this.viewFor(id) });

  private publish() {
    if (this.closed) return;
    this.lastConnected = this.connectedKey();
    this.rev++;
    for (const [id, { conn }] of this.guests) if (conn) this.post(conn, this.viewMessage(id));
    this.update({ view: this.viewFor(this.hostId) });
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
    this.stopRelay?.();
    writeStore(tab, TAB_KEY, null);
  }
}

// ── 참가자 ──

export class GuestSession extends Session {
  private link: Link | null = null;
  /** 진행 중인 시도(직접 연결과 중계)를 모두 그만둔다. */
  private cancel = () => {};
  /** 연결 전에는 시도를 포기할 시각, 연결 뒤에는 끊긴 것으로 볼 시각 */
  private deadline = 0;
  private notFound = false;
  private joined = false;
  private closed = false;
  private attempts = 0;
  private rev = 0;
  private timer: ReturnType<typeof setInterval>;

  constructor(
    code: string,
    private name: string,
  ) {
    super(code);
    this.connect();
    this.timer = setInterval(() => this.tick(), PING_EVERY);
  }

  /** 직접 연결을 먼저 시도하고, 늦어지거나 실패하면 중계도 시도해 먼저 이어진 쪽을 쓴다. */
  private connect() {
    this.cancel();
    this.link = null;
    this.notFound = false;
    this.attempts++;
    this.deadline = Date.now() + ATTEMPT;

    const { code } = this.snapshot;
    let done = false;
    let peer: Peer | null = null;
    let stopRelay: (() => void) | null = null;
    let relayTimer: ReturnType<typeof setTimeout> | undefined;

    const stopDirect = () => {
      const old = peer;
      peer = null;
      old?.destroy();
    };
    this.cancel = () => {
      done = true;
      clearTimeout(relayTimer);
      stopDirect();
      stopRelay?.();
    };
    const use = (link: Link, relayed: boolean) => {
      if (done || this.link) return link.close();
      clearTimeout(relayTimer);
      if (relayed) stopDirect();
      else stopRelay?.();
      this.link = link;
      this.deadline = Date.now() + SILENCE;
      this.update({ relayed });
      link.onData = (data) => !done && this.receive(JSON.parse(data) as ToGuest);
      link.onClose = () => !done && this.retry();
      const mine = readStore<string>(tab, tokenKey(code));
      const token = mine ?? readStore<string>(local, tokenKey(code)) ?? '';
      this.post({ t: 'hello', token, sameTab: mine !== null, name: this.name });
    };
    const startRelay = () => {
      clearTimeout(relayTimer);
      if (!done && !this.link) stopRelay ??= joinRelay(code, (link) => use(link, true));
    };

    // 지난번에 중계로 이어졌다면 이번에도 기다리지 않고 함께 시도한다.
    if (RELAY_ONLY || this.snapshot.relayed) startRelay();
    else relayTimer = setTimeout(startRelay, DIRECT_WAIT);
    if (RELAY_ONLY) return;

    const direct = new Peer(PEER_OPTIONS);
    peer = direct;
    direct.on('open', () => {
      if (done || peer !== direct || this.link) return;
      const conn = direct.connect(PEER_PREFIX + code, { reliable: true });
      const link = directLink(conn);
      conn.on('open', () => use(link, false));
    });
    direct.on('error', (error) => {
      // 이미 이어진 연결은 PeerJS 서버와 끊겨도 계속 쓸 수 있다.
      if (done || peer !== direct || this.link) return;
      if ((error.type as string) === 'peer-unavailable') {
        this.notFound = true;
        this.deadline = Math.min(this.deadline, Date.now() + RELAY_WAIT);
      }
      startRelay();
    });
  }

  private receive(message: ToGuest) {
    this.deadline = Date.now() + SILENCE;
    switch (message.t) {
      case 'welcome':
        this.joined = true;
        this.attempts = 0;
        writeStore(tab, tokenKey(this.snapshot.code), message.token);
        writeStore(local, tokenKey(this.snapshot.code), message.token);
        writeStore(tab, TAB_KEY, { role: 'guest', code: this.snapshot.code, name: this.name });
        break;
      case 'view':
        this.rev = message.rev;
        this.update({ status: 'open', view: message.view });
        break;
      case 'pong':
        // 중계는 메시지를 잃어버릴 수 있다.
        if (message.rev !== this.rev) this.post({ t: 'sync' });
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
    if (!this.joined && (this.notFound || this.attempts >= 2)) {
      this.fail(
        this.notFound
          ? '방을 찾을 수 없습니다. 방 코드를 확인하고, 방장이 페이지를 열어 두었는지 확인해 주세요.'
          : '방장과 연결하지 못했습니다. 다른 네트워크에서 다시 시도해 주세요.',
      );
      return;
    }
    if (this.joined) this.update({ status: 'reconnecting' });
    this.cancel();
    this.link = null;
    this.retrying = true;
    setTimeout(() => {
      this.retrying = false;
      if (!this.closed) this.connect();
    }, 2_000);
  }

  private tick() {
    if (this.closed || this.retrying) return;
    if (Date.now() > this.deadline) this.retry();
    else this.post({ t: 'ping' });
  }

  private fail(reason: string) {
    this.stop();
    this.cancel();
    this.update({ status: 'failed', reason });
  }

  private stop() {
    this.closed = true;
    clearInterval(this.timer);
    writeStore(tab, TAB_KEY, null);
  }

  private post(message: ToHost) {
    this.link?.send(JSON.stringify(message));
  }

  send(action: Action) {
    if (this.link && this.snapshot.status === 'open') this.post({ t: 'action', action });
    else this.notify('방장과 다시 연결하는 중입니다.');
  }

  leave() {
    this.post({ t: 'bye' });
    this.stop();
    // 작별 인사가 전달될 시간을 준다.
    setTimeout(this.cancel, 500);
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
