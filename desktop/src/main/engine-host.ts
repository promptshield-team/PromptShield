/** Runs the engine in its own process (Electron utilityProcess). */
import {
  type CloudProvider,
  createApp,
  Engine,
  installNetworkGuard,
  serveLocal,
  type Tag,
} from '@promptshield/engine';

export interface HostInit {
  type: 'init';
  dataDir: string;
  modelsDir: string;
  vaultKey: string;
  apiKeys: Partial<Record<CloudProvider, string>>;
  token: string;
}
export type HostCall = { id: number } & (
  | { type: 'api'; method: string; path: string; body?: unknown }
  | { type: 'addFolder'; path: string; tag: Tag }
  | { type: 'setKey'; provider: CloudProvider; key?: string }
);
export interface HostReply {
  id: number;
  status: number;
  body: string;
}

installNetworkGuard();
let ready: Promise<{ engine: Engine; app: ReturnType<typeof createApp> }> | undefined;

async function open(init: HostInit) {
  const engine = await Engine.open({
    dataDir: init.dataDir,
    modelsDir: init.modelsDir,
    vaultKey: Buffer.from(init.vaultKey, 'base64'),
    apiKeys: init.apiKeys,
  });
  const app = createApp(engine);
  await serveLocal(app, init.token);
  return { engine, app };
}

async function handle(call: HostCall): Promise<HostReply> {
  if (!ready) throw new Error('The engine is not started');
  const { engine, app } = await ready;
  if (call.type === 'addFolder') {
    await engine.workspace.addFolder(call.path, call.tag);
    return { id: call.id, status: 200, body: JSON.stringify(engine.workspace.folders()) };
  }
  if (call.type === 'setKey') {
    engine.setKey(call.provider, call.key);
    return { id: call.id, status: 200, body: '{}' };
  }
  const res = await app.request(call.path, {
    method: call.method,
    ...(call.body === undefined
      ? {}
      : { body: JSON.stringify(call.body), headers: { 'content-type': 'application/json' } }),
  });
  return { id: call.id, status: res.status, body: await res.text() };
}

process.parentPort.on('message', ({ data }: { data: HostInit | HostCall }) => {
  if (data.type === 'init') {
    ready = open(data);
    ready.then(
      () => process.parentPort.postMessage({ type: 'ready' }),
      (e: unknown) => process.parentPort.postMessage({ type: 'failed', error: String(e) }),
    );
    return;
  }
  handle(data).then(
    (reply) => process.parentPort.postMessage(reply),
    (e: unknown) =>
      process.parentPort.postMessage({
        id: data.id,
        status: 500,
        body: JSON.stringify({ error: String(e) }),
      }),
  );
});
