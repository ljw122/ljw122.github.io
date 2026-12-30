import { useEffect, useState } from 'react';
import { getCategories, type Edition } from './data';
import { ItemIcon } from './icons';

type Mark = 'X' | 'O' | 'T';
type Marks = Record<string, Mark | undefined>;

/** 터치할 때마다 빈칸 → X → O → △ → 빈칸 */
const NEXT_MARK: Record<Mark, Mark | undefined> = { X: 'O', O: 'T', T: undefined };
const MARK_LABEL: Record<Mark, string> = { X: '엑스', O: '동그라미', T: '세모' };

const PREFIX = 'clue-online-sheet:';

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

function load(key: string, { code, me, hand, shared }: SheetProps): Marks {
  try {
    // 지난 방의 시트는 다시 볼 일이 없다.
    for (const old of Object.keys(localStorage)) {
      if (old.startsWith(PREFIX) && !old.startsWith(`${PREFIX}${code}:`)) localStorage.removeItem(old);
    }
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (saved) return saved;
  } catch {
    // 저장소를 쓸 수 없으면 새 시트로 시작한다.
  }
  // 이미 아는 카드는 미리 표시해 둔다.
  return Object.fromEntries([
    ...hand.map((card) => [`${me}:${card}`, 'O']),
    ...shared.map((card) => [`shared:${card}`, 'O']),
  ]);
}

/** 혼자 쓰는 메모. 다른 플레이어에게 보내지 않는다. */
export function Sheet(props: SheetProps) {
  const { code, round, me, edition, players, shared, hasHidden } = props;
  const storageKey = `${PREFIX}${code}:${round}:${me}`;
  const [marks, setMarks] = useState(() => load(storageKey, props));

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(marks));
    } catch {
      // 저장하지 못해도 현재 화면에서는 계속 쓸 수 있다.
    }
  }, [storageKey, marks]);

  const columns = [
    ...(shared.length || hasHidden ? [{ id: 'shared', name: '공용' }] : []),
    ...players.map((p) => ({ id: String(p.id), name: p.name })),
  ];

  const toggle = (key: string) =>
    setMarks((all) => {
      const mark = all[key];
      return { ...all, [key]: mark ? NEXT_MARK[mark] : 'X' };
    });

  return (
    <table className="sheet">
      <colgroup>
        <col className="label-col" />
        {columns.map(({ id }) => (
          <col key={id} />
        ))}
      </colgroup>
      <thead>
        <tr>
          <td />
          {columns.map(({ id, name }) => (
            <th key={id} scope="col" className={id === 'shared' ? 'shared-head' : undefined}>
              <div>{id === String(me) ? '나' : name}</div>
            </th>
          ))}
        </tr>
      </thead>
      {getCategories(edition).map((category) => (
        <tbody key={category.title}>
          <tr>
            <th className="category" scope="rowgroup" colSpan={columns.length + 1}>
              <div>{category.title}</div>
            </th>
          </tr>
          {category.items.map((item) => (
            <tr key={item.id}>
              <th className="item" scope="row">
                <div>
                  <ItemIcon id={item.icon ?? item.id} color={item.color} />
                  {item.name}
                </div>
              </th>
              {columns.map(({ id, name }) => {
                const key = `${id}:${item.id}`;
                const mark = marks[key];
                return (
                  <td key={id} className={`cell ${mark ? `has-${mark}` : ''}`}>
                    <button
                      type="button"
                      aria-label={`${name}, ${item.name}: ${mark ? MARK_LABEL[mark] : '빈칸'}`}
                      onClick={() => toggle(key)}
                    >
                      {mark && (
                        <svg className={`mark mark-${mark}`} viewBox="0 0 24 24" aria-hidden="true">
                          {mark === 'X' && <path d="M5 5 19 19M19 5 5 19" />}
                          {mark === 'O' && <circle cx="12" cy="12" r="8" />}
                          {mark === 'T' && <path d="M12 4 21 20H3Z" />}
                        </svg>
                      )}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}
