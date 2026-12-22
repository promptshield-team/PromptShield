import type { FolderInfo, Tag } from '@promptshield/engine';
import { useState } from 'react';
import type { Reply } from '../../../preload';
import { api, unwrap, useLoad } from '../api';
import { Button, Notice, Page, Td, Th } from '../ui';

const TAG_LOOK: Record<Tag, string> = {
  public: 'bg-[#e1f3e6] text-[#1c6334]',
  internal: 'bg-[#e9ecf2] text-[#465068]',
  private: 'bg-[#fbe0e1] text-[#9b2329]',
};

export function Folders() {
  const folders = useLoad(api.folders, [], 1500);
  const info = useLoad(window.promptshield.info);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<FolderInfo[] | null>) => {
    setBusy(true);
    try {
      const next = await action();
      if (next) folders.setData(next);
      setError(undefined);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const viaDialog = (open: () => Promise<Reply>) =>
    run(async () => unwrap<FolderInfo[] | null>(await open()));

  return (
    <Page
      title="Folders and tags"
      lead="PromptShield reads only these folders. Private content never leaves this computer."
      actions={
        <>
          {info.data?.demoData && !folders.data?.some((f) => f.path.includes('/testdata/')) && (
            <Button disabled={busy} onClick={() => void viaDialog(window.promptshield.addDemoFolders)}>
              Load demo folders
            </Button>
          )}
          <Button
            kind="primary"
            disabled={busy}
            onClick={() => void viaDialog(window.promptshield.addFolder)}
          >
            + Add folder
          </Button>
        </>
      }
    >
      {error && <Notice kind="error">{error}</Notice>}
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <Th>Folder</Th>
            <Th>Tag</Th>
            <Th>Files</Th>
            <Th>Status</Th>
            <Th>Ignored paths</Th>
            <Th>
              <span className="sr-only">Actions</span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {folders.data?.map((f) => (
            <tr key={f.path}>
              <Td className="font-mono text-xs">
                <span title={f.path}>…/{f.path.split('/').slice(-3).join('/')}</span>
              </Td>
              <Td>
                <select
                  aria-label={`Tag of ${f.path}`}
                  value={f.tag}
                  onChange={(e) => void run(() => api.setTag(f.path, e.target.value as Tag))}
                  className={`rounded-full px-2 py-0.5 text-xs font-semibold ${TAG_LOOK[f.tag]}`}
                >
                  <option value="public">Public</option>
                  <option value="internal">Internal</option>
                  <option value="private">Private</option>
                </select>
              </Td>
              <Td>{f.files}</Td>
              <Td
                className={
                  f.status === 'error'
                    ? 'text-[#9b2329]'
                    : f.status === 'ready'
                      ? 'text-[#1c6334]'
                      : 'text-[#7a5200]'
                }
              >
                {f.status === 'ready'
                  ? `Indexed ${new Date(f.indexedAt!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                  : (f.error ?? 'Indexing…')}
              </Td>
              <Td className="font-mono text-xs text-muted">{f.ignored.join(', ') || 'none'}</Td>
              <Td className="text-right whitespace-nowrap">
                <button
                  type="button"
                  className="text-xs font-semibold text-brand"
                  onClick={() => void run(() => api.reindex(f.path))}
                >
                  Re-index
                </button>
                <button
                  type="button"
                  className="ml-3 text-xs font-semibold text-[#9b2329]"
                  onClick={() => void run(() => api.removeFolder(f.path))}
                >
                  Remove
                </button>
              </Td>
            </tr>
          ))}
        </tbody>
      </table>
      {folders.data?.length === 0 && (
        <p className="py-10 text-center text-muted">
          No folder yet. PromptShield cannot read anything until you add one.
        </p>
      )}
      <p className="mt-4 text-xs text-muted">
        New folders are tagged Internal. A <code>.promptshieldignore</code> file inside a folder can exclude
        more paths. Changed files are indexed again automatically.
      </p>
    </Page>
  );
}
