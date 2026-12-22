import { expect, it } from 'vitest';
import { diffWords } from '../src/pipeline/diff';

it('strikes out a clue as one piece and leaves the placeholder and full stop alone', () => {
  const before = 'PERSON_1, a 34-year-old cardiologist at ORG_1, from DATE_1 after her MRI results. Fine.';
  const after = 'PERSON_1, an employee at ORG_1, from DATE_1. Fine.';
  const parts = diffWords(before, after);
  expect(parts).toEqual([
    { op: 'same', text: 'PERSON_1, ' },
    { op: 'removed', text: 'a 34-year-old cardiologist' },
    { op: 'added', text: 'an employee' },
    { op: 'same', text: ' at ORG_1, from DATE_1' },
    { op: 'removed', text: ' after her MRI results' },
    { op: 'same', text: '. Fine.' },
  ]);
  expect(
    parts
      .filter((p) => p.op !== 'removed')
      .map((p) => p.text)
      .join(''),
  ).toBe(after);
  expect(
    parts
      .filter((p) => p.op !== 'added')
      .map((p) => p.text)
      .join(''),
  ).toBe(before);
});
