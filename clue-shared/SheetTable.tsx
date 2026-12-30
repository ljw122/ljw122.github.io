import type { ReactNode } from 'react';
import { getCategories, type Edition } from './data';
import { ItemIcon } from './icons';
import { markKey, type Mark, type Marks } from './marks';
import './sheet.css';

const MARK_LABEL: Record<Mark, string> = { X: '엑스', O: '동그라미', T: '세모' };

export interface SheetColumn {
  /** 플레이어 구분값. 'shared'는 공용 카드 열이다. */
  id: string | number;
  name: string;
  /** 이름 대신 보여줄 내용(예: 이름 입력칸) */
  header?: ReactNode;
}

export interface SheetTableProps {
  edition: Edition;
  columns: SheetColumn[];
  marks: Marks;
  /** 범행 항목으로 확정한 항목 id */
  culprits: string[];
  onMark: (key: string) => void;
  onCulprit: (itemId: string) => void;
  /** 왼쪽 위 칸 */
  corner?: ReactNode;
  /** 누가, 무엇으로, 어디에서 제목 줄에 덧붙일 버튼 */
  titleExtras?: ReactNode[];
}

function MarkIcon({ mark }: { mark: Mark }) {
  return (
    <svg className={`mark mark-${mark}`} viewBox="0 0 24 24" aria-hidden="true">
      {mark === 'X' && <path d="M5 5 19 19M19 5 5 19" />}
      {mark === 'O' && <circle cx="12" cy="12" r="8" />}
      {mark === 'T' && <path d="M12 4 21 20H3Z" />}
    </svg>
  );
}

/** 상태를 갖지 않는 체크 시트 표. 저장과 플레이어 관리는 쓰는 쪽에서 한다. */
export function SheetTable({
  edition,
  columns,
  marks,
  culprits,
  onMark,
  onCulprit,
  corner,
  titleExtras = [],
}: SheetTableProps) {
  return (
    <table className={`sheet ${columns.length > 6 ? 'dense' : ''}`}>
      <colgroup>
        <col className="label-col" />
        {columns.map(({ id }) => (
          <col key={id} className={id === 'shared' ? 'shared-col' : undefined} />
        ))}
      </colgroup>
      <thead>
        <tr>
          <td>{corner}</td>
          {columns.map(({ id, name, header }) => (
            <th key={id} scope="col" className={id === 'shared' ? 'shared-head' : undefined}>
              {header ?? <div className="column-name">{name}</div>}
            </th>
          ))}
        </tr>
      </thead>
      {getCategories(edition).map((category, i) => (
        <tbody key={category.title}>
          <tr>
            <th className="category" scope="rowgroup" colSpan={columns.length + 1}>
              <div>
                {category.title}
                {titleExtras[i]}
              </div>
            </th>
          </tr>
          {category.items.map((item) => {
            const culprit = culprits.includes(item.id);
            return (
              <tr key={item.id} className={culprit ? 'culprit' : undefined}>
                <th className="item" scope="row">
                  <button
                    type="button"
                    aria-pressed={culprit}
                    title={culprit ? '범행 항목 확정 취소' : '범행 항목으로 확정'}
                    onClick={() => onCulprit(item.id)}
                  >
                    <ItemIcon id={item.icon ?? item.id} color={item.color} />
                    {item.name}
                  </button>
                </th>
                {columns.map(({ id, name }) => {
                  const key = markKey(id, item.id);
                  const mark = marks[key];
                  return (
                    <td key={id} className={`cell ${mark ? `has-${mark}` : ''}`}>
                      <button
                        type="button"
                        aria-label={`${name}, ${item.name}: ${mark ? MARK_LABEL[mark] : '빈칸'}`}
                        onClick={() => onMark(key)}
                      >
                        {mark && <MarkIcon key={mark} mark={mark} />}
                      </button>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      ))}
    </table>
  );
}
