import { timingSafeEqual } from 'node:crypto';
import { serve } from '@hono/node-server';
import { type Context, Hono } from 'hono';
import { CONTRACT_VERSION, type Mode, type Tag } from './contracts';
import { detect } from './detect';
import type { Engine } from './engine';

const MODES: Mode[] = ['local', 'masked', 'minimized'];
const TAGS: Tag[] = ['public', 'internal', 'private'];

class BadRequest extends Error {}

function oneOf<T extends string>(value: unknown, allowed: T[]): T {
  if (!allowed.includes(value as T)) throw new BadRequest(`Expected one of: ${allowed.join(', ')}`);
  return value as T;
}
function text(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 200_000)
    throw new BadRequest('Expected a text');
  return value;
}
const body = async (c: Context) => (await c.req.json().catch(() => ({}))) as Record<string, unknown>;

/** The engine API. The desktop app calls it in process; the same routes are served on 127.0.0.1. */
export function createApp(engine: Engine): Hono {
  const app = new Hono();
  const { pipeline, workspace, receipts, settings } = engine;

  app.onError((e, c) => c.json({ error: e.message }, e instanceof BadRequest ? 400 : 500));

  app.get('/v1/health', (c) => c.json({ ok: true, contracts: CONTRACT_VERSION }));
  app.get('/v1/status', async (c) => c.json(await engine.status()));

  // Contract endpoints. `send` is missing on purpose: only a reviewed request can be sent.
  app.post('/v1/retrieve', async (c) =>
    c.json(await workspace.retrieve({ query: text((await body(c)).query) })),
  );
  app.post('/v1/detect', async (c) => {
    const req = { text: text((await body(c)).text), customTerms: settings.get().customTerms };
    return c.json(await detect(req, engine.layer2));
  });
  app.post('/v1/test', async (c) => c.json(await engine.test(text((await body(c)).text))));

  app.post('/v1/requests', async (c) => {
    const b = await body(c);
    const conversation = typeof b.conversationId === 'string' ? b.conversationId : undefined;
    const useFiles = b.useFiles !== false;
    return c.json(pipeline.start(text(b.question), oneOf(b.mode, MODES), conversation, useFiles));
  });
  app.get('/v1/requests/:id', (c) => c.json(pipeline.get(c.req.param('id'))));
  app.post('/v1/requests/:id/edit', async (c) => {
    const b = await body(c);
    const pick = (k: string) => (typeof b[k] === 'string' ? { [k]: b[k] } : {});
    const action = {
      ...pick('unmask'),
      ...pick('mask'),
      ...pick('protect'),
      ...pick('keepClue'),
      ...pick('removeClue'),
    };
    return c.json(await pipeline.edit(c.req.param('id'), action));
  });
  app.post('/v1/requests/:id/send', (c) => {
    const id = c.req.param('id');
    void pipeline.send(id).catch(() => undefined);
    return c.json(pipeline.get(id));
  });
  app.post('/v1/requests/:id/local', (c) => c.json(pipeline.switchToLocal(c.req.param('id'))));
  app.post('/v1/requests/:id/cancel', (c) => c.json(pipeline.cancel(c.req.param('id'))));

  app.get('/v1/conversations', (c) => c.json(engine.conversations()));
  app.get('/v1/conversations/:id', (c) => c.json(engine.conversation(c.req.param('id'))));
  app.delete('/v1/conversations/:id', (c) => {
    engine.deleteConversation(c.req.param('id'));
    return c.json({ ok: true });
  });

  app.get('/v1/folders', (c) => c.json(workspace.folders()));
  app.put('/v1/folders/tag', async (c) => {
    const b = await body(c);
    workspace.setTag(text(b.path), oneOf(b.tag, TAGS));
    return c.json(workspace.folders());
  });
  app.post('/v1/folders/reindex', async (c) => {
    const path = text((await body(c)).path);
    if (!workspace.folders().some((f) => f.path === path)) throw new BadRequest('Not an authorized folder');
    await workspace.index(path);
    return c.json(workspace.folders());
  });
  app.delete('/v1/folders', async (c) => {
    await workspace.removeFolder(text((await body(c)).path));
    return c.json(workspace.folders());
  });

  app.get('/v1/receipts', (c) => c.json({ chain: receipts.verify(), receipts: receipts.list() }));
  app.get('/v1/receipts/export', (c) =>
    c.text(receipts.export(oneOf(c.req.query('format'), ['json', 'csv']))),
  );

  app.get('/v1/settings', (c) => c.json(settings.get()));
  app.patch('/v1/settings', async (c) => c.json(settings.update(await body(c))));
  return app;
}

/**
 * Serves the API on 127.0.0.1. Any web page can try to call a local port, so every call needs the
 * token made at launch, and the Host header must be ours (stops DNS rebinding).
 */
export function serveLocal(app: Hono, token: string, port = 0): Promise<{ port: number; close(): void }> {
  const guarded = new Hono();
  const expected = Buffer.from(`Bearer ${token}`);
  guarded.use('*', async (c, next) => {
    const given = Buffer.from(c.req.header('authorization') ?? '');
    const host = (c.req.header('host') ?? '').split(':')[0];
    if (
      host !== '127.0.0.1' ||
      c.req.header('origin') ||
      given.length !== expected.length ||
      !timingSafeEqual(given, expected)
    ) {
      return c.json({ error: 'Not allowed' }, 403);
    }
    return next();
  });
  guarded.route('/', app);
  return new Promise((resolve) => {
    const server = serve({ fetch: guarded.fetch, hostname: '127.0.0.1', port }, (info) =>
      resolve({ port: info.port, close: () => server.close() }),
    );
  });
}
