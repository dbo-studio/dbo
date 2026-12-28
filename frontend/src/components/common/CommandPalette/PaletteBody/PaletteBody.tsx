import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import locales from '@/locales';
import { Chip, Typography } from '@mui/material';
import { visuallyHidden } from '@mui/utils';
import { type JSX, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import {
  PaletteBoxStyled,
  PaletteFooterStyled,
  PaletteGroupStyled,
  PaletteInputStyled,
  PaletteItemStyled,
  PaletteListStyled,
  PaletteSearchStyled,
  PaletteTabsStyled
} from '../CommandPalette.styled';
import { SEARCH_TABS, type SearchTab, useSearchItems } from '../useSearchItems';
import { isEnter } from '@/core/utils/keyboard';

const tabLabels: Record<SearchTab, string> = {
  all: locales.search_tab_all,
  objects: locales.command_group_objects,
  columns: locales.search_group_columns,
  queries: locales.search_group_queries,
  actions: locales.command_group_actions
};

export default function PaletteBody({ onClose }: { onClose: () => void }): JSX.Element {
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<SearchTab>('all');
  const [active, setActive] = useState(0);
  const { items, stale } = useSearchItems(query, tab);
  const listRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef<'primary' | 'secondary' | null>(null);
  const index = Math.min(active, Math.max(0, items.length - 1));

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  const run = (i: number, mode: 'primary' | 'secondary' = 'primary'): void => {
    const item = items[i];
    if (!item) return;
    if (!item.keepOpen) onClose();
    item.run(mode);
  };

  // An Enter typed ahead of the results runs once they are in.
  useEffect(() => {
    if (stale || !pendingRef.current) return;
    const mode = pendingRef.current;
    pendingRef.current = null;
    run(index, mode);
  });

  const selectTab = (next: SearchTab): void => {
    setTab(next);
    setActive(0);
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(Math.min(index + 1, items.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(Math.max(index - 1, 0));
    } else if (event.key === 'Tab') {
      event.preventDefault();
      const step = event.shiftKey ? SEARCH_TABS.length - 1 : 1;
      selectTab(SEARCH_TABS[(SEARCH_TABS.indexOf(tab) + step) % SEARCH_TABS.length]);
    } else if (isEnter(event)) {
      event.preventDefault();
      const mode = event.shiftKey ? 'secondary' : 'primary';
      if (stale) pendingRef.current = mode;
      else run(index, mode);
    }
  };

  return (
    <PaletteBoxStyled data-testid='command-palette' onKeyDown={onKeyDown} tabIndex={-1}>
      <PaletteSearchStyled>
        <CustomIcon type='search' size='s' />
        <PaletteInputStyled
          autoFocus
          fullWidth
          value={query}
          placeholder={locales.command_palette_placeholder}
          onChange={(event) => {
            pendingRef.current = null;
            setQuery(event.target.value);
            setActive(0);
          }}
          inputProps={{
            'aria-label': locales.command_palette,
            'data-testid': 'command-palette-input',
            role: 'combobox',
            'aria-expanded': true,
            'aria-controls': 'search-results',
            'aria-activedescendant': items.length ? `search-result-${index}` : undefined
          }}
        />
      </PaletteSearchStyled>
      <PaletteTabsStyled>
        {SEARCH_TABS.map((name) => (
          <Chip
            key={name}
            label={tabLabels[name]}
            variant={name === tab ? 'filled' : 'outlined'}
            aria-pressed={name === tab}
            onClick={() => selectTab(name)}
          />
        ))}
      </PaletteTabsStyled>
      <span aria-live='polite' style={visuallyHidden}>
        {locales.search_result_count.replace('{n}', String(items.length))}
      </span>
      <PaletteListStyled ref={listRef} role='listbox' id='search-results'>
        {items.length === 0 && !stale && (
          <Typography variant='body2' color='textSubdued' sx={{ p: 1.5 }}>
            {locales.command_palette_empty}
          </Typography>
        )}
        {items.map((item, i) => (
          <div key={item.id}>
            {(i === 0 || items[i - 1].group !== item.group) && <PaletteGroupStyled>{item.group}</PaletteGroupStyled>}
            <PaletteItemStyled
              id={`search-result-${i}`}
              role='option'
              aria-selected={i === index}
              data-active={i === index}
              active={i === index}
              onMouseMove={() => setActive(i)}
              onClick={() => run(i)}
            >
              <CustomIcon type={item.icon} size='s' />
              <Typography variant='inherit' color='inherit' noWrap sx={{ flex: '0 1 auto' }}>
                {item.label}
              </Typography>
              {item.hint && (
                <Typography variant='inherit' color='textSubdued' noWrap sx={{ fontSize: '0.92em' }}>
                  {item.hint}
                </Typography>
              )}
            </PaletteItemStyled>
          </div>
        ))}
      </PaletteListStyled>
      <PaletteFooterStyled>
        <span>
          <kbd>↑↓</kbd> {locales.command_palette_navigate}
        </span>
        <span>
          <kbd>↵</kbd> {locales.command_palette_run}
        </span>
        <span>
          <kbd>⇧↵</kbd> {locales.search_structure}
        </span>
        <span>
          <kbd>Esc</kbd> {locales.command_palette_close}
        </span>
      </PaletteFooterStyled>
    </PaletteBoxStyled>
  );
}
