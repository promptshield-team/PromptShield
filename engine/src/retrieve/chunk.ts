import { createHash } from 'node:crypto';

const MAX = 1400;
const CODE = /\.(?:ts|tsx|js|jsx|py|java|go|rs|c|h|cpp|cs|rb|php|kt|swift|sql|sh)$/i;
export const SUPPORTED =
  /\.(?:md|txt|pdf|json|env|log|ya?ml|ts|tsx|js|jsx|py|java|go|rs|c|h|cpp|cs|rb|php|kt|swift|sql|sh)$|(?:^|\/)\.env(?:\.\w+)?$/i;

export interface Piece {
  heading: string;
  text: string;
  sha256: string;
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/** Cuts long sections at blank lines, then at line ends, so that no piece is longer than MAX. */
function fit(text: string): string[] {
  const out: string[] = [];
  let current = '';
  const flush = () => {
    if (current.trim()) out.push(current.trim());
    current = '';
  };
  for (const part of text.split(/(?<=\n\s*\n)/)) {
    for (const line of part.length > MAX ? part.split(/(?<=\n)/) : [part]) {
      if (current.length + line.length > MAX) flush();
      if (line.length > MAX) for (let i = 0; i < line.length; i += MAX) out.push(line.slice(i, i + MAX));
      else current += line;
    }
  }
  flush();
  return out;
}

/** Documents are split at headings and code at top-level definitions (FR-3). */
export function chunkText(path: string, text: string): Piece[] {
  const boundary = CODE.test(path)
    ? /^(?=(?:export\s+|public\s+|async\s+|default\s+)*(?:function|class|interface|def|func|fn|type|enum)\b)/m
    : /^(?=#{1,4}\s)/m;
  return text
    .replace(/\r\n/g, '\n')
    .split(boundary)
    .flatMap((section) => {
      const first = section.trimStart().split('\n')[0]?.trim() ?? '';
      const heading =
        CODE.test(path) || /^#{1,4}\s/.test(first) ? first.replace(/^#+\s*/, '').slice(0, 80) : '';
      return fit(section).map((piece) => ({ heading, text: piece, sha256: sha(`${heading}\n${piece}`) }));
    });
}
