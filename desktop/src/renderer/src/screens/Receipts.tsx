import type { Receipt } from '@promptshield/engine';
import { Fragment, useState } from 'react';
import { api, useLoad } from '../api';
import { Button, Chips, ModeBadge, Notice, Page, PROVIDER_NAMES, size, Td, Th } from '../ui';

const types = (r: Receipt) =>
  Object.entries(r.protectedTypes)
    .map(([type, n]) => (n > 1 ? `${type} ×${n}` : type))
    .join(', ');

export function Receipts({ selected }: { selected: number | undefined }) {
  const { data, error } = useLoad(api.receipts, []);
  const [open, setOpen] = useState(selected);
  const chain = data?.chain;
  return (
    <Page
      title="Receipts"
      lead="Every question, newest first, with exactly what left this computer."
      actions={
        <>
          {chain && (
            <span
              className={`rounded-lg px-3 py-1.5 text-[13px] font-semibold ${chain.ok ? 'bg-[#dcf1e2] text-[#1c6334]' : 'bg-[#fbe0e1] text-[#9b2329]'}`}
            >
              {chain.ok
                ? `✓ Chain verified · ${chain.entries} entries`
                : `Chain broken at entry ${chain.firstBroken}`}
            </span>
          )}
          <Button onClick={() => void window.promptshield.exportReceipts('json')}>Export JSON</Button>
          <Button onClick={() => void window.promptshield.exportReceipts('csv')}>Export CSV</Button>
        </>
      }
    >
      {error && <Notice kind="error">{error}</Notice>}
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr>
            {['#', 'Time', 'Mode', 'Provider', 'Protected', 'Guesses left', 'Sent', 'Hash'].map((h) => (
              <Th key={h}>{h}</Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data?.receipts.map((r) => (
            <Fragment key={r.seq}>
              <tr className="hover:bg-panel">
                <Td>
                  <button
                    type="button"
                    aria-expanded={open === r.seq}
                    className="font-semibold text-brand"
                    onClick={() => setOpen(open === r.seq ? undefined : r.seq)}
                  >
                    {r.seq}
                  </button>
                </Td>
                <Td className="whitespace-nowrap">
                  {new Date(r.time).toLocaleString([], {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </Td>
                <Td>
                  <ModeBadge mode={r.mode} />
                </Td>
                <Td>{r.provider === 'local' ? r.model : PROVIDER_NAMES[r.provider]}</Td>
                <Td>{types(r) || (r.reason ? 'Kept local by policy' : 'n/a')}</Td>
                <Td>{r.mode === 'local' ? 'n/a' : r.guessesLeft ? r.guessesLeft.length : 'not run'}</Td>
                <Td className="whitespace-nowrap">{size(r.bytes)}</Td>
                <Td className="font-mono text-xs">
                  {r.hash.slice(0, 4)}…{r.hash.slice(-4)}
                </Td>
              </tr>
              {open === r.seq && (
                <tr>
                  <td colSpan={8} className="border-b border-line bg-panel p-4">
                    {r.reason && <p className="mb-2">{r.reason}</p>}
                    {r.guessesLeft && r.guessesLeft.length > 0 && (
                      <p className="mb-2">Could still be guessed: {r.guessesLeft.join('; ')}</p>
                    )}
                    <pre className="font-sans leading-6 break-words whitespace-pre-wrap">
                      {r.outgoing ? <Chips text={r.outgoing} /> : 'Nothing was sent.'}
                    </pre>
                    <p className="mt-3 font-mono text-[11px] break-all text-muted">
                      previous {r.prevHash}
                      <br />
                      this {r.hash}
                    </p>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
      {data?.receipts.length === 0 && (
        <p className="py-10 text-center text-muted">No receipts yet. Ask a question first.</p>
      )}
      <p className="mt-4 text-xs text-muted">
        Receipts store the outgoing text only, never the original values or the placeholder map.
      </p>
    </Page>
  );
}
