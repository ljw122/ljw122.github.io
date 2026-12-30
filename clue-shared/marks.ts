import { getCategories, type Edition } from './data';

export type Mark = 'X' | 'O' | 'T';

/** markKey(열, 항목) → 표시 */
export type Marks = Record<string, Mark | undefined>;

export const markKey = (column: string | number, itemId: string) => `${column}:${itemId}`;

/** 터치할 때마다 빈칸 → X → O → △ → 빈칸 */
const NEXT_MARK: Record<Mark, Mark | undefined> = { X: 'O', O: 'T', T: undefined };

export function toggleMark(marks: Marks, key: string): Marks {
  const mark = marks[key];
  return { ...marks, [key]: mark ? NEXT_MARK[mark] : 'X' };
}

/** 범행 항목을 확정하거나 취소한다. 범인, 무기, 장소마다 하나만 확정할 수 있다. */
export function toggleCulprit(culprits: string[], itemId: string, edition: Edition): string[] {
  if (culprits.includes(itemId)) return culprits.filter((id) => id !== itemId);
  const rivals = getCategories(edition).find((c) => c.items.some((i) => i.id === itemId))?.items ?? [];
  return [...culprits.filter((id) => !rivals.some((i) => i.id === id)), itemId];
}
