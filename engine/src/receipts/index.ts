import { createHash } from 'node:crypto';
import type { EntityType, Mode, Provider } from '../contracts';
import type { Db } from '../storage/db';

/** What a receipt holds. Outgoing text and metadata only: never original values or the vault map. */
export interface ReceiptBody {
  time: string;
  mode: Mode;
  provider: Provider | 'local';
  model: string;
  outgoing: string;
  bytes: number;
  protectedTypes: Partial<Record<EntityType, number>>;
  guessesLeft: string[] | null;
  reason?: string;
}
export interface Receipt extends ReceiptBody {
  seq: number;
  prevHash: string;
  hash: string;
}
export interface ChainStatus {
  ok: boolean;
  entries: number;
  lastHash: string;
  firstBroken?: number;
}

const GENESIS = '0'.repeat(64);
const digest = (seq: number, body: string, prev: string) =>
  createHash('sha256').update(`${seq}\n${prev}\n${body}`).digest('hex');

interface Row {
  seq: number;
  body: string;
  prev: string;
  hash: string;
}

export class ReceiptLog {
  constructor(private readonly db: Db) {}

  private rows(): Row[] {
    return this.db.prepare('SELECT seq, body, prev, hash FROM receipts ORDER BY seq').all() as Row[];
  }

  append(body: ReceiptBody): Receipt {
    return this.db.transaction(() => {
      const last = this.db.prepare('SELECT seq, hash FROM receipts ORDER BY seq DESC LIMIT 1').get() as
        Row | undefined;
      const seq = (last?.seq ?? 0) + 1;
      const prevHash = last?.hash ?? GENESIS;
      const json = JSON.stringify(body);
      const hash = digest(seq, json, prevHash);
      this.db
        .prepare('INSERT INTO receipts (seq, body, prev, hash) VALUES (?, ?, ?, ?)')
        .run(seq, json, prevHash, hash);
      return { ...body, seq, prevHash, hash };
    })();
  }

  list(): Receipt[] {
    return this.rows()
      .map((r) => ({ ...(JSON.parse(r.body) as ReceiptBody), seq: r.seq, prevHash: r.prev, hash: r.hash }))
      .reverse();
  }

  /** Finds edits, deletions and reorderings. Cutting off the newest entries shows only against a hash seen earlier. */
  verify(): ChainStatus {
    const rows = this.rows();
    let prev = GENESIS;
    for (const [i, r] of rows.entries()) {
      if (r.seq !== i + 1 || r.prev !== prev || r.hash !== digest(r.seq, r.body, r.prev)) {
        return { ok: false, entries: rows.length, lastHash: rows.at(-1)!.hash, firstBroken: i + 1 };
      }
      prev = r.hash;
    }
    return { ok: true, entries: rows.length, lastHash: prev };
  }

  export(format: 'json' | 'csv'): string {
    const list = this.list().reverse();
    if (format === 'json') return JSON.stringify(list, null, 2);
    const cell = (v: unknown) => {
      const s = typeof v === 'string' ? v : JSON.stringify(v ?? '');
      // A leading quote mark stops spreadsheets from running text such as =HYPERLINK(...) as a formula.
      return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
    };
    const cols = [
      'seq',
      'time',
      'mode',
      'provider',
      'model',
      'bytes',
      'protectedTypes',
      'guessesLeft',
      'outgoing',
      'prevHash',
      'hash',
    ] as const;
    return [cols.join(','), ...list.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n');
  }
}
