import type {
  ChainStatus,
  Chunk,
  CloudProvider,
  ConversationSummary,
  FolderInfo,
  Mode,
  Receipt,
  RequestView,
  RestoreSegment,
  Settings,
  SourceView,
  Tag,
  TestResult,
} from '@promptshield/engine';
import { useCallback, useEffect, useState } from 'react';
import type { Bridge, Reply } from '../../preload';

declare global {
  interface Window {
    promptshield: Bridge;
  }
}

export interface Status {
  ollama: { running: boolean; models: string[] };
  localModel: { name: string; isMock: boolean };
  detector: { name: string; isModel: boolean };
  search: string;
  keys: CloudProvider[];
}
export interface HistoryMessage {
  role: string;
  segments: RestoreSegment[];
  meta: {
    mode?: Mode;
    provider?: string;
    model?: string;
    receipt?: number;
    sources?: SourceView[];
    removed?: number;
    forced?: string;
  };
}

const bridge = window.promptshield;

export function unwrap<T>(reply: Reply): T {
  const value = JSON.parse(reply.body) as T & { error?: string };
  if (!reply.ok) throw new Error(value.error ?? 'Something went wrong');
  return value;
}
const call = async <T>(method: string, path: string, body?: unknown) =>
  unwrap<T>(await bridge.api(method, path, body));

export const api = {
  status: () => call<Status>('GET', '/v1/status'),
  retrieve: (query: string) => call<{ chunks: Chunk[] }>('POST', '/v1/retrieve', { query }),
  ask: (question: string, mode: Mode, useFiles: boolean, conversationId?: string) =>
    call<RequestView>('POST', '/v1/requests', { question, mode, useFiles, conversationId }),
  request: (id: string) => call<RequestView>('GET', `/v1/requests/${id}`),
  edit: (id: string, action: Record<string, string>) =>
    call<RequestView>('POST', `/v1/requests/${id}/edit`, action),
  send: (id: string) => call<RequestView>('POST', `/v1/requests/${id}/send`),
  answerLocally: (id: string) => call<RequestView>('POST', `/v1/requests/${id}/local`),
  cancel: (id: string) => call<RequestView>('POST', `/v1/requests/${id}/cancel`),
  conversations: () => call<ConversationSummary[]>('GET', '/v1/conversations'),
  conversation: (id: string) => call<HistoryMessage[]>('GET', `/v1/conversations/${id}`),
  deleteConversation: (id: string) => call('DELETE', `/v1/conversations/${id}`),
  folders: () => call<FolderInfo[]>('GET', '/v1/folders'),
  setTag: (path: string, tag: Tag) => call<FolderInfo[]>('PUT', '/v1/folders/tag', { path, tag }),
  reindex: (path: string) => call<FolderInfo[]>('POST', '/v1/folders/reindex', { path }),
  removeFolder: (path: string) => call<FolderInfo[]>('DELETE', '/v1/folders', { path }),
  receipts: () => call<{ chain: ChainStatus; receipts: Receipt[] }>('GET', '/v1/receipts'),
  test: (text: string) => call<TestResult>('POST', '/v1/test', { text }),
  settings: () => call<Settings>('GET', '/v1/settings'),
  saveSettings: (patch: Partial<Settings>) => call<Settings>('PATCH', '/v1/settings', patch),
};

/** Loads a value, and again every `every` milliseconds when given. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[] = [], every?: number) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const reload = useCallback(
    () =>
      load().then(
        (v) => {
          setData(v);
          setError(undefined);
        },
        (e: Error) => setError(e.message),
      ),
    deps,
  );
  useEffect(() => {
    void reload();
    if (!every) return;
    const timer = setInterval(() => void reload(), every);
    return () => clearInterval(timer);
  }, [reload, every]);
  return { data, setData, error, reload };
}

const FINAL = ['Logged', 'FailedClosed', 'Cancelled'];

/** Follows a request until it is finished. */
export function useRequest(id: string | undefined) {
  const [view, setView] = useState<RequestView>();
  const [error, setError] = useState<string>();
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!id) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const next = await api.request(id);
        if (!live) return;
        setView(next);
        setError(undefined);
        const waiting = next.state === 'AwaitingReview' && next.preview !== 'running';
        if (!FINAL.includes(next.state) && !waiting) timer = setTimeout(() => void tick(), 80);
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    };
    void tick();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [id, round]);
  const act = async (action: () => Promise<RequestView>) => {
    try {
      setView(await action());
      setRound((n) => n + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return { view: view?.id === id ? view : undefined, error, act };
}
