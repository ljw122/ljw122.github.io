import { EDITIONS } from '../../../clue-shared/data';
import { SheetTable, type SheetColumn } from '../../../clue-shared/SheetTable';
import { defaultName, MAX_PLAYERS, MIN_PLAYERS, useSheet } from './sheet';

export function App() {
  const { sheet, toggleShared, setEdition, changePlayerCount, rename, mark, confirmCulprit, clearMarks } =
    useSheet();
  const { showShared, edition, playerCount, marks, culprits } = sheet;

  const columns: SheetColumn[] = [
    ...(showShared ? [{ id: 'shared', name: '공용' }] : []),
    ...sheet.names.slice(0, playerCount).map((name, player) => ({
      id: player,
      name,
      header: (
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
      ),
    })),
  ];

  return (
    <main>
      <SheetTable
        edition={edition}
        columns={columns}
        marks={marks}
        culprits={culprits}
        onMark={mark}
        onCulprit={confirmCulprit}
        corner={
          <div className="counter">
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
        }
        titleExtras={[
          <span className="switch">
            <button type="button" onClick={toggleShared}>
              공용 {showShared ? '숨기기' : '보이기'}
            </button>
          </span>,
          null,
          <span className="switch" role="group" aria-label="장소 버전">
            {EDITIONS.map(({ id, name }) => (
              <button key={id} type="button" aria-pressed={id === edition} onClick={() => setEdition(id)}>
                {name}
              </button>
            ))}
          </span>,
        ]}
      />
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
