'use client';
import { useEffect, useState } from 'react';

/**
 * Tells whether an element really scrolls (its content is taller than its box). A scroll region should be a keyboard stop only then: Chromium makes every
 * scroller focusable by itself, WebKit and Firefox do not, so the region carries `tabIndex={0}` while it overflows and no tab stop otherwise.
 * The check runs when the element's own box changes (width, text size, viewport), when its content changes and on a window resize, without polling.
 */
export function useScrollable<T extends HTMLElement>() {
  const [el, attach] = useState<T | null>(null), [scrollable, setScrollable] = useState(false);
  useEffect(() => {
    if (!el) return;
    const measure = () => setScrollable(el.scrollHeight > el.clientHeight + 1);
    // Observing starts with a first callback, so the initial state is measured too.
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    resize?.observe(el);
    const content = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(measure);
    content?.observe(el, { childList: true, subtree: true, characterData: true });
    window.addEventListener('resize', measure);
    if (!resize) measure();
    return () => { resize?.disconnect(); content?.disconnect(); window.removeEventListener('resize', measure); };
  }, [el]);
  return { attach, scrollable, tabIndex: scrollable ? 0 : undefined } as const;
}
