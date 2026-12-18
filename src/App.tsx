import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ask, ChatError, type Reply } from './api';
import { Badge } from './Badge';

interface Turn {
  id: number;
  question: string;
  reply?: Reply;
  error?: { code: string; message: string };
}

const EXAMPLES = ['Logan McNeil', 'Smith', 'Compare Logan McNeil and Joy Banks'];

function Waiting({ onCancel }: { onCancel: () => void }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="waiting">
      <span role="status">Searching Workday</span>
      <span aria-hidden="true">{seconds}s</span>
      <button type="button" className="link" onClick={onCancel}>Cancel</button>
      {seconds >= 20 && <span>Taking longer than usual</span>}
    </div>
  );
}

function ErrorNote({ error, onRetry }: { error: { code: string; message: string }; onRetry?: () => void }) {
  return (
    <div className="error" role="alert">
      <p>{error.message}</p>
      {error.code === 'signin' && (
        <p>
          To sign in, run <code>npm run login</code> in this app's folder, then try again.
        </p>
      )}
      {onRetry && <button type="button" className="link" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function App() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const contextId = useRef<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const nextId = useRef(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const lastTurn = useRef<HTMLElement>(null);

  // Bring the newest question to the top, so its badges are read from the start.
  useEffect(() => {
    lastTurn.current?.scrollIntoView({ block: 'start' });
  }, [turns]);

  async function run(question: string, retryId?: number) {
    const text = question.trim();
    if (!text || request.current) return;
    const id = retryId ?? nextId.current++;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setTurns((all) => [...all.filter((t) => t.id !== id), { id, question: text }]);
    const finish = (patch: Partial<Turn>) =>
      setTurns((all) => all.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    try {
      const reply = await ask(text, contextId.current, controller.signal);
      if (controller.signal.aborted) return;
      contextId.current = reply.contextId;
      finish({ reply });
    } catch (e) {
      if (controller.signal.aborted) return;
      finish({ error: e instanceof ChatError ? e : { code: 'app', message: 'Something broke in the app. Try again.' } });
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  function stop() {
    request.current?.abort();
    request.current = null;
    setBusy(false);
  }

  function cancel() {
    const { question } = turns[turns.length - 1];
    stop();
    setTurns((all) => all.slice(0, -1));
    setDraft((d) => d || question);
    input.current?.focus();
  }

  function newChat() {
    stop();
    contextId.current = null;
    setTurns([]);
    input.current?.focus();
  }

  function submit() {
    if (busy || !draft.trim()) return;
    run(draft);
    setDraft('');
  }

  return (
    <div className="app">
      <header>
        <h1>Employee lookup</h1>
        {turns.length > 0 && <button type="button" className="quiet" onClick={newChat}>New chat</button>}
      </header>

      <main>
        {turns.length === 0 && (
          <section className="empty">
            <p className="lead">Who are you looking for?</p>
            <p>Type a name to see their role, office, manager and contact details from Workday.</p>
            <div className="examples">
              {EXAMPLES.map((e) => (
                <button type="button" key={e} className="quiet" onClick={() => run(e)}>{e}</button>
              ))}
            </div>
          </section>
        )}
        {turns.map((turn, i) => {
          const last = i === turns.length - 1;
          return (
            <section className="turn" key={turn.id} ref={last ? lastTurn : undefined}>
              <p className="question">{turn.question}</p>
              {turn.reply && (
                <div className="reply" role="status">
                  <div className="answer">
                    {/* Images are dropped so agent text can't make the browser load a remote address. */}
                    <Markdown remarkPlugins={[remarkGfm]} disallowedElements={['img']}>{turn.reply.answer}</Markdown>
                  </div>
                  {turn.reply.workers.length > 0 && (
                    <div className="rail">
                      {turn.reply.workers.map((w, n) => (
                        <Badge key={n} worker={w} busy={busy} onLookUp={run} />
                      ))}
                    </div>
                  )}
                </div>
              )}
              {turn.error && (
                <ErrorNote error={turn.error} onRetry={last ? () => run(turn.question, turn.id) : undefined} />
              )}
              {!turn.reply && !turn.error && <Waiting onCancel={cancel} />}
            </section>
          );
        })}
      </main>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <textarea
          ref={input}
          rows={1}
          autoFocus
          maxLength={2000}
          value={draft}
          aria-label="Name or question"
          placeholder={turns.length ? 'Ask a follow-up' : 'Type a name'}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <button type="submit" disabled={busy || !draft.trim()}>Look up</button>
      </form>
    </div>
  );
}
