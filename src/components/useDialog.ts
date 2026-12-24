'use client';
import { useEffect, useRef } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * A dialog usable from the keyboard: Tab stays inside, Esc closes it (`onClose` null: not now, e.g. while exporting),
 * and the focus goes back where it was. Put the returned ref on the dialog's outermost element.
 */
export function useDialog(open: boolean, onClose: (() => void) | null) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const box = ref.current;
    if (box && !box.contains(document.activeElement)) (['input:not([type=checkbox]):not([disabled])', 'select', 'button'].map((q) => box.querySelector<HTMLElement>(q)).find(Boolean) ?? box).focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (!box) return;
      // (a dialog opened over this one has its own keys)
      if (document.activeElement !== document.body && !box.contains(document.activeElement)) return;
      if (e.key === 'Escape' && close.current) {
        e.preventDefault();
        close.current();
      } else if (e.key === 'Tab') {
        const list = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
        if (!list.length) return;
        const [first, last] = [list[0], list[list.length - 1]];
        const at = document.activeElement;
        if (!box.contains(at) || (e.shiftKey ? at === first : at === last)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      before?.focus?.({ preventScroll: true });
    };
  }, [open]);
  return ref;
}
