import { getCategories, type Edition } from '../../../clue-shared/data';

/** 칸 단위 좌표. 왼쪽 위가 (0, 0)이다. */
export interface Point {
  x: number;
  y: number;
}

export interface Rect extends Point {
  w: number;
  h: number;
}

/** 문: 방 안쪽 칸(room)과 그 앞 복도 칸(hall) */
export interface Door {
  room: Point;
  hall: Point;
}

export interface Room extends Rect {
  /** 버전에 상관없는 방 자리 번호. 카드 id는 roomCardId로 얻는다. */
  id: number;
  doors: Door[];
  /** 비밀 통로로 이어진 방 */
  passage?: number;
}

export const COLS = 24;
export const ROWS = 24;

/** 정답 봉투와 주사위가 놓이는 가운데 자리. 지나갈 수 없다. */
export const CENTER: Rect = { x: 9, y: 8, w: 6, h: 7 };

const door = (rx: number, ry: number, hx: number, hy: number): Door => ({
  room: { x: rx, y: ry },
  hall: { x: hx, y: hy },
});

export const ROOMS: Room[] = [
  { id: 0, x: 0, y: 0, w: 6, h: 5, doors: [door(5, 3, 6, 3), door(3, 4, 3, 5)], passage: 7 },
  {
    id: 1, x: 9, y: 0, w: 6, h: 6,
    doors: [door(9, 4, 8, 4), door(14, 4, 15, 4), door(11, 5, 11, 6)],
  },
  { id: 2, x: 18, y: 0, w: 6, h: 5, doors: [door(18, 3, 17, 3), door(20, 4, 20, 5)], passage: 5 },
  { id: 3, x: 0, y: 7, w: 6, h: 4, doors: [door(5, 9, 6, 9), door(2, 10, 2, 11)] },
  { id: 4, x: 0, y: 13, w: 6, h: 4, doors: [door(5, 14, 6, 14), door(3, 13, 3, 12)] },
  { id: 5, x: 0, y: 19, w: 6, h: 5, doors: [door(5, 21, 6, 21), door(3, 19, 3, 18)], passage: 2 },
  {
    id: 6, x: 8, y: 18, w: 8, h: 6,
    doors: [door(8, 20, 7, 20), door(15, 20, 16, 20), door(12, 18, 12, 17)],
  },
  { id: 7, x: 18, y: 19, w: 6, h: 5, doors: [door(18, 21, 17, 21), door(20, 19, 20, 18)], passage: 0 },
  {
    id: 8, x: 17, y: 8, w: 7, h: 7,
    doors: [door(17, 11, 16, 11), door(20, 8, 20, 7), door(20, 14, 20, 15)],
  },
];

/** 차례 순서대로 놓인 인물과 출발 칸 */
export const STARTS: { character: string; at: Point }[] = [
  { character: 'scarlet', at: { x: 16, y: 0 } },
  { character: 'mustard', at: { x: 23, y: 6 } },
  { character: 'white', at: { x: 16, y: 23 } },
  { character: 'green', at: { x: 7, y: 23 } },
  { character: 'peacock', at: { x: 0, y: 17 } },
  { character: 'plum', at: { x: 0, y: 5 } },
];

export const CHARACTERS = STARTS.map((s) => s.character);

export const roomCardId = (edition: Edition, room: number) => getCategories(edition)[2].items[room].id;

/** 말의 위치: 복도 칸 또는 방 번호 */
export type Place = Point | number;

export const pointKey = (p: Point) => p.y * COLS + p.x;

const inside = (r: Rect, p: Point) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;

export const isHall = (p: Point) =>
  inside({ x: 0, y: 0, w: COLS, h: ROWS }, p) && !inside(CENTER, p) && !ROOMS.some((r) => inside(r, p));

export interface Reach {
  /** 복도 칸(pointKey) → 그 칸까지의 경로 */
  halls: Map<number, Point[]>;
  /** 방 번호 → 문 안쪽 칸까지의 경로 */
  rooms: Map<number, Point[]>;
}

/**
 * steps칸 안에 갈 수 있는 곳을 모두 찾는다. 대각선 이동과 다른 말 통과는 안 되고,
 * 방에 들어가면 멈추며, 나온 방으로는 같은 차례에 되돌아갈 수 없다.
 */
export function findReach(from: Place, steps: number, blocked: Point[]): Reach {
  const closed = new Set(blocked.map(pointKey));
  const halls = new Map<number, Point[]>();
  const rooms = new Map<number, Point[]>();
  let frontier: Point[][] = [];

  const visit = (path: Point[], p: Point, next: Point[][]) => {
    const key = pointKey(p);
    if (!isHall(p) || closed.has(key) || halls.has(key)) return;
    const longer = [...path, p];
    halls.set(key, longer);
    next.push(longer);
  };

  if (typeof from === 'number') {
    if (steps < 1) return { halls, rooms };
    for (const d of ROOMS[from].doors) visit([d.room], d.hall, frontier);
  } else {
    closed.add(pointKey(from));
    frontier = [[from]];
  }

  for (let used = typeof from === 'number' ? 1 : 0; used < steps; used++) {
    const next: Point[][] = [];
    for (const path of frontier) {
      const p = path[path.length - 1];
      for (const room of ROOMS) {
        if (room.id === from || rooms.has(room.id)) continue;
        const d = room.doors.find((o) => o.hall.x === p.x && o.hall.y === p.y);
        if (d) rooms.set(room.id, [...path, d.room]);
      }
      visit(path, { x: p.x + 1, y: p.y }, next);
      visit(path, { x: p.x - 1, y: p.y }, next);
      visit(path, { x: p.x, y: p.y + 1 }, next);
      visit(path, { x: p.x, y: p.y - 1 }, next);
    }
    frontier = next;
  }
  return { halls, rooms };
}
