/**
 * Voice words: fixes for words Siri mishears ("ace core" → "Acecore"),
 * kept in Settings and applied to everything said through /api/voice.
 * Whole words or phrases, any case; spaces in "heard" also match hyphens.
 */

export interface VoiceWord {
  from: string;
  to: string;
}

export const VOICE_WORDS_MAX = 200;
export const VOICE_WORD_FROM_MAX = 60;
export const VOICE_WORD_TO_MAX = 100;

const key = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\s-]+/g, ' ')
    .trim();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Trimmed, non-empty, one entry per "heard" phrase (the last one wins), within limits. */
export function cleanVoiceWords(words: readonly VoiceWord[]): VoiceWord[] {
  const byKey = new Map<string, VoiceWord>();
  for (const w of words) {
    const from = w.from.replace(/\s+/g, ' ').trim().slice(0, VOICE_WORD_FROM_MAX);
    const to = w.to.replace(/\s+/g, ' ').trim().slice(0, VOICE_WORD_TO_MAX);
    if (!key(from) || !to) continue;
    byKey.delete(key(from));
    byKey.set(key(from), { from, to });
  }
  return [...byKey.values()].slice(-VOICE_WORDS_MAX);
}

/** Replaces every heard phrase in one pass; longer phrases win over shorter ones inside them. */
export function applyVoiceWords(text: string, words: readonly VoiceWord[] | undefined): string {
  if (!words?.length) return text;
  const table = new Map<string, string>();
  for (const w of words) if (key(w.from) && w.to) table.set(key(w.from), w.to);
  if (table.size === 0) return text;
  const alternation = [...table.keys()]
    .sort((a, b) => b.length - a.length)
    .map((k) => k.split(' ').map(escape).join('[\\s-]+'))
    .join('|');
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternation})(?![\\p{L}\\p{N}])`, 'giu');
  return text.replace(re, (m) => table.get(key(m)) ?? m);
}
