import { useEffect, useMemo, useState, useSyncExternalStore, type FormEvent } from 'react';
import { Board } from './Board';
import { CHARACTERS, findReach, roomCardId, ROOMS } from './map';
import { EDITIONS, getCategories, type Edition } from '../../../clue-shared/data';
import { blockers, cardName, MAX_NAME, MAX_PLAYERS, MIN_PLAYERS, type Action, type Triple, type View } from './engine';
import { ItemIcon } from '../../../clue-shared/icons';
import { cleanCode, CODE_LENGTH, GuestSession, HostSession, resumeTab, type Session, type Snapshot } from './net';
import { Sheet } from './Sheet';

type Send = (action: Action) => void;

const NAME_KEY = 'clue-online-name';
const resumed = resumeTab();

const storedName = () => {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
};

export function App() {
  const [session, setSession] = useState<Session | null>(resumed);
  const enter = (next: Session) => {
    // 초대 링크의 코드를 주소에 남겨 두면 새로고침하거나 공유하기 쉽다.
    history.replaceState(null, '', `#${next.snapshot.code}`);
    setSession(next);
  };
  const leave = () => {
    session?.leave();
    history.replaceState(null, '', location.pathname);
    setSession(null);
  };
  return session ? <Room session={session} onLeave={leave} /> : <Home onEnter={enter} />;
}

function Home({ onEnter }: { onEnter: (session: Session) => void }) {
  const [name, setName] = useState(storedName);
  const [code, setCode] = useState(() => cleanCode(location.hash));
  const [saved] = useState(HostSession.saved);
  const ready = name.trim().length > 0;

  const remember = () => {
    try {
      localStorage.setItem(NAME_KEY, name.trim());
    } catch {
      // 다음에 이름을 다시 입력하면 된다.
    }
  };
  const join = (e: FormEvent) => {
    e.preventDefault();
    if (!ready || code.length !== CODE_LENGTH) return;
    remember();
    onEnter(new GuestSession(code, name.trim()));
  };
  const host = () => {
    if (saved && saved.state.phase !== 'lobby' && saved.state.phase !== 'over') {
      if (!window.confirm(`진행 중이던 방 ${saved.code}은 이어 할 수 없게 됩니다. 새 방을 만들까요?`)) return;
    }
    remember();
    onEnter(new HostSession({ name: name.trim() }));
  };

  return (
    <main className="home">
      <h1>클루 온라인</h1>
      <form onSubmit={join}>
        <label>
          이름
          <input value={name} maxLength={MAX_NAME} autoComplete="off" onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          방 코드
          <input
            className="code"
            value={code}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="초대받았다면 입력"
            onChange={(e) => setCode(cleanCode(e.target.value))}
          />
        </label>
        <button className="primary" disabled={!ready || code.length !== CODE_LENGTH}>
          방에 들어가기
        </button>
        <button type="button" className="secondary" disabled={!ready} onClick={host}>
          새 방 만들기
        </button>
        {saved && (
          <button type="button" className="secondary" onClick={() => onEnter(new HostSession(saved))}>
            내가 연 방 {saved.code} 이어 하기
          </button>
        )}
      </form>
      <p className="hint">
        방을 만든 사람의 브라우저가 진행을 맡습니다. 게임이 끝날 때까지 방장은 이 페이지를 닫지 말아 주세요.
      </p>
    </main>
  );
}

function Room({ session, onLeave }: { session: Session; onLeave: () => void }) {
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { view, status, reason, notice } = snapshot;
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    setToast(notice.text);
    const timer = setTimeout(() => setToast(null), 3_000);
    return () => clearTimeout(timer);
  }, [notice]);

  // 방장이 실수로 페이지를 닫으면 모두의 게임이 멈춘다.
  const guarding = view?.me === view?.host && !!view && view.phase !== 'lobby' && view.phase !== 'over';
  useEffect(() => {
    if (!guarding) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [guarding]);

  const leave = () => {
    if (status === 'failed' || view?.phase === 'lobby' || window.confirm('게임에서 나갈까요?')) onLeave();
  };

  if (status === 'failed' || !view || (status === 'connecting' && view.me === view.host)) {
    return (
      <main className="home">
        <h1>방 {snapshot.code}</h1>
        <p role="status">{status === 'failed' ? reason : '연결하는 중… 네트워크에 따라 20초쯤 걸릴 수 있습니다.'}</p>
        <button type="button" className="secondary" onClick={onLeave}>
          처음으로
        </button>
      </main>
    );
  }
  return (
    <>
      {status === 'reconnecting' && (
        <p className="banner" role="status">
          방장과 연결이 끊겨 다시 연결하는 중입니다…
        </p>
      )}
      {view.phase === 'lobby' ? (
        <Lobby snapshot={snapshot} view={view} send={session.send.bind(session)} onLeave={leave} />
      ) : (
        <Game
          key={view.round}
          code={snapshot.code}
          view={view}
          send={session.send.bind(session)}
          onLeave={leave}
        />
      )}
      {toast && (
        <p className="toast" role="alert">
          {toast}
        </p>
      )}
    </>
  );
}

