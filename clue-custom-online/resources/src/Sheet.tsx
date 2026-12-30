import { useEffect, useState } from 'react';
import type { Edition } from '../../../clue-shared/data';
import { markKey, toggleCulprit, toggleMark, type Marks } from '../../../clue-shared/marks';
import { SheetTable } from '../../../clue-shared/SheetTable';

const PREFIX = 'clue-online-sheet:';

interface Saved {
  marks: Marks;
  culprits: string[];
}

export interface SheetProps {
  code: string;
  round: number;
  me: number;
  edition: Edition;
  players: { id: number; name: string }[];
  hand: string[];
  shared: string[];
  /** 뒷면 공용 카드가 있어 공용 열이 필요하다. */
  hasHidden: boolean;
}

function load(key: string, { code, me, hand, shared }: SheetProps): Saved {
  try {
    // 지난 방의 시트는 다시 볼 일이 없다.
    for (const old of Object.keys(localStorage)) {
      if (old.startsWith(PREFIX) && !old.startsWith(`${PREFIX}${code}:`)) localStorage.removeItem(old);
    }
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (saved?.marks) return { marks: saved.marks, culprits: saved.culprits ?? [] };
  } catch {
    // 저장소를 쓸 수 없으면 새 시트로 시작한다.
  }
  // 이미 아는 카드는 미리 표시해 둔다.
  const marks: Marks = {};
  for (const card of hand) marks[markKey(me, card)] = 'O';
  for (const card of shared) marks[markKey('shared', card)] = 'O';
  return { marks, culprits: [] };
}

/** 혼자 쓰는 메모. 다른 플레이어에게 보내지 않는다. */
export function Sheet(props: SheetProps) {
  const { code, round, me, edition, players, shared, hasHidden } = props;
  const storageKey = `${PREFIX}${code}:${round}:${me}`;
  const [sheet, setSheet] = useState(() => load(storageKey, props));

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(sheet));
    } catch {
      // 저장하지 못해도 현재 화면에서는 계속 쓸 수 있다.
    }
  }, [storageKey, sheet]);

  return (
    <SheetTable
      edition={edition}
      columns={[
        ...(shared.length || hasHidden ? [{ id: 'shared', name: '공용' }] : []),
        ...players.map((p) => ({ id: p.id, name: p.id === me ? '나' : p.name })),
      ]}
      marks={sheet.marks}
      culprits={sheet.culprits}
      onMark={(key) => setSheet((s) => ({ ...s, marks: toggleMark(s.marks, key) }))}
      onCulprit={(id) => setSheet((s) => ({ ...s, culprits: toggleCulprit(s.culprits, id, edition) }))}
    />
  );
}
