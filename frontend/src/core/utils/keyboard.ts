/** Enter key press that is not confirming an IME composition. */
export function isEnter(e: { key: string; isComposing?: boolean; nativeEvent?: { isComposing: boolean } }): boolean {
  return e.key === 'Enter' && !(e.nativeEvent ?? e).isComposing;
}

/** Keyboard + role props that make a click-only container operable like a button. */
export function buttonProps(
  onActivate: () => void,
  expanded?: boolean
): {
  role: 'button';
  tabIndex: 0;
  'aria-expanded'?: boolean;
  onKeyDown: (e: React.KeyboardEvent) => void;
} {
  return {
    role: 'button',
    tabIndex: 0,
    ...(expanded === undefined ? {} : { 'aria-expanded': expanded }),
    onKeyDown: (e) => {
      if (e.target !== e.currentTarget || e.nativeEvent.isComposing) return;
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      onActivate();
    }
  };
}

/** Arrow/Home/End navigation for a `role="tablist"`; selects the focused tab by clicking it. */
export function onTabListKeyDown(e: React.KeyboardEvent<HTMLElement>): void {
  const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
  if (!keys.includes(e.key)) return;
  const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]'));
  const index = tabs.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  e.preventDefault();
  const last = tabs.length - 1;
  const next =
    e.key === 'Home'
      ? 0
      : e.key === 'End'
        ? last
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? index === 0
            ? last
            : index - 1
          : index === last
            ? 0
            : index + 1;
  tabs[next]?.focus();
  tabs[next]?.click();
}
