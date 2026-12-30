import { useEffect, useRef } from 'react';
import {
  CENTER,
  CHARACTERS,
  COLS,
  isHall,
  pointKey,
  ROOMS,
  ROWS,
  type Place,
  type Point,
  type Reach,
} from './map';
import { getCategories, type Edition } from '../../../clue-shared/data';
import type { View } from './engine';
import { iconPath, PAWN_PATH } from '../../../clue-shared/icons';

/** 칸 하나의 크기. 화면 크기와 상관없이 이 좌표계로 그리고 통째로 확대, 축소한다. */
const U = 30;
const STEP_MS = 110;
const ROLL_MS = 900;
const SERIF = "'Nanum Myeongjo', AppleMyungjo, 'Noto Serif KR', Batang, serif";

const ROOM_COLORS = [
  '#6b3f4e', '#3f5f7a', '#4d6b4a', '#7a5b34', '#5a4a7d', '#3d6b69', '#7a4038', '#49566f', '#6d6338',
];

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 말의 중심 좌표(칸 단위). 방 안에서는 인물마다 자리가 정해져 있어 겹치지 않는다. */
function spot(place: Place, character: string): Point {
  if (typeof place !== 'number') return { x: place.x + 0.5, y: place.y + 0.5 };
  const r = ROOMS[place];
  return {
    x: r.x + (r.w * (CHARACTERS.indexOf(character) + 0.5)) / CHARACTERS.length,
    y: r.y + r.h / 2 + 1.3,
  };
}

function drawIcon(ctx: CanvasRenderingContext2D, path: string, x: number, y: number, size: number, fill?: string) {
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(size / 24, size / 24);
  const shape = new Path2D(path);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(shape);
  }
  ctx.stroke(shape);
  ctx.restore();
}

function drawBase(ctx: CanvasRenderingContext2D, edition: Edition) {
  ctx.fillStyle = '#10142e';
  ctx.fillRect(0, 0, COLS * U, ROWS * U);

  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (!isHall({ x, y })) continue;
      ctx.fillStyle = (x + y) % 2 ? '#e6d3a8' : '#f0e2c0';
      ctx.fillRect(x * U + 0.75, y * U + 0.75, U - 1.5, U - 1.5);
    }
  }

  const places = getCategories(edition)[2].items;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const r of ROOMS) {
    const [x, y, w, h] = [r.x * U, r.y * U, r.w * U, r.h * U];
    ctx.fillStyle = ROOM_COLORS[r.id];
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#dcb667';
    ctx.lineWidth = 3;
    ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);

    // 문: 벽을 끊고 안쪽을 가리키는 화살표를 그린다.
    for (const d of r.doors) {
      const dx = d.room.x - d.hall.x;
      const dy = d.room.y - d.hall.y;
      const cx = (d.room.x + 0.5 - dx / 2) * U;
      const cy = (d.room.y + 0.5 - dy / 2) * U;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.atan2(dy, dx));
      ctx.fillStyle = '#f0e2c0';
      ctx.fillRect(-1.5, -U / 2 + 3, 7, U - 6);
      ctx.fillStyle = '#b5394a';
      ctx.beginPath();
      ctx.moveTo(-10, -6);
      ctx.lineTo(-2, 0);
      ctx.lineTo(-10, 6);
      ctx.fill();
      ctx.restore();
    }

    const cx = x + w / 2;
    const middle = y + h / 2;
    const place = places[r.id];
    ctx.strokeStyle = 'rgb(251 244 230 / 75%)';
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    drawIcon(ctx, iconPath(place.icon ?? place.id), cx, middle - 34, 30);
    ctx.fillStyle = '#fbf4e6';
    ctx.font = `700 21px ${SERIF}`;
    ctx.fillText(place.name, cx, middle - 3);

    if (r.passage !== undefined) {
      ctx.fillStyle = '#f3d48f';
      ctx.font = '600 13px system-ui, sans-serif';
      ctx.fillText(`비밀 통로 ↔ ${places[r.passage].name}`, cx, r.y === 0 ? y + 14 : y + h - 13);
    }
  }

  const [x, y, w, h] = [CENTER.x * U, CENTER.y * U, CENTER.w * U, CENTER.h * U];
  ctx.fillStyle = '#232a5a';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#dcb667';
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 5, y + 5, w - 10, h - 10);
  // 정답 봉투
  const [ex, ey, ew, eh] = [x + w / 2 - 48, y + 26, 96, 62];
  ctx.fillStyle = '#e9d5a4';
  ctx.fillRect(ex, ey, ew, eh);
  ctx.strokeStyle = '#8d6a30';
  ctx.strokeRect(ex, ey, ew, eh);
  ctx.beginPath();
  ctx.moveTo(ex, ey);
  ctx.lineTo(ex + ew / 2, ey + eh * 0.6);
  ctx.lineTo(ex + ew, ey);
  ctx.stroke();
  ctx.fillStyle = '#b5394a';
  ctx.beginPath();
  ctx.arc(ex + ew / 2, ey + eh * 0.6, 11, 0, 7);
  ctx.fill();
  ctx.fillStyle = '#fbf4e6';
  ctx.font = `700 15px ${SERIF}`;
  ctx.fillText('?', ex + ew / 2, ey + eh * 0.6 + 1);
}

