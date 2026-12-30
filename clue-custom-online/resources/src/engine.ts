import { getCategories, type Edition } from './data';
import {
  CHARACTERS,
  findReach,
  pointKey,
  ROOMS,
  STARTS,
  type Place,
  type Point,
} from './map';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const MAX_NAME = 10;
/** 2명이 할 때 뒷면으로 두는 공용 카드 수 */
const HIDDEN_CARDS = 4;

/** [인물, 무기, 장소] 카드 id */
export type Triple = [string, string, string];

export type Phase =
  | 'lobby'
  /** 차례 시작: 주사위, 비밀 통로, 추리(끌려온 경우), 고발 */
  | 'start'
  /** 주사위를 굴린 뒤 갈 곳을 고른다 */
  | 'move'
  /** 방에 들어와 추리할 수 있다 */
  | 'suggest'
  /** 다른 플레이어의 반박을 기다린다 */
  | 'refute'
  /** 고발하거나 차례를 마친다 */
  | 'end'
  | 'over';

export interface Player {
  id: number;
  name: string;
  character: string;
  hand: string[];
  /** 고발에 실패해 탈락했다. 반박은 계속한다. */
  out: boolean;
}

export interface LogEntry {
  id: number;
  text: string;
  /** 이 플레이어들에게는 text 대신 secret을 보여준다. */
  only?: number[];
  secret?: string;
}

/** 화면에서 말을 움직이기 위한 마지막 이동 기록 */
export interface Move {
  id: number;
  character: string;
  path: Point[];
  to: Place;
}

export interface Shown {
  from: number;
  to: number;
  card: string;
}

/** 방장 브라우저에만 있는 전체 상태. 다른 플레이어에게는 viewFor 결과만 보낸다. */
export interface GameState {
  phase: Phase;
  /** 몇 번째 게임인지. 체크 시트를 게임마다 새로 시작하는 데 쓴다. */
  round: number;
  edition: Edition;
  players: Player[];
  nextPlayerId: number;
  nextEventId: number;
  /** players의 순번 */
  turn: number;
  dice: [number, number] | null;
  /** 주사위를 굴릴 때마다 늘어난다. */
  rolls: number;
  pawns: Record<string, Place>;
  /** 다른 사람의 추리로 방에 끌려와, 다음 차례에 그 자리에서 추리할 수 있는 인물 */
  pulled: string[];
  solution: Triple | null;
  /** 모두에게 공개된 카드 */
  shared: string[];
  /** 2명일 때만 쓰는 뒷면 공용 카드 */
  hidden: string[];
  /** 플레이어 id → 확인한 뒷면 카드의 순번 */
  peeked: Record<number, number[]>;
  /** 이번 추리를 아무도 반박하지 못해 뒷면 카드 한 장을 볼 수 있다. */
  canPeek: boolean;
  suggestion: { by: number; cards: Triple; responder: number | null } | null;
  shown: Shown | null;
  moves: Move[];
  log: LogEntry[];
  winner: number | null;
}

export type Action =
  | { type: 'character'; character: string }
  | { type: 'edition'; edition: Edition }
  | { type: 'start' }
  | { type: 'roll' }
  | { type: 'passage' }
  | { type: 'move'; to: Place }
  | { type: 'suggest'; character: string; weapon: string }
  | { type: 'refute'; card: string }
  | { type: 'peek'; index: number }
  | { type: 'accuse'; cards: Triple }
  | { type: 'end' }
  | { type: 'skip' }
  | { type: 'lobby' };

export type Random = (max: number) => number;

/** 플레이어에게 그대로 보여줄 수 있는 규칙 위반 */
export class RuleError extends Error {}

const fail = (message: string): never => {
  throw new RuleError(message);
};

export function createGame(): GameState {
  return {
    phase: 'lobby',
    round: 0,
    edition: 'new',
    players: [],
    nextPlayerId: 1,
    nextEventId: 1,
    turn: 0,
    dice: null,
    rolls: 0,
    pawns: {},
    pulled: [],
    solution: null,
    shared: [],
    hidden: [],
    peeked: {},
    canPeek: false,
    suggestion: null,
    shown: null,
    moves: [],
    log: [],
    winner: null,
  };
}

