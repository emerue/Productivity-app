import { useCallback, useState } from 'react';
import { readLocal, writeLocal } from './storage';

/**
 * Whether "Other lists" (the non-focus lists) is expanded. Collapsed by default;
 * remembered per device and shared by the sidebar and the Lists screen.
 */
export function useOtherListsOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => readLocal('otherListsOpen') === '1');
  const set = useCallback((next: boolean) => {
    setOpen(next);
    writeLocal('otherListsOpen', next ? '1' : null);
  }, []);
  return [open, set];
}
