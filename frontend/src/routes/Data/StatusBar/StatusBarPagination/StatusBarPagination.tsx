import PaginationControls from '@/components/common/DataGridStatusBar/PaginationControls';
import { TabMode } from '@/core/enums';
import { useSelectedTab } from '@/hooks/useSelectedTab';
import { useDataStore } from '@/store/dataStore/data.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import type { DataTabType, EditorTabType } from '@/types';
import locales from '@/locales';
import { Typography } from '@mui/material';
import type { JSX } from 'react';

export default function StatusBarPagination(): JSX.Element {
  const isDataFetching = useDataStore((state) => state.isDataFetching);
  const rows = useDataStore((state) => state.rows);
  const selectedTab = useSelectedTab();
  const updateSelectedTab = useTabStore((state) => state.updateSelectedTab);
  const toggleReRunQuery = useDataStore((state) => state.toggleReRunQuery);
  const runRawQuery = useDataStore((state) => state.runRawQuery);
  const totalRows = useDataStore((state) => state.totalRows);

  const isQueryMode = selectedTab?.mode === TabMode.Query;
  const pagination = (selectedTab as DataTabType | EditorTabType | undefined)?.pagination ?? { page: 1, limit: 100 };

  const go = (next: { page: number; limit: number }): void => {
    if (!selectedTab || isDataFetching) return;
    updateSelectedTab({ ...selectedTab, pagination: next });
    if (isQueryMode) {
      void runRawQuery();
      return;
    }
    toggleReRunQuery();
  };

  const total = isQueryMode ? undefined : totalRows;
  const from = total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const to = Math.min(pagination.page * pagination.limit, total ?? 0);

  return (
    <>
      {total !== undefined && (
        <Typography
          variant='body2'
          data-testid='total-rows'
          noWrap
          sx={{
            mr: 0.5,
            color: 'text.disabled',
            fontVariantNumeric: 'tabular-nums',
            '& b': { color: 'text.secondary', fontWeight: 500 }
          }}
        >
          {locales.rows_range_of_total.split(/(\{\{\w+\}\})/).map((part) => {
            const value = { '{{from}}': from, '{{to}}': to, '{{total}}': total }[part];
            return value === undefined ? part : <b key={part}>{value.toLocaleString()}</b>;
          })}
        </Typography>
      )}
      <PaginationControls
        page={pagination.page}
        limit={pagination.limit}
        disabled={isDataFetching}
        canNext={
          total === undefined
            ? !(isQueryMode && (rows?.length ?? 0) < pagination.limit)
            : pagination.page * pagination.limit < total
        }
        onPrev={(): void => go({ page: Math.max(1, pagination.page - 1), limit: pagination.limit })}
        onNext={(): void => go({ page: pagination.page + 1, limit: pagination.limit })}
        onLimit={(limit): void => go({ page: pagination.page, limit })}
      />
    </>
  );
}
