import { modeLists } from '@frog/shared';
import { setMode } from '../data/actions';
import { useData } from '../data/store';
import { useModeList } from '../lib/daily';
import { ChevronRight } from './Icons';

/**
 * The mode pill: All lists or one focus list. A native select underneath, so
 * on a phone it opens the system picker (fastest to use one-handed).
 */
export function ModeSwitcher() {
  const lists = useData((s) => s.lists);
  const current = useModeList();
  const options = modeLists(lists);
  return (
    <label className="mode">
      <span className="mode__name">{current?.name ?? 'All lists'}</span>
      <ChevronRight className="mode__chevron" size={16} />
      <select
        className="mode__select"
        aria-label="Mode"
        value={current?.id ?? ''}
        onChange={(e) => setMode(e.target.value || null)}
      >
        <option value="">All lists</option>
        {options.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
        {options.length === 0 && (
          <option disabled value="none">
            Make a list a focus list to use it as a mode
          </option>
        )}
      </select>
    </label>
  );
}
