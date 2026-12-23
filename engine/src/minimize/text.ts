const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whole words only: "he" is not in "the". */
export function wholeWords(part: string, flags: string): RegExp {
  const before = /^[\p{L}\p{N}_]/u.test(part) ? '(?<![\\p{L}\\p{N}_])' : '';
  const after = /[\p{L}\p{N}_]$/u.test(part) ? '(?![\\p{L}\\p{N}_])' : '';
  return new RegExp(`${before}${escape(part)}${after}`, flags);
}

export const mentions = (text: string, part: string): boolean =>
  part.trim() !== '' && wholeWords(part.trim(), 'iu').test(text);
