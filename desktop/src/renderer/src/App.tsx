import { useEffect, useState } from 'react';
import { api, useLoad } from './api';
import { Conversations } from './screens/Conversations';
import { Folders } from './screens/Folders';
import { Receipts } from './screens/Receipts';
import { SettingsPage } from './screens/Settings';
import { TestPage } from './screens/TestPage';
import { Notice, PROVIDER_NAMES, Shield, Standin } from './ui';

const SCREENS = ['Conversations', 'Folders and tags', 'Receipts', 'Test page', 'Settings'] as const;
export type Screen = (typeof SCREENS)[number];

export function App() {
  const [screen, setScreen] = useState<Screen>('Conversations');
  const [requestId, setRequestId] = useState<string>();
  const [receipt, setReceipt] = useState<number>();
  const status = useLoad(api.status, [screen], 5000);
  const settings = useLoad(api.settings, [screen]);

  useEffect(
    () =>
      window.promptshield.onRequest((id) => {
        setRequestId(id);
        setScreen('Conversations');
      }),
    [],
  );

  const s = status.data;
  return (
    <div className="flex h-full bg-white">
      <nav aria-label="Main" className="flex w-60 shrink-0 flex-col border-r border-line bg-panel p-3">
        <div className="flex items-center gap-2 px-2 pt-2 pb-5 text-base font-bold">
          <Shield /> PromptShield
        </div>
        {SCREENS.map((name) => (
          <button
            key={name}
            type="button"
            aria-current={screen === name ? 'page' : undefined}
            onClick={() => {
              setReceipt(undefined);
              setScreen(name);
            }}
            className={`mb-0.5 rounded-lg px-3 py-2 text-left font-medium ${screen === name ? 'bg-brand-soft font-semibold text-[#24409f]' : 'hover:bg-[#eceff5]'}`}
          >
            {name}
          </button>
        ))}
        <dl className="mt-auto space-y-2.5 border-t border-line px-2 pt-3 text-xs text-muted">
          {s ? (
            <>
              <Row
                name="Local model"
                value={s.localModel.name}
                badge={s.localModel.isMock ? 'Mock' : undefined}
              />
              <Row
                name="Detection, layer 2"
                value={s.detector.name}
                badge={s.detector.isModel ? undefined : 'Stand-in'}
              />
              <Row
                name="Cloud model"
                value={settings.data ? (PROVIDER_NAMES[settings.data.provider] ?? '') : ''}
                badge={
                  settings.data && ['simulated', 'standin'].includes(settings.data.provider)
                    ? 'Offline'
                    : undefined
                }
              />
            </>
          ) : (
            <div>{status.error ?? 'Starting the engine…'}</div>
          )}
        </dl>
      </nav>
      <main className="min-w-0 flex-1 overflow-auto">
        {status.error && (
          <div className="p-4">
            <Notice kind="error">{status.error}</Notice>
          </div>
        )}
        {screen === 'Conversations' && (
          <Conversations
            requestId={requestId}
            setRequestId={setRequestId}
            openReceipt={(n) => {
              setReceipt(n);
              setScreen('Receipts');
            }}
            openFolders={() => setScreen('Folders and tags')}
          />
        )}
        {screen === 'Folders and tags' && <Folders />}
        {screen === 'Receipts' && <Receipts selected={receipt} />}
        {screen === 'Test page' && <TestPage />}
        {screen === 'Settings' && (
          <SettingsPage status={s} onChange={() => void Promise.all([status.reload(), settings.reload()])} />
        )}
      </main>
    </div>
  );
}

const Row = ({ name, value, badge }: { name: string; value: string; badge?: string | undefined }) => (
  <div>
    <dt>{name}</dt>
    <dd className="mt-0.5 font-medium text-ink">
      {value} {badge && <Standin>{badge}</Standin>}
    </dd>
  </div>
);
