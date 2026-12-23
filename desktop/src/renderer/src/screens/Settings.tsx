import type { CloudProvider, Mode, Provider, Settings } from '@promptshield/engine';
import { type ReactNode, useState } from 'react';
import { api, type Status, unwrap, useLoad } from '../api';
import { Button, MODES, Notice, Page, PROVIDER_NAMES, Standin } from '../ui';

const CLOUD: CloudProvider[] = ['anthropic', 'openai', 'google'];
const field = 'rounded-lg border border-line bg-white px-3 py-1.5';

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mb-5 space-y-3 rounded-xl border border-line p-5">
    <h2 className="font-semibold">{title}</h2>
    {children}
  </section>
);

export function SettingsPage({ status, onChange }: { status: Status | undefined; onChange: () => void }) {
  const { data, setData, error } = useLoad(api.settings);
  const [failed, setFailed] = useState<string>();
  const [keys, setKeys] = useState<Partial<Record<CloudProvider, string>>>({});
  const [term, setTerm] = useState('');
  if (!data)
    return (
      <Page title="Settings" lead={error ?? 'Loading…'}>
        {null}
      </Page>
    );

  const save = (patch: Partial<Settings>) =>
    api.saveSettings(patch).then(
      (s) => {
        setData(s);
        setFailed(undefined);
        onChange();
      },
      (e: Error) => setFailed(e.message),
    );
  const saveKey = async (provider: CloudProvider, key: string) => {
    try {
      unwrap(await window.promptshield.setKey(provider, key));
      setKeys({ ...keys, [provider]: '' });
      onChange();
    } catch (e) {
      setFailed((e as Error).message);
    }
  };
  const local = [...new Set(['auto', 'mock', ...(status?.ollama.models ?? []), data.localModel])];

  return (
    <Page title="Settings" lead="Everything here is stored on this computer only.">
      {failed && <Notice kind="error">{failed}</Notice>}
      <Section title="Asking">
        <label className="flex items-center gap-3">
          <span className="w-40">Default mode</span>
          <select
            className={field}
            value={data.defaultMode}
            onChange={(e) => void save({ defaultMode: e.target.value as Mode })}
          >
            {MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={data.autoSend}
            onChange={(e) => void save({ autoSend: e.target.checked })}
          />
          Send without the review screen. A receipt is still written.
        </label>
      </Section>

      <Section title="Cloud model">
        <label className="flex items-center gap-3">
          <span className="w-40">Send to</span>
          <select
            className={field}
            value={data.provider}
            onChange={(e) => void save({ provider: e.target.value as Provider })}
          >
            {(['simulated', 'standin', ...CLOUD] as Provider[]).map((p) => (
              <option key={p} value={p}>
                {PROVIDER_NAMES[p]}
                {p === 'simulated' ? ': prewritten answers, offline' : ''}
                {p === 'standin' ? ': real answers on this computer, from the protected text only' : ''}
              </option>
            ))}
          </select>
        </label>
        {CLOUD.map((p) => (
          <form
            key={p}
            className="flex items-center gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void saveKey(p, keys[p] ?? '');
            }}
          >
            <span className="w-40">{PROVIDER_NAMES[p]}</span>
            <input
              className={`${field} w-48`}
              aria-label={`${PROVIDER_NAMES[p]} model`}
              defaultValue={data.models[p]}
              onBlur={(e) =>
                e.target.value.trim() &&
                e.target.value !== data.models[p] &&
                void save({ models: { ...data.models, [p]: e.target.value.trim() } })
              }
            />
            <input
              className={`${field} min-w-0 flex-1`}
              type="password"
              autoComplete="off"
              aria-label={`${PROVIDER_NAMES[p]} API key`}
              placeholder={status?.keys.includes(p) ? 'Key saved in the system keychain' : 'API key'}
              value={keys[p] ?? ''}
              onChange={(e) => setKeys({ ...keys, [p]: e.target.value })}
            />
            <Button type="submit" disabled={!keys[p]}>
              Save key
            </Button>
            {status?.keys.includes(p) && (
              <Button kind="quiet" onClick={() => void saveKey(p, '')}>
                Remove
              </Button>
            )}
          </form>
        ))}
      </Section>

      <Section title="On this computer">
        <label className="flex items-center gap-3">
          <span className="w-40">Local model</span>
          <select
            className={field}
            value={data.localModel}
            onChange={(e) => void save({ localModel: e.target.value })}
          >
            {local.map((m) => (
              <option key={m} value={m}>
                {m === 'auto'
                  ? 'Automatic (Gemma 4 if installed)'
                  : m === 'mock'
                    ? 'Mock (word lists, no model)'
                    : m}
              </option>
            ))}
          </select>
          {status?.localModel.isMock && <Standin>Mock in use</Standin>}
        </label>
        <p className="text-muted">
          Ollama:{' '}
          {status?.ollama.running
            ? `running, ${status.ollama.models.length} models installed`
            : 'not running'}
          . Detection: {status?.detector.name}. Search: {status?.search}.
        </p>
      </Section>

      <Section title="Words that are always protected">
        <div className="flex flex-wrap gap-2">
          {data.customTerms.map((t) => (
            <span key={t} className="rounded-md bg-[#e3eef2] px-2 py-1 text-[#1f5566]">
              {t}
              <button
                type="button"
                aria-label={`Remove ${t}`}
                className="ml-2"
                onClick={() => void save({ customTerms: data.customTerms.filter((x) => x !== t) })}
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (term.trim()) void save({ customTerms: [...new Set([...data.customTerms, term.trim()])] });
            setTerm('');
          }}
        >
          <input
            className={field}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            aria-label="New protected word"
            placeholder="For example a project codename"
          />
          <Button type="submit" disabled={!term.trim()}>
            Add
          </Button>
        </form>
      </Section>
    </Page>
  );
}
