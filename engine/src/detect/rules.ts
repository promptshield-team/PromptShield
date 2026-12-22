import type { EntityType, Span } from '../contracts';
import patternData from './patterns.json';
import { looksRandom, validators } from './validators';

export interface Pattern {
  id: string;
  type: EntityType;
  regex: string;
  flags?: string;
  /** Capture group holding the value, when the pattern needs context around it. */
  group?: number;
  validator?: string;
  /** Test cases. "|" is removed first, so scanners do not mistake a synthetic key for a real one. */
  match: string[];
  noMatch: string[];
}

export const patterns = patternData as Pattern[];

const compiled = patterns.map((p) => {
  const validate = p.validator ? validators[p.validator] : undefined;
  if (p.validator && !validate) throw new Error(`Unknown validator ${p.validator} in pattern ${p.id}`);
  return { ...p, validate, re: new RegExp(p.regex, `dg${(p.flags ?? '').replace(/[dg]/g, '')}`) };
});

const TOKEN = /[A-Za-z0-9_+/-]{20,}={0,2}/g;

/** Layer 1: deterministic rules. */
export function detectRules(text: string): Span[] {
  const spans: Span[] = [];
  for (const p of compiled) {
    for (const m of text.matchAll(p.re)) {
      const range = m.indices?.[p.group ?? 0];
      if (!range) continue;
      const value = text.slice(range[0], range[1]);
      if (p.validate && !p.validate(value)) continue;
      spans.push({ start: range[0], end: range[1], text: value, type: p.type, layer: 1, confidence: 1 });
    }
  }
  for (const m of text.matchAll(TOKEN)) {
    if (looksRandom(m[0])) {
      const start = m.index;
      spans.push({ start, end: start + m[0].length, text: m[0], type: 'SECRET', layer: 1, confidence: 0.8 });
    }
  }
  return spans;
}

/** A private key whose end is missing cannot be cut out safely, so the request must stay local. */
export function hasUnprotectableSecret(text: string): boolean {
  const begins = text.match(/-----BEGIN [A-Z ]*PRIVATE KEY-----/g)?.length ?? 0;
  const ends = text.match(/-----END [A-Z ]*PRIVATE KEY-----/g)?.length ?? 0;
  return begins !== ends;
}
