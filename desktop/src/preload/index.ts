import { contextBridge, ipcRenderer } from 'electron';

export interface Reply {
  ok: boolean;
  body: string;
}

const on = (channel: string, listener: (value: string) => void) => {
  const handler = (_e: unknown, value: string) => listener(value);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.off(channel, handler);
  };
};

const bridge = {
  api: (method: string, path: string, body?: unknown): Promise<Reply> =>
    ipcRenderer.invoke('api', method, path, body) as Promise<Reply>,
  addFolder: (): Promise<Reply> => ipcRenderer.invoke('folder:add') as Promise<Reply>,
  addDemoFolders: (): Promise<Reply> => ipcRenderer.invoke('folder:demo') as Promise<Reply>,
  setKey: (provider: string, key: string): Promise<Reply> =>
    ipcRenderer.invoke('key:set', provider, key) as Promise<Reply>,
  exportReceipts: (format: 'json' | 'csv'): Promise<Reply> =>
    ipcRenderer.invoke('receipts:export', format) as Promise<Reply>,
  info: () =>
    ipcRenderer.invoke('app:info') as Promise<{ shortcut: string; demoData: boolean; engineError?: string }>,
  hideBar: () => ipcRenderer.send('bar:hide'),
  showRequest: (id: string) => ipcRenderer.send('request:show', id),
  onRequest: (listener: (id: string) => void) => on('request:open', listener),
  onBarShown: (listener: () => void) => on('bar:shown', listener),
};

export type Bridge = typeof bridge;
contextBridge.exposeInMainWorld('promptshield', bridge);
