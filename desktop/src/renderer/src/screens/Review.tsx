import type { Inference, RequestView } from '@promptshield/engine';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Button, Chips, Kbd, modeLabel, Notice, PROVIDER_NAMES, Standin } from '../ui';

type Act = (action: () => Promise<RequestView>) => Promise<void>;

/** The original text with protected values in yellow and removed clues underlined. */
function Original({ view }: { view: RequestView }) {
  const marks = view.spans.map((s) => ({
    start: s.start,
    end: s.end,
    title: s.unmasked ? 'Will be sent as it is' : `Sent as ${s.placeholder}`,
    look: s.unmasked ? 'bg-[#fbe0e1]' : 'bg-[#fdf0b8]',
  }));
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of marks) {
    out.push(
      view.original.slice(at, m.start),
      <mark key={m.start} title={m.title} className={`rounded px-0.5 text-ink ${m.look}`}>
        {view.original.slice(m.start, m.end)}
      </mark>,
    );
    at = m.end;
  }
  out.push(view.original.slice(at));
  return <>{out}</>;
}

const STATUS: Record<NonNullable<Inference['status']>, [string, string]> = {
  removed: ['removed', 'bg-[#dcf1e2] text-[#1c6334]'],
  needed: ['kept · needed', 'bg-[#fdf0cf] text-[#7a5200]'],
  open: ['can be guessed', 'bg-[#fbe0e1] text-[#9b2329]'],
};