const PIPS: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [[-1, -1], [1, 1]],
  3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
};

function drawDie(ctx: CanvasRenderingContext2D, x: number, y: number, face: number, angle: number, dim: boolean) {
  const size = 54;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.globalAlpha = dim ? 0.35 : 1;
  ctx.fillStyle = 'rgb(0 0 0 / 35%)';
  ctx.beginPath();
  ctx.roundRect(-size / 2 + 3, -size / 2 + 4, size, size, 11);
  ctx.fill();
  ctx.fillStyle = '#fbf4e6';
  ctx.beginPath();
  ctx.roundRect(-size / 2, -size / 2, size, size, 11);
  ctx.fill();
  ctx.fillStyle = face === 1 ? '#b5394a' : '#2a2745';
  for (const [px, py] of PIPS[face]) {
    ctx.beginPath();
    ctx.arc(px * 14, py * 14, face === 1 ? 8 : 5.5, 0, 7);
    ctx.fill();
  }
  ctx.restore();
}

interface Travel {
  points: Point[];
  start: number;
  duration: number;
}

export function Board({ view, reach, onPick }: { view: View; reach: Reach | null; onPick: (to: Place) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** 그리기 상태. 다시 렌더링하지 않고 애니메이션 루프에서만 쓴다. */
  const anim = useRef({
    frame: 0,
    lastMove: view.moves.at(-1)?.id ?? 0,
    lastRoll: view.rolls,
    rollStart: -Infinity,
    faces: [1, 1] as [number, number],
    travels: {} as Record<string, Travel>,
    at: {} as Record<string, Point>,
    base: null as { canvas: HTMLCanvasElement; edition: Edition; size: number } | null,
  });
  const latest = useRef({ view, reach });
  latest.current = { view, reach };

  const draw = useRef(() => {});
  draw.current = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = anim.current;
    const { view, reach } = latest.current;
    const now = performance.now();
    const size = Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio));
    if (canvas.width !== size) canvas.width = canvas.height = size;
    const scale = size / (COLS * U);

    if (a.base?.size !== size || a.base.edition !== view.edition) {
      const off = document.createElement('canvas');
      off.width = off.height = size;
      const c = off.getContext('2d')!;
      c.scale(scale, scale);
      drawBase(c, view.edition);
      a.base = { canvas: off, edition: view.edition, size };
    }

    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(a.base.canvas, 0, 0);
    ctx.scale(scale, scale);

    const rolling = now - a.rollStart < ROLL_MS;
    if (reach && !rolling) {
      ctx.fillStyle = 'rgb(47 158 104 / 55%)';
      for (const key of reach.halls.keys()) {
        ctx.fillRect((key % COLS) * U + 2, Math.floor(key / COLS) * U + 2, U - 4, U - 4);
      }
      ctx.strokeStyle = '#5ee6a0';
      ctx.lineWidth = 6;
      for (const id of reach.rooms.keys()) {
        const r = ROOMS[id];
        ctx.strokeRect(r.x * U + 4, r.y * U + 4, r.w * U - 8, r.h * U - 8);
      }
    }

    // 주사위
    const cx = (CENTER.x + CENTER.w / 2) * U;
    const cy = (CENTER.y + CENTER.h) * U - 56;
    if (view.dice) a.faces = view.dice;
    const left = rolling ? 1 - (now - a.rollStart) / ROLL_MS : 0;
    [-1, 1].forEach((side, i) => {
      const face = rolling && left > 0.12 ? ((Math.floor(now / 70) * (i ? 5 : 7) + i * 2) % 6) + 1 : a.faces[i];
      const hop = Math.abs(Math.sin(left * 9)) * left * 34;
      drawDie(ctx, cx + side * 38, cy - hop, face, side * (0.08 + left * 7), !view.dice);
    });

    // 말
    let moving = false;
    const current = view.phase === 'over' ? undefined : view.players[view.turn]?.character;
    const colors = getCategories(view.edition)[0].items;
    for (const character of CHARACTERS) {
      const place = view.pawns[character];
      if (place === undefined) continue;
      let p = spot(place, character);
      const travel = a.travels[character];
      if (travel) {
        const t = Math.max(0, (now - travel.start) / travel.duration);
        if (t < 1) {
          moving = true;
          const f = t * (travel.points.length - 1);
          const i = Math.floor(f);
          const [from, to] = [travel.points[i], travel.points[i + 1]];
          p = { x: from.x + (to.x - from.x) * (f - i), y: from.y + (to.y - from.y) * (f - i) };
        } else {
          delete a.travels[character];
        }
      }
      a.at[character] = p;
      const player = view.players.find((o) => o.character === character);
      if (character === current) {
        ctx.fillStyle = 'rgb(255 214 102 / 80%)';
        ctx.beginPath();
        ctx.ellipse(p.x * U, p.y * U + 10, 16, 8, 0, 0, 7);
        ctx.fill();
      }
      ctx.save();
      // 참가자가 없는 인물과 탈락한 인물은 흐리게 그린다.
      ctx.globalAlpha = player && !player.out ? 1 : 0.5;
      ctx.strokeStyle = '#1b1836';
      ctx.lineWidth = 1.6;
      drawIcon(ctx, PAWN_PATH, p.x * U, p.y * U - 2, 32, colors.find((c) => c.id === character)!.color);
      ctx.restore();
    }

    a.frame = rolling || moving ? requestAnimationFrame(() => draw.current()) : 0;
  };

  useEffect(() => {
    const a = anim.current;
    const now = performance.now();
    const still = reducedMotion();
    if (view.rolls !== a.lastRoll) {
      a.lastRoll = view.rolls;
      if (view.dice && !still) a.rollStart = now;
    }
    for (const move of view.moves) {
      if (move.id <= a.lastMove) continue;
      a.lastMove = move.id;
      const from = a.at[move.character];
      if (!from || still) continue;
      const points = [
        from,
        ...move.path.slice(1).map((p) => ({ x: p.x + 0.5, y: p.y + 0.5 })),
        ...(typeof move.to === 'number' ? [spot(move.to, move.character)] : []),
      ];
      a.travels[move.character] = { points, start: now, duration: Math.max(450, points.length * STEP_MS) };
    }
    if (!a.frame) draw.current();
  }, [view, reach]);

  useEffect(() => {
    const observer = new ResizeObserver(() => draw.current());
    observer.observe(canvasRef.current!);
    const a = anim.current;
    return () => {
      observer.disconnect();
      cancelAnimationFrame(a.frame);
      a.frame = 0;
    };
  }, []);

  const pick = (clientX: number, clientY: number) => {
    if (!reach) return;
    const box = canvasRef.current!.getBoundingClientRect();
    const x = ((clientX - box.left) / box.width) * COLS;
    const y = ((clientY - box.top) / box.height) * ROWS;
    const room = ROOMS.find((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
    if (room && reach.rooms.has(room.id)) return onPick(room.id);
    if (room) return;
    // 작은 화면에서는 칸이 작으므로 가장 가까운 칸으로 맞춰 준다.
    let best: Point | null = null;
    let bestDistance = 1.2;
    for (const key of reach.halls.keys()) {
      const p = { x: key % COLS, y: Math.floor(key / COLS) };
      const distance = Math.hypot(p.x + 0.5 - x, p.y + 0.5 - y);
      if (distance < bestDistance) [best, bestDistance] = [p, distance];
    }
    if (best && reach.halls.has(pointKey(best))) onPick(best);
  };

  return (
    <canvas
      ref={canvasRef}
      className={`board ${reach ? 'picking' : ''}`}
      role="img"
      aria-label="게임판"
      onClick={(e) => pick(e.clientX, e.clientY)}
    />
  );
}
