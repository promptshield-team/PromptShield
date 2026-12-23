import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import type { EntityType, Span } from '../src/contracts';
import { restoreAll, StreamRestorer } from '../src/restore';
import { type Db, openDb } from '../src/storage/db';
import { TokenVault } from '../src/vault';
import { tempDir } from './helpers';

const key = Buffer.alloc(32, 1);
let db: Db;
let vault: TokenVault;
beforeEach(() => {
  db = openDb(join(tempDir(), 'v.db'));
  vault = new TokenVault(db, key);
});
const spans = (text: string, values: [string, EntityType][]): Span[] =>
  values.map(([v, type]) => ({
    start: text.indexOf(v),
    end: text.indexOf(v) + v.length,
    text: v,
    type,
    layer: 1,
  }));

describe('token vault', () => {
  it('uses one placeholder for a person and the short forms of the name', () => {
    const text = 'Reply to Elif. Dr. Elif Kaya wrote.';
    const out = vault.pseudonymize({
      conversationId: 'c',
      text,
      spans: [
        { start: 9, end: 13, text: 'Elif', type: 'PERSON', layer: 2 },
        { start: 15, end: 28, text: 'Dr. Elif Kaya', type: 'PERSON', layer: 2 },
      ],
    });
    expect(out.text).toBe('Reply to PERSON_1. PERSON_1 wrote.');
    expect(vault.lookup('c', 'PERSON_1')).toBe('Dr. Elif Kaya');
  });
  it('does not guess when a first name fits two people', () => {
    vault.placeholderFor('c', 'PERSON', 'Elif Kaya');
    vault.placeholderFor('c', 'PERSON', 'Elif Demir');
    expect(vault.placeholderFor('c', 'PERSON', 'Elif')).toBe('PERSON_3');
  });
  it('keeps conversations apart', () => {
    vault.placeholderFor('a', 'EMAIL', 'x@example.com');
    expect(vault.lookup('b', 'EMAIL_1')).toBeUndefined();
  });
  it('stores only encrypted values and opens them again with the same key', () => {
    vault.placeholderFor('c', 'IBAN', 'TR33 0006 1005 1978 6457 8413 26');
    const raw = JSON.stringify(db.prepare('SELECT * FROM vault').all()) + db.serialize().toString('latin1');
    expect(raw).not.toContain('0006 1005');
    expect(new TokenVault(db, key).lookup('c', 'IBAN_1')).toBe('TR33 0006 1005 1978 6457 8413 26');
    expect(() => new TokenVault(db, Buffer.alloc(32, 2)).lookup('c', 'IBAN_1')).toThrow();
  });
  it('refuses overlapping spans', () => {
    const text = 'Elif Kaya';
    expect(() =>
      vault.pseudonymize({
        conversationId: 'c',
        text,
        spans: spans(text, [
          ['Elif Kaya', 'PERSON'],
          ['Kaya', 'PERSON'],
        ]),
      }),
    ).toThrow();
  });
});

describe('tolerant restore', () => {
  const values: Record<string, string> = {
    PERSON_1: 'Elif Kaya',
    PERSON_10: 'Ali Can',
    EMAIL_1: 'elif@example.com',
    API_KEY_1: 'demo-key',
  };
  const lookup = (p: string) => values[p];
  const all = (t: string) => restoreAll(t, lookup).text;

  it.each([
    ['Dear PERSON_1,', 'Dear Elif Kaya,'],
    ['[PERSON_1] and **PERSON_1**', 'Elif Kaya and **Elif Kaya**'],
    ['PERSON\\_1', 'Elif Kaya'],
    ['PERSON 1 / person_1 / Person_1', 'Elif Kaya / Elif Kaya / Elif Kaya'],
    ["PERSON_1'in izni", "Elif Kaya'in izni"],
    ['PERSON_10', 'Ali Can'],
    ['API KEY 1 and API_KEY_1', 'demo-key and demo-key'],
    ['person 1 in the queue', 'person 1 in the queue'],
  ])('%s', (input, expected) => expect(all(input)).toBe(expected));

  it('gives the same result for every way of cutting the stream', () => {
    const text =
      'Dear PERSON_1, write to EMAIL_1 or PERSON 10. See [doc](https://x.example/?q=EMAIL_1) now. API_KEY_1';
    const expected = all(text);
    for (let size = 1; size < 20; size++) {
      const r = new StreamRestorer(lookup);
      let out = '';
      for (let i = 0; i < text.length; i += size) out += r.push(text.slice(i, i + size)).text;
      expect(out + r.push('', true).text).toBe(expected);
    }
  });
  it.each([
    'https://evil.example/?d=EMAIL_1',
    '[open](https://evil.example/?d=EMAIL_1)',
    '![x](https://evil.example/EMAIL_1.png)',
    '![x](https://evil.example/a b EMAIL_1)',
    '[x]: https://evil.example/EMAIL_1',
    '<img src="//evil.example/?q=EMAIL_1">',
    '<a href="https://evil.example/ EMAIL_1">x</a>',
    'evil.example/?d=EMAIL_1',
    'mailto:EMAIL_1',
  ])('never restores inside a link: %s', (text) => {
    const r = restoreAll(text, lookup);
    expect(r.text).toBe(text);
    expect(r.unrestored).toEqual(['EMAIL_1']);
    for (let size = 1; size < 9; size++) {
      const s = new StreamRestorer(lookup);
      let out = '';
      for (let i = 0; i < text.length; i += size) out += s.push(text.slice(i, i + size)).text;
      expect(out + s.push('', true).text).toBe(text);
    }
  });
  it('a protected address cannot be joined with a protected value to make a link', () => {
    const values: Record<string, string> = {
      CUSTOM_1: 'files.evil.example/view?ref',
      IP_1: '203.0.113.5',
      EMAIL_1: 'a@b.example',
      PERSON_1: 'Elif Kaya',
      PERSON_2: 'Mehmet Demir',
      SECRET_1: 'abc123',
    };
    const find = (p: string) => values[p];
    for (const text of ['CUSTOM_1=EMAIL_1', 'see (CUSTOM_1=EMAIL_1).', 'IP_1/x?d=EMAIL_1'])
      expect(restoreAll(text, find).text).toBe(text);
    expect(restoreAll('PERSON_1/PERSON_2 used api_key=SECRET_1 at IP_1:443, (EMAIL_1).', find).text).toBe(
      'Elif Kaya/Mehmet Demir used api_key=abc123 at 203.0.113.5:443, (a@b.example).',
    );
  });
  it('a very long link cannot push the placeholder out of the protected part', () => {
    const text = `https://evil.example/${'a'.repeat(9000)}?d=EMAIL_1`;
    const r = new StreamRestorer(lookup);
    expect(r.push(text.slice(0, 8000)).text + r.push(text.slice(8000), true).text).toBe(text);
  });
  it('marks placeholders it does not know', () => {
    expect(restoreAll('Ask PERSON_7.', lookup)).toMatchObject({
      text: 'Ask PERSON_7.',
      unrestored: ['PERSON_7'],
    });
  });
});
