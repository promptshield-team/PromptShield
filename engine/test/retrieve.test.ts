import { describe, expect, it } from 'vitest';
import type { Deps } from '../src/pipeline';
import { pickRelevant } from '../src/retrieve';
import { openDemo, until } from './helpers';

const row = (score: number, text: string) => ({ score, text });
const pick = (query: string, ...rows: ReturnType<typeof row>[]) =>
  pickRelevant(query, rows, (r) => r.score).map((r) => r.text);

// The scores are the ones that EmbeddingGemma gave for these messages.
describe('which passages belong to a question', () => {
  it('uses no file for a greeting', () => {
    expect(pick('hey yo', row(0.26, 'export async function pay(payment)'))).toEqual([]);
    expect(pick('what can you do?', row(0.29, 'What you can do in the first week'))).toEqual([]);
    expect(pick('teşekkürler', row(0.31, 'Leave request'))).toEqual([]);
  });

  it('keeps a weak match that shares a word with the question', () =>
    expect(
      pick('Who is the supervisor?', row(0.32, 'Supervisor: A. Example'), row(0.3, 'Run the app')),
    ).toEqual(['Supervisor: A. Example']));

  it('needs no shared word when the meaning is clear', () =>
    expect(
      pick('Can I stay home on Fridays?', row(0.58, 'Remote work: two days a week'), row(0.3, 'Sick leave')),
    ).toEqual(['Remote work: two days a week']));

  it('never uses a passage that is far from the question', () =>
    expect(pick('capital of France', row(0.09, 'Our capital and reserves'))).toEqual([]));

  it('accepts an empty index', () => expect(pick('hello')).toEqual([]));
});

describe('a weak match', () => {
  const ask = async (
    isGeneral: () => Promise<boolean>,
    weak: boolean,
    mode: 'local' | 'masked' = 'local',
  ) => {
    const engine = await openDemo();
    try {
      const deps = (engine.pipeline as unknown as { deps: Deps }).deps;
      const { retrieve, localModel } = deps;
      deps.retrieve = async (req) => ({ ...(await retrieve(req)), weak });
      deps.localModel = async () => Object.assign(await localModel(), { isGeneral });
      const { id } = engine.pipeline.start('What did the MRI report MR-2026-1187 find?', mode);
      return await until(engine, id, ['Logged', 'AwaitingReview']);
    } finally {
      await engine.close();
    }
  };

  it('uses no file when the question is general', async () => {
    const view = await ask(() => Promise.resolve(true), true, 'masked');
    expect(view.sources).toEqual([]);
    expect(view.outgoing).not.toContain('inflammation');
  });

  it('keeps the file when it is about the files, or when the model fails', async () => {
    expect((await ask(() => Promise.resolve(false), true)).sources).not.toEqual([]);
    expect((await ask(() => Promise.reject(new Error('down')), true)).sources).not.toEqual([]);
  });

  it('does not ask the model about a strong match', async () => {
    expect((await ask(() => Promise.resolve(true), false)).sources).not.toEqual([]);
  });
});

it('never searches the files when "Use my files" is off', async () => {
  const engine = await openDemo();
  try {
    const deps = (engine.pipeline as unknown as { deps: Deps }).deps;
    let searches = 0;
    deps.retrieve = () => {
      searches++;
      return Promise.reject(new Error('searched'));
    };
    const question = 'What did the MRI report MR-2026-1187 find about elif.kaya@akm-hospital.com.tr?';
    const { id } = engine.pipeline.start(question, 'masked', undefined, false);
    const view = await until(engine, id, ['AwaitingReview']);
    expect(searches).toBe(0);
    expect(view.sources).toEqual([]);
    // The question itself is still protected and reviewed.
    expect(view.outgoing).toContain('EMAIL_1');
    expect(view.outgoing).not.toContain('elif.kaya@');
  } finally {
    await engine.close();
  }
});

it('answers a message that matches no file, without a source', async () => {
  const engine = await openDemo();
  try {
    const { id } = engine.pipeline.start('hey yo', 'local');
    const view = await until(engine, id, ['Logged']);
    expect(view.sources).toEqual([]);
    expect(view.outgoing).toBe('');
  } finally {
    await engine.close();
  }
});
