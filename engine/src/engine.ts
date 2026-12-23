import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { CloudProvider, Inference, RestoreSegment, Span } from './contracts';
import { type ContextDetector, detect, withRules } from './detect';
import { contextRules } from './detect/context-rules';
import { Egress, listOllamaModels, OllamaModel } from './egress';
import { minimize } from './minimize';
import type { LocalModel } from './models/local-model';
import { MockLocalModel } from './models/mock';
import { type Embedder, loadEmbedder, loadPrivacyFilter } from './models/onnx';
import { Pipeline } from './pipeline';
import { ReceiptLog } from './receipts';
import { restoreAll } from './restore';
import { Workspace } from './retrieve';
import { SettingsStore } from './settings';
import { type Db, openDb } from './storage/db';
import { TokenVault } from './vault';

export interface EngineOptions {
  dataDir: string;
  /** Folder with the ONNX models. Without it the labelled stand-ins are used. */
  modelsDir?: string;
  /** 32 bytes from the OS keychain. */
  vaultKey: Buffer;
  apiKeys?: Partial<Record<CloudProvider, string>>;
  /** Tests pass their own model so that they never depend on Ollama. */
  localModel?: LocalModel;
}

export interface ConversationSummary {
  id: string;
  title: string;
  created: number;
}

export interface TestResult {
  spans: (Span & { placeholder: string })[];
  outgoing: string;
  inferences: Inference[];
  detectMs: number;
}

export class Engine {
  private readonly keys: Partial<Record<CloudProvider, string | undefined>>;

  private constructor(
    private readonly options: EngineOptions,
    readonly db: Db,
    readonly workspace: Workspace,
    readonly layer2: ContextDetector,
    readonly settings: SettingsStore,
    readonly vault: TokenVault,
    readonly receipts: ReceiptLog,
    readonly pipeline: Pipeline,
    keys: Partial<Record<CloudProvider, string | undefined>>,
  ) {
    this.keys = keys;
  }

  static async open(options: EngineOptions): Promise<Engine> {
    mkdirSync(options.dataDir, { recursive: true, mode: 0o700 });
    const db = openDb(join(options.dataDir, 'promptshield.db'));
    const [embedder, filter]: [Embedder | undefined, ContextDetector | undefined] = options.modelsDir
      ? await Promise.all([loadEmbedder(options.modelsDir), loadPrivacyFilter(options.modelsDir)])
      : [undefined, undefined];
    const layer2 = filter ? withRules(filter, contextRules) : contextRules;
    const workspace = await Workspace.open(db, join(options.dataDir, 'index'), embedder);
    const settings = new SettingsStore(db);
    const vault = new TokenVault(db, options.vaultKey);
    const receipts = new ReceiptLog(db);
    const keys: Partial<Record<CloudProvider, string | undefined>> = { ...options.apiKeys };
    const pipeline = new Pipeline({
      db,
      retrieve: (req) => workspace.retrieve(req),
      layer2,
      localModel: () => pickLocalModel(options, settings),
      vault,
      egress: new Egress((p) => keys[p]),
      receipts,
      settings,
    });
    const engine = new Engine(options, db, workspace, layer2, settings, vault, receipts, pipeline, keys);
    for (const f of workspace.folders()) void workspace.index(f.path);
    void pickLocalModel(options, settings)
      .then((model) => model.warm?.())
      .catch(() => undefined); // The first question reports the problem.
    return engine;
  }

  setKey(provider: CloudProvider, key: string | undefined): void {
    this.keys[provider] = key;
  }

  async status() {
    const [ollama, model] = await Promise.all([
      listOllamaModels(),
      pickLocalModel(this.options, this.settings).catch(() => undefined),
    ]);
    return {
      ollama,
      localModel: model
        ? { name: model.name, isMock: model.isMock }
        : { name: 'Not available', isMock: false },
      detector: { name: this.layer2.name, isModel: this.layer2.isModel },
      search: this.workspace.searchName,
      keys: Object.entries(this.keys).flatMap(([provider, key]) => (key ? [provider] : [])),
    };
  }

