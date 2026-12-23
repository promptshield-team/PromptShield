import type { EntityType, Mode, RestoreSegment, Tag } from '@promptshield/engine';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

export const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: 'local', label: 'Local only', hint: 'Nothing leaves this computer' },
  { id: 'masked', label: 'Masked', hint: 'Names and secrets become placeholders' },
  { id: 'minimized', label: 'Minimized', hint: 'Masked, and clues the task does not need are removed' },
];
export const modeLabel = (mode: Mode) => MODES.find((m) => m.id === mode)!.label;
export const PROVIDER_NAMES: Record<string, string> = {
  anthropic: 'Claude',
  openai: 'OpenAI',
  google: 'Gemini',
  simulated: 'Simulated cloud',
  standin: 'Stand-in cloud (Gemma)',
  local: 'This computer',
};

export const Shield = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg viewBox="0 0 20 22" className={className} aria-hidden="true">
    <path d="M10 0 20 3.5V11c0 5.5-4.4 9.4-10 11C4.4 20.4 0 16.5 0 11V3.5z" fill="var(--color-brand)" />
  </svg>
);

export function Button({
  kind = 'plain',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'plain' | 'quiet' }) {
  const look = {
    primary: 'bg-brand text-white border-brand hover:bg-[#2743a8]',
    plain: 'bg-white border-line hover:bg-panel',
    quiet: 'border-transparent text-brand hover:bg-brand-soft',
  }[kind];
  return (
    <button
      type="button"
      {...props}
      className={`rounded-lg border px-3 py-1.5 font-semibold whitespace-nowrap ${look} ${className}`}
    />
  );
}

