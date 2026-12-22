import type { Chunk, Mode } from '@promptshield/engine';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { FilesSwitch, Kbd, ModePicker, MODES, PROVIDER_NAMES, Shield, TagBadge } from '../ui';

export function CommandBar() {
  const [question, setQuestion] = useState('');
  const [mode, setMode] = useState<Mode>('minimized');
  const [useFiles, setUseFiles] = useState(true);
  const [provider, setProvider] = useState('');
  const [chunks, setChunks] = useState<Chunk[]>();
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const shown = () => {
      input.current?.focus();
      input.current?.select();
      void api.settings().then((s) => {
        setMode(s.defaultMode);
        setProvider(PROVIDER_NAMES[s.provider] ?? '');
      });
    };
    shown();
    return window.promptshield.onBarShown(shown);
  }, []);

  useEffect(() => {
    if (!useFiles || question.trim().length < 3) return;
    let live = true;
    const timer = setTimeout(() => {
      api.retrieve(question).then(
        (r) => live && setChunks(r.chunks),
        (e: Error) => live && setError(e.message),
      );
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [question, useFiles]);

  const ask = async (chosen: Mode) => {
    if (!question.trim()) return;
    try {
      const { id } = await api.ask(question, chosen, useFiles);
      window.promptshield.showRequest(id);
      setQuestion('');
      setError(undefined);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const found = !useFiles || question.trim().length < 3 ? undefined : chunks;
  return (
    <div className="h-full p-4">
      <div
        className="flex h-full flex-col rounded-2xl border border-line bg-white p-4 shadow-[0_8px_24px_rgba(20,30,60,.22)]"
        onKeyDown={(e) => {
          if (e.key === 'Escape') window.promptshield.hideBar();
          if (e.key === 'Enter') void ask(e.ctrlKey || e.metaKey ? 'local' : mode);
          if (e.key === 'Tab') {
            e.preventDefault();
            const step = e.shiftKey ? MODES.length - 1 : 1;
            setMode(MODES[(MODES.findIndex((m) => m.id === mode) + step) % MODES.length]!.id);
          }
        }}
      >
        <div className="flex items-center gap-3 border-b border-line pb-3">
          <Shield className="h-6 w-6 shrink-0" />
          <input
            ref={input}
            autoFocus
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={
              useFiles ? 'Ask about your files, or anything else' : 'Ask anything. Your files are not used.'
            }
            aria-label="Question"
            className="w-full text-lg outline-none placeholder:text-[#7a8396]"
          />
        </div>
        <div className="flex items-center justify-between py-3">
          <div className="flex items-center gap-5">
            <ModePicker mode={mode} onChange={setMode} />
            <FilesSwitch on={useFiles} onChange={setUseFiles} />
          </div>
          <span className="text-[13px] text-muted">
            {found && `${found.length} ${found.length === 1 ? 'source' : 'sources'} found`}
          </span>
        </div>
        <ul className="min-h-0 flex-1 overflow-hidden">
          {found?.map((c) => (
            <li key={c.id} className="flex items-center gap-2 rounded-md px-1 py-1 text-[13px]">
              <span className="truncate font-mono text-xs">{c.docPath.split('/').slice(-3).join('/')}</span>
              <TagBadge tag={c.tag} />
              <span className="ml-auto truncate pl-4 text-muted">
                {c.heading !== c.docPath.split('/').at(-1) && c.heading}
              </span>
            </li>
          ))}
          {found?.some((c) => c.tag === 'private') && (
            <li className="px-1 pt-1 text-[13px] font-medium text-[#9b2329]">
              A Private file was found: this question will be answered on this computer.
            </li>
          )}
          {error && <li className="px-1 text-[13px] text-[#9b2329]">{error}</li>}
        </ul>
        <div className="flex items-center gap-3 pt-2 text-xs text-muted">
          <span>
            <Kbd>Enter</Kbd> {mode === 'local' ? 'answer locally' : 'review'}
          </span>
          <span>
            <Kbd>Ctrl</Kbd> <Kbd>Enter</Kbd> answer locally
          </span>
          <span>
            <Kbd>Tab</Kbd> change mode
          </span>
          <span>
            <Kbd>Esc</Kbd> close
          </span>
          <span className="ml-auto">Cloud model: {provider}</span>
        </div>
      </div>
    </div>
  );
}
