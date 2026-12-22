import { expect, it } from 'vitest';
import { remaining, scoreDetection } from '../src/metrics';

const span = (start: number, end: number) => ({
  start,
  end,
  text: '',
  type: 'PERSON' as const,
  layer: 2 as const,
});

it('counts a value only when all of it is covered', () => {
  expect(scoreDetection('Ask Elif Kaya', [['PERSON', 'Elif Kaya']], [span(4, 13)])).toMatchObject({
    found: 1,
    useful: 1,
  });
  expect(scoreDetection('Ask Elif Kaya', [['PERSON', 'Elif Kaya']], [span(4, 8)])).toMatchObject({
    found: 0,
    useful: 1,
  });
  expect(scoreDetection('Ask Elif Kaya', [], [span(0, 3)])).toMatchObject({ spans: 1, useful: 0 });
});
it('finds seeded words in any case', () => expect(remaining('the NURSE called', ['nurse', 'MRI'])).toBe(1));
