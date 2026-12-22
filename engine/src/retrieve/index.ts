import { existsSync, type FSWatcher, watch } from 'node:fs';
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { basename, join, matchesGlob, relative, sep } from 'node:path';
import * as lancedb from '@lancedb/lancedb';
import { Field, FixedSizeList, Float32, Schema, Utf8 } from 'apache-arrow';
import type { Chunk, RetrieveRequest, RetrieveResponse, Tag } from '../contracts';
import type { Embedder } from '../models/onnx';
import type { Db } from '../storage/db';
import { chunkText, SUPPORTED } from './chunk';

export interface FolderInfo {
  path: string;
  tag: Tag;
  files: number;
  chunks: number;
  status: 'indexing' | 'ready' | 'error';
  indexedAt?: string;
  ignored: string[];
  error?: string;
}

const ALWAYS_IGNORED = ['node_modules', '.git', '.DS_Store', 'dist', 'out'];
const MAX_FILE = 5_000_000;
const NO_VECTOR_DIMENSIONS = 1;
/** Cosine similarity below which a passage has nothing to do with the question (EmbeddingGemma). */
const MIN_SIMILARITY = 0.25;
/** From here on, the meaning alone is enough. Greetings reach about 0.3 on any file. */
const CLEAR_SIMILARITY = 0.34;
/** From here on, the question is surely about the files. "What is an MRI scan?" reaches 0.40. */
const SURE_SIMILARITY = 0.47;

/** Words that say nothing about which file is meant. */
const COMMON = new Set(
  (
    'about also come could does doing give good have hello help here just know like make many more much ' +
    'need please show some tell thank thanks that them then there these they this want what when where ' +
    'which will with would your bana beni için kadar merhaba nasıl nasılsın neden nedir teşekkürler'
  ).split(' '),
);

/** True when a passage has a word from the question that can point to a file. */
function sharesWord(query: string, text: string): boolean {
  const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const inText = words(text);
  return words(query).some((w) => w.length >= 4 && !COMMON.has(w) && inText.some((t) => t.startsWith(w)));
}

/**
 * Keeps only passages close to the best match. Filling up with weak ones would send unrelated
 * people's data to the cloud. A greeting is a little similar to every file, so when even the best
 * passage is weak, a passage also has to share a word with the question.
 */
export function pickRelevant<T extends { text: string }>(
  query: string,
  rows: T[],
  similarity: (row: T) => number,
): T[] {
  const best = Math.max(...rows.map(similarity));
  const close = rows.filter((r) => similarity(r) >= Math.max(MIN_SIMILARITY, best * 0.6));
  return best >= CLEAR_SIMILARITY ? close : close.filter((r) => sharesWord(query, r.text));
}

interface Row {
  [key: string]: unknown;
  id: string;
  folder: string;
  path: string;
  heading: string;
  text: string;
  sha256: string;
  vector: number[];
}

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

async function readPdf(path: string): Promise<string> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(await readFile(path)) });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    pages.push(content.items.map((x) => ('str' in x ? x.str + (x.hasEOL ? '\n' : '') : '')).join(''));
  }
  await task.destroy();
  return pages.join('\n\n');
}

