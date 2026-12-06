'use client';

import { useEffect } from 'react';

/** What fades up into view: each block of a page section, each agent in the directory, and the footer lines. */
export const REVEAL = 'main section > *, main .agent, footer > div > *';

/**
 * Fades blocks up as they scroll into view. The head script in layout.tsx hides them before the first paint (only when
 * motion is allowed); this reveals each one once, in page order, a beat apart. New blocks, like the directory once it
 * loads or the next page after a link, are picked up as they appear.
 */
export function ScrollReveal() {
  useEffect(() => {
    const root = document.documentElement;
    (window as { __reveal?: boolean }).__reveal = true;
    if (!root.classList.contains('reveal-ready')) return;

    const pending = new Set<Element>();
    const show = (el: Element) => {
      el.classList.add('is-in');
      io.unobserve(el);
      pending.delete(el);
    };
    // A jump (an anchor link, the End key) can carry a block from below the view to above it without it ever counting
    // as visible, so the observer never fires. Show those at once, so no gap is left above.
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => pending.forEach((el) => (!el.isConnected ? pending.delete(el) : el.getBoundingClientRect().bottom < 0 && show(el))));
    };

    const io = new IntersectionObserver(
      (entries) => {
        const shown = entries
          .filter((e) => e.isIntersecting)
          .map((e) => e.target as HTMLElement)
          .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
        shown.forEach((el, i) => {
          el.style.setProperty('--reveal-delay', `${Math.min(i * 80, 400)}ms`);
          show(el);
        });
      },
      { rootMargin: '0px 0px -40px 0px' },
    );

    const watched = new WeakSet<Element>();
    const scan = () =>
      document.querySelectorAll(REVEAL).forEach((el) => {
        if (watched.has(el) || el.classList.contains('is-in')) return;
        watched.add(el);
        pending.add(el);
        io.observe(el);
      });

    scan();
    const mo = new MutationObserver(scan);
    mo.observe(document.body, { childList: true, subtree: true });
    addEventListener('scroll', onScroll, { passive: true });
    return () => {
      removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
      io.disconnect();
      mo.disconnect();
    };
  }, []);

  return null;
}
