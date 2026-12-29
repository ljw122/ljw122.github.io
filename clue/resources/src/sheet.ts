import { useEffect, useState } from 'react';
import type { Edition } from './data';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;

export type Mark = 'X' | 'O' | 'T';

/** 터치할 때마다 빈칸 → X → O → △ → 빈칸 */
const NEXT_MARK: Record<Mark, Mark | undefined> = { X: 'O', O: 'T', T: undefined };

/** 표의 열. 숫자는 플레이어 순번, shared는 모두에게 공개된 공용 카드 열이다. */
export type Column = number | 'shared';

export interface Sheet {
  /** 공용 열 표시 여부. 숨겨도 표시는 남는다. */
  showShared: boolean;
  edition: Edition;
  playerCount: number;
  /** 항상 MAX_PLAYERS개. 제외된 플레이어의 이름과 표시도 남겨 다시 추가하면 복원된다. */
  names: string[];
  marks: Record<string, Mark | undefined>;
}

const STORAGE_KEY = 'clue-sheet';

export const defaultName = (player: number) => `플레이어 ${player + 1}`;
export const markKey = (column: Column, itemId: string) => `${column}:${itemId}`;

const clampCount = (count: number) => Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, count));

function load(): Sheet {
  let saved: Partial<Sheet> = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {};
  } catch {
    // 저장소를 쓸 수 없거나 값이 깨졌으면 새 시트로 시작한다.
  }
  return {
    showShared: saved.showShared ?? true,
    edition: saved.edition === 'old' ? 'old' : 'new',
    playerCount: clampCount(Number(saved.playerCount) || MAX_PLAYERS),
    names: Array.from({ length: MAX_PLAYERS }, (_, i) => saved.names?.[i] || defaultName(i)),
    marks: saved.marks ?? {},
  };
}

export function useSheet() {
  const [sheet, setSheet] = useState(load);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sheet));
    } catch {
      // 저장하지 못해도 현재 화면에서는 계속 쓸 수 있다.
    }
  }, [sheet]);

  return {
    sheet,
    toggleShared: () => setSheet((s) => ({ ...s, showShared: !s.showShared })),
    setEdition: (edition: Edition) => setSheet((s) => ({ ...s, edition })),
    changePlayerCount: (delta: number) =>
      setSheet((s) => ({ ...s, playerCount: clampCount(s.playerCount + delta) })),
    rename: (player: number, name: string) =>
      setSheet((s) => ({ ...s, names: s.names.map((n, i) => (i === player ? name : n)) })),
    toggle: (column: Column, itemId: string) =>
      setSheet((s) => {
        const key = markKey(column, itemId);
        const current = s.marks[key];
        return { ...s, marks: { ...s.marks, [key]: current ? NEXT_MARK[current] : 'X' } };
      }),
    clearMarks: () => setSheet((s) => ({ ...s, marks: {} })),
  };
}
