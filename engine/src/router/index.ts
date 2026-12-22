import type { Chunk, Mode } from '../contracts';

export interface Route {
  mode: Mode;
  /** Set when policy overrode the user's choice. */
  forced?: string;
}

/** FR-7: policy beats preference. Only folder tags and detection decide, never text inside files. */
export function route(selected: Mode, chunks: Pick<Chunk, 'tag'>[], unprotectable: boolean): Route {
  if (selected === 'local') return { mode: 'local' };
  if (chunks.some((c) => c.tag === 'private')) {
    return {
      mode: 'local',
      forced: 'This question uses a file from a Private folder, so it stays on this computer.',
    };
  }
  if (unprotectable) {
    return {
      mode: 'local',
      forced: 'The text contains a secret that cannot be masked safely, so it stays on this computer.',
    };
  }
  return { mode: selected };
}
