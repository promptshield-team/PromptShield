import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { EntityType, PseudonymizeRequest, PseudonymizeResponse } from '../contracts';
import { nameTokens } from '../detect';
import type { Db } from '../storage/db';

interface Entry {
  placeholder: string;
  type: EntityType;
  value: string;
}

const normalize = (type: EntityType, value: string) => {
  const v = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (type === 'IBAN' || type === 'CARD' || type === 'PHONE') return v.replace(/[\s()-]/g, '').toUpperCase();
  return type === 'API_KEY' || type === 'SECRET' || type === 'PATH' ? v : v.toLocaleLowerCase('tr');
};

/**
 * Token vault: maps each real value to a typed, numbered placeholder, the same one throughout a
 * conversation. Values are stored with AES-256-GCM; the key comes from the OS keychain.
 */
export class TokenVault {
  private readonly cache = new Map<string, Entry[]>();

  constructor(
    private readonly db: Db,
    private readonly key: Buffer,
  ) {
    if (key.length !== 32) throw new Error('The vault needs a 32-byte key');
  }

  private seal(value: string, context: string): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv).setAAD(Buffer.from(context));
    const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  }

  private open(sealed: Buffer, context: string): string {
    const decipher = createDecipheriv('aes-256-gcm', this.key, sealed.subarray(0, 12)).setAAD(
      Buffer.from(context),
    );
    decipher.setAuthTag(sealed.subarray(12, 28));
    return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8');
  }

  private entries(conversation: string): Entry[] {
    let list = this.cache.get(conversation);
    if (!list) {
      const rows = this.db
        .prepare('SELECT placeholder, type, sealed FROM vault WHERE conversation = ? ORDER BY rowid')
        .all(conversation) as { placeholder: string; type: EntityType; sealed: Buffer }[];
      list = rows.map((r) => ({
        placeholder: r.placeholder,
        type: r.type,
        value: this.open(r.sealed, `${conversation}/${r.placeholder}`),
      }));
      this.cache.set(conversation, list);
    }
    return list;
  }

  private save(conversation: string, entry: Entry): void {
    this.db
      .prepare('INSERT OR REPLACE INTO vault (conversation, placeholder, type, sealed) VALUES (?, ?, ?, ?)')
      .run(
        conversation,
        entry.placeholder,
        entry.type,
        this.seal(entry.value, `${conversation}/${entry.placeholder}`),
      );
  }

  private find(list: Entry[], type: EntityType, value: string): Entry | undefined {
    const same = list.filter((e) => e.type === type);
    const key = normalize(type, value);
    const exact = same.find((e) => normalize(type, e.value) === key);
    if (exact || type !== 'PERSON') return exact;
    // A name variant ("Elif", "Dr. Kaya") joins a person only when it can mean just one of them.
    const tokens = nameTokens(value).map((t) => t.toLocaleLowerCase('tr'));
    if (tokens.length === 0) return undefined;
    const related = same.filter((e) => {
      const known = nameTokens(e.value).map((t) => t.toLocaleLowerCase('tr'));
      return tokens.every((t) => known.includes(t)) || known.every((t) => tokens.includes(t));
    });
    return related.length === 1 ? related[0] : undefined;
  }

  placeholderFor(conversation: string, type: EntityType, value: string): string {
    const list = this.entries(conversation);
    const known = this.find(list, type, value);
    if (known) {
      // Keep the fullest form of a name, so answers read "Dr. Elif Kaya" and not "Elif".
      if (type === 'PERSON' && value.length > known.value.length) {
        known.value = value;
        this.save(conversation, known);
      }
      return known.placeholder;
    }
    const entry = { placeholder: `${type}_${list.filter((e) => e.type === type).length + 1}`, type, value };
    this.save(conversation, entry);
    list.push(entry);
    return entry.placeholder;
  }

  pseudonymize(req: PseudonymizeRequest): PseudonymizeResponse {
    // Longest names first, so that short variants find the full name already in the vault.
    for (const s of [...req.spans].sort((a, b) => b.text.length - a.text.length)) {
      this.placeholderFor(req.conversationId, s.type, s.text);
    }
    const used = new Map<string, EntityType>();
    let text = '';
    let at = 0;
    for (const s of [...req.spans].sort((a, b) => a.start - b.start)) {
      if (s.start < at) throw new Error('Overlapping spans');
      const placeholder = this.placeholderFor(req.conversationId, s.type, s.text);
      used.set(placeholder, s.type);
      text += req.text.slice(at, s.start) + placeholder;
      at = s.end;
    }
    return {
      text: text + req.text.slice(at),
      placeholders: [...used].map(([placeholder, type]) => ({ placeholder, type })),
    };
  }

  lookup(conversation: string, placeholder: string): string | undefined {
    return this.entries(conversation).find((e) => e.placeholder === placeholder)?.value;
  }

  forget(conversation: string): void {
    this.db.prepare('DELETE FROM vault WHERE conversation = ?').run(conversation);
    this.cache.delete(conversation);
  }
}
