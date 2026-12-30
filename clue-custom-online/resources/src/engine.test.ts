/** 규칙 엔진 검사: npm test. 무작위로 끝까지 두면서 규칙과 비밀 유지를 확인한다. */
import { getCategories } from '../../../clue-shared/data';
import { CENTER, findReach, isHall, pointKey, ROOMS, STARTS } from './map';
import { act, addPlayer, blockers, createGame, RuleError, viewFor, type Action, type GameState } from './engine';

const check = (ok: unknown, message: string) => {
  if (!ok) throw new Error(message);
};
const rejects = (run: () => unknown, message: string) => {
  try {
    run();
  } catch (e) {
    if (e instanceof RuleError) return;
    throw e;
  }
  throw new Error(`거부되어야 한다: ${message}`);
};

let seed = 1;
const random = (max: number) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return Math.floor((seed / 2 ** 32) * max);
};
const pick = <T>(items: T[]) => items[random(items.length)];

// ── 게임판 ──
for (const r of ROOMS) {
  for (const d of r.doors) {
    check(isHall(d.hall), `방 ${r.id}: 문 앞은 복도여야 한다`);
    check(!isHall(d.room), `방 ${r.id}: 문 안쪽은 방이어야 한다`);
    check(Math.abs(d.hall.x - d.room.x) + Math.abs(d.hall.y - d.room.y) === 1, `방 ${r.id}: 문은 붙어 있어야 한다`);
  }
  if (r.passage !== undefined) check(ROOMS[r.passage].passage === r.id, `방 ${r.id}: 통로는 양방향이다`);
}
for (const s of STARTS) {
  check(isHall(s.at), `${s.character}: 출발 칸은 복도여야 한다`);
  check(findReach(s.at, 99, []).rooms.size === 9, `${s.character}: 모든 방에 갈 수 있어야 한다`);
}
check(!isHall(CENTER), '가운데는 지나갈 수 없다');
check(!findReach(0, 12, []).rooms.has(0), '나온 방으로 바로 돌아갈 수 없다');
check(findReach(0, 12, ROOMS[0].doors.map((d) => d.hall)).halls.size === 0, '문이 모두 막히면 나갈 수 없다');

// ── 무작위 대국 ──
function newGame(count: number, edition: 'new' | 'old') {
  let s = createGame();
  for (let i = 0; i < count; i++) addPlayer(s, `p${i}`);
  s = act(s, 1, true, { type: 'edition', edition }, random);
  return act(s, 1, true, { type: 'start' }, random);
}

function checkState(s: GameState) {
  const all = [...s.solution!, ...s.shared, ...s.hidden, ...s.players.flatMap((p) => p.hand)];
  check(all.length === 21 && new Set(all).size === 21, '카드 21장이 한 번씩만 있어야 한다');
  const halls = Object.values(s.pawns).filter((p) => typeof p !== 'number').map((p) => pointKey(p as never));
  check(new Set(halls).size === halls.length, '복도 한 칸에 말은 하나');
  if (s.phase === 'over') return;
  check(!s.players[s.turn].out, '탈락한 사람의 차례는 없다');
  for (const p of s.players) {
    const v = viewFor(s, p.id, 1, () => true);
    check(v.solution === null, '진행 중에 정답을 보내면 안 된다');
    check(!v.shown || v.shown.from === p.id || v.shown.to === p.id, '남이 본 카드를 보내면 안 된다');
    v.hidden.forEach((card, i) => check(!card || s.peeked[p.id].includes(i), '보지 않은 뒷면 카드를 보내면 안 된다'));
    check(!('hand' in v.players[0]), '남의 카드를 보내면 안 된다');
    check(!JSON.stringify(v).includes('"only"'), '비밀 기록을 보내면 안 된다');
    if (!p.out) check(!v.log.some((e) => e.text.includes('정답은')), '정답이 기록에 새면 안 된다');
  }
}

