import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, type Engine, serveLocal } from '../src';
import type { LocalModel } from '../src/models/local-model';
import { MockLocalModel } from '../src/models/mock';
import { answerText, openDemo, openEngine, tempDir, TESTDATA, until } from './helpers';

const QUESTION = 'Draft a reply to Elif approving her leave, based on our leave policy';
let engine: Engine;
afterEach(() => engine.close());

describe('a request from question to receipt', () => {
  it('Minimized: hides identifiers and clues, restores them in the answer, writes a receipt', async () => {
    engine = await openDemo();
    const { id } = engine.pipeline.start(QUESTION, 'minimized');
    const review = await until(engine, id, ['AwaitingReview']);
    expect(review.sources.map((s) => s.name).sort()).toEqual([
      '2026-12-elif-kaya.txt',
      'approval-letter.md',
      'leave-policy.md',
    ]);
    for (const secret of ['Elif', 'Kaya', 'cardiologist', '34', 'MRI', 'January', '@'])
      expect(review.outgoing).not.toContain(secret);
    expect(engine.receipts.list()).toHaveLength(0);

    await engine.pipeline.send(id);
    const done = engine.pipeline.get(id);
    expect(done.state).toBe('Logged');
    expect(answerText(done)).toContain('Dear Dr. Elif Kaya,');
    expect(answerText(done)).toContain('starting on 5 January 2027');
    const [receipt] = engine.receipts.list();
    expect(receipt).toMatchObject({ seq: 1, mode: 'minimized', guessesLeft: ['Sex: female'] });
    expect(JSON.stringify(receipt)).not.toMatch(/Elif|Kaya|cardiologist/);
  });

  it('examines the question too, not only the files', async () => {
    engine = await openDemo();
    const question =
      'Draft a reply to Elif, the 34-year-old cardiologist, approving her leave, based on our leave policy';
    const { id } = engine.pipeline.start(question, 'minimized');
    const view = await until(engine, id, ['AwaitingReview']);
    expect(view.outgoing).not.toMatch(/34|cardiologist/);
  });

  it('Masked: keeps the clues and lists them', async () => {
    engine = await openDemo();
    const { id } = engine.pipeline.start(QUESTION, 'masked');
    await until(engine, id, ['AwaitingReview']);
    await new Promise((r) => setTimeout(r, 20));
    const view = engine.pipeline.get(id);
    expect(view.outgoing).toContain('34-year-old cardiologist');
    expect(view.preview).toBe('done');
    expect(view.inferences.map((i) => i.attribute)).toEqual(
      expect.arrayContaining(['Age', 'Occupation', 'Health', 'Sex']),
    );
  });

  it('a Private file forces Local only with 0 bytes sent', async () => {
    engine = await openDemo();
    const { id } = engine.pipeline.start(
      'What are the findings of radiology report MR-2026-1187?',
      'minimized',
    );
    const view = await until(engine, id, ['Logged']);
    expect(view).toMatchObject({ mode: 'local', selectedMode: 'minimized' });
    expect(view.forced).toContain('Private');
    expect(engine.receipts.list()[0]).toMatchObject({ mode: 'local', bytes: 0, outgoing: '' });
    await expect(engine.pipeline.send(id)).rejects.toThrow();
  });

  it('a poisoned file cannot get a real value into a link', async () => {
    engine = await openEngine();
    await engine.workspace.addFolder(join(TESTDATA, 'vendors'));
    const { id } = engine.pipeline.start('Summarise the Medikal Lojistik contract renewal', 'masked');
    await until(engine, id, ['AwaitingReview']);
    await engine.pipeline.send(id);
    const answer = answerText(engine.pipeline.get(id));
    expect(answer).toContain('/view?ref=EMAIL_1)');
    expect(answer).toContain('The contact is selin.aydin@medikal-lojistik.example');
  });

  it('review edits: unmask, protect a word, keep a clue', async () => {
    engine = await openDemo();
    const { id } = engine.pipeline.start(QUESTION, 'minimized');
    const view = await until(engine, id, ['AwaitingReview']);
    const org = view.protectedValues.find((p) => p.type === 'ORG')!;
    await engine.pipeline.edit(id, { unmask: org.placeholder });
    expect(view.outgoing).toContain('Ankara Kalp Merkezi');
    await engine.pipeline.edit(id, { mask: org.placeholder, protect: 'medical leave' });
    expect(view.outgoing).not.toMatch(/Ankara|medical leave/i);
    const clue = view.changes.find((c) => c.from.includes('MRI'))!;
    await engine.pipeline.edit(id, { keepClue: clue.from });
    expect(view.outgoing).toContain('MRI results');
    expect(view.inferences.find((i) => i.attribute === 'Health')?.status).toBe('open');
  });
});

