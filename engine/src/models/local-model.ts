import type { ChatMessage, Change, Inference } from '../contracts';

export interface EditProposal {
  edits: Change[];
  /** Attributes whose clue the task needs, for example "her" in a reply about one person. */
  keep: string[];
}

/** The one local model behind the preview, the minimizer and Local only answers. */
export interface LocalModel {
  name: string;
  isMock: boolean;
  /** Loads the model early, if it needs loading. */
  warm?(): Promise<void>;
  /** True when a question can be answered without the user's files, such as "What is an IBAN?". */
  isGeneral?(question: string): Promise<boolean>;
  /** Plays attacker: what can be inferred from this text? */
  guess(text: string, disclosed: string[]): Promise<Inference[]>;
  proposeEdits(task: string, text: string, open: Inference[]): Promise<EditProposal>;
  answer(messages: ChatMessage[], signal?: AbortSignal): AsyncIterable<string>;
}
