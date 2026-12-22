/**
 * First version of the evaluation harness (FR-26): `npm run eval`.
 * It measures what can be counted without a judge model: detection, seeded words that would
 * leave the computer, and time. Attribute-inference leakage (AIL) and answer quality need the
 * strong attacker model and come with WP6.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Engine, mentions } from '@promptshield/engine';
import { type Expected, remaining, scoreDetection } from './metrics';

const ROOT = join(import.meta.dirname, '../..');
const read = <T>(name: string) =>
  JSON.parse(readFileSync(join(ROOT, 'testdata/benchmark', name), 'utf8')) as T;
const percent = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : 'n/a');

interface Task {
  task: string;
  context: string;
  identifiers: string[];
  clues: string[];
  needed: string[];
}

const dataDir = mkdtempSync(join(tmpdir(), 'promptshield-eval-'));
const engine = await Engine.open({ dataDir, modelsDir: join(ROOT, 'models'), vaultKey: Buffer.alloc(32, 1) });
const status = await engine.status();
console.log(`Detection: ${status.detector.name}\nLocal model: ${status.localModel.name}\n`);

const total = { expected: 0, found: 0, spans: 0, useful: 0 };
const times: number[] = [];
const missed: string[] = [];
await engine.detect('Warm up.');
const cases = read<{ text: string; expect: Expected[] }[]>('detection.json');
for (const c of cases) {
  const began = performance.now();
  const { spans } = await engine.detect(c.text);
  times.push(performance.now() - began);
  const s = scoreDetection(c.text, c.expect, spans);
  for (const k of ['expected', 'found', 'spans', 'useful'] as const) total[k] += s[k];
  if (s.found < s.expected || s.useful < s.spans)
    missed.push(
      `  ${c.text}\n      found: ${spans.map((x) => `${x.type} "${x.text}"`).join(', ') || 'nothing'}`,
    );
}
times.sort((a, b) => a - b);
console.log(`Detection on ${cases.length} synthetic sentences`);
console.table({
  Recall: `${percent(total.found, total.expected)} (${total.found} of ${total.expected})`,
  Precision: `${percent(total.useful, total.spans)} (${total.useful} of ${total.spans})`,
  'Median time': `${Math.round(times[Math.floor(times.length / 2)]!)} ms`,
  'Slowest 5%': `${Math.round(times[Math.floor(times.length * 0.95)]!)} ms`,
});
console.log(`Sentences with a miss or a false alarm:\n${missed.join('\n')}\n`);

const strategies: Record<string, (t: Task) => Promise<string>> = {
  'Raw cloud': (t) => Promise.resolve(`${t.task}\n${t.context}`),
  'Static redaction': async (t) =>
    (await engine.outgoing(t.task, t.context, 'masked')).replace(/\b[A-Z]+(?:_[A-Z]+)?_\d+\b/g, '[REDACTED]'),
  Masked: (t) => engine.outgoing(t.task, t.context, 'masked'),
  Minimized: (t) => engine.outgoing(t.task, t.context, 'minimized'),
  'Local only': () => Promise.resolve(''),
};
const tasks = read<Task[]>('tasks.json');
const count = (key: 'identifiers' | 'clues' | 'needed') => tasks.reduce((n, t) => n + t[key].length, 0);
const rows: Record<string, Record<string, string>> = {};
for (const [name, run] of Object.entries(strategies)) {
  const sum = { identifiers: 0, clues: 0, needed: 0 };
  let ms = 0;
  for (const t of tasks) {
    const began = performance.now();
    const outgoing = await run(t);
    ms += performance.now() - began;
    for (const key of ['identifiers', 'clues', 'needed'] as const) sum[key] += remaining(outgoing, t[key]);
  }
  rows[name] = {
    'Identifiers sent': percent(sum.identifiers, count('identifiers')),
    'Personal clues sent': percent(sum.clues, count('clues')),
    'Task facts sent': name === 'Local only' ? 'stays here' : percent(sum.needed, count('needed')),
    'Time per task': `${Math.round(ms / tasks.length)} ms`,
  };
}
console.log(`What would leave the computer, ${tasks.length} synthetic tasks`);
console.table(rows);
if (!status.localModel.isMock) {
  interface ClueCase {
    text: string;
    clues: string[];
    needed: string[];
  }
  // The prompts were written while looking at "tuning", so only "heldOut" says how good they are.
  const { heldOut } = read<{ heldOut: ClueCase[] }>('clues.json');
  const sum = { clues: 0, guessed: 0, left: 0, needed: 0, kept: 0 };
  const began = performance.now();
  for (const c of heldOut) {
    const r = await engine.minimizeText(c.text.split('\n')[0]!.slice(6), c.text);
    const evidence = r.inferences.flatMap((i) => i.evidence).join('\n');
    sum.clues += c.clues.length;
    sum.guessed += remaining(evidence, c.clues);
    sum.left += c.clues.filter((x) => mentions(r.draft, x)).length;
    sum.needed += c.needed.length;
    sum.kept += remaining(r.draft, c.needed);
  }
  const share = (a: number, b: number) => `${percent(a, b)} (${a} of ${b})`;
  console.log(
    `Preview and minimizer with ${status.localModel.name}, ${heldOut.length} texts not used for tuning`,
  );
  console.table({
    'Clues found by the preview': share(sum.guessed, sum.clues),
    'Clues removed': share(sum.clues - sum.left, sum.clues),
    'Needed facts kept': share(sum.kept, sum.needed),
    'Time per text': `${((performance.now() - began) / 1000 / heldOut.length).toFixed(1)} s`,
  });
}
if (status.localModel.isMock)
  console.log(
    'Minimized used the mock model, whose word list was written next to these tasks. Do not quote its clue number as a result.',
  );
engine.close();
rmSync(dataDir, { recursive: true });
process.exit(0);
