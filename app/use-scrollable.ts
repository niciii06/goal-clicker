'use client';
import { useEffect, useState } from 'react';

/**
 * Tells whether an element really scrolls (its content is taller than its box). A scroll region should be a keyboard stop only then: Chromium makes every
 * scroller focusable by itself, WebKit and Firefox do not, so the region carries `tabIndex={0}` while it overflows and no tab stop otherwise.
 * The check runs without polling when the element's own box changes (width, text size, viewport), when the layout of its direct children changes while the
 * box stays fixed (a larger font, wrapping), when its content changes (children added or removed, text edited) and on a window resize.
 */
export function useScrollable<T extends HTMLElement>() {
  const [el, attach] = useState<T | null>(null), [scrollable, setScrollable] = useState(false);
  useEffect(() => {
    if (!el) return;
    const measure = () => setScrollable(el.scrollHeight > el.clientHeight + 1);
    // Observing starts with a first callback, so the initial state is measured too. The element and its direct children are watched; a child grows when its
    // text does, even if the scroll box itself keeps its size. Children that come and go are re-registered by the content observer.
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    const watch = () => { if (!resize) return; resize.disconnect(); resize.observe(el); for (const child of Array.from(el.children)) resize.observe(child); };
    watch();
    const content = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver((records) => { if (records.some((r) => r.type === 'childList' && r.target === el)) watch(); measure(); });
    content?.observe(el, { childList: true, subtree: true, characterData: true });
    window.addEventListener('resize', measure);
    if (!resize) measure();
    return () => { resize?.disconnect(); content?.disconnect(); window.removeEventListener('resize', measure); };
  }, [el]);
  return { attach, scrollable, tabIndex: scrollable ? 0 : undefined } as const;
}