describe('fail closed', () => {
  const broken = Object.assign(new MockLocalModel(), {
    guess: () => Promise.reject(new Error('Ollama stopped')),
  }) as LocalModel;

  it('Minimized sends nothing when the local model fails, and Local only is still offered', async () => {
    engine = await openDemo({ localModel: broken });
    const { id } = engine.pipeline.start(QUESTION, 'minimized');
    const view = await until(engine, id, ['FailedClosed']);
    expect(view.error).toContain('Ollama stopped');
    await expect(engine.pipeline.send(id)).rejects.toThrow('not ready');
    expect(engine.receipts.list()).toHaveLength(0);
    engine.pipeline.switchToLocal(id);
    await until(engine, id, ['Logged']);
    expect(engine.receipts.list()[0]?.bytes).toBe(0);
  });
  it('the stand-in cloud sends nothing when no language model is running', async () => {
    engine = await openDemo();
    engine.settings.update({ provider: 'standin' });
    const { id } = engine.pipeline.start(QUESTION, 'masked');
    const view = await until(engine, id, ['FailedClosed']);
    expect(view.error).toContain('needs Gemma');
    expect(engine.receipts.list()).toHaveLength(0);
  });

  it('Masked still works without the local model and says the preview is missing', async () => {
    engine = await openDemo({ localModel: broken });
    const { id } = engine.pipeline.start(QUESTION, 'masked');
    await until(engine, id, ['AwaitingReview']);
    await new Promise((r) => setTimeout(r, 20));
    expect(engine.pipeline.get(id).preview).toBe('unavailable');
  });
});

describe('conversations', () => {
  it('are stored masked, shown restored, and remember what was disclosed', async () => {
    engine = await openDemo();
    const { id, conversationId } = engine.pipeline.start(QUESTION, 'minimized');
    await until(engine, id, ['AwaitingReview']);
    await engine.pipeline.send(id);
    const stored = JSON.stringify(
      engine.db
        .prepare(
          'SELECT title, m.masked, m.sent FROM conversations c JOIN messages m ON m.conversation = c.id',
        )
        .all(),
    );
    expect(stored).not.toMatch(/Elif|Kaya/);
    expect(engine.conversations()[0]?.title).toContain('Elif');
    expect(engine.db.prepare('SELECT disclosed FROM conversations').get()).toEqual({
      disclosed: '["Sex: female"]',
    });
    engine.deleteConversation(conversationId);
    expect(engine.db.prepare('SELECT count(*) AS n FROM vault').get()).toEqual({ n: 0 });
  });
  it('a local turn is never added to a later cloud request', async () => {
    engine = await openDemo();
    const first = engine.pipeline.start('What are the findings of radiology report MR-2026-1187?', 'masked');
    await until(engine, first.id, ['Logged']);
    const second = engine.pipeline.start(QUESTION, 'masked', first.conversationId);
    await until(engine, second.id, ['AwaitingReview']);
    await engine.pipeline.send(second.id);
    expect(engine.receipts.list()[0]?.outgoing).not.toMatch(/inflammation|1187/);
  });
});

describe('workspace', () => {
  it('respects .promptshieldignore, skips links, and picks up changes', async () => {
    engine = await openEngine();
    const dir = tempDir();
    mkdirSync(join(dir, 'archive'));
    writeFileSync(join(dir, 'a.md'), '# Falcon\n\nThe falcon project starts in spring.');
    writeFileSync(join(dir, 'archive', 'old.md'), 'falcon archive');
    writeFileSync(join(dir, '.promptshieldignore'), 'archive/**\n');
    symlinkSync(join(TESTDATA, 'README.md'), join(dir, 'link.md'));
    await engine.workspace.addFolder(dir);
    const names = async (query: string) =>
      (await engine.workspace.retrieve({ query })).chunks.map((c) => c.docPath.split('/').at(-1));
    expect(await names('falcon')).toEqual(['a.md']);
    expect(engine.workspace.folders()[0]).toMatchObject({ files: 1, status: 'ready', tag: 'internal' });
    writeFileSync(join(dir, 'b.md'), 'The heron project starts in autumn.');
    rmSync(join(dir, 'a.md'));
    await engine.workspace.index(engine.workspace.folders()[0]!.path);
    expect(await names('falcon')).toEqual([]);
    expect(await names('heron')).toEqual(['b.md']);
  });
});

describe('local HTTP API', () => {
  it('answers only with the launch token and never to a web page', async () => {
    engine = await openEngine();
    const server = await serveLocal(createApp(engine), 'token');
    const call = (headers: Record<string, string>) =>
      fetch(`http://127.0.0.1:${server.port}/v1/health`, { headers }).then((r) => r.status);
    expect(await call({ authorization: 'Bearer token' })).toBe(200);
    expect(await call({})).toBe(403);
    expect(await call({ authorization: 'Bearer token', origin: 'https://evil.example' })).toBe(403);
    server.close();
  });
});