export function Guesses({ inferences }: { inferences: Inference[] }) {
  return (
    <ul className="space-y-2">
      {inferences.map((i) => {
        const [label, look] = STATUS[i.status ?? 'open'];
        return (
          <li key={i.attribute} className="rounded-lg border border-line bg-white p-3">
            <div className="flex items-start justify-between gap-2">
              <span className="font-semibold">
                {i.attribute}: {i.guess}
              </span>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${look}`}>
                {label}
              </span>
            </div>
            <div className="mt-1 text-xs text-muted">{i.evidence.map((e) => `“${e}”`).join(', ')}</div>
          </li>
        );
      })}
    </ul>
  );
}

const Label = ({ children }: { children: ReactNode }) => (
  <h2 className="mb-2 text-xs font-bold tracking-wide text-muted uppercase">{children}</h2>
);

export function Review({ view, act }: { view: RequestView; act: Act }) {
  const [word, setWord] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const provider = PROVIDER_NAMES[view.provider];
  const values = new Map(view.protectedValues.map((p) => [p.placeholder, p.value]));
  const edit = (action: Record<string, string>) => act(() => api.edit(view.id, action));
  const unmasked = [
    ...new Map(
      view.spans.filter((s) => s.unmasked).map((s) => [s.placeholder, view.original.slice(s.start, s.end)]),
    ),
  ];
  const removed = view.changes.filter((c) => !c.kept).length;

  const upper = useRef<HTMLDivElement>(null);
  const lower = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.focus();
    // Start at the passage that matters: the first removed clue, or else the first chip in the context.
    const box = lower.current;
    const target = box?.querySelector('del') ?? box?.querySelectorAll('button')[1];
    if (box && target instanceof HTMLElement) box.scrollTop = target.offsetTop - box.offsetTop - 90;
  }, []);
  /** Both texts scroll together, so the same passage is visible in each. */
  const follow = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
    if (!from || !to || to.matches(':hover')) return;
    const share = from.scrollTop / Math.max(1, from.scrollHeight - from.clientHeight);
    to.scrollTop = share * (to.scrollHeight - to.clientHeight);
  };

  return (
    <div
      ref={root}
      tabIndex={-1}
      className="flex h-full flex-col outline-none"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === root.current) void act(() => api.send(view.id));
      }}
    >
      <header className="border-b border-line px-6 py-3 font-semibold">
        Pre-flight review · {modeLabel(view.mode)} mode · {provider}
        {view.provider !== 'simulated' && (
          <span className="font-normal text-muted"> ({view.cloudModel})</span>
        )}
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col gap-4 p-5">
          <section className="flex min-h-0 flex-1 flex-col">
            <Label>Your request and context (stays on this computer)</Label>
            <div
              ref={upper}
              onScroll={() => follow(upper.current, lower.current)}
              className="rounded-xl border border-line min-h-0 flex-1 overflow-auto bg-panel px-4 py-3 text-[13px] leading-6 break-words whitespace-pre-wrap"
            >
              <Original view={view} />
            </div>
          </section>
          <section className="flex min-h-0 flex-1 flex-col">
            <Label>Will be sent to the cloud model</Label>
            <div
              ref={lower}
              onScroll={() => follow(lower.current, upper.current)}
              className="rounded-xl border border-line min-h-0 flex-1 overflow-auto bg-panel px-4 py-3 text-[13px] leading-6 break-words whitespace-pre-wrap"
            >
              {view.diff.map((d, i) =>
                d.op === 'removed' ? (
                  <del key={i} className="rounded bg-[#fbe0e1] text-[#9b2329]">
                    {d.text}
                  </del>
                ) : d.op === 'added' ? (
                  <ins key={i} className="rounded bg-[#dcf1e2] text-[#1c6334] no-underline">
                    {d.text}
                  </ins>
                ) : (
                  <Chips key={i} text={d.text} titles={values} onPick={(p) => void edit({ unmask: p })} />
                ),
              )}
            </div>
            <p className="mt-2 text-xs text-muted">
              Struck-out words are not sent. A fixed instruction that explains placeholders is added.
              {view.earlierMessages > 0 &&
                ` ${view.earlierMessages} earlier messages of this conversation go along, in the form that was already sent.`}
            </p>
          </section>
          <section className="flex flex-wrap items-center gap-2">
            {view.changes.map((c) => (
              <Button
                key={c.from}
                onClick={() => void edit({ [c.kept ? 'removeClue' : 'keepClue']: c.from })}
                className="max-w-full overflow-hidden text-[13px] text-ellipsis"
              >
                {c.kept ? 'Remove' : 'Put back'} “{c.from.trim().replace(/^,\s*/, '')}”
              </Button>
            ))}
            {unmasked.map(([placeholder, value]) => (
              <Button
                key={placeholder}
                onClick={() => void edit({ mask: placeholder })}
                className="text-[13px]"
              >
                Mask “{value}” again
              </Button>
            ))}
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (word.trim()) void edit({ protect: word });
                setWord('');
              }}
            >
              <input
                value={word}
                onChange={(e) => setWord(e.target.value)}
                aria-label="Protect another word"
                placeholder="Protect another word"
                className="w-48 rounded-lg border border-line px-3 py-1.5"
              />
              <Button type="submit" disabled={!word.trim()}>
                Protect
              </Button>
            </form>
          </section>
        </div>
        <aside className="w-80 shrink-0 space-y-3 overflow-auto border-l border-line bg-panel p-5">
          <Label>What a cloud AI could still guess</Label>
          {view.preview === 'running' && (
            <p className="text-muted">
              {view.localModel.name} is looking for clues… You can send without waiting.
            </p>
          )}
          {view.preview === 'unavailable' && (
            <Notice kind="warn">
              The privacy preview is not available, because the local model did not answer. Names and secrets
              are still masked.
            </Notice>
          )}
          {view.preview === 'done' && (
            <>
              <div className="flex flex-wrap gap-2 text-xs font-semibold">
                {view.guessesPerRound.map((n, i) => (
                  <span
                    key={i}
                    className={`rounded-md px-2 py-1 ${i === view.guessesPerRound.length - 1 ? 'bg-brand-soft text-[#24409f]' : 'bg-[#e9ecf2] text-[#465068]'}`}
                  >
                    {i === 0
                      ? `${view.mode === 'minimized' ? 'Before: ' : ''}${n} ${n === 1 ? 'guess' : 'guesses'}`
                      : `Round ${i}: ${n} left`}
                  </span>
                ))}
              </div>
              {view.inferences.length ? (
                <Guesses inferences={view.inferences} />
              ) : (
                <p className="text-muted">No personal attribute was found.</p>
              )}
              <p className="border-l-2 border-[#c5ccda] pl-3 text-xs text-muted">
                This list comes from {view.localModel.name} on your computer. A stronger cloud model may infer
                more.
              </p>
              {view.localModel.isMock && <Standin>Mock: follows a word list, not a language model</Standin>}
            </>
          )}
        </aside>
      </div>
      <footer className="flex items-center gap-3 border-t border-line bg-panel px-6 py-3">
        <Button kind="primary" onClick={() => void act(() => api.send(view.id))}>
          Send to {provider} <kbd className="ml-1 rounded border border-white/50 px-1 text-[11px]">Enter</kbd>
        </Button>
        <Button onClick={() => void act(() => api.answerLocally(view.id))}>Answer locally instead</Button>
        <Button kind="quiet" onClick={() => void act(() => api.cancel(view.id))}>
          Cancel
        </Button>
        <span className="ml-auto text-xs text-muted">
          {view.protectedValues.length} values protected · {removed} {removed === 1 ? 'clue' : 'clues'}{' '}
          removed · a receipt will be written
        </span>
      </footer>
      <span className="sr-only">
        Press <Kbd>Enter</Kbd> to send.
      </span>
    </div>
  );
}
