import { describe, expect, it } from 'vitest';
import { applyVoiceWords, cleanVoiceWords, VOICE_WORDS_MAX } from '../src/voicewords.js';

const words = [
  { from: 'ace core', to: 'Acecore' },
  { from: 'abzurd', to: 'ABZUURD' },
  { from: 'core', to: 'CORE' },
];

describe('applyVoiceWords', () => {
  it('replaces whole words and phrases in any case', () => {
    expect(applyVoiceWords('Call the Ace Core team about abzurd', words)).toBe(
      'Call the Acecore team about ABZUURD',
    );
  });

  it('prefers the longer phrase and never re-replaces its own output', () => {
    expect(applyVoiceWords('ace core and core', words)).toBe('Acecore and CORE');
  });

  it('matches hyphens and extra spaces between words, and keeps punctuation', () => {
    expect(applyVoiceWords('ace-core, then ace   core’s launch.', words)).toBe(
      'Acecore, then Acecore’s launch.',
    );
  });

  it('leaves parts of other words alone', () => {
    expect(applyVoiceWords('hardcore abzurdity', words)).toBe('hardcore abzurdity');
  });

  it('treats regex characters in a phrase as text', () => {
    expect(applyVoiceWords('ask c plus plus (c++) people', [{ from: 'c++', to: 'C++' }])).toBe(
      'ask c plus plus (C++) people',
    );
    expect(applyVoiceWords('x.y', [{ from: 'x.y', to: 'XY' }])).toBe('XY');
    expect(applyVoiceWords('xzy', [{ from: 'x.y', to: 'XY' }])).toBe('xzy');
  });

  it('does nothing without words', () => {
    expect(applyVoiceWords('ace core', undefined)).toBe('ace core');
    expect(applyVoiceWords('ace core', [])).toBe('ace core');
  });
});

describe('cleanVoiceWords', () => {
  it('trims, drops empty pairs and keeps the last entry per phrase', () => {
    expect(
      cleanVoiceWords([
        { from: '  ace  core ', to: 'AceCore' },
        { from: '', to: 'x' },
        { from: 'y', to: '  ' },
        { from: 'Ace-Core', to: ' Acecore ' },
      ]),
    ).toEqual([{ from: 'Ace-Core', to: 'Acecore' }]);
  });

  it('keeps at most the limit', () => {
    const many = Array.from({ length: VOICE_WORDS_MAX + 5 }, (_, i) => ({
      from: `w${i}`,
      to: 'x',
    }));
    expect(cleanVoiceWords(many)).toHaveLength(VOICE_WORDS_MAX);
  });
});