export function ModePicker({ mode, onChange }: { mode: Mode; onChange: (m: Mode) => void }) {
  return (
    <div
      role="radiogroup"
      aria-label="Mode"
      className="inline-flex shrink-0 overflow-hidden rounded-lg border border-line"
    >
      {MODES.map((m) => (
        <button
          key={m.id}
          type="button"
          role="radio"
          aria-checked={mode === m.id}
          title={m.hint}
          onClick={() => onChange(m.id)}
          className={`border-r border-line px-3 py-1.5 text-[13px] font-semibold last:border-0 ${mode === m.id ? 'bg-brand text-white' : 'bg-white hover:bg-panel'}`}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

/** Off means plain chat: no file is searched. It starts on, so that this is never a surprise. */
export function FilesSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      title={on ? 'Your folders are searched for each question.' : 'Plain chat. No file is searched or read.'}
      onClick={() => onChange(!on)}
      className="flex shrink-0 items-center gap-2 text-[13px] font-semibold"
    >
      <span className={`flex h-5 w-9 rounded-full p-0.5 ${on ? 'justify-end bg-brand' : 'bg-[#7a8396]'}`}>
        <span className="h-4 w-4 rounded-full bg-white" />
      </span>
      Use my files
    </button>
  );
}

const TAGS: Record<Tag, string> = {
  public: 'bg-[#e1f3e6] text-[#1c6334]',
  internal: 'bg-[#e9ecf2] text-[#465068]',
  private: 'bg-[#fbe0e1] text-[#9b2329]',
};
export const TagBadge = ({ tag }: { tag: Tag }) => (
  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${TAGS[tag]}`}>{tag}</span>
);

const MODE_LOOK: Record<Mode, string> = {
  local: 'bg-[#e9ecf2] text-[#465068]',
  masked: 'bg-brand-soft text-[#24409f]',
  minimized: 'bg-[#ebe3fb] text-[#5a2ea6]',
};
export const ModeBadge = ({ mode }: { mode: Mode }) => (
  <span className={`rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${MODE_LOOK[mode]}`}>
    {modeLabel(mode)}
  </span>
);

export const Standin = ({ children = 'Stand-in' }: { children?: ReactNode }) => (
  <span className="rounded-md bg-[#fdf0cf] px-1.5 py-0.5 text-[11px] font-semibold text-[#7a5200]">
    {children}
  </span>
);

const CHIP: Partial<Record<EntityType, string>> = {
  PERSON: 'bg-[#dfe6fb] text-[#24409f]',
  ORG: 'bg-[#fbe9cf] text-[#7d4a05]',
  DATE: 'bg-[#dcf1e2] text-[#1c6334]',
  EMAIL: 'bg-[#fbe0e1] text-[#9b2329]',
  PHONE: 'bg-[#fbe0e1] text-[#9b2329]',
  API_KEY: 'bg-[#ebe3fb] text-[#5a2ea6]',
  SECRET: 'bg-[#ebe3fb] text-[#5a2ea6]',
};
export const chipLook = (type: EntityType) => CHIP[type] ?? 'bg-[#e3eef2] text-[#1f5566]';

const PLACEHOLDER = /\b([A-Z]+(?:_[A-Z]+)?)_\d+\b/g;

/** Text with its placeholders drawn as coloured chips. */
export function Chips({
  text,
  onPick,
  titles,
}: {
  text: string;
  onPick?: (placeholder: string) => void;
  titles?: Map<string, string>;
}) {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(PLACEHOLDER)) {
    if (titles && !titles.has(m[0])) continue;
    out.push(text.slice(at, m.index));
    const look = `rounded-md px-1.5 py-px font-mono text-[12px] font-semibold ${chipLook(m[1] as EntityType)}`;
    out.push(
      onPick ? (
        <button
          key={m.index}
          type="button"
          title={`${titles?.get(m[0]) ?? ''} · click to unmask`}
          onClick={() => onPick(m[0])}
          className={`${look} hover:ring-2 hover:ring-brand/40`}
        >
          {m[0]}
        </button>
      ) : (
        <span key={m.index} className={look}>
          {m[0]}
        </span>
      ),
    );
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return <>{out}</>;
}

/**
 * An answer as plain text. Markdown links and images are never turned into real ones, so
 * nothing in an answer can be fetched or clicked.
 */
export function Answer({ segments }: { segments: RestoreSegment[] }) {
  return (
    <div className="leading-relaxed break-words whitespace-pre-wrap">
      {segments.map((s, i) => {
        if (s.placeholder) {
          return (
            <span
              key={i}
              title={`Restored on this computer. The cloud model saw only ${s.placeholder}.`}
              className="border-b-2 border-dotted border-brand"
            >
              {s.text}
            </span>
          );
        }
        if (s.unrestored) {
          const why =
            s.unrestored === 'url'
              ? 'Blocked: a real value is never put into a link.'
              : 'This placeholder could not be restored.';
          return (
            <span
              key={i}
              title={why}
              className="rounded bg-[#fbe0e1] px-1 font-mono text-[12px] font-semibold text-[#9b2329]"
            >
              {s.text}
              {s.unrestored === 'url' && ' ⛔'}
            </span>
          );
        }
        return <span key={i}>{s.text}</span>;
      })}
    </div>
  );
}

export const Notice = ({
  kind = 'info',
  children,
}: {
  kind?: 'info' | 'warn' | 'error';
  children: ReactNode;
}) => (
  <div
    role={kind === 'error' ? 'alert' : 'status'}
    className={`rounded-lg border px-3 py-2 ${
      {
        info: 'border-[#c9d4f7] bg-brand-soft text-[#24409f]',
        warn: 'border-[#f0d79a] bg-[#fdf6e3] text-[#6b4800]',
        error: 'border-[#f0b9bc] bg-[#fdeced] text-[#8a1f25]',
      }[kind]
    }`}
  >
    {children}
  </div>
);

export const Page = ({
  title,
  lead,
  actions,
  children,
}: {
  title: string;
  lead: string;
  actions?: ReactNode;
  children: ReactNode;
}) => (
  <div className="mx-auto max-w-5xl p-8">
    <div className="mb-6 flex items-start justify-between gap-6">
      <div>
        <h1 className="text-xl font-bold">{title}</h1>
        <p className="mt-1 text-muted">{lead}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    </div>
    {children}
  </div>
);

export const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="rounded border border-line bg-panel px-1.5 py-px font-mono text-[11px] text-ink">
    {children}
  </kbd>
);
export const Th = ({ children }: { children: ReactNode }) => (
  <th
    scope="col"
    className="border-b border-line px-2 py-2 text-left text-xs font-semibold tracking-wide text-muted uppercase"
  >
    {children}
  </th>
);
export const Td = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <td className={`border-b border-line px-2 py-2.5 align-top ${className}`}>{children}</td>
);
export const size = (bytes: number) => (bytes < 1000 ? `${bytes} B` : `${(bytes / 1000).toFixed(1)} KB`);
