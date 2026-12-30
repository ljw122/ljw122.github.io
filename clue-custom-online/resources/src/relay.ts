/**
 * 브라우저끼리 직접 연결할 수 없을 때 쓰는 중계 연결.
 * 가입이 필요 없는 공개 MQTT 서버로 주고받으며, 내용은 두 브라우저만 아는 열쇠로 암호화한다.
 * 중계 서버가 볼 수 있는 것은 접속 주소, 시각, 메시지 크기뿐이다.
 */

/** 문자열을 주고받는 연결. 직접 연결과 중계 연결을 같은 모양으로 다룬다. */
export interface Link {
  send(text: string): void;
  close(): void;
  onData: (text: string) => void;
  onClose: () => void;
}

const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const KEEP_ALIVE = 25_000;
const HELLO_EVERY = 2_000;
const MAX_LINKS = 64;

type Bytes = Uint8Array<ArrayBuffer>;

const utf8 = new TextEncoder();
const text = new TextDecoder();
const hex = (b: Bytes) => Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
const toBase64 = (b: Bytes) => {
  let s = '';
  for (const v of b) s += String.fromCharCode(v);
  return btoa(s);
};
const fromBase64 = (s: string): Bytes => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const concat = (...parts: ArrayLike<number>[]): Bytes => {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
};

// ── MQTT 3.1.1 가운데 필요한 부분(QoS 0 발행과 구독)만 구현한다 ──

const field = (value: string) => {
  const b = utf8.encode(value);
  return concat([b.length >> 8, b.length & 255], b);
};

const packet = (head: number, body: Bytes) => {
  const size: number[] = [];
  let n = body.length;
  do {
    size.push((n & 127) | (n > 127 ? 128 : 0));
    n >>= 7;
  } while (n > 0);
  return concat([head], size, body);
};

/** 주제 하나를 구독하고, 끊기면 다시 접속한다. */
class Mqtt {
  private socket: WebSocket | null = null;
  private buffer: Bytes = new Uint8Array(0);
  private timer: ReturnType<typeof setInterval> | undefined;
  private closed = false;
  ready = false;

  constructor(
    private url: string,
    private topic: string,
    private onMessage: (payload: string) => void,
    private onReady: () => void,
  ) {
    this.open();
  }

  private open() {
    const socket = new WebSocket(this.url, 'mqtt');
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    this.buffer = new Uint8Array(0);
    socket.onopen = () => {
      const id = `c${hex(crypto.getRandomValues(new Uint8Array(10)))}`;
      socket.send(packet(0x10, concat(field('MQTT'), [4, 2, 0, 60], field(id))));
    };
    socket.onmessage = (e) => {
      this.buffer = concat(this.buffer, new Uint8Array(e.data as ArrayBuffer));
      this.read();
    };
    socket.onclose = () => {
      this.ready = false;
      clearInterval(this.timer);
      if (!this.closed) setTimeout(() => !this.closed && this.open(), 2_000);
    };
  }

  private read() {
    for (;;) {
      const b = this.buffer;
      let size = 0;
      let at = 1;
      for (let shift = 0; ; shift += 7) {
        if (at >= b.length) return;
        const v = b[at++];
        size |= (v & 127) << shift;
        if (!(v & 128)) break;
        if (shift >= 21) return this.socket?.close();
      }
      if (b.length < at + size) return;
      const body = b.slice(at, at + size);
      this.buffer = b.slice(at + size);
      this.handle(b[0], body);
    }
  }

  private handle(head: number, body: Bytes) {
    switch (head >> 4) {
      case 2: // 접속 응답
        if (body[1] !== 0) return this.socket?.close();
        this.socket?.send(packet(0x82, concat([0, 1], field(this.topic), [0])));
        break;
      case 9: // 구독 응답
        if (body[2] > 2) return this.socket?.close();
        this.ready = true;
        clearInterval(this.timer);
        this.timer = setInterval(() => this.write(new Uint8Array([0xc0, 0])), KEEP_ALIVE);
        this.onReady();
        break;
      case 3: {
        const topicSize = (body[0] << 8) | body[1];
        this.onMessage(text.decode(body.slice(2 + topicSize)));
        break;
      }
    }
  }

  private write(data: Bytes) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(data);
  }

  publish(topic: string, payload: string) {
    if (this.ready) this.write(packet(0x30, concat(field(topic), utf8.encode(payload))));
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    this.socket?.close();
  }
}

// ── 암호화 ──

/** 방 코드에서 주제 이름과 열쇠 재료를 만든다. 코드 자체는 중계 서버에 보내지 않는다. */
async function roomSecret(code: string) {
  const base = await crypto.subtle.importKey('raw', utf8.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: utf8.encode('clue-p2p-relay-v1'), iterations: 200_000 },
    base,
    384,
  );
  const all = new Uint8Array(bits);
  return { topic: `clue-p2p/${hex(all.slice(0, 16))}`, salt: all.slice(16) };
}

const newKeys = () => crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
const publicKey = async (keys: CryptoKeyPair) =>
  toBase64(new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey)));

type Side = 'host' | 'guest';

/** 연결마다, 방향마다 다른 열쇠를 만든다. 비밀 키는 브라우저 밖으로 나가지 않는다. */
async function sessionKeys(mine: CryptoKeyPair, theirs: string, salt: Bytes, id: string) {
  const other = await crypto.subtle.importKey('raw', fromBase64(theirs), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: other }, mine.privateKey, 256);
  const base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const derive = (from: Side) =>
    crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt, info: utf8.encode(`${from}:${id}`) },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  return { host: await derive('host'), guest: await derive('guest') };
}

