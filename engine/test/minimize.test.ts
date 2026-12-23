import { describe, expect, it } from 'vitest';
import type { Inference } from '../src/contracts';
import { isSafeEdit, minimize } from '../src/minimize';
import type { LocalModel } from '../src/models/local-model';
import { MockLocalModel } from '../src/models/mock';

const DRAFT =
  'Task: Reply to PERSON_1 approving her leave\n\nContext:\nPERSON_1, a 34-year-old cardiologist at ORG_1, asked for 3 weeks of medical leave from DATE_1 after her MRI results. Policy §4 allows 6 weeks.';
const req = (mode: 'masked' | 'minimized', draft = DRAFT) => ({
  conversationId: 'c',
  task: 'Reply to PERSON_1 approving her leave',
  draft,
  spans: [],
  mode,
});

describe('privacy preview and minimizer (mock model)', () => {
  it('Minimized removes age, job and health reason, and keeps what the reply needs', async () => {
    const r = await minimize(req('minimized'), new MockLocalModel());
    expect(r.draft).toContain(
      'PERSON_1, an employee at ORG_1, asked for 3 weeks of medical leave from DATE_1. Policy §4',
    );
    expect(r.inferences.map((i) => [i.attribute, i.status])).toEqual([
      ['Age', 'removed'],
      ['Occupation', 'removed'],
      ['Health', 'removed'],
      ['Sex', 'needed'],
    ]);
    expect(r.guessesPerRound).toEqual([4, 1]);
  });
  it('Masked shows the guesses but changes nothing', async () => {
    const r = await minimize(req('masked'), new MockLocalModel());
    expect(r).toMatchObject({ draft: DRAFT, rounds: 0, changes: [] });
    expect(r.inferences).toHaveLength(4);
  });
});

describe('words from Public files', () => {
  it('count as needed, but only when every clue is one of them', async () => {
    const publicText = 'Employees may take medical leave.';
    const model = (...evidence: string[]) =>
      Object.assign(new MockLocalModel(), {
        guess: (text: string) =>
          Promise.resolve([
            {
              attribute: 'Health',
              guess: 'ill',
              confidence: 'medium',
              evidence: evidence.filter((e) => text.includes(e)),
            },
          ]),
        proposeEdits: () =>
          Promise.resolve({ edits: [{ from: ' after her MRI results', to: null }], keep: [] }),
      }) as LocalModel;
    const only = await minimize({ ...req('minimized'), publicText }, model('medical leave'));
    expect(only).toMatchObject({ draft: DRAFT, inferences: [{ status: 'needed' }] });
    const both = await minimize({ ...req('minimized'), publicText }, model('medical leave', 'MRI results'));
    expect(both.draft).not.toContain('MRI');
    expect(both.inferences[0]).toMatchObject({ status: 'needed', evidence: ['medical leave'] });
  });
});

describe('edits proposed by a model', () => {
  const open: Inference[] = [
    { attribute: 'Age', guess: '34', confidence: 'high', evidence: ['34-year-old', '3 weeks', 'PERSON_1'] },
  ];
  it('accepts an edit about a found clue', () =>
    expect(isSafeEdit(DRAFT, { from: 'a 34-year-old cardiologist', to: 'an employee' }, open)).toBe(true));
  it.each([
    ['drops a placeholder', { from: 'PERSON_1, a 34-year-old', to: 'someone' }],
    ['adds a placeholder', { from: 'a 34-year-old', to: 'PERSON_2' }],
    ['drops a task fact', { from: '3 weeks of medical leave', to: 'leave' }],
    ['is not about a clue', { from: 'approving', to: 'refusing' }],
    ['is not in the text', { from: '35-year-old', to: null }],
    ['adds a link', { from: '34-year-old', to: 'https://x.example' }],
  ])('refuses an edit that %s', (_name, edit) => expect(isSafeEdit(DRAFT, edit, open)).toBe(false));

  it('never runs more than two rounds and does not claim removal while the guess remains', async () => {
    let calls = 0;
    const stubborn: LocalModel = {
      name: 's',
      isMock: true,
      guess: (text) =>
        Promise.resolve([
          {
            attribute: 'Occupation',
            guess: 'doctor',
            confidence: 'high',
            evidence: [text.includes('cardiologist') ? 'cardiologist' : 'asked', 'made-up words'],
          },
        ]),
      proposeEdits: (_t, _d, o) =>
        Promise.resolve({ edits: [{ from: o[0]!.evidence[0]!, to: `x${calls++}` }], keep: [] }),
      async *answer() {},
    };
    const r = await minimize(req('minimized'), stubborn);
    expect(r.rounds).toBeLessThanOrEqual(2);
    expect(r.inferences[0]?.evidence).not.toContain('made-up words');
    if (r.guessesPerRound.at(-1)) expect(r.inferences[0]?.status).toBe('open');
  });
});
