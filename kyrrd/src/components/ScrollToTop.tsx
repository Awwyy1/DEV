import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/** Every route change starts at the top of the page. A link that names a part
    of the next page in its state (the statues page's "This chapter on the walk",
    state { at: 'c6' }) lands on that part instead, below the bars pinned to the
    top of the window. Only such a link does this: any other way of reaching a
    page, and any link within it, behaves as before. */
export default function ScrollToTop() {
  const { pathname, state } = useLocation();
  const at = (state as { at?: unknown } | null)?.at;
  useEffect(() => {
    if (typeof at === 'string') {
      const t = window.setTimeout(() => landOn(at), 0);
      return () => window.clearTimeout(t);
    }
    window.scrollTo(0, 0);
    // on a change of page only, as before; a link within the page clears the
    // state, and must not send the reader back to the top
  }, [pathname]);
  return null;
}

function landOn(id: string) {
  const el = document.getElementById(id);
  if (!el) {
    window.scrollTo(0, 0);
    return;
  }
  el.scrollIntoView({ behavior: 'instant', block: 'start' });
  // step down past each bar pinned over the top of the window (the nav, a
  // page's own bar), then leave a little air above the heading
  let y = 0;
  for (let i = 0; i < 4; i++) {
    const below = document
      .elementsFromPoint(window.innerWidth / 2, y + 1)
      .filter((e) => !el.contains(e) && !e.contains(el) && /fixed|sticky/.test(getComputedStyle(e).position))
      .reduce((b, e) => Math.max(b, e.getBoundingClientRect().bottom), y);
    if (below <= y) break;
    y = below;
  }
  window.scrollBy({ top: -(y + 12), behavior: 'instant' });
}
