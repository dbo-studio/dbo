import api from '@/api';
import FieldInput from '@/components/base/FieldInput/FieldInput';
import InfoTooltip from '@/components/base/InfoTooltip/InfoTooltip';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import { isLocalAgent, PROVIDER_NAMES } from '@/core/ai/providerNames';
import { validateProvider } from '@/core/ai/providerValidation';
import { EFFORT_LEVELS, effortLabel, supportsReasoningEffort } from '@/core/ai/reasoningEffort';
import locales from '@/locales';
import { useAiStore } from '@/store/aiStore/ai.store';
import type { AiProviderType, AiReasoningEffort } from '@/types';
import { Alert, Box, Button, InputAdornment, Typography } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import { toast } from 'sonner';
import { AiPanelFooterStyled, AiPanelFormStyled } from '../AiProviders.styled';
import ModelPicker from '../ModelPicker';
import ProviderLogo from '../ProviderLogo';
import { providerStatus } from '../providerStatus';
import { useProviderModels } from '../useProviderModels';

export type ProviderFormProps = { provider: AiProviderType; canEdit: boolean };

export default function ProviderForm({ provider, canEdit }: ProviderFormProps): JSX.Element {
  const updateProviders = useAiStore((state) => state.updateProviders);
  const local = isLocalAgent(provider.type);
  const status = providerStatus(provider);
  const [url, setUrl] = useState(provider.url);
  // Empty means "keep the saved key": the API returns it masked, and the mask sent back keeps it.
  const [apiKey, setApiKey] = useState('');
  const [timeout, setTimeout] = useState(provider.timeout?.toString() ?? '');
  const [model, setModel] = useState(provider.model);
  const [completionModel, setCompletionModel] = useState(provider.completionModel ?? '');
  const [reasoningEffort, setReasoningEffort] = useState<AiReasoningEffort>(provider.reasoningEffort ?? '');
  const [saved, setSaved] = useState(provider.models);
  const [showKey, setShowKey] = useState(false);
  const [touched, setTouched] = useState(false);
  const hasEffort = supportsReasoningEffort(provider.type);

  const effectiveKey = apiKey || provider.apiKey || '';
  const timeoutValue = timeout.trim() === '' ? undefined : Number(timeout);
  const errors = validateProvider({ type: provider.type, url, apiKey: effectiveKey, timeout: timeoutValue, model });
  const invalid = Object.keys(errors).length > 0;
  const shown = (field: keyof typeof errors): string | undefined => (touched ? errors[field] : undefined);

  // Read the models once the provider can answer: a local agent or a saved key at once, anything else after an edit.
  const canAnswer = !errors.url && !errors.apiKey && !errors.timeout;
  const edited = url !== provider.url || apiKey !== '';
  const {
    models: listed,
    result: connection,
    loading,
    load
  } = useProviderModels(
    provider,
    { url, apiKey: effectiveKey, timeout: timeoutValue },
    canEdit && canAnswer && (local || edited || Boolean(provider.apiKey))
  );
  const options = [...new Set([...saved, ...listed])];

  const { mutate: save, isPending: saving } = useMutation({
    mutationFn: () =>
      api.aiProvider.updateProvider(provider.id, {
        url: url.trim(),
        apiKey: effectiveKey,
        timeout: timeoutValue,
        models: [...new Set([...saved, ...listed, model, completionModel].filter(Boolean))],
        model,
        completionModel: local ? '' : completionModel,
        reasoningEffort: hasEffort ? reasoningEffort : '',
        isActive: true
      }),
    onSuccess: (updated) => {
      updateProviders(
        (useAiStore.getState().providers ?? []).map((item) =>
          item.id === updated.id ? updated : { ...item, isActive: false }
        )
      );
      toast.success(locales.changes_saved_successfully);
    }
  });

  const handleTest = (): void => {
    setTouched(true);
    if (!canAnswer) return;
    void load();
  };

  const handleSave = (): void => {
    setTouched(true);
    if (!invalid) save();
  };

  const removeModel = (removed: string): void => {
    setSaved((list) => list.filter((item) => item !== removed));
    if (completionModel === removed) setCompletionModel('');
  };

  return (
    <AiPanelFormStyled
      component='form'
      noValidate
      data-testid='ai-provider-form'
      onSubmit={(e): void => {
        e.preventDefault();
        handleSave();
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, pb: 0.5 }}>
        <ProviderLogo type={provider.type} size={24} />
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0, flex: 1 }}>
          <Typography variant='subtitle1' noWrap sx={{ fontWeight: 600 }}>
            {PROVIDER_NAMES[provider.type]}
          </Typography>
          {local ? (
            <InfoTooltip
              title={provider.type === 'hermes' ? locales.ai_agent_intro_hermes : locales.ai_agent_intro}
              testId='ai-agent-intro'
            />
          ) : null}
        </Box>
        <Typography
          variant='caption'
          color={
            status.tone === 'success' ? 'success.main' : status.tone === 'warning' ? 'warning.main' : 'text.secondary'
          }
          sx={{ flexShrink: 0 }}
        >
          {status.label}
        </Typography>
      </Box>

      <FieldInput
        label={
          local ? (
            <>
              {locales.ai_agent_command}
              <InfoTooltip title={locales.ai_agent_command_help} />
            </>
          ) : (
            locales.url
          )
        }
        value={url}
        disabled={!canEdit}
        placeholder={local ? provider.url : undefined}
        error={!!shown('url')}
        helpertext={shown('url')}
        onChange={(e) => setUrl(e.target.value)}
        inputProps={{ 'data-testid': 'ai-provider-url' }}
      />

      {local ? null : (
        <FieldInput
          label={locales.api_key}
          type={showKey ? 'text' : 'password'}
          value={apiKey}
          disabled={!canEdit}
          placeholder={provider.apiKey ? locales.ai_key_saved : provider.type === 'ollama' ? undefined : 'sk-…'}
          error={!!shown('apiKey')}
          helpertext={shown('apiKey')}
          onChange={(e) => setApiKey(e.target.value)}
          inputProps={{ 'data-testid': 'ai-provider-api-key' }}
          endAdornment={
            apiKey ? (
              <InputAdornment position='end'>
                <Button onClick={() => setShowKey((value) => !value)} data-testid='ai-provider-key-toggle'>
                  {showKey ? locales.ai_key_hide : locales.ai_key_show}
                </Button>
              </InputAdornment>
            ) : undefined
          }
        />
      )}

      <FieldInput
        placeholder={local ? '600' : '300'}
        typelabel={`${locales.max} 1000`}
        type='number'
        label={locales.timeout}
        value={timeout}
        disabled={!canEdit}
        error={!!shown('timeout')}
        helpertext={shown('timeout')}
        onChange={(e) => setTimeout(e.target.value)}
        inputProps={{ 'data-testid': 'ai-provider-timeout' }}
      />

      <ModelPicker
        providerType={provider.type}
        value={model}
        options={options}
        removable={saved}
        onRemove={removeModel}
        disabled={!canEdit}
        error={shown('model')}
        placeholder={loading ? locales.ai_models_loading : undefined}
        onChange={setModel}
      />

      {local ? null : (
        <ModelPicker
          providerType={provider.type}
          value={completionModel}
          options={options}
          removable={saved}
          onRemove={removeModel}
          disabled={!canEdit}
          label={locales.ai_completion_model}
          placeholder={locales.ai_completion_model_same}
          clearable
          inputTestId='ai-completion-model-input'
          onChange={setCompletionModel}
        />
      )}

      {hasEffort ? (
        <SelectInput
          label={
            <>
              {locales.ai_reasoning_effort}
              <InfoTooltip title={locales.ai_reasoning_effort_help} />
            </>
          }
          testId='ai-provider-effort'
          disabled={!canEdit}
          value={reasoningEffort}
          options={EFFORT_LEVELS.map((level) => ({ value: level, label: effortLabel(level) }))}
          onChange={(option) => setReasoningEffort((option as SelectInputOption).value as AiReasoningEffort)}
        />
      ) : null}

      {connection ? (
        <Alert severity={connection.ok ? 'success' : 'error'} data-testid='ai-connection-result'>
          {connection.text}
        </Alert>
      ) : null}

      {canEdit ? (
        <AiPanelFooterStyled>
          <Button
            type='button'
            variant='outlined'
            loading={loading}
            disabled={saving}
            onClick={handleTest}
            data-testid='ai-provider-test'
          >
            {local ? locales.ai_agent_check : locales.ai_test_connection}
          </Button>
          <Button
            type='submit'
            variant='contained'
            loading={saving}
            disabled={loading || (touched && invalid)}
            data-testid='ai-provider-save'
          >
            {locales.save}
          </Button>
        </AiPanelFooterStyled>
      ) : null}
    </AiPanelFormStyled>
  );
}
