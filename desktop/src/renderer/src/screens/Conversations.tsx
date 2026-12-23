import type { Mode, RequestView, SourceView } from '@promptshield/engine';
import { type ReactNode, useEffect, useState } from 'react';
import { api, useLoad, useRequest } from '../api';
import {
  FilesSwitch,
  Answer,
  Button,
  ModePicker,
  modeLabel,
  Notice,
  PROVIDER_NAMES,
  Shield,
  Standin,
  TagBadge,
} from '../ui';
import { Review } from './Review';

interface Props {
  requestId: string | undefined;
  setRequestId: (id: string | undefined) => void;
  openReceipt: (n: number) => void;
  openFolders: () => void;
}

const WORKING: Partial<Record<RequestView['state'], string>> = {
  Drafted: 'Starting…',
  Detecting: 'Searching your folders and finding sensitive values…',
  Previewing: 'Checking what a cloud model could guess, and removing clues the task does not need…',
  Sending: 'Sending the protected text…',
  LocalAnswering: 'Answering on this computer…',
};

export function Conversations({ requestId, setRequestId, openReceipt, openFolders }: Props) {
  const [conversation, setConversation] = useState<string>();
  const { view, error, act } = useRequest(requestId);
  const list = useLoad(api.conversations, [view?.state]);
  const finished = view?.state === 'Logged';
  const current = view?.conversationId ?? conversation;
  const history = useLoad(
    () => (current ? api.conversation(current) : Promise.resolve([])),
    [current, view?.state],
  );

  if (view?.state === 'AwaitingReview') return <Review key={view.id} view={view} act={act} />;

  const show = (id: string | undefined) => {
    setRequestId(undefined);
    setConversation(id);
  };
  const messages = history.data ?? [];
  return (
    <div className="flex h-full">
      <div className="flex w-56 shrink-0 flex-col border-r border-line p-3">
        <Button onClick={() => show(undefined)}>New question</Button>
        <ul className="mt-3 min-h-0 flex-1 space-y-0.5 overflow-auto">
          {list.data?.map((c) => (
            <li
              key={c.id}
              className={`group flex items-center rounded-lg ${c.id === current ? 'bg-brand-soft' : 'hover:bg-panel'}`}
            >
              <button
                type="button"
                onClick={() => show(c.id)}
                className="min-w-0 flex-1 truncate px-2 py-2 text-left text-[13px]"
                title={c.title}
              >
                {c.title}
              </button>
              <button
                type="button"
                aria-label={`Delete conversation ${c.title}`}
                title="Delete"
                onClick={() => {
                  void api.deleteConversation(c.id).then(list.reload);
                  if (c.id === current) show(undefined);
                }}
                className="px-2 text-muted opacity-0 group-hover:opacity-100 focus:opacity-100"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-auto">
          <div className="mx-auto max-w-3xl space-y-6 p-8">
            {!current && !view && <Welcome openFolders={openFolders} />}
            {messages.map((m, i) =>
              m.role === 'user' ? (
                <Bubble key={i}>
                  <Answer segments={m.segments} />
                </Bubble>
              ) : (
                <div key={i} className="space-y-3">
                  {m.meta.forced && <Notice>{m.meta.forced}</Notice>}
                  <Answer segments={m.segments} />
                  <Sources sources={m.meta.sources ?? []} />
                  {/* "Make it shorter" after an answer from a file is still about that file. */}
                  {!messages.slice(0, i + 1).some((x) => x.meta.sources?.length) && (
                    <p
                      className="text-xs text-muted"
                      title="The model answered from what it learned in training. Check important facts."
                    >
                      General answer, not from your files
                    </p>
                  )}
                  <Footer
                    local={m.meta.mode === 'local'}
                    provider={PROVIDER_NAMES[m.meta.provider ?? 'local'] ?? ''}
                    model={m.meta.model ?? ''}
                    mode={m.meta.mode ?? 'local'}
                    restored={new Set(m.segments.flatMap((s) => (s.placeholder ? [s.placeholder] : []))).size}
                    blocked={m.segments.filter((s) => s.unrestored === 'url').length}
                    removed={m.meta.removed ?? 0}
                    receipt={m.meta.receipt}
                    openReceipt={openReceipt}
                  />
                </div>
              ),
            )}
            {view && !finished && (
              <>
                <Bubble>{view.question}</Bubble>
                {view.forced && <Notice>{view.forced}</Notice>}
                {view.answer.length > 0 && <Answer segments={view.answer} />}
                {WORKING[view.state] && (
                  <p role="status" className="flex items-center gap-2 text-muted">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-brand" /> {WORKING[view.state]}
                  </p>
                )}
                {view.state === 'Cancelled' && (
                  <Notice>{view.receipt ? 'Stopped.' : 'Cancelled. Nothing was sent.'}</Notice>
                )}
                {view.state === 'FailedClosed' && (
                  <Notice kind="error">
                    <p className="font-semibold">
                      {view.receipt ? 'The answer did not arrive.' : 'Nothing was sent.'}
                    </p>
                    <p>{view.error}</p>
                    {!view.receipt && (
                      <Button
                        className="mt-2 text-ink"
                        onClick={() => void act(() => api.answerLocally(view.id))}
                      >
                        Answer locally
                      </Button>
                    )}
                  </Notice>
                )}
              </>
            )}
            {(error ?? history.error) && <Notice kind="error">{error ?? history.error}</Notice>}
          </div>
        </div>
        <Ask
          busy={Boolean(view && !['Logged', 'FailedClosed', 'Cancelled'].includes(view.state))}
          onAsk={async (question, mode, useFiles) =>
            setRequestId((await api.ask(question, mode, useFiles, current)).id)
          }
        />
      </div>
    </div>
  );
}

const Bubble = ({ children }: { children: ReactNode }) => (
  <div className="ml-auto w-fit max-w-[85%] rounded-xl bg-[#f0f2f8] px-4 py-2.5">{children}</div>
);

const Sources = ({ sources }: { sources: SourceView[] }) =>
  sources.length > 0 && (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
      Sources:
      {sources.map((s) => (
        <span
          key={s.path}
          title={s.path}
          className="flex items-center gap-1.5 rounded-md border border-line px-2 py-1 font-mono text-ink"
        >
          {s.name} <TagBadge tag={s.tag} />
        </span>
      ))}
    </div>
  );

function Footer(p: {
  local: boolean;
  provider: string;
  model: string;
  mode: Mode;
  restored: number;
  blocked: number;
  removed: number;
  receipt: number | undefined;
  openReceipt: (n: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border border-line bg-panel px-3 py-2 text-xs text-muted">
      {p.local ? (
        <span>
          Answered on this computer by <b className="text-ink">{p.model}</b>, 0 bytes sent{' '}
          {p.model.startsWith('Mock') && <Standin>Mock</Standin>}
        </span>
      ) : (
        <>
          <span>
            Sent to <b className="text-ink">{p.provider}</b> in{' '}
            <b className="text-ink">{modeLabel(p.mode)}</b> mode
          </span>
          <span>
            {p.restored} {p.restored === 1 ? 'value' : 'values'} restored on this computer
          </span>
          {p.mode === 'minimized' && (
            <span>
              {p.removed} {p.removed === 1 ? 'clue' : 'clues'} removed
            </span>
          )}
          {p.blocked > 0 && (
            <span className="font-semibold text-[#9b2329]">
              {p.blocked} {p.blocked === 1 ? 'value' : 'values'} kept out of a link
            </span>
          )}
        </>
      )}
      {p.receipt && (
        <button
          type="button"
          className="ml-auto font-semibold text-brand"
          onClick={() => p.openReceipt(p.receipt!)}
        >
          Receipt #{p.receipt} ›
        </button>
      )}
    </div>
  );
}

function Ask({
  busy,
  onAsk,
}: {
  busy: boolean;
  onAsk: (question: string, mode: Mode, useFiles: boolean) => Promise<void>;
}) {
  const [useFiles, setUseFiles] = useState(true);
  const [question, setQuestion] = useState('');
  const [mode, setMode] = useState<Mode>('minimized');
  const [error, setError] = useState<string>();
  useEffect(() => void api.settings().then((s) => setMode(s.defaultMode)), []);
  const ask = (chosen: Mode) => {
    if (!question.trim() || busy) return;
    onAsk(question, chosen, useFiles).then(
      () => {
        setQuestion('');
        setError(undefined);
      },
      (e: Error) => setError(e.message),
    );
  };
  return (
    <form
      className="border-t border-line p-4"
      onSubmit={(e) => {
        e.preventDefault();
        ask(mode);
      }}
    >
      <div className="mx-auto max-w-3xl space-y-3 rounded-xl border border-line p-3 focus-within:border-brand">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.ctrlKey) {
              e.preventDefault();
              ask('local');
            }
          }}
          aria-label="Question"
          placeholder={
            useFiles ? 'Ask about your files, or anything else' : 'Ask anything. Your files are not used.'
          }
          className="w-full outline-none placeholder:text-[#6d768a]"
        />
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-5">
            <ModePicker mode={mode} onChange={setMode} />
            <FilesSwitch on={useFiles} onChange={setUseFiles} />
          </div>
          <Button type="submit" kind="primary" disabled={busy || !question.trim()}>
            {mode === 'local' ? 'Answer locally' : 'Review'}
          </Button>
        </div>
        {error && <p className="text-[#9b2329]">{error}</p>}
      </div>
    </form>
  );
}

/** Shown when there is nothing else, and also the first-launch guide (FR-28). */
function Welcome({ openFolders }: { openFolders: () => void }) {
  const folders = useLoad(api.folders);
  const info = useLoad(window.promptshield.info);
  const [busy, setBusy] = useState(false);
  return (
    <div className="pt-16 text-center">
      <Shield className="mx-auto h-12 w-12" />
      <h1 className="mt-4 text-xl font-bold">
        Use cloud AI on your own files, and reveal as little as possible.
      </h1>
      {folders.data?.length === 0 ? (
        <>
          <p className="mt-2 text-muted">First, choose a folder that PromptShield may read.</p>
          <div className="mt-5 flex justify-center gap-2">
            <Button kind="primary" onClick={openFolders}>
              Choose folders
            </Button>
            {info.data?.demoData && (
              <Button
                disabled={busy}
                onClick={() => {
                  setBusy(true);
                  void window.promptshield.addDemoFolders().then(() => {
                    setBusy(false);
                    void folders.reload();
                  });
                }}
              >
                {busy ? 'Indexing…' : 'Load the synthetic demo folders'}
              </Button>
            )}
          </div>
        </>
      ) : (
        <p className="mt-2 text-muted">
          {info.data?.shortcut
            ? `Ask below, or press ${info.data.shortcut.replace('Alt+Space', 'Alt+Space (⌥ Space)')} in any app.`
            : 'Ask below.'}
        </p>
      )}
    </div>
  );
}
