import {
  applyVoiceWords,
  cleanVoiceWords,
  VOICE_WORD_FROM_MAX,
  VOICE_WORD_TO_MAX,
  VOICE_WORDS_MAX,
  type VoiceWord,
} from '@frog/shared';
import { useState, type FormEvent } from 'react';
import { updateSettings } from '../data/actions';
import { useData } from '../data/store';
import { CloseIcon } from './Icons';

/**
 * Settings → Voice: words Siri mishears and how to write them. Applied to
 * everything said through the voice Shortcuts (new tasks, names, renames).
 */
export function VoiceWords() {
  const words = useData((s) => s.settings.voiceWords) ?? [];
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [trial, setTrial] = useState('');

  const save = (next: VoiceWord[]) => updateSettings({ voiceWords: cleanVoiceWords(next) });

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!from.trim() || !to.trim()) return;
    save([...words, { from, to }]);
    setFrom('');
    setTo('');
  };

  const edit = (i: number, patch: Partial<VoiceWord>) => {
    const next = words.map((w, j) => (j === i ? { ...w, ...patch } : w));
    // An emptied field removes the row rather than saving half a pair.
    save(next.filter((w) => w.from.trim() && w.to.trim()));
  };

  const full = words.length >= VOICE_WORDS_MAX;
  return (
    <>
      <h2 className="settings__group">Voice</h2>
      <div className="setting voice-words">
        <div className="setting__text">
          <span className="setting__label">Voice words</span>
          <span className="setting__hint">
            Words Siri gets wrong, and how Frog should write them, e.g. “ace core” → “Acecore”.
            Whole words, any case. Used by the watch and Siri Shortcuts.
          </span>
        </div>

        {words.length > 0 && (
          <ul className="voice-words__list" aria-label="Voice words">
            {words.map((w, i) => (
              <li key={`${w.from}\u0000${i}`} className="voice-words__row">
                <input
                  className="field"
                  aria-label="Heard"
                  defaultValue={w.from}
                  maxLength={VOICE_WORD_FROM_MAX}
                  onBlur={(e) => e.target.value !== w.from && edit(i, { from: e.target.value })}
                />
                <span className="voice-words__arrow" aria-hidden="true">
                  →
                </span>
                <input
                  className="field"
                  aria-label={`Write “${w.from}” as`}
                  defaultValue={w.to}
                  maxLength={VOICE_WORD_TO_MAX}
                  onBlur={(e) => e.target.value !== w.to && edit(i, { to: e.target.value })}
                />
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remove “${w.from}”`}
                  onClick={() => save(words.filter((_, j) => j !== i))}
                >
                  <CloseIcon size={18} />
                </button>
              </li>
            ))}
          </ul>
        )}

        <form className="voice-words__row voice-words__add" onSubmit={add}>
          <input
            className="field"
            aria-label="Heard"
            placeholder="Heard"
            value={from}
            maxLength={VOICE_WORD_FROM_MAX}
            disabled={full}
            onChange={(e) => setFrom(e.target.value)}
          />
          <span className="voice-words__arrow" aria-hidden="true">
            →
          </span>
          <input
            className="field"
            aria-label="Write as"
            placeholder="Write as"
            value={to}
            maxLength={VOICE_WORD_TO_MAX}
            disabled={full}
            onChange={(e) => setTo(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn--secondary btn--small"
            disabled={full || !from.trim() || !to.trim()}
          >
            Add
          </button>
        </form>

        <label className="voice-words__try">
          <span className="setting__hint">Try a sentence</span>
          <input
            className="field"
            placeholder="call the ace core team tomorrow"
            value={trial}
            onChange={(e) => setTrial(e.target.value)}
          />
        </label>
        {trial.trim() && (
          <p className="voice-words__result" aria-live="polite">
            {applyVoiceWords(trial, words)}
          </p>
        )}
      </div>
    </>
  );
}
