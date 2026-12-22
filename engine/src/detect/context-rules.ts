import type { Span } from '../contracts';
import names from './names.json';
import type { ContextDetector } from './index';

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const alt = (list: string[]) =>
  [...list]
    .sort((a, b) => b.length - a.length)
    .map(esc)
    .join('|');

const WORD = '\\p{Lu}[\\p{L}]+(?:-\\p{Lu}\\p{L}+)?';
const NOT_AFTER = '(?<![\\p{L}\\p{N}_@./-])';
const NOT_BEFORE = '(?![\\p{L}\\p{N}_@-])';
const MONTH =
  'January|February|March|April|May|June|July|August|September|October|November|December|Ocak|Şubat|Mart|Nisan|Mayıs|Haziran|Temmuz|Ağustos|Eylül|Ekim|Kasım|Aralık';

const rules: { type: Span['type']; re: RegExp; confidence: number }[] = [
  {
    type: 'PERSON',
    re: new RegExp(
      `${NOT_AFTER}(?:(?:${alt(names.titles)})\\.? ){1,2}${WORD}(?: ${WORD}){0,2}${NOT_BEFORE}`,
      'gu',
    ),
    confidence: 0.9,
  },
  {
    type: 'PERSON',
    re: new RegExp(`${NOT_AFTER}(?:${alt(names.firstNames)})(?: ${WORD}){0,2}${NOT_BEFORE}`, 'gu'),
    confidence: 0.7,
  },
  {
    type: 'ORG',
    re: new RegExp(`${NOT_AFTER}(?:${WORD} ){1,3}(?:${alt(names.orgSuffixes)})(?![\\p{L}\\p{N}_])`, 'gu'),
    confidence: 0.8,
  },
  {
    type: 'DATE',
    re: new RegExp(
      `(?<!\\d)(?:\\d{1,2} (?:${MONTH})(?: \\d{4})?|(?:${MONTH}) \\d{1,2},? \\d{4}|\\d{4}-\\d{2}-\\d{2}(?:[T ]\\d{2}:\\d{2}(?::\\d{2})?)?|\\d{1,2}[./]\\d{1,2}[./]\\d{4})(?!\\d)`,
      'gu',
    ),
    confidence: 0.9,
  },
  {
    type: 'ADDRESS',
    re: new RegExp(
      `${NOT_AFTER}(?:${WORD} ){1,3}(?:Mah\\.|Mahallesi|Cad\\.|Caddesi|Sok\\.|Sokak|Bulvarı|Street|Avenue|Road)(?: No:? ?\\d+[A-Z]?(?:/\\d+)?)?`,
      'gu',
    ),
    confidence: 0.8,
  },
];

/**
 * Stand-in for the Layer 2 model: name lists and capitalisation. It misses unusual names, so
 * the UI labels it as a stand-in until the Privacy Filter model is installed.
 */
export const contextRules: ContextDetector = {
  name: 'Name and date rules (stand-in)',
  isModel: false,
  detect(text) {
    const spans: Span[] = [];
    for (const { type, re, confidence } of rules) {
      for (const m of text.matchAll(re)) {
        spans.push({ start: m.index, end: m.index + m[0].length, text: m[0], type, layer: 2, confidence });
      }
    }
    return Promise.resolve(spans);
  },
};
