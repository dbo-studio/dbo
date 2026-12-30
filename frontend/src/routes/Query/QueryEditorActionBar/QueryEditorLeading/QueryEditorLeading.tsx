import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import AiSetupPopover from '@/components/common/AiSetupPopover/AiSetupPopover';
import { getAiStatus } from '@/core/ai/aiStatus';
import { getEngineCapabilities } from '@/core/db';
import { useCurrentConnection } from '@/hooks/useCurrentConnection';
import { useSelectedTab } from '@/hooks/useSelectedTab';
import { useFeaturePermissions } from '@/hooks/useFeaturePermissions';
import locales from '@/locales';
import { useAiStore } from '@/store/aiStore/ai.store';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { useTabStore } from '@/store/tabStore/tab.store';
import { EditorTabType } from '@/types';
import { CircularProgress, IconButton, Stack, Switch, Tooltip, Typography } from '@mui/material';
import { type ChangeEvent, type JSX, useState } from 'react';
import type { QueryEditorLeadingProps } from '../../types';

export default function QueryEditorLeading({
  databases,
  schemas,
  catalogLoading,
  onRetryCatalog
}: QueryEditorLeadingProps): JSX.Element {
  const selectedTab = useSelectedTab<EditorTabType>();
  const updateSelectedTab = useTabStore((state) => state.updateSelectedTab);
  const currentConnection = useCurrentConnection();
  const capabilities = getEngineCapabilities(currentConnection?.type);

  const enableEditorAi = useSettingStore((state) => state.editor.enableEditorAi);
  const updateEditor = useSettingStore((state) => state.updateEditor);
  const providers = useAiStore((state) => state.providers);
  const aiAllowed = useFeaturePermissions().ai;
  const aiReady = aiAllowed && getAiStatus(providers).ready;
  const aiEnabled = enableEditorAi && aiReady;

  const [setupAnchor, setSetupAnchor] = useState<HTMLElement | null>(null);
  const [localSchema, setLocalSchema] = useState<string>(selectedTab?.schema ?? '');
  const [localDatabase, setLocalDatabase] = useState<string>(selectedTab?.database ?? '');
  const [prevTabId, setPrevTabId] = useState(selectedTab?.id);

  if (selectedTab?.id !== prevTabId) {
    setPrevTabId(selectedTab?.id);
    setLocalSchema(selectedTab?.schema ?? '');
    setLocalDatabase(selectedTab?.database ?? '');
  }

  // Keep local selects aligned when autofill updates the tab
  if (selectedTab && selectedTab.database !== localDatabase && selectedTab.id === prevTabId) {
    setLocalDatabase(selectedTab.database ?? '');
  }
  if (selectedTab && selectedTab.schema !== localSchema && selectedTab.id === prevTabId) {
    setLocalSchema(selectedTab.schema ?? '');
  }

  const handleDatabaseChange = (database: string): void => {
    setLocalDatabase(database);
    setLocalSchema('');
    if (!selectedTab) return;
    updateSelectedTab({
      ...selectedTab,
      database,
      schema: '',
      contextLocked: true,
      contextSource: 'manual'
    });
  };

  const handleAiToggle = (event: ChangeEvent<HTMLInputElement>): void => {
    if (!aiReady) {
      setSetupAnchor(event.currentTarget);
      return;
    }

    updateEditor({ enableEditorAi: !enableEditorAi });
  };

  const handleSchemaChange = (schema: string): void => {
    setLocalSchema(schema);
    if (!selectedTab) return;
    updateSelectedTab({
      ...selectedTab,
      database: localDatabase,
      schema,
      contextLocked: true,
      contextSource: 'manual'
    });
  };

  return (
    <Stack direction={'row'} sx={{ flexWrap: 'wrap', gap: 2, alignItems: 'center' }}>
      {capabilities.hasDatabase && (
        <Stack
          direction={'row'}
          spacing={1}
          sx={{
            alignItems: 'center'
          }}
        >
          <Typography variant='caption' color='textText'>
            {locales.database}:
          </Typography>
          <SelectInput
            emptylabel={locales.database}
            value={localDatabase}
            disabled={databases?.length === 0}
            options={databases.map((s) => ({ value: s, label: s }))}
            onChange={(e): void => handleDatabaseChange((e as SelectInputOption)?.value as string)}
            testId='editor-context-database'
          />
        </Stack>
      )}
      {capabilities.hasSchema && (
        <Stack
          direction={'row'}
          spacing={1}
          sx={{
            alignItems: 'center'
          }}
        >
          <Typography color='textText' variant='caption'>
            {locales.schema}:
          </Typography>
          <SelectInput
            emptylabel={locales.schema}
            value={localSchema}
            disabled={schemas?.length === 0}
            options={schemas.map((s) => ({ value: s, label: s }))}
            onChange={(e): void => handleSchemaChange((e as SelectInputOption)?.value as string)}
            testId='editor-context-schema'
          />
        </Stack>
      )}
      <Stack
        direction={'row'}
        spacing={1}
        sx={{
          alignItems: 'center'
        }}
      >
        <CustomIcon type='bot' />
        <Tooltip title={aiEnabled ? locales.disable_ai : locales.enable_ai}>
          <span data-testid='query-ai-switch'>
            <Switch size='small' checked={aiEnabled} onChange={handleAiToggle} />
          </span>
        </Tooltip>
        <AiSetupPopover
          open={Boolean(setupAnchor)}
          anchorEl={setupAnchor}
          onClose={() => setSetupAnchor(null)}
          onReady={() => updateEditor({ enableEditorAi: true })}
        />
      </Stack>
      {catalogLoading && (
        <Tooltip title={locales.catalog_loading}>
          <CircularProgress size={14} aria-label={locales.catalog_loading} data-testid='editor-catalog-loading' />
        </Tooltip>
      )}
      {!catalogLoading && onRetryCatalog && (
        <Tooltip title={locales.catalog_failed}>
          <IconButton aria-label={locales.catalog_failed} onClick={onRetryCatalog}>
            <CustomIcon type='refresh' />
          </IconButton>
        </Tooltip>
      )}
    </Stack>
  );
}
