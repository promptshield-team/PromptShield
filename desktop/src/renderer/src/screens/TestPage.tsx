import type { TestResult } from '@promptshield/engine';
import { useState } from 'react';
import { api } from '../api';
import { Button, Chips, Notice, Page } from '../ui';
import { Guesses } from './Review';

const SAMPLE = `Dr. Elif Kaya, a 34-year-old cardiologist at Ankara Kalp Merkezi, asked for 3 weeks of medical leave from 5 January 2027 after her MRI results.
Contact: elif.kaya@akm-hospital.com.tr, +90 532 000 00 00
Salary account: TR33 0006 1005 1978 6457 8413 26, ID 10000000146
DB_PASSWORD=Synth3tic!pw on 10.0.12.7`;

export function TestPage() {
  const [text, setText] = useState(SAMPLE);
  const [result, setResult] = useState<TestResult>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      setResult(await api.test(text));
      setError(undefined);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <Page
      title="Test page"
      lead="Paste a text to see what would be protected and what could be guessed. Nothing is sent or stored."
    >
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Text to test"
        rows={6}
        className="w-full rounded-xl border border-line p-3 leading-6"
      />
      <Button kind="primary" className="my-3" disabled={busy || !text.trim()} onClick={() => void run()}>
        {busy ? 'Checking…' : 'Check this text'}
      </Button>
      {error && <Notice kind="error">{error}</Notice>}
      {result && (
        <div className="grid grid-cols-[1fr_20rem] gap-6">
          <section>
            <h2 className="mb-2 font-semibold">
              {result.spans.length} values found in {result.detectMs} ms
            </h2>
            <div className="rounded-xl border border-line bg-panel p-4 leading-7 break-words whitespace-pre-wrap">
              <Chips text={result.outgoing} />
            </div>
          </section>
          <section>
            <h2 className="mb-2 font-semibold">What could still be guessed</h2>
            {result.inferences.length ? (
              <Guesses inferences={result.inferences} />
            ) : (
              <p className="text-muted">No personal attribute was found.</p>
            )}
          </section>
        </div>
      )}
    </Page>
  );
}
