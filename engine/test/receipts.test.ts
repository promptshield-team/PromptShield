import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { ReceiptLog } from '../src/receipts';
import { type Db, openDb } from '../src/storage/db';
import { tempDir } from './helpers';

let db: Db;
let log: ReceiptLog;
const add = (outgoing: string) =>
  log.append({
    time: '2026-12-23T09:00:00Z',
    mode: 'masked',
    provider: 'simulated',
    model: 'm',
    outgoing,
    bytes: outgoing.length,
    protectedTypes: { PERSON: 1 },
    guessesLeft: null,
  });

beforeEach(() => {
  db = openDb(join(tempDir(), 'r.db'));
  log = new ReceiptLog(db);
  ['one', 'two', 'three', 'four'].forEach(add);
});

describe('receipt chain', () => {
  it('verifies an untouched log', () => expect(log.verify()).toMatchObject({ ok: true, entries: 4 }));
  it('finds an edit', () => {
    db.prepare("UPDATE receipts SET body = replace(body, 'two', 'TWO') WHERE seq = 2").run();
    expect(log.verify()).toMatchObject({ ok: false, firstBroken: 2 });
  });
  it('finds a deletion', () => {
    db.prepare('DELETE FROM receipts WHERE seq = 2').run();
    expect(log.verify()).toMatchObject({ ok: false, firstBroken: 2 });
  });
  it('finds a swap', () => {
    db.exec(
      'UPDATE receipts SET seq = 99 WHERE seq = 2; UPDATE receipts SET seq = 2 WHERE seq = 3; UPDATE receipts SET seq = 3 WHERE seq = 99;',
    );
    expect(log.verify()).toMatchObject({ ok: false, firstBroken: 2 });
  });
  it('exports JSON and CSV, and defuses spreadsheet formulas', () => {
    add('=HYPERLINK("x")');
    expect(JSON.parse(log.export('json'))).toHaveLength(5);
    expect(log.export('csv')).toContain(`"'=HYPERLINK(""x"")"`);
  });
});
