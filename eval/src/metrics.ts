import type { Span } from '@promptshield/engine';

export type Expected = [type: string, text: string];

/** A value counts as found when a span covers all of it, whatever type the span has. */
export function scoreDetection(text: string, expected: Expected[], spans: Span[]) {
  const ranges = expected.map(([, value]) => {
    const start = text.indexOf(value);
    if (start < 0) throw new Error(`"${value}" is not in "${text}"`);
    return { start, end: start + value.length };
  });
  const found = ranges.filter((r) => {
    let at = r.start;
    for (const s of spans) if (s.start <= at && s.end > at) at = s.end;
    return at >= r.end;
  }).length;
  const useful = spans.filter((s) => ranges.some((r) => s.start < r.end && s.end > r.start)).length;
  return { expected: ranges.length, found, spans: spans.length, useful };
}

/** Share of the seeded words that are still in the text that would be sent. */
export function remaining(outgoing: string, words: string[]): number {
  return words.filter((w) => outgoing.toLowerCase().includes(w.toLowerCase())).length;
}