let wins = 0;
let draws = 0;
let peeks = 0;
let stays = 0;
let steps = 0;
for (let g = 0; g < 100; g++) {
  const edition = g % 2 ? 'new' : 'old';
  let s = newGame(2 + (g % 5), edition);
  const [people, weapons, places] = getCategories(edition).map((c) => c.items.map((i) => i.id));
  check(new Set(s.players.map((p) => p.hand.length)).size === 1, '카드 수는 모두 같다');
  const two = s.players.length === 2;
  check(s.hidden.length === (two ? 4 : 0), '뒷면 카드는 2명일 때만 4장이다');
  check(s.players[0].hand.length === (two ? 7 : Math.floor(18 / s.players.length)), '나눠 받는 카드 수');
  check(s.shared.length === (two ? 0 : 18 % s.players.length), '남은 카드는 공용이다');
  for (let i = 0; s.phase !== 'over'; i++) {
    check(i < 20000, '게임이 끝나야 한다');
    steps++;
    const me = s.players[s.turn];
    const at = s.pawns[me.character];
    let actor = me.id;
    let action: Action = { type: 'end' };
    if (random(50) === 0 && s.phase !== 'refute') {
      action = {
        type: 'accuse',
        cards: random(3) ? [pick(people), pick(weapons), pick(places)] : s.solution!,
      };
    } else if (random(60) === 0) {
      actor = 1;
      action = { type: 'skip' };
    } else if (s.phase === 'start') {
      action = { type: 'roll' };
      if (typeof at === 'number') {
        if (random(3) === 0) {
          action = { type: 'suggest', character: pick(people), weapon: pick(weapons) };
          stays++;
        } else if (ROOMS[at].passage !== undefined && random(2)) action = { type: 'passage' };
      } else {
        rejects(() => act(s, me.id, false, { type: 'suggest', character: people[0], weapon: weapons[0] }, random), '복도에서 추리');
      }
    } else if (s.phase === 'move') {
      const reach = findReach(at, s.dice![0] + s.dice![1], blockers(s.pawns, me.character));
      const paths = reach.rooms.size ? [...reach.rooms] : [...reach.halls];
      if (paths.length) {
        const [key, path] = pick(paths);
        check(path.length - 1 <= s.dice![0] + s.dice![1], '주사위보다 멀리 갈 수 없다');
        action = { type: 'move', to: reach.rooms.size ? key : path[path.length - 1] };
      }
      rejects(() => act(s, me.id, false, { type: 'move', to: { x: 10, y: 10 } }, random), '가운데로 이동');
    } else if (s.phase === 'end') {
      rejects(() => act(s, me.id, false, { type: 'suggest', character: people[0], weapon: weapons[0] }, random), '한 차례에 두 번 추리');
      const v = viewFor(s, me.id, 1, () => true);
      const unseen = v.hidden.flatMap((card, i) => (card ? [] : [i]));
      if (v.canPeek) {
        const seen = v.hidden.findIndex((card) => card);
        if (seen >= 0) rejects(() => act(s, me.id, false, { type: 'peek', index: seen }, random), '이미 본 카드');
        const index = pick(unseen);
        const after = act(s, me.id, false, { type: 'peek', index }, random);
        check(viewFor(after, me.id, 1, () => true).hidden[index] === s.hidden[index], '확인한 카드가 보인다');
        rejects(() => act(after, me.id, false, { type: 'peek', index: unseen[0] }, random), '한 번에 두 장');
        action = { type: 'peek', index };
        peeks++;
      } else {
        rejects(() => act(s, me.id, false, { type: 'peek', index: 0 }, random), '반박당했을 때 뒷면 카드 보기');
      }
    } else if (s.phase === 'suggest') {
      action = { type: 'suggest', character: pick(people), weapon: pick(weapons) };
    } else if (s.phase === 'refute') {
      const p = s.players.find((o) => o.id === s.suggestion!.responder)!;
      actor = p.id;
      action = { type: 'refute', card: pick(p.hand.filter((c) => s.suggestion!.cards.includes(c))) };
      const wrong = p.hand.find((c) => !s.suggestion!.cards.includes(c));
      if (wrong) rejects(() => act(s, p.id, false, { type: 'refute', card: wrong }, random), '추리에 없는 카드');
    }
    const other = s.players.find((p) => p.id !== me.id)!;
    rejects(() => act(s, other.id, false, { type: 'end' }, random), '남의 차례 끝내기');
    rejects(() => act(s, me.id, false, { type: 'skip' }, random), '방장이 아닌 사람의 대신 진행');
    s = act(s, actor, actor === 1, action, random);
    checkState(s);
  }
  if (s.winner === null) draws++;
  else wins++;
  s = act(s, 1, true, { type: 'lobby' }, random);
  check(s.phase === 'lobby' && viewFor(s, 1, 1, () => true).solution === null, '대기실로 돌아간다');
}

// ── 망가진 입력 ──
const s = newGame(3, 'new');
for (const bad of [null, {}, { type: 'x' }, { type: 'move' }, { type: 'accuse' }, { type: 'suggest' }, { type: 'peek' }]) {
  rejects(() => act(s, s.players[0].id, false, bad as never, random), JSON.stringify(bad));
}

check(stays > 0, '같은 방에서 다시 추리하는 경우가 나와야 한다');
check(peeks > 0, '뒷면 카드를 보는 경우가 나와야 한다');
console.log(`통과: ${wins + draws}판 (승리 ${wins}, 전원 탈락 ${draws}), 행동 ${steps}번, 뒷면 카드 ${peeks}번`);