/** 같은 번호를 두 번 쓰지 않으므로 번호를 그대로 IV로 쓴다. */
const iv = (n: number): Bytes => {
  const b = new Uint8Array(12);
  new DataView(b.buffer).setUint32(8, n);
  return b;
};

class RelayLink implements Link {
  onData: (text: string) => void = () => {};
  onClose: () => void = () => {};
  private sent = 0;
  private received = 0;
  private sending = Promise.resolve();
  private receiving = Promise.resolve();
  private closed = false;

  constructor(
    private side: Side,
    private keys: Record<Side, CryptoKey>,
    private publish: (n: number, data: string) => void,
    private onClosed: () => void,
  ) {}

  send(message: string) {
    if (this.closed) return;
    const n = ++this.sent;
    // 암호화가 끝나는 순서와 상관없이 보낸 순서를 지킨다.
    this.sending = this.sending.then(async () => {
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv(n) }, this.keys[this.side], utf8.encode(message));
      this.publish(n, toBase64(new Uint8Array(data)));
    });
  }

  receive(n: number, data: string) {
    this.receiving = this.receiving.then(async () => {
      // 이미 받은 번호는 누군가 되풀이해 보낸 것이다.
      if (this.closed || !Number.isInteger(n) || n <= this.received) return;
      try {
        const key = this.keys[this.side === 'host' ? 'guest' : 'host'];
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv(n) }, key, fromBase64(data));
        this.received = n;
        this.onData(text.decode(plain));
      } catch {
        // 열쇠가 맞지 않는 메시지는 버린다.
      }
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.onClosed();
    this.onClose();
  }
}

interface Envelope {
  /** 참가자 연결 id */
  c?: string;
  /** 열쇠 교환용 공개 키 */
  k?: string;
  n?: number;
  d?: string;
}

const parse = (payload: string): Envelope => {
  try {
    return JSON.parse(payload) ?? {};
  } catch {
    return {};
  }
};

/** 방장: 모든 중계 서버에서 참가자를 기다린다. 돌려받은 함수로 닫는다. */
export function hostRelay(code: string, onLink: (link: Link) => void, onReady: () => void): () => void {
  let closed = false;
  const brokers: Mqtt[] = [];
  void (async () => {
    const [{ topic, salt }, keys] = await Promise.all([roomSecret(code), newKeys()]);
    const key = await publicKey(keys);
    if (closed) return;
    for (const url of BROKERS) {
      const links = new Map<string, Promise<RelayLink | null>>();
      const mqtt: Mqtt = new Mqtt(
        url,
        `${topic}/host`,
        (payload) => {
          const { c, k, n, d } = parse(payload);
          if (typeof c !== 'string' || !/^[0-9a-f]{32}$/.test(c)) return;
          if (typeof k === 'string') {
            if (!links.has(c)) {
              if (links.size >= MAX_LINKS) links.delete(links.keys().next().value!);
              links.set(
                c,
                sessionKeys(keys, k, salt, c).then(
                  (session) => {
                    const link = new RelayLink(
                      'host',
                      session,
                      (n, d) => mqtt.publish(`${topic}/${c}`, JSON.stringify({ n, d })),
                      () => links.delete(c),
                    );
                    onLink(link);
                    return link;
                  },
                  () => null,
                ),
              );
            }
            void links.get(c)!.then((link) => link && mqtt.publish(`${topic}/${c}`, JSON.stringify({ k: key })));
          } else if (typeof n === 'number' && typeof d === 'string') {
            void links.get(c)?.then((link) => link?.receive(n, d));
          }
        },
        onReady,
      );
      brokers.push(mqtt);
    }
  })();
  return () => {
    closed = true;
    brokers.forEach((b) => b.close());
  };
}

/** 참가자: 먼저 응답한 중계 서버로 방장과 연결한다. 돌려받은 함수로 그만둔다. */
export function joinRelay(code: string, onLink: (link: Link) => void): () => void {
  let closed = false;
  let chosen: Mqtt | null = null;
  const brokers: Mqtt[] = [];
  let hello: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    closed = true;
    clearInterval(hello);
    brokers.forEach((b) => b.close());
  };
  void (async () => {
    const [{ topic, salt }, keys] = await Promise.all([roomSecret(code), newKeys()]);
    const key = await publicKey(keys);
    if (closed) return;
    const id = hex(crypto.getRandomValues(new Uint8Array(16)));
    const greet = (mqtt: Mqtt) => mqtt.publish(`${topic}/host`, JSON.stringify({ c: id, k: key }));
    let link: RelayLink | null = null;

    for (const url of BROKERS) {
      const mqtt: Mqtt = new Mqtt(
        url,
        `${topic}/${id}`,
        async (payload) => {
          const { k, n, d } = parse(payload);
          if (typeof k === 'string' && !chosen) {
            chosen = mqtt;
            clearInterval(hello);
            brokers.filter((b) => b !== mqtt).forEach((b) => b.close());
            try {
              const session = await sessionKeys(keys, k, salt, id);
              if (closed) return;
              link = new RelayLink(
                'guest',
                session,
                (n, d) => mqtt.publish(`${topic}/host`, JSON.stringify({ c: id, n, d })),
                stop,
              );
              onLink(link);
            } catch {
              stop();
            }
          } else if (mqtt === chosen && typeof n === 'number' && typeof d === 'string') {
            link?.receive(n, d);
          }
        },
        () => !chosen && greet(mqtt),
      );
      brokers.push(mqtt);
    }
    hello = setInterval(() => brokers.forEach(greet), HELLO_EVERY);
  })();
  return stop;
}