/** Authorized folders, their index in LanceDB, and hybrid search over them. */
export class Workspace {
  private table?: lancedb.Table;
  private readonly state = new Map<string, Omit<FolderInfo, 'path' | 'tag'>>();
  private readonly watchers = new Map<string, FSWatcher>();
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly db: Db,
    private readonly connection: lancedb.Connection,
    private readonly embedder: Embedder | undefined,
  ) {}

  static async open(db: Db, dir: string, embedder?: Embedder): Promise<Workspace> {
    const w = new Workspace(db, await lancedb.connect(dir), embedder);
    // One table per embedder, because vectors of different models cannot be mixed.
    const name = embedder ? 'chunks_embeddinggemma' : 'chunks_keywords';
    const dims = embedder?.dimensions ?? NO_VECTOR_DIMENSIONS;
    const text = (n: string) => new Field(n, new Utf8(), false);
    const schema = new Schema([
      ...['id', 'folder', 'path', 'heading', 'text', 'sha256'].map(text),
      new Field('vector', new FixedSizeList(dims, new Field('item', new Float32(), true)), false),
    ]);
    if ((await w.connection.tableNames()).includes(name)) w.table = await w.connection.openTable(name);
    else {
      w.table = await w.connection.createEmptyTable(name, schema);
      await w.table.createIndex('text', { config: lancedb.Index.fts() });
    }
    return w;
  }

  get searchName(): string {
    return this.embedder
      ? `Hybrid: ${this.embedder.name} + keywords, merged with RRF`
      : 'Keywords only (embedding model not installed)';
  }

  private folderRows(): { path: string; tag: Tag }[] {
    return this.db.prepare('SELECT path, tag FROM folders ORDER BY path').all() as {
      path: string;
      tag: Tag;
    }[];
  }

  folders(): FolderInfo[] {
    return this.folderRows().map((f) => ({
      ...f,
      ...(this.state.get(f.path) ?? { files: 0, chunks: 0, status: 'indexing' as const, ignored: [] }),
    }));
  }

  async addFolder(path: string, tag: Tag = 'internal'): Promise<void> {
    const real = await realpath(path);
    if (!(await lstat(real)).isDirectory()) throw new Error('Not a folder');
    this.db
      .prepare(
        'INSERT INTO folders (path, tag) VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET tag = excluded.tag',
      )
      .run(real, tag);
    await this.index(real);
  }

  setTag(path: string, tag: Tag): void {
    this.db.prepare('UPDATE folders SET tag = ? WHERE path = ?').run(tag, path);
  }

  async removeFolder(path: string): Promise<void> {
    this.db.prepare('DELETE FROM folders WHERE path = ?').run(path);
    this.watchers.get(path)?.close();
    this.watchers.delete(path);
    this.state.delete(path);
    await this.serial(() => this.table!.delete(`folder = ${quote(path)}`));
  }

  /** Index writes run one at a time. */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async walk(root: string, ignored: string[]): Promise<string[]> {
    const nested = this.folderRows()
      .map((f) => f.path)
      .filter((p) => p !== root && p.startsWith(root + sep));
    const files: string[] = [];
    const visit = async (dir: string): Promise<void> => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        const rel = relative(root, full).split(sep).join('/');
        if (ALWAYS_IGNORED.includes(entry.name) || nested.includes(full)) continue;
        if (
          ignored.some(
            (g) =>
              matchesGlob(rel, g) ||
              matchesGlob(rel, `${g.replace(/\/$/, '')}/**`) ||
              rel === g.replace(/\/$/, ''),
          )
        )
          continue;
        // Links are skipped: they could point outside the authorized folder.
        if (entry.isDirectory()) await visit(full);
        else if (entry.isFile() && SUPPORTED.test(full)) files.push(full);
      }
    };
    await visit(root);
    return files;
  }

  /** Re-indexes a folder. Chunks whose SHA-256 did not change keep their stored vectors. */
  index(root: string): Promise<void> {
    return this.serial(async () => {
      const before = this.state.get(root);
      this.state.set(root, { files: 0, chunks: 0, ignored: [], ...before, status: 'indexing' });
      try {
        const ignoreFile = join(root, '.promptshieldignore');
        const ignored = existsSync(ignoreFile)
          ? (await readFile(ignoreFile, 'utf8'))
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter((l) => l && !l.startsWith('#'))
          : [];
        const files = await this.walk(root, ignored);
        const old = (await this.table!.query()
          .where(`folder = ${quote(root)}`)
          .toArray()) as Row[];
        const oldById = new Map(old.map((r) => [r.id, r]));
        const fresh: Omit<Row, 'vector'>[] = [];
        const keep = new Set<string>();
        for (const path of files) {
          if ((await lstat(path)).size > MAX_FILE) continue;
          const text = /\.pdf$/i.test(path) ? await readPdf(path) : await readFile(path, 'utf8');
          for (const [i, p] of chunkText(path, text).entries()) {
            const id = `${path}#${i}#${p.sha256}`;
            keep.add(id);
            if (!oldById.has(id)) fresh.push({ id, folder: root, path, ...p });
          }
        }
        const gone = old.filter((r) => !keep.has(r.id)).map((r) => quote(r.id));
        for (let i = 0; i < gone.length; i += 200)
          await this.table!.delete(`id IN (${gone.slice(i, i + 200).join(', ')})`);
        if (fresh.length) {
          const vectors = this.embedder
            ? await this.embedder.embed(
                fresh.map((r) => `${r.heading}\n${r.text}`),
                'document',
              )
            : fresh.map(() => [0]);
          await this.table!.add(fresh.map((r, i) => ({ ...r, vector: vectors[i]! })));
        }
        if (fresh.length || gone.length) await this.table!.optimize();
        this.state.set(root, {
          files: files.length,
          chunks: keep.size,
          ignored,
          status: 'ready',
          indexedAt: new Date().toISOString(),
        });
        this.watch(root);
      } catch (e) {
        this.state.set(root, {
          files: 0,
          chunks: 0,
          ignored: [],
          status: 'error',
          error: e instanceof Error ? e.message : String(e),
        });
      }
    });
  }

  private watch(root: string): void {
    if (this.watchers.has(root)) return;
    let timer: NodeJS.Timeout | undefined;
    const watcher = watch(root, { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(() => void this.index(root), 400);
    });
    watcher.on('error', () => this.watchers.delete(root));
    this.watchers.set(root, watcher);
  }

  async retrieve({ query, k = 3 }: RetrieveRequest): Promise<RetrieveResponse> {
    const tags = new Map(this.folderRows().map((f) => [f.path, f.tag]));
    if (!query.trim() || tags.size === 0) return { chunks: [] };
    // Punctuation has a meaning in the query language, so only words are passed on.
    const words = (query.match(/[\p{L}\p{N}_-]+/gu) ?? []).join(' ');
    const base = this.table!.query().fullTextSearch(words, { columns: ['text'] });
    let similarity: ((r: Row) => number) | undefined;
    let rows: (Row & { _relevance_score?: number; _score?: number })[];
    if (this.embedder) {
      const [vector] = await this.embedder.embed([query], 'query');
      similarity = (r) => Array.from(r.vector).reduce((sum, x, i) => sum + x * vector![i]!, 0);
      rows = await base
        .nearestTo(vector!)
        .distanceType('cosine')
        .rerank(await lancedb.rerankers.RRFReranker.create())
        .limit(k * 4)
        .toArray();
    } else rows = await base.limit(k * 4).toArray();

    if (similarity) rows = pickRelevant(query, rows, similarity);
    else {
      const best = Math.max(...rows.map((r) => r._score ?? 0));
      rows = rows.filter((r) => (r._score ?? 0) >= best * 0.45);
    }
    const chunks: Chunk[] = [];
    for (const r of rows) {
      const tag = tags.get(r.folder);
      // One passage per file keeps the context short; a folder removed meanwhile is never used.
      if (!tag || chunks.length >= k || chunks.some((c) => c.docPath === r.path)) continue;
      chunks.push({
        id: r.id,
        docPath: r.path,
        heading: r.heading || basename(r.path),
        text: r.text,
        tag,
        score: r._relevance_score ?? r._score ?? 0,
        sha256: r.sha256,
      });
    }
    const weak = similarity !== undefined && Math.max(...rows.map(similarity)) < SURE_SIMILARITY;
    return { chunks, weak: weak && chunks.length > 0 };
  }

  close(): void {
    for (const w of this.watchers.values()) w.close();
    this.table?.close();
    this.connection.close();
  }
}