export const cardName = (edition: Edition, id: string) =>
  getCategories(edition)
    .flatMap((c) => c.items)
    .find((i) => i.id === id)?.name ?? id;

export function addPlayer(state: GameState, name: string): number {
  if (state.phase !== 'lobby') fail('이미 시작한 게임입니다.');
  if (state.players.length >= MAX_PLAYERS) fail('방이 가득 찼습니다.');
  const character = CHARACTERS.find((c) => !state.players.some((p) => p.character === c))!;
  const id = state.nextPlayerId++;
  const base = name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) || `플레이어 ${id}`;
  let unique = base;
  for (let n = 2; state.players.some((p) => p.name === unique); n++) {
    unique = `${base.slice(0, MAX_NAME - 2)} ${n}`;
  }
  state.players.push({ id, name: unique, character, hand: [], out: false });
  return id;
}

export function removePlayer(state: GameState, id: number) {
  if (state.phase === 'lobby') state.players = state.players.filter((p) => p.id !== id);
}

function shuffle<T>(items: T[], random: Random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const MAX_LOG = 200;

function log(state: GameState, text: string, only?: number[], secret?: string) {
  state.log.push({ id: state.nextEventId++, text, only, secret });
  if (state.log.length > MAX_LOG) state.log.shift();
}

function movePawn(state: GameState, character: string, to: Place, path: Point[] = []) {
  state.pawns[character] = to;
  state.moves.push({ id: state.nextEventId++, character, path, to });
  if (state.moves.length > 6) state.moves.shift();
}

/** 이동을 막는 말. 방 안의 말은 막지 않는다. */
export const blockers = (pawns: Record<string, Place>, self: string) =>
  Object.entries(pawns)
    .filter(([c, p]) => c !== self && typeof p !== 'number')
    .map(([, p]) => p as Point);

function start(state: GameState, random: Random) {
  if (state.players.length < MIN_PLAYERS) fail(`${MIN_PLAYERS}명 이상 모여야 시작할 수 있습니다.`);
  const order = (p: Player) => CHARACTERS.indexOf(p.character);
  state.players.sort((a, b) => order(a) - order(b));

  const decks = getCategories(state.edition).map((c) => shuffle(c.items.map((i) => i.id), random));
  state.solution = decks.map((d) => d.pop()!) as Triple;
  const deck = shuffle(decks.flat(), random);
  // 2명이면 내게 없는 카드가 곧 상대 카드이거나 정답이므로, 몇 장을 숨겨 둔다.
  state.hidden = state.players.length === 2 ? deck.splice(0, HIDDEN_CARDS) : [];
  state.peeked = {};
  // 똑같이 나누고 남은 카드는 모두에게 공개한다.
  const each = Math.floor(deck.length / state.players.length);
  for (const p of state.players) {
    p.hand = deck.splice(0, each);
    p.out = false;
  }
  state.shared = deck;

  state.round++;
  state.pawns = Object.fromEntries(STARTS.map((s) => [s.character, s.at]));
  state.pulled = [];
  state.suggestion = null;
  state.shown = null;
  state.moves = [];
  state.log = [];
  state.winner = null;
  state.dice = null;
  log(state, '게임을 시작합니다.');
  if (state.shared.length) {
    log(state, `공용 카드: ${state.shared.map((c) => cardName(state.edition, c)).join(', ')}`);
  }
  if (state.hidden.length) {
    log(state, `뒷면 공용 카드 ${state.hidden.length}장: 상대가 반박하지 못하면 한 장씩 볼 수 있습니다.`);
  }
  beginTurn(state, 0);
}

function beginTurn(state: GameState, turn: number) {
  state.turn = turn;
  state.phase = 'start';
  state.canPeek = false;
  state.dice = null;
  state.suggestion = null;
  state.shown = null;
  log(state, `── ${state.players[turn].name}님의 차례 ──`);
}

function endTurn(state: GameState) {
  const current = state.players[state.turn];
  // 추리할 기회는 끌려온 직후의 차례에만 있다.
  state.pulled = state.pulled.filter((c) => c !== current.character);
  const n = state.players.length;
  for (let i = 1; i <= n; i++) {
    const next = (state.turn + i) % n;
    if (!state.players[next].out) return beginTurn(state, next);
  }
}

/** 지금 반박해야 하는 플레이어가 보여줄 수 있는 카드 */
const matching = (hand: string[], cards: Triple) => hand.filter((c) => cards.includes(c));

function showCard(state: GameState, responder: Player, card: string) {
  const s = state.suggestion!;
  const asker = state.players.find((p) => p.id === s.by)!;
  state.shown = { from: responder.id, to: asker.id, card };
  s.responder = null;
  log(
    state,
    `${responder.name}님이 ${asker.name}님에게 카드를 보여줬습니다.`,
    [responder.id, asker.id],
    `${responder.name}님이 ${asker.name}님에게 카드를 보여줬습니다: ${cardName(state.edition, card)}`,
  );
  state.phase = 'end';
}

const isPlace = (to: unknown): to is Place =>
  typeof to === 'number'
    ? Number.isInteger(to) && to >= 0 && to < ROOMS.length
    : typeof to === 'object' &&
      to !== null &&
      Number.isInteger((to as Point).x) &&
      Number.isInteger((to as Point).y);

/**
 * 플레이어의 행동을 적용한 새 상태를 돌려준다. 할 수 없는 행동이면 RuleError를 던진다.
 * 행동은 네트워크로 들어오므로 모양까지 여기서 검사한다.
 */
export function act(
  previous: GameState,
  playerId: number,
  isHost: boolean,
  action: Action,
  random: Random,
): GameState {
  const state = structuredClone(previous);
  const me = state.players.find((p) => p.id === playerId) ?? fail('참가하지 않은 플레이어입니다.');
  const [people, weapons, places] = getCategories(state.edition).map((c) => c.items.map((i) => i.id));
  const name = (id: string) => cardName(state.edition, id);
  const hostOnly = () => {
    if (!isHost) fail('방장만 할 수 있습니다.');
  };
  const inPhase = (...phases: Phase[]) => {
    if (!phases.includes(state.phase)) fail('지금은 할 수 없는 행동입니다.');
  };
  const myTurn = (...phases: Phase[]) => {
    inPhase(...phases);
    if (state.players[state.turn] !== me) fail('내 차례가 아닙니다.');
  };

  switch (action?.type) {
    case 'character':
      inPhase('lobby');
      if (!CHARACTERS.includes(action.character)) fail('없는 인물입니다.');
      if (state.players.some((p) => p !== me && p.character === action.character)) {
        fail('다른 플레이어가 고른 인물입니다.');
      }
      me.character = action.character;
      break;

    case 'edition':
      hostOnly();
      inPhase('lobby');
      state.edition = action.edition === 'old' ? 'old' : 'new';
      break;

    case 'start':
      hostOnly();
      inPhase('lobby');
      start(state, random);
      break;

    case 'roll':
      myTurn('start');
      state.dice = [random(6) + 1, random(6) + 1];
      state.rolls++;
      state.phase = 'move';
      log(state, `${me.name}님의 주사위: ${state.dice[0]} + ${state.dice[1]} = ${state.dice[0] + state.dice[1]}`);
      break;

    case 'passage': {
      myTurn('start');
      const from = state.pawns[me.character];
      const to = typeof from === 'number' ? ROOMS[from].passage : undefined;
      if (to === undefined) return fail('비밀 통로가 없습니다.');
      movePawn(state, me.character, to);
      state.phase = 'suggest';
      log(state, `${me.name}님이 비밀 통로로 이동: ${name(places[to])}`);
      break;
    }

    case 'move': {
      myTurn('move');
      const { to } = action;
      if (!isPlace(to)) return fail('잘못된 위치입니다.');
      const reach = findReach(
        state.pawns[me.character],
        state.dice![0] + state.dice![1],
        blockers(state.pawns, me.character),
      );
      const path = typeof to === 'number' ? reach.rooms.get(to) : reach.halls.get(pointKey(to));
      if (!path) return fail('갈 수 없는 곳입니다.');
      movePawn(state, me.character, typeof to === 'number' ? to : { x: to.x, y: to.y }, path);
      if (typeof to === 'number') {
        state.phase = 'suggest';
        log(state, `${me.name}님이 입장: ${name(places[to])}`);
      } else {
        state.phase = 'end';
      }
      break;
    }

    case 'suggest': {
      myTurn('suggest', 'start');
      const { character, weapon } = action;
      const room = state.pawns[me.character];
      if (typeof room !== 'number') return fail('방 안에서만 추리할 수 있습니다.');
      if (state.phase === 'start' && !state.pulled.includes(me.character)) {
        fail('방을 나갔다가 다시 들어와야 추리할 수 있습니다.');
      }
      if (!people.includes(character) || !weapons.includes(weapon)) fail('없는 카드입니다.');
      const cards: Triple = [character, weapon, places[room]];
      log(state, `${me.name}님의 추리: ${cards.map(name).join(' · ')}`);
      if (state.pawns[character] !== room) {
        movePawn(state, character, room);
        if (character !== me.character && !state.pulled.includes(character)) state.pulled.push(character);
      }
      state.suggestion = { by: me.id, cards, responder: null };
      state.phase = 'end';
      const n = state.players.length;
      for (let i = 1; i < n; i++) {
        const p = state.players[(state.turn + i) % n];
        if (matching(p.hand, cards).length) {
          state.suggestion.responder = p.id;
          state.phase = 'refute';
          break;
        }
        log(state, `${p.name}님은 해당하는 카드가 없습니다.`);
      }
      if (state.phase === 'end') {
        log(state, '아무도 반박하지 못했습니다.');
        state.canPeek = (state.peeked[me.id]?.length ?? 0) < state.hidden.length;
      }
      break;
    }

    case 'refute': {
      inPhase('refute');
      const s = state.suggestion!;
      if (s.responder !== me.id) fail('지금은 반박할 차례가 아닙니다.');
      if (!matching(me.hand, s.cards).includes(action.card)) fail('보여줄 수 없는 카드입니다.');
      showCard(state, me, action.card);
      break;
    }

    case 'peek': {
      myTurn('end');
      if (!state.canPeek) fail('지금은 뒷면 카드를 볼 수 없습니다.');
      const { index } = action;
      const card = Number.isInteger(index) ? state.hidden[index] : undefined;
      if (!card) return fail('없는 카드입니다.');
      const seen = (state.peeked[me.id] ??= []);
      if (seen.includes(index)) fail('이미 확인한 카드입니다.');
      seen.push(index);
      state.canPeek = false;
      const text = `${me.name}님이 뒷면 카드 ${index + 1}번을 확인했습니다`;
      log(state, `${text}.`, [me.id], `${text}: ${name(card)}`);
      break;
    }

    case 'accuse': {
      myTurn('start', 'move', 'suggest', 'end');
      const { cards } = action;
      if (
        !Array.isArray(cards) ||
        cards.length !== 3 ||
        !people.includes(cards[0]) ||
        !weapons.includes(cards[1]) ||
        !places.includes(cards[2])
      ) {
        fail('없는 카드입니다.');
      }
      const solution = state.solution!;
      log(state, `${me.name}님의 고발: ${cards.map(name).join(' · ')}`);
      if (cards.every((c, i) => c === solution[i])) {
        state.winner = me.id;
        state.phase = 'over';
        log(state, `정답입니다! ${me.name}님의 승리!`);
        break;
      }
      me.out = true;
      log(
        state,
        `틀렸습니다. ${me.name}님은 탈락하고 반박만 합니다.`,
        [me.id],
        `틀렸습니다. 정답은 ${solution.map(name).join(' · ')}입니다. 이제 반박만 합니다.`,
      );
      // 탈락한 말이 문 앞을 막지 않도록 방 안으로 치운다.
      const at = state.pawns[me.character];
      if (typeof at !== 'number') {
        const room = ROOMS.find((r) => r.doors.some((d) => pointKey(d.hall) === pointKey(at)));
        if (room) movePawn(state, me.character, room.id);
      }
      if (state.players.every((p) => p.out)) {
        state.phase = 'over';
        log(state, `모두 탈락했습니다. 정답은 ${solution.map(name).join(' · ')}입니다.`);
      } else {
        endTurn(state);
      }
      break;
    }

    case 'end':
      myTurn('move', 'suggest', 'end');
      endTurn(state);
      break;

    // 자리를 비운 사람 때문에 멈췄을 때 방장이 대신 진행한다.
    case 'skip': {
      hostOnly();
      inPhase('start', 'move', 'suggest', 'refute', 'end');
      if (state.phase === 'refute') {
        const s = state.suggestion!;
        const responder = state.players.find((p) => p.id === s.responder)!;
        const cards = matching(responder.hand, s.cards);
        log(state, `방장이 ${responder.name}님의 반박을 대신 진행했습니다.`);
        showCard(state, responder, cards[random(cards.length)]);
      } else {
        log(state, `방장이 ${state.players[state.turn].name}님의 차례를 넘겼습니다.`);
        endTurn(state);
      }
      break;
    }

    case 'lobby':
      hostOnly();
      state.phase = 'lobby';
      break;

    default:
      fail('알 수 없는 행동입니다.');
  }
  return state;
}

export interface PlayerView {
  id: number;
  name: string;
  character: string;
  out: boolean;
  cards: number;
  connected: boolean;
}

/** 한 플레이어에게 보내는 상태. 정답과 남의 카드는 들어 있지 않다. */
export interface View {
  me: number;
  host: number;
  phase: Phase;
  round: number;
  edition: Edition;
  players: PlayerView[];
  turn: number;
  dice: [number, number] | null;
  rolls: number;
  pawns: Record<string, Place>;
  /** 이번 차례에 이동하지 않고 추리할 수 있다. */
  canStay: boolean;
  hand: string[];
  shared: string[];
  /** 뒷면 공용 카드. 내가 확인하지 않은 카드는 null이다. */
  hidden: (string | null)[];
  /** 지금 뒷면 카드 한 장을 볼 수 있다. */
  canPeek: boolean;
  suggestion: GameState['suggestion'];
  /** 내가 보여줬거나 본 카드 */
  shown: Shown | null;
  moves: Move[];
  log: { id: number; text: string }[];
  winner: number | null;
  /** 게임이 끝난 뒤에만 들어 있다. */
  solution: Triple | null;
}

export function viewFor(state: GameState, me: number, host: number, connected: (id: number) => boolean): View {
  const self = state.players.find((p) => p.id === me);
  const inGame = state.phase !== 'lobby';
  return {
    me,
    host,
    phase: state.phase,
    round: state.round,
    edition: state.edition,
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      character: p.character,
      out: p.out,
      cards: p.hand.length,
      connected: connected(p.id),
    })),
    turn: state.turn,
    dice: state.dice,
    rolls: state.rolls,
    pawns: state.pawns,
    canStay: !!self && state.pulled.includes(self.character) && typeof state.pawns[self.character] === 'number',
    hand: inGame ? (self?.hand ?? []) : [],
    shared: inGame ? state.shared : [],
    hidden: inGame
      ? state.hidden.map((card, i) => (state.phase === 'over' || state.peeked[me]?.includes(i) ? card : null))
      : [],
    canPeek: state.phase === 'end' && state.canPeek && state.players[state.turn].id === me,
    suggestion: state.suggestion,
    shown: state.shown && (state.shown.from === me || state.shown.to === me) ? state.shown : null,
    moves: state.moves,
    log: state.log.slice(-100).map((e) => ({ id: e.id, text: e.only?.includes(me) ? e.secret! : e.text })),
    winner: state.winner,
    solution: state.phase === 'over' ? state.solution : null,
  };
}
