/**
 * The six engine contracts (retrieve, detect, minimize, pseudonymize, send, restore).
 * Modules talk to each other only through these shapes. Changing one affects
 * other members, so agree on it first and raise the version.
 */
export const CONTRACT_VERSION = '0.3.0';

export type Mode = 'local' | 'masked' | 'minimized';
export type Tag = 'public' | 'internal' | 'private';

export const ENTITY_TYPES = [
  'PERSON',
  'ORG',
  'EMAIL',
  'PHONE',
  'ADDRESS',
  'DATE',
  'IBAN',
  'CARD',
  'TCKN',
  'IP',
  'PATH',
  'API_KEY',
  'SECRET',
  'CUSTOM',
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

// 1. retrieve
export interface Chunk {
  id: string;
  docPath: string;
  text: string;
  tag: Tag;
  score: number;
  sha256: string;
  heading?: string;
}
export interface RetrieveRequest {
  query: string;
  k?: number;
}
export interface RetrieveResponse {
  chunks: Chunk[];
  /** Even the best passage is only loosely related, so the question may not be about the files. */
  weak?: boolean;
}

// 2. detect
export interface Span {
  start: number;
  end: number;
  text: string;
  type: EntityType;
  layer: 1 | 2;
  confidence?: number;
}
export interface DetectRequest {
  text: string;
  customTerms?: string[];
}
export interface DetectResponse {
  spans: Span[];
  /** True when the text holds a secret we recognise but cannot safely cut out. Forces Local only. */
  unprotectable: boolean;
}

// 3. minimize (privacy preview + minimizer). The draft is already pseudonymized, so the
// preview judges what would really leave the computer.
export type InferenceStatus = 'open' | 'removed' | 'needed';
export interface Inference {
  attribute: string;
  guess: string;
  confidence: 'low' | 'medium' | 'high';
  evidence: string[];
  status?: InferenceStatus;
}
export interface Change {
  from: string;
  to: string | null;
}
export interface MinimizeRequest {
  conversationId: string;
  task: string;
  draft: string;
  spans: Span[];
  mode: Mode;
  /** Passages from Public files. A word that they use, such as "medical leave", is not a private clue. */
  publicText?: string;
}
export interface MinimizeResponse {
  draft: string;
  /** Every guess from round 1, with what happened to it, plus new ones found later. */
  inferences: Inference[];
  rounds: 0 | 1 | 2;
  /** How many guesses were still possible after each preview. */
  guessesPerRound: number[];
  changes: Change[];
  previewAvailable: boolean;
}

// 4. pseudonymize (the value-to-placeholder map stays inside the vault)
export interface PseudonymizeRequest {
  conversationId: string;
  text: string;
  spans: Span[];
}
export interface PseudonymizeResponse {
  text: string;
  placeholders: { placeholder: string; type: EntityType }[];
}

// 5. send (egress only)
export type CloudProvider = 'anthropic' | 'openai' | 'google';
/**
 * Two offline providers let the full flow run without an API key. `simulated` gives prewritten
 * answers. `standin` lets the local model answer in place of the cloud: it sees only the text
 * that would be sent, so it shows what protection does to a real answer.
 */
export type Provider = CloudProvider | 'simulated' | 'standin';
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}
export interface SendRequest {
  requestId: string;
  provider: Provider;
  model: string;
  messages: ChatMessage[];
}

// 6. restore (stateful per stream)
export interface RestoreRequest {
  conversationId: string;
  requestId: string;
  delta: string;
  final?: boolean;
}
export interface RestoreSegment {
  text: string;
  /** Set when this text is a real value that was put back on the device. */
  placeholder?: string;
  /** Set when a placeholder was deliberately or necessarily left as it is. */
  unrestored?: 'unknown' | 'url';
}
export interface RestoreResponse {
  text: string;
  unrestored: string[];
  segments: RestoreSegment[];
}
