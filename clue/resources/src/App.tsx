import { EDITIONS, getCategories } from './data';
import { ItemIcon } from './icons';
import { defaultName, markKey, MAX_PLAYERS, MIN_PLAYERS, useSheet, type Mark } from './sheet';

const MARK_LABEL: Record<Mark, string> = { X: '엑스', O: '동그라미', T: '세모' };

function MarkIcon({ mark }: { mark: Mark }) {
  return (
    <svg className={`mark mark-${mark}`} viewBox="0 0 24 24" aria-hidden="true">
      {mark === 'X' && <path d="M5 5 19 19M19 5 5 19" />}
      {mark === 'O' && <circle cx="12" cy="12" r="8" />}
      {mark === 'T' && <path d="M12 4 21 20H3Z" />}
    </svg>
  );
}

export function App() {
  const { sheet, setEdition, changePlayerCount, rename, toggle, clearMarks } = useSheet();
  const { edition, playerCount, marks } = sheet;
  const names = sheet.names.slice(0, playerCount);

  return (
    <main>
      <table>
        <colgroup>
          <col className="label-col" />
          {names.map((_, player) => (
            <col key={player} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <td className="counter">
              <div>
                <button
                  type="button"
                  aria-label="플레이어 제외"
                  disabled={playerCount <= MIN_PLAYERS}
                  onClick={() => changePlayerCount(-1)}
                >
                  −
                </button>
                <output aria-label="플레이어 수">{playerCount}</output>
                <button
                  type="button"
                  aria-label="플레이어 추가"
                  disabled={playerCount >= MAX_PLAYERS}
                  onClick={() => changePlayerCount(1)}
                >
                  +
                </button>
              </div>
            </td>
            {names.map((name, player) => (
              <th key={player} scope="col">
                <label>
                  <textarea
                    rows={2}
                    maxLength={12}
                    aria-label={`${defaultName(player)} 이름`}
                    value={name}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => rename(player, e.target.value.replace(/\n/g, ''))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        e.currentTarget.blur();
                      }
                    }}
                    onBlur={() => rename(player, name.trim() || defaultName(player))}
                  />
                </label>
              </th>
            ))}
          </tr>
        </thead>
        {getCategories(edition).map((category) => (
          <tbody key={category.title}>
            <tr>
              <th className="category" scope="rowgroup" colSpan={playerCount + 1}>
                <div>
                  {category.title}
                  {category.hasEditions && (
                    <span className="editions" role="group" aria-label="장소 버전">
                      {EDITIONS.map(({ id, name }) => (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={id === edition}
                          onClick={() => setEdition(id)}
                        >
                          {name}
                        </button>
                      ))}
                    </span>
                  )}
                </div>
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
                {names.map((name, player) => {
                  const mark = marks[markKey(player, item.id)];
                  return (
                    <td key={player} className={`cell ${mark ? `has-${mark}` : ''}`}>
                      <button
                        type="button"
                        aria-label={`${name}, ${item.name}: ${mark ? MARK_LABEL[mark] : '빈칸'}`}
                        onClick={() => toggle(player, item.id)}
                      >
                        {mark && <MarkIcon key={mark} mark={mark} />}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <button
        type="button"
        className="clear"
        onClick={() => {
          if (window.confirm('모든 표시를 지울까요? 플레이어 이름은 유지됩니다.')) clearMarks();
        }}
      >
        표시 모두 지우기
      </button>
    </main>
  );
}
