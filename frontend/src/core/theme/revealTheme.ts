import { flushSync } from 'react-dom';

/**
 * Applies a theme change and lets the new look spread as a circle from the control that caused it.
 * Without View Transitions support, or with reduced motion, the change is instant.
 */
export const revealTheme = (origin: Element, apply: () => void): void => {
  if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    apply();
    return;
  }

  const box = origin.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));

  document
    // The browser takes its "after" picture when this callback returns, so React has to paint inside it.
    // eslint-disable-next-line @eslint-react/dom-no-flush-sync
    .startViewTransition(() => flushSync(apply))
    .ready.then(() =>
      document.documentElement.animate(
        { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 450, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' }
      )
    )
    // Rejects when a quicker second click replaces this transition; the theme is applied either way.
    .catch(() => undefined);
};
