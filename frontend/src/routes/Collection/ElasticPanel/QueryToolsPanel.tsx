import CodeEditor from '@/components/base/CodeEditor/CodeEditor';
import FieldInput from '@/components/base/FieldInput/FieldInput';
import Segmented from '@/components/base/Segmented/Segmented';
import { elasticQueryOf } from '@/core/db/elasticQuery';
import { elasticErrorText, elasticIndexPath, elasticRequest } from '@/core/db/elasticRequest';
import locales from '@/locales';
import { jsonText } from '@/hooks/useElastic';
import ServerGrid from '@/components/common/ServerPanel/ServerGrid';
import { ServerFormStyled } from '@/components/common/ServerPanel/ServerPanel.styled';
import { Alert, Box, Button, Typography } from '@mui/material';
import { type JSX, useState } from 'react';
import type { ElasticPanelProps } from './elasticPanelTypes';

type Mode = 'validate' | 'explain' | 'profile' | 'analyze';
type ProfileNode = { type: string; description: string; time_in_nanos: number; children?: ProfileNode[] };
type Profile = { profile: { shards: { id: string; searches: { query: ProfileNode[] }[] }[] } };
type Output =
  | { kind: 'note'; ok: boolean; text: string; detail?: unknown }
  | { kind: 'rows'; headers: string[]; values: unknown[][] };

/** Every step of a profile as one row: how deep it is, what it did and how long it took with its children. */
function profileRows(shard: string, nodes: ProfileNode[], depth = 0): unknown[][] {
  return nodes.flatMap((n) => [
    [shard, `${'\u2003'.repeat(depth)}${n.type}`, n.description, `${(n.time_in_nanos / 1e6).toFixed(3)} ms`],
    ...profileRows(shard, n.children ?? [], depth + 1)
  ]);
}

/** Checks one query (validate, explain for a document, profile) or shows how a field splits a text. */
export default function QueryToolsPanel({ connectionId, containerId }: ElasticPanelProps): JSX.Element {
  const [mode, setMode] = useState<Mode>('validate');
  const [query, setQuery] = useState('');
  const [doc, setDoc] = useState('');
  const [field, setField] = useState('');
  const [text, setText] = useState('');
  const [output, setOutput] = useState<Output | null>(null);
  const [busy, setBusy] = useState(false);
  const index = `/${elasticIndexPath(containerId)}`;

  const ask = async (): Promise<Output | null> => {
    const send = <T,>(path: string, body: unknown): Promise<T | undefined> =>
      elasticRequest<T>(connectionId, 'POST', index + path, body);

    if (mode === 'analyze') {
      const target = field.trim() ? { field: field.trim() } : { analyzer: 'standard' };
      const res = await send<{ tokens: { token: string; type: string; start_offset: number; end_offset: number }[] }>(
        '/_analyze',
        { ...target, text }
      );
      return (
        (res && {
          kind: 'rows',
          headers: [locales.es_token, locales.nosql_key_type, locales.es_position],
          values: res.tokens.map((t) => [t.token, t.type, `${t.start_offset}–${t.end_offset}`])
        }) ??
        null
      );
    }

    const body = { query: elasticQueryOf(query) };
    if (mode === 'validate') {
      const res = await send<{
        valid: boolean;
        explanations?: { valid: boolean; explanation?: string; error?: string }[];
      }>('/_validate/query?explain=true', body);
      const first = res?.explanations?.[0];
      return res
        ? {
            kind: 'note',
            ok: res.valid,
            text: res.valid ? locales.es_query_valid : locales.es_query_invalid,
            detail: first?.error ?? first?.explanation
          }
        : null;
    }
    if (mode === 'explain') {
      const res = await send<{ matched: boolean; explanation?: unknown }>(
        `/_explain/${encodeURIComponent(doc.trim())}`,
        body
      );
      return res
        ? {
            kind: 'note',
            ok: res.matched,
            text: res.matched ? locales.es_doc_matches : locales.es_doc_no_match,
            detail: res.explanation
          }
        : null;
    }
    const res = await send<Profile>('/_search', { ...body, size: 10, profile: true });
    return res
      ? {
          kind: 'rows',
          headers: [locales.es_shard, locales.es_step, locales.es_description, locales.es_time],
          values: res.profile.shards.flatMap((s) =>
            s.searches.flatMap((search) => profileRows(s.id.split('][').slice(1).join(' '), search.query))
          )
        }
      : null;
  };

  const run = async (): Promise<void> => {
    setBusy(true);
    try {
      setOutput(await ask());
    } catch (error) {
      const message = error instanceof SyntaxError ? locales.es_invalid_json : elasticErrorText(error);
      setOutput({ kind: 'note', ok: false, text: message ?? locales.action_failed });
    } finally {
      setBusy(false);
    }
  };

  const input = (
    label: string,
    value: string,
    set: (v: string) => void,
    name: string,
    placeholder = ''
  ): JSX.Element => (
    <FieldInput
      margin='none'
      label={label}
      placeholder={placeholder}
      value={value}
      onChange={(e): void => set(e.target.value)}
      inputProps={{ 'aria-label': name }}
    />
  );
  const missing = mode === 'analyze' ? !text : mode === 'explain' && !doc.trim();

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }} data-testid='es-query-tools'>
      <Segmented
        value={mode}
        onChange={(next): void => {
          setMode(next);
          setOutput(null);
        }}
        testId='es-query-mode'
        options={[
          { value: 'validate', label: locales.es_validate },
          { value: 'explain', label: locales.es_explain },
          { value: 'profile', label: locales.es_profile },
          { value: 'analyze', label: locales.es_analyze }
        ]}
      />
      <Typography variant='caption' color='text.secondary'>
        {
          {
            validate: locales.es_validate_hint,
            explain: locales.es_explain_hint,
            profile: locales.es_profile_hint,
            analyze: locales.es_analyze_hint
          }[mode]
        }
      </Typography>
      <ServerFormStyled>
        {mode === 'analyze' ? (
          <>
            {input(locales.es_field, field, setField, 'es-tools-field', 'title')}
            {input(locales.es_text, text, setText, 'es-tools-text')}
          </>
        ) : (
          input(locales.es_query, query, setQuery, 'es-tools-query', 'status:active')
        )}
        {mode === 'explain' && input('_id', doc, setDoc, 'es-tools-doc')}
        <Button
          variant='contained'
          disabled={busy || missing}
          data-testid='es-tools-run'
          onClick={(): void => void run()}
        >
          {locales.nosql_run}
        </Button>
      </ServerFormStyled>
      {output?.kind === 'note' && (
        <>
          <Alert severity={output.ok ? 'success' : 'warning'} data-testid='es-tools-result'>
            {output.text}
          </Alert>
          {output.detail !== undefined && (
            <Box sx={{ height: 300 }}>
              <CodeEditor
                value={typeof output.detail === 'string' ? output.detail : jsonText(output.detail)}
                onChange={(): void => {}}
                editable={false}
              />
            </Box>
          )}
        </>
      )}
      {output?.kind === 'rows' && (
        <ServerGrid headers={output.headers} values={output.values} empty={locales.es_nothing_here} />
      )}
    </Box>
  );
}
