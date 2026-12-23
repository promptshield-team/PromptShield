import type { CloudProvider, Mode, Provider } from './contracts';
import type { Db } from './storage/db';

export interface Settings {
  defaultMode: Mode;
  provider: Provider;
  models: Record<CloudProvider, string>;
  /** "auto" uses a Gemma 4 model from Ollama when there is one, otherwise the labelled mock. */
  localModel: string;
  autoSend: boolean;
  customTerms: string[];
}

const DEFAULTS: Settings = {
  defaultMode: 'minimized',
  provider: 'simulated',
  models: { anthropic: 'claude-sonnet-5-6', openai: 'gpt-5.6-terra', google: 'gemini-3.8-flash' },
  localModel: 'auto',
  autoSend: false,
  customTerms: [],
};

const checks: { [K in keyof Settings]: (v: unknown) => boolean } = {
  defaultMode: (v) => v === 'local' || v === 'masked' || v === 'minimized',
  provider: (v) => ['anthropic', 'openai', 'google', 'simulated', 'standin'].includes(v as string),
  models: (v) =>
    typeof v === 'object' &&
    v !== null &&
    ['anthropic', 'openai', 'google'].every((p) => typeof (v as Record<string, unknown>)[p] === 'string'),
  localModel: (v) => typeof v === 'string' && v.length > 0,
  autoSend: (v) => typeof v === 'boolean',
  customTerms: (v) => Array.isArray(v) && v.every((t) => typeof t === 'string'),
};

export class SettingsStore {
  constructor(private readonly db: Db) {}

  get(): Settings {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = 'settings'").get() as
      { value: string } | undefined;
    return { ...DEFAULTS, ...(row ? (JSON.parse(row.value) as Partial<Settings>) : {}) };
  }

  update(patch: Record<string, unknown>): Settings {
    const next: Record<string, unknown> = { ...this.get() };
    for (const [key, value] of Object.entries(patch)) {
      const check = checks[key as keyof Settings];
      if (!check?.(value)) throw new Error(`Invalid setting: ${key}`);
      next[key] = value;
    }
    this.db
      .prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('settings', ?)")
      .run(JSON.stringify(next));
    return next as unknown as Settings;
  }
}