  conversations(): ConversationSummary[] {
    const rows = this.db
      .prepare('SELECT id, title, created FROM conversations ORDER BY created DESC')
      .all() as ConversationSummary[];
    return rows.map((c) => ({ ...c, title: this.restore(c.id, c.title).text }));
  }

  conversation(id: string): { role: string; segments: RestoreSegment[]; meta: Record<string, unknown> }[] {
    const rows = this.db
      .prepare('SELECT role, masked, meta FROM messages WHERE conversation = ? ORDER BY id')
      .all(id) as {
      role: string;
      masked: string;
      meta: string;
    }[];
    return rows.map((m) => ({
      role: m.role,
      segments: this.restore(id, m.masked).segments,
      meta: JSON.parse(m.meta) as Record<string, unknown>,
    }));
  }

  deleteConversation(id: string): void {
    this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
    this.vault.forget(id);
  }

  restore(conversation: string, text: string) {
    return restoreAll(text, (p) => this.vault.lookup(conversation, p));
  }

  detect(text: string) {
    return detect({ text, customTerms: this.settings.get().customTerms }, this.layer2);
  }

  /** Runs the preview and the minimizer on a text that is already masked, for the evaluation. */
  async minimizeText(task: string, draft: string) {
    const model = await pickLocalModel(this.options, this.settings);
    return minimize({ conversationId: 'eval', task, draft, spans: [], mode: 'minimized' }, model);
  }

  /** The text a mode would send, for the evaluation harness. Nothing is sent or kept. */
  async outgoing(task: string, context: string, mode: 'masked' | 'minimized'): Promise<string> {
    const conversationId = `eval-${crypto.randomUUID()}`;
    const text = `Task: ${task}\n\nContext:\n${context}`;
    try {
      const { spans } = await this.detect(text);
      const masked = this.vault.pseudonymize({ conversationId, text, spans }).text;
      if (mode === 'masked') return masked;
      const model = await pickLocalModel(this.options, this.settings);
      return (await minimize({ conversationId, task, draft: masked, spans: [], mode }, model)).draft;
    } finally {
      this.vault.forget(conversationId);
    }
  }

  /** Test page (FR-25): shows the protection for a pasted text. Nothing is sent or kept. */
  async test(text: string): Promise<TestResult> {
    const conversationId = `test-${crypto.randomUUID()}`;
    const began = performance.now();
    try {
      const { spans } = await this.detect(text);
      const detectMs = Math.round(performance.now() - began);
      const outgoing = this.vault.pseudonymize({ conversationId, text, spans }).text;
      const model = await pickLocalModel(this.options, this.settings);
      const preview = await minimize(
        { conversationId, task: '', draft: outgoing, spans: [], mode: 'masked' },
        model,
      );
      return {
        spans: spans.map((s) => ({
          ...s,
          placeholder: this.vault.placeholderFor(conversationId, s.type, s.text),
        })),
        outgoing,
        inferences: preview.inferences,
        detectMs,
      };
    } finally {
      this.vault.forget(conversationId);
    }
  }

  close(): void {
    this.workspace.close();
    this.db.close();
  }
}

/** A chosen model that is missing is an error, never a silent switch to another one. */
async function pickLocalModel(options: EngineOptions, settings: SettingsStore): Promise<LocalModel> {
  if (options.localModel) return options.localModel;
  const chosen = settings.get().localModel;
  if (chosen === 'mock') return new MockLocalModel();
  const { running, models } = await listOllamaModels();
  if (chosen === 'auto') {
    const gemma =
      models.find((m) => m.startsWith('gemma4:e2b')) ?? models.find((m) => m.startsWith('gemma4'));
    return gemma ? new OllamaModel(gemma) : new MockLocalModel();
  }
  if (!running) throw new Error('Ollama is not running, so the local model is not available.');
  if (!models.includes(chosen)) throw new Error(`The local model ${chosen} is not installed in Ollama.`);
  return new OllamaModel(chosen);
}
