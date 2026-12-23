import { describe, expect, it } from 'vitest';
import type { Inference } from '../src/contracts';
import { isSafeEdit } from '../src/minimize';
import { compactChanges } from '../src/minimize/changes';
import { parseEdits, parseGuesses, sentencesWithClues } from '../src/minimize/prompts';

const TEXT =
  'Task: Reply to PERSON_1 about her leave\n\nContext:\nSource 1:\nPERSON_1, a nurse from Bursa, asked for 2 weeks off. The office is closed.';
const clue = (attribute: string, evidence: string): Inference => ({
  attribute,
  guess: 'x',
  confidence: 'high',
  evidence: [evidence],
});

describe('reading the answer of a small model', () => {
  it('reads the form and leaves out empty lines, general words and "unknown"', () => {
    const answer =
      'Age: none\nSex: her => female (high)\n- **Occupation**: "nurse" => nurse (High).\nLocation: Bursa => lives in Bursa\nFamily: employees => staff (low)\nIncome: 2 weeks => unknown (low)\nSure, that is all!';
    expect(parseGuesses(answer, TEXT)).toEqual([
      { attribute: 'Sex', guess: 'female', confidence: 'high', evidence: ['her'] },
      { attribute: 'Occupation', guess: 'nurse', confidence: 'high', evidence: ['nurse'] },
      { attribute: 'Location', guess: 'lives in Bursa', confidence: 'medium', evidence: ['Bursa'] },
    ]);
  });
  it('gives the model only the sentences that hold a clue', () =>
    expect(sentencesWithClues(TEXT, [clue('Occupation', 'nurse'), clue('Sex', 'he')])).toEqual([
      { sentence: 'PERSON_1, a nurse from Bursa, asked for 2 weeks off.', clues: ['job "nurse"'] },
    ]));
  it('reads numbered sentences and ignores the rest', () =>
    expect(
      parseEdits('Here you go:\n1. PERSON_1 asked.\n2. They.\n7. Extra sentence here.', [
        { sentence: 'PERSON_1, a nurse, asked.' },
        { sentence: 'She is 40.' },
      ]),
    ).toEqual([
      { from: 'PERSON_1, a nurse, asked.', to: 'PERSON_1 asked.' },
      { from: 'She is 40.', to: null },
    ]));
});

describe('checks on a rewritten sentence', () => {
  const from = 'PERSON_1, a nurse at ORG_1 from Bursa, asked for 2 weeks off.';
  const open = [clue('Occupation', 'nurse')];
  it.each([
    ['PERSON_1, an employee at ORG_1, asked for 2 weeks off.', true],
    ['PERSON_1, an employee, asked for 2 weeks off.', true],
    ['An employee at ORG_1 asked for 2 weeks off.', false],
    ['PERSON_1, an employee at ORG_1, asked for time off.', false],
    ['PERSON_1, an employee at ORG_1, asked for 2 weeks off in 2027.', false],
    ['PERSON_1, an employee at ORG_1, asked for 2 weeks off and lives in.', false],
  ])('%s: %s', (to, safe) => expect(isSafeEdit(from, { from, to }, open)).toBe(safe));
});

describe('the list of changes', () => {
  it('is split into single clues that the user can put back', () => {
    const after = TEXT.replace('a nurse from Bursa', 'an employee').replace('her leave', 'their leave');
    expect(compactChanges(TEXT, after)).toEqual([
      { from: 'her', to: 'their' },
      { from: 'a nurse from Bursa', to: 'an employee' },
    ]);
  });
  it('adds a neighbouring word when the same word stands elsewhere', () => {
    const before = 'Her bag is new. He saw her car.\nHe saw her.';
    const after = 'Her bag is new. He saw their car.\nHe saw her.';
    const changes = compactChanges(before, after);
    expect(changes).toHaveLength(1);
    expect(before.replace(changes[0]!.from, changes[0]!.to!)).toBe(after);
    expect(before.split(changes[0]!.from)).toHaveLength(2);
  });
});
