import type { DashboardTab } from '@/api/dashboard/types';
import { Tab, Tabs } from '@mui/material';
import { useState, type JSX } from 'react';

export function useBoardTab(tabs: DashboardTab[]): [string, (id: string) => void] {
  const [selected, setSelected] = useState(() => new URLSearchParams(window.location.search).get('tab'));
  const active = tabs.find((tab) => tab.id === selected)?.id ?? tabs[0]?.id ?? 'main';
  const activate = (id: string): void => {
    const url = new URL(window.location.href);
    url.searchParams.set('tab', id);
    window.history.replaceState(window.history.state, '', url);
    setSelected(id);
  };
  return [active, activate];
}

export function BoardTabs({
  tabs,
  active,
  onSelect
}: {
  tabs: DashboardTab[];
  active: string;
  onSelect: (id: string) => void;
}): JSX.Element | null {
  if (tabs.length < 2) return null;
  return (
    <Tabs
      variant='scrollable'
      scrollButtons='auto'
      value={active}
      onChange={(_, id: string) => onSelect(id)}
      data-testid='dashboard-tabs'
      sx={{ flexShrink: 0 }}
    >
      {tabs.map((tab) => (
        <Tab key={tab.id} label={tab.name} value={tab.id} />
      ))}
    </Tabs>
  );
}
