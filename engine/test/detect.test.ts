import { describe, expect, it } from 'vitest';
import { detect, mergeSpans } from '../src/detect';
import { contextRules } from '../src/detect/context-rules';
import { detectRules, hasUnprotectableSecret, patterns } from '../src/detect/rules';
import { iban, looksRandom, luhn, tckn } from '../src/detect/validators';
import { tokensToSpans } from '../src/models/onnx';

const example = (s: string) => s.replaceAll('|', '');

describe('Layer 1 patterns (data in patterns.json)', () => {
  for (const p of patterns) {
    const found = (text: string) => detectRules(text).filter((s) => s.type === p.type);
    it.each(p.match.map(example))(`${p.id} finds %s`, (text) =>
      expect(found(`value ${text} end`).length).toBeGreaterThan(0),
    );
    it.each(p.noMatch)(`${p.id} ignores %s`, (text) => expect(found(`value ${text} end`)).toEqual([]));
  }
  it('takes only the password from a connection string', () => {
    const [span] = detectRules('postgres://app:Synth3tic!pw@db/payroll');
    expect(span?.text).toBe('Synth3tic!pw');
  });
});

describe('validators', () => {
  it('luhn', () => {
    expect(luhn('4111 1111 1111 1111')).toBe(true);
    expect(luhn('4111 1111 1111 1112')).toBe(false);
    expect(luhn('0000 0000 0000 0000')).toBe(false);
  });
  it('iban mod-97', () => {
    expect(iban('TR330006100519786457841326')).toBe(true);
    expect(iban('TR330006100519786457841327')).toBe(false);
    expect(iban('TR3300061005197864578413')).toBe(false);
  });
  it('Turkish identity number', () => {
    expect(tckn('10000000146')).toBe(true);
    expect(tckn('10000000145')).toBe(false);
    expect(tckn('00000000146')).toBe(false);
  });
  it('entropy finds random strings but not long words', () => {
    expect(looksRandom('7Qm2ZtX9rLk4VbN8sWc1')).toBe(true);
    expect(looksRandom('pneumonoultramicroscopic1')).toBe(false);
  });
});

describe('detect', () => {
  const run = (text: string, customTerms?: string[]) =>
    detect({ text, ...(customTerms ? { customTerms } : {}) }, contextRules);

  it('finds the people, organisation, date and e-mail of the demo request', async () => {
    const { spans } = await run(
      'Dr. Elif Kaya at Ankara Kalp Merkezi asked for leave from 5 January 2027. elif.kaya@akm-hospital.com.tr',
    );
    expect(spans.map((s) => [s.type, s.text])).toEqual([
      ['PERSON', 'Dr. Elif Kaya'],
      ['ORG', 'Ankara Kalp Merkezi'],
      ['DATE', '5 January 2027'],
      ['EMAIL', 'elif.kaya@akm-hospital.com.tr'],
    ]);
  });
  it('finds a surname alone once the full name is known', async () => {
    const { spans } = await run('Dr. Elif Kaya called. Kaya will call again.');
    expect(spans.map((s) => s.text)).toEqual(['Dr. Elif Kaya', 'Kaya']);
  });
  it('protects custom terms in any case', async () => {
    const { spans } = await run('The project bluebird is late.', ['BlueBird']);
    expect(spans).toMatchObject([{ type: 'CUSTOM', text: 'bluebird' }]);
  });
  it('merges overlapping spans so that no part is left over', () => {
    const text = 'abcdefghij';
    const span = (start: number, end: number, type: 'PERSON' | 'EMAIL') => ({
      start,
      end,
      text: text.slice(start, end),
      type,
      layer: 1 as const,
    });
    expect(mergeSpans(text, [span(0, 6, 'PERSON'), span(4, 9, 'EMAIL')])).toMatchObject([
      { start: 0, end: 9, text: 'abcdefghi', type: 'EMAIL' },
    ]);
  });
  it('reports a private key that is cut off', () => {
    expect(hasUnprotectableSecret('-----BEGIN PRIVATE KEY-----\nabc')).toBe(true);
    expect(hasUnprotectableSecret('no key here')).toBe(false);
  });
  it('fails when Layer 2 fails, instead of returning half a result', async () => {
    const broken = {
      name: 'broken',
      isModel: true,
      detect: () => Promise.reject(new Error('model crashed')),
    };
    await expect(detect({ text: 'Elif' }, broken)).rejects.toThrow('model crashed');
  });
  it('repairs model spans that take in a word of the sentence', () => {
    const tokens = ['Reply to', ' Elif', ' approving', ' leave'].map((word, i) => ({
      entity: ['O', 'B-private_person', 'E-private_person', 'O'][i]!,
      word,
      score: 1,
    }));
    expect(tokensToSpans('Reply to Elif approving leave', tokens)).toMatchObject([
      { text: 'Elif', start: 9, end: 13 },
    ]);
  });
  it('an exact rule names the type when the model only says "account number"', () => {
    const text = '10.0.12.7';
    const span = (type: 'IP' | 'CUSTOM', layer: 1 | 2) => ({ start: 0, end: 9, text, type, layer });
    expect(mergeSpans(text, [span('CUSTOM', 2), span('IP', 1)])[0]?.type).toBe('IP');
  });
  it('maps model tokens back to text positions', () => {
    const token = (entity: string, word: string) => ({ entity, word, score: 1 });
    const text = 'Ask Şükrü Öztürk, please';
    const tokens = [
      token('O', 'Ask'),
      token('B-private_person', ' Ş'),
      token('I-private_person', 'ükrü'),
      token('E-private_person', ' Öztürk'),
      token('O', ','),
    ];
    expect(tokensToSpans(text, tokens)).toMatchObject([
      { start: 4, end: 16, text: 'Şükrü Öztürk', type: 'PERSON' },
    ]);
  });
});