function Lobby({ snapshot, view, send, onLeave }: { snapshot: Snapshot; view: View; send: Send; onLeave: () => void }) {
  const [copied, setCopied] = useState(false);
  const isHost = view.me === view.host;
  const people = getCategories(view.edition)[0].items;
  const link = `${location.origin}${location.pathname}#${snapshot.code}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    } catch {
      window.prompt('초대 링크를 복사하세요.', link);
    }
  };

  return (
    <main className="home">
      <h1>대기실</h1>
      <div className="room-code">
        <strong>{snapshot.code}</strong>
        <button type="button" className="secondary" onClick={copy}>
          {copied ? '복사했습니다' : '초대 링크 복사'}
        </button>
      </div>

      <h2>
        참가자 {view.players.length}/{MAX_PLAYERS}
      </h2>
      <ul className="members">
        {view.players.map((p) => {
          const person = people.find((c) => c.id === p.character)!;
          return (
            <li key={p.id} className={p.connected ? undefined : 'away'}>
              <ItemIcon id={person.id} color={person.color} />
              <span>{p.name}</span>
              <small>
                {[p.id === view.me && '나', p.id === view.host && '방장', !p.connected && '연결 끊김']
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </li>
          );
        })}
      </ul>

      <h2>내 인물</h2>
      <div className="choices">
        {CHARACTERS.map((id) => {
          const person = people.find((c) => c.id === id)!;
          const owner = view.players.find((p) => p.character === id);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={owner?.id === view.me}
              disabled={!!owner && owner.id !== view.me}
              onClick={() => send({ type: 'character', character: id })}
            >
              <ItemIcon id={id} color={person.color} />
              {person.name}
            </button>
          );
        })}
      </div>

      <h2>장소</h2>
      {isHost ? (
        <div className="choices">
          {EDITIONS.map(({ id, name }) => (
            <button
              key={id}
              type="button"
              aria-pressed={id === view.edition}
              onClick={() => send({ type: 'edition', edition: id })}
            >
              {name}
            </button>
          ))}
        </div>
      ) : (
        <p>{EDITIONS.find((e) => e.id === view.edition)!.name}</p>
      )}

      {isHost ? (
        <button
          type="button"
          className="primary"
          disabled={view.players.length < MIN_PLAYERS}
          onClick={() => send({ type: 'start' })}
        >
          {view.players.length < MIN_PLAYERS ? `${MIN_PLAYERS}명부터 시작할 수 있습니다` : '게임 시작'}
        </button>
      ) : (
        <p role="status">
          방장이 시작하기를 기다리는 중입니다.
          {snapshot.relayed && ' 직접 연결이 막혀 암호화된 중계로 이어져 있습니다.'}
        </p>
      )}
      <button type="button" className="secondary" onClick={onLeave}>
        나가기
      </button>
    </main>
  );
}

function Card({ id, edition }: { id: string; edition: Edition }) {
  const item = getCategories(edition)
    .flatMap((c) => c.items)
    .find((i) => i.id === id)!;
  return (
    <span className="card">
      <ItemIcon id={item.icon ?? item.id} color={item.color} />
      {item.name}
    </span>
  );
}

function Game({ code, view, send, onLeave }: { code: string; view: View; send: Send; onLeave: () => void }) {
  const [tab, setTab] = useState<'log' | 'sheet'>('log');
  const me = view.players.find((p) => p.id === view.me)!;
  const people = getCategories(view.edition)[0].items;
  const myMove = view.phase === 'move' && view.players[view.turn].id === view.me;

  const reach = useMemo(
    () =>
      myMove && view.dice
        ? findReach(view.pawns[me.character], view.dice[0] + view.dice[1], blockers(view.pawns, me.character))
        : null,
    [myMove, view, me.character],
  );

  return (
    <main className="game">
      <div className="board-side">
        <ul className="seats">
          {view.players.map((p, i) => (
            <li
              key={p.id}
              className={[
                i === view.turn && view.phase !== 'over' && 'current',
                p.out && 'out',
                !p.connected && 'away',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <ItemIcon id={p.character} color={people.find((c) => c.id === p.character)!.color} />
              <span>{p.id === view.me ? `${p.name} (나)` : p.name}</span>
              <small>{p.out ? '탈락' : p.connected ? `${p.cards}장` : '끊김'}</small>
            </li>
          ))}
        </ul>
        <Board view={view} reach={reach} onPick={(to) => send({ type: 'move', to })} />
      </div>

      <div className="panel">
        <Actions
          key={`${view.turn}:${view.phase}`}
          view={view}
          send={send}
          reachRooms={reach ? [...reach.rooms.keys()] : []}
        />

        <section>
          <h2>내 카드</h2>
          <div className="cards">
            {view.hand.map((id) => (
              <Card key={id} id={id} edition={view.edition} />
            ))}
          </div>
          {view.shared.length > 0 && (
            <>
              <h2>공용 카드</h2>
              <div className="cards">
                {view.shared.map((id) => (
                  <Card key={id} id={id} edition={view.edition} />
                ))}
              </div>
            </>
          )}
          {view.hidden.length > 0 && (
            <>
              <h2>뒷면 공용 카드</h2>
              <p>상대가 반박하지 못하면 한 장씩 확인할 수 있습니다. 확인한 카드는 나에게만 보입니다.</p>
              <div className="cards">
                {view.hidden.map((id, i) =>
                  id ? (
                    <Card key={i} id={id} edition={view.edition} />
                  ) : (
                    <button
                      key={i}
                      type="button"
                      className="card face-down"
                      aria-label={`뒷면 카드 ${i + 1}번 확인하기`}
                      disabled={!view.canPeek}
                      onClick={() => send({ type: 'peek', index: i })}
                    >
                      {i + 1}
                    </button>
                  ),
                )}
              </div>
            </>
          )}
        </section>

        <div className="tabs" role="group" aria-label="보기 선택">
          <button type="button" aria-pressed={tab === 'log'} onClick={() => setTab('log')}>
            진행 기록
          </button>
          <button type="button" aria-pressed={tab === 'sheet'} onClick={() => setTab('sheet')}>
            체크 시트
          </button>
        </div>
        {tab === 'log' ? (
          <ol className="log">
            {[...view.log].reverse().map((e) => (
              <li key={e.id}>{e.text}</li>
            ))}
          </ol>
        ) : (
          <Sheet
            code={code}
            round={view.round}
            me={view.me}
            edition={view.edition}
            players={view.players}
            hand={view.hand}
            shared={view.shared}
            hasHidden={view.hidden.length > 0}
          />
        )}
        <button type="button" className="secondary" onClick={onLeave}>
          게임 나가기
        </button>
      </div>
    </main>
  );
}

function Picker({
  edition,
  room,
  submit,
  onSubmit,
  onCancel,
}: {
  edition: Edition;
  /** 추리는 지금 있는 방으로 정해져 있다. 고발이면 비운다. */
  room?: string;
  submit: string;
  onSubmit: (cards: Triple) => void;
  onCancel: () => void;
}) {
  const [picked, setPicked] = useState<(string | undefined)[]>([undefined, undefined, room]);
  return (
    <div className="picker">
      {getCategories(edition).map((category, i) =>
        i === 2 && room ? (
          <p key={category.title}>
            장소: <strong>{cardName(edition, room)}</strong>
          </p>
        ) : (
          <fieldset key={category.title}>
            <legend>{category.title}</legend>
            <div className="choices">
              {category.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={picked[i] === item.id}
                  onClick={() => setPicked((all) => all.map((v, j) => (j === i ? item.id : v)))}
                >
                  <ItemIcon id={item.icon ?? item.id} color={item.color} />
                  {item.name}
                </button>
              ))}
            </div>
          </fieldset>
        ),
      )}
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={picked.some((p) => !p)}
          onClick={() => onSubmit(picked as Triple)}
        >
          {submit}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          취소
        </button>
      </div>
    </div>
  );
}

function Actions({ view, send, reachRooms }: { view: View; send: Send; reachRooms: number[] }) {
  const [form, setForm] = useState<'suggest' | 'accuse' | null>(null);
  const { phase, edition, suggestion, shown } = view;
  const current = view.players[view.turn];
  const mine = current.id === view.me;
  const isHost = view.me === view.host;
  const name = (id: string) => cardName(edition, id);
  const playerName = (id: number | null) => view.players.find((p) => p.id === id)?.name ?? '';
  const at = view.pawns[current.character];
  const room = typeof at === 'number' ? roomCardId(edition, at) : undefined;
  const passage = typeof at === 'number' ? ROOMS[at].passage : undefined;
  const responding = phase === 'refute' && suggestion?.responder === view.me;
  /** 지금 진행을 멈추고 있는 사람 */
  const waitingFor = phase === 'refute' ? (suggestion?.responder ?? null) : current.id;

  if (phase === 'over') {
    return (
      <section className="actions" aria-live="polite">
        <h2>{view.winner ? `${playerName(view.winner)}님의 승리!` : '모두 탈락했습니다'}</h2>
        <p>정답</p>
        <div className="cards">
          {view.solution!.map((id) => (
            <Card key={id} id={id} edition={edition} />
          ))}
        </div>
        {isHost ? (
          <button type="button" className="primary" onClick={() => send({ type: 'lobby' })}>
            대기실로 돌아가기
          </button>
        ) : (
          <p>방장이 다음 게임을 준비할 수 있습니다.</p>
        )}
      </section>
    );
  }

  const title = responding
    ? '반박할 카드를 고르세요'
    : phase === 'refute'
      ? `${playerName(waitingFor)}님이 반박하는 중`
      : mine
        ? '내 차례'
        : `${current.name}님의 차례`;

  const accuse = (
    <button type="button" className="danger" onClick={() => setForm('accuse')}>
      고발하기
    </button>
  );
  const endTurn = (
    <button type="button" className="secondary" onClick={() => send({ type: 'end' })}>
      차례 마치기
    </button>
  );

  return (
    <section className="actions" aria-live="polite">
      <h2>{title}</h2>

      {suggestion && (
        <div className="suggestion">
          <p>{playerName(suggestion.by)}님의 추리</p>
          <div className="cards">
            {suggestion.cards.map((id) => (
              <Card key={id} id={id} edition={edition} />
            ))}
          </div>
        </div>
      )}
      {shown && (
        <p className="shown">
          {shown.to === view.me ? `${playerName(shown.from)}님이 보여준 카드: ` : `${playerName(shown.to)}님에게 보여준 카드: `}
          <strong>{name(shown.card)}</strong>
        </p>
      )}

      {view.canPeek && !form && (
        <>
          <p>상대가 반박하지 못했습니다. 뒷면 공용 카드 한 장을 확인할 수 있습니다.</p>
          <div className="choices">
            {view.hidden.map(
              (id, i) =>
                !id && (
                  <button key={i} type="button" onClick={() => send({ type: 'peek', index: i })}>
                    {i + 1}번 확인
                  </button>
                ),
            )}
          </div>
        </>
      )}

      {responding && (
        <div className="choices">
          {view.hand
            .filter((id) => suggestion.cards.includes(id))
            .map((id) => (
              <button key={id} type="button" onClick={() => send({ type: 'refute', card: id })}>
                {name(id)}
              </button>
            ))}
        </div>
      )}

      {mine && form === 'suggest' && room && (
        <Picker
          edition={edition}
          room={room}
          submit="추리하기"
          onCancel={() => setForm(null)}
          onSubmit={([character, weapon]) => send({ type: 'suggest', character, weapon })}
        />
      )}
      {mine && form === 'accuse' && (
        <>
          <p>틀리면 탈락합니다. 확신할 때만 고발하세요.</p>
          <Picker
            edition={edition}
            submit="고발하기"
            onCancel={() => setForm(null)}
            onSubmit={(cards) => {
              if (window.confirm(`${cards.map(name).join(' · ')}\n이대로 고발할까요? 틀리면 탈락합니다.`)) {
                send({ type: 'accuse', cards });
              }
            }}
          />
        </>
      )}

      {mine && !form && phase === 'start' && (
        <div className="row">
          <button type="button" className="primary" onClick={() => send({ type: 'roll' })}>
            주사위 굴리기
          </button>
          {room && (
            <button type="button" className="secondary" onClick={() => setForm('suggest')}>
              이 방에서 추리하기
            </button>
          )}
          {passage !== undefined && (
            <button type="button" className="secondary" onClick={() => send({ type: 'passage' })}>
              비밀 통로로 {name(roomCardId(edition, passage))}
            </button>
          )}
          {accuse}
        </div>
      )}
      {mine && !form && phase === 'move' && (
        <>
          <p>게임판에서 초록색으로 표시된 칸이나 방을 누르세요.</p>
          <div className="row">
            {reachRooms.map((id) => (
              <button key={id} type="button" className="primary" onClick={() => send({ type: 'move', to: id })}>
                {name(roomCardId(edition, id))} 들어가기
              </button>
            ))}
            {endTurn}
          </div>
        </>
      )}
      {mine && !form && phase === 'suggest' && (
        <div className="row">
          <button type="button" className="primary" onClick={() => setForm('suggest')}>
            추리하기
          </button>
          {accuse}
          {endTurn}
        </div>
      )}
      {mine && !form && phase === 'end' && (
        <div className="row">
          <button type="button" className="primary" onClick={() => send({ type: 'end' })}>
            차례 마치기
          </button>
          {accuse}
        </div>
      )}

      {isHost && waitingFor !== view.me && (
        <button
          type="button"
          className="secondary"
          onClick={() => {
            if (window.confirm(`${playerName(waitingFor)}님 대신 진행할까요?`)) send({ type: 'skip' });
          }}
        >
          {phase === 'refute' ? '대신 반박 진행하기' : '차례 넘기기'}
        </button>
      )}
    </section>
  );
}
