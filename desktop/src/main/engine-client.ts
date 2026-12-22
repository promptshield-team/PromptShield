import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { app, type UtilityProcess, utilityProcess } from 'electron';
import type { HostCall, HostInit, HostReply } from './engine-host';
import { loadSecrets } from './secrets';

type Call = HostCall extends infer C ? (C extends HostCall ? Omit<C, 'id'> : never) : never;

/** Starts the engine process and passes calls to it over a message port, not over the network. */
export class EngineClient {
  private child?: UtilityProcess;
  private nextId = 1;
  private readonly waiting = new Map<number, (r: HostReply) => void>();
  error?: string;

  async start(modelsDir: string): Promise<void> {
    const secrets = await loadSecrets();
    const child = utilityProcess.fork(join(import.meta.dirname, 'engine-host.js'), [], {
      serviceName: 'PromptShield Engine',
      stdio: 'inherit',
    });
    this.child = child;
    child.on('message', (m: HostReply | { type: 'ready' } | { type: 'failed'; error: string }) => {
      if ('type' in m) {
        if (m.type === 'failed') this.error = m.error;
        return;
      }
      this.waiting.get(m.id)?.(m);
      this.waiting.delete(m.id);
    });
    child.on('exit', () => {
      delete this.child;
      this.error = 'The engine stopped. Nothing can be sent until PromptShield is restarted.';
      for (const [id, done] of this.waiting)
        done({ id, status: 500, body: JSON.stringify({ error: this.error }) });
      this.waiting.clear();
    });
    const init: HostInit = {
      type: 'init',
      dataDir: join(app.getPath('userData'), 'engine'),
      modelsDir,
      vaultKey: secrets.vaultKey,
      apiKeys: secrets.apiKeys,
      token: randomBytes(32).toString('hex'),
    };
    child.postMessage(init);
  }

  call(call: Call): Promise<HostReply> {
    const id = this.nextId++;
    if (!this.child)
      return Promise.resolve({
        id,
        status: 500,
        body: JSON.stringify({ error: this.error ?? 'The engine is not running' }),
      });
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.child!.postMessage({ ...call, id });
    });
  }

  stop(): void {
    this.child?.kill();
  }
}
