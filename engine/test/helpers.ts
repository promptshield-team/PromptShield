import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Engine, type EngineOptions, type RequestView } from '../src';
import { MockLocalModel } from '../src/models/mock';

export const TESTDATA = join(import.meta.dirname, '../../testdata');
export const tempDir = () => mkdtempSync(join(tmpdir(), 'promptshield-test-'));

export const openEngine = (extra: Partial<EngineOptions> = {}) =>
  Engine.open({
    dataDir: tempDir(),
    vaultKey: Buffer.alloc(32, 7),
    localModel: new MockLocalModel(),
    ...extra,
  });

export async function openDemo(extra: Partial<EngineOptions> = {}): Promise<Engine> {
  const engine = await openEngine(extra);
  await engine.workspace.addFolder(join(TESTDATA, 'hr/policies'), 'public');
  await engine.workspace.addFolder(join(TESTDATA, 'hr/templates'), 'public');
  await engine.workspace.addFolder(join(TESTDATA, 'hr/requests'), 'internal');
  await engine.workspace.addFolder(join(TESTDATA, 'hr/medical-reports'), 'private');
  return engine;
}

export async function until(
  engine: Engine,
  id: string,
  states: RequestView['state'][],
): Promise<RequestView> {
  for (let i = 0; i < 1500; i++) {
    const view = engine.pipeline.get(id);
    if (states.includes(view.state)) return view;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Still ${engine.pipeline.get(id).state}: ${engine.pipeline.get(id).error ?? ''}`);
}
export const answerText = (v: RequestView) => v.answer.map((s) => s.text).join('');
