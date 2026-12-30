import api from '@/api';
import FieldInput from '@/components/base/FieldInput/FieldInput';
import Modal from '@/components/base/Modal/Modal';
import ModalFooter from '@/components/base/Modal/ModalFooter/ModalFooter';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import { isMysqlDriver } from '@/core/db/connectionAliases';
import locales from '@/locales';
import { useConnectionStore } from '@/store/connectionStore/connection.store';
import { useDataStore } from '@/store/dataStore/data.store';
import { Box, Button, Checkbox, FormControlLabel, Typography } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { JobProgressModal } from '../JobProgressModal/JobProgressModal';
import ImportButton from './ImportButton/ImportButton';
import { ImportModalBodyStyled, ImportModalContainerStyled } from './ImportModal.styled';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import type { FileMapRow, ImportFormat, ImportModalProps } from './types';
import { autoMapping, mappingProblem } from './mapping';

const formatFromName = (fileName: string): ImportFormat => {
  const extension = fileName.split('.').pop()?.toLowerCase();
  if (extension === 'json' || extension === 'csv' || extension === 'zip') return extension;
  return 'sql';
};

const quote = (engine: string | undefined, name: string): string =>
  isMysqlDriver(engine) ? `\`${name.replaceAll('`', '``')}\`` : `"${name.replaceAll('"', '""')}"`;

const formatBytes = (bytes: number): string =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${(bytes / 1024).toFixed(1)} KB`
      : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const matchTable = (fileTable: string, tables: string[]): string =>
  tables.find((name) => name.toLowerCase() === fileTable.toLowerCase()) ?? '';

export function ImportModal({ show, connectionId, table, scope, onClose }: ImportModalProps) {
  const engine = useConnectionStore((s) => s.connections?.find((c) => c.id === connectionId)?.type);
  const databaseScope = !!scope;

  const [step, setStep] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [format, setFormat] = useState<ImportFormat>('sql');
  const [delimiter, setDelimiter] = useState(',');
  const [preview, setPreview] = useState<{
    columns: string[];
    rows: string[][];
    totalRows: number;
    fileSize?: number;
    statements?: number;
  } | null>(null);
  const [tableColumns, setTableColumns] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [fileMaps, setFileMaps] = useState<FileMapRow[]>([]);
  const [knownTables, setKnownTables] = useState<string[]>([]);
  const [continueOnError, setContinueOnError] = useState(false);
  const [skipErrors, setSkipErrors] = useState(false);
  const [maxErrors, setMaxErrors] = useState(0);
  const [chunkSize, setChunkSize] = useState(1000);
  const [jobId, setJobId] = useState<string | null>(null);
  const [showProgress, setShowProgress] = useState(false);

  const { mutateAsync: importData, isPending } = useMutation({ mutationFn: api.importExport.importData });

  const steps = databaseScope
    ? [locales.import_step_file, locales.import_step_tables, locales.import_step_review]
    : [locales.import_step_file, locales.import_step_mapping, locales.import_step_options];

  const handleClose = (): void => {
    setStep(0);
    setFile(null);
    setPreview(null);
    setMapping({});
    setFileMaps([]);
    onClose();
  };

  const loadMapping = async () => {
    if (!file) return;
    try {
      if (databaseScope) {
        const read = await api.importExport.previewImport(
          file,
          format,
          format === 'csv' ? delimiter : undefined,
          'database',
          {
            connectionId,
            database: scope?.database,
            schema: scope?.schema
          }
        );
        const tables = read.existingTables ?? [];
        setKnownTables(tables);
        setPreview(read);
        setFileMaps(
          (read.files ?? []).map((item) => {
            const matched = matchTable(item.table, tables);
            return {
              file: item.name,
              table: matched || item.table,
              create: matched === '',
              skip: false,
              mapping: autoMapping(item.columns ?? [], item.columns ?? []),
              columns: item.columns ?? []
            };
          })
        );
        setStep(1);
        return;
      }

      const [read, target] = await Promise.all([
        api.importExport.previewImport(file, format, format === 'csv' ? delimiter : undefined, 'table', {
          connectionId
        }),
        api.query.runRawQuery({ connectionId, query: `SELECT * FROM ${quote(engine, table)} WHERE 1 = 0` })
      ]);
      const names = target.columns.map((c) => c.name);
      setPreview(read);
      setTableColumns(names);
      setMapping(autoMapping(read.columns, names));
      setStep(1);
    } catch {
      toast.error(locales.import_preview_failed);
    }
  };

  const run = async () => {
    if (!file) return;
    const response = await importData({
      connectionId,
      table: databaseScope ? undefined : table,
      data: file,
      format,
      delimiter: format === 'csv' ? delimiter : undefined,
      mapping: databaseScope ? undefined : mapping,
      tables: databaseScope
        ? fileMaps.map((row) => ({
            file: row.file,
            table: row.table,
            create: row.create,
            skip: row.skip,
            mapping: row.mapping
          }))
        : undefined,
      scope: databaseScope ? 'database' : 'table',
      database: scope?.database,
      schema: scope?.schema,
      chunkSize,
      continueOnError,
      skipErrors,
      maxErrors
    });
    setJobId(response.jobId);
    setShowProgress(true);
    handleClose();
    await useDataStore.getState().runQuery();
    useDataStore.getState().toggleReRunQuery();
  };

  const problem = preview && !databaseScope ? mappingProblem(mapping) : null;
  const mapsReady = fileMaps.some((row) => !row.skip && row.table);
  const canNext = step === 0 ? file !== null : step === 1 ? (databaseScope ? mapsReady : problem === null) : true;
  const lastStep = steps.length - 1;

  return (
    <>
      <Modal
        open={show}
        title={`${locales.import_data} · ${steps[step]} (${step + 1}/${steps.length})`}
        onClose={handleClose}
      >
        <ImportModalContainerStyled
          component='form'
          onSubmit={(e): void => {
            e.preventDefault();
            if (step === 0) void loadMapping();
            else if (step < lastStep) setStep(step + 1);
            else void run();
          }}
        >
          <ImportModalBodyStyled>
            {step === 0 && (
              <>
                <ImportButton
                  accept={databaseScope ? '.sql,.zip' : '.sql,.json,.csv'}
                  onChange={(event) => {
                    const picked = event.target.files?.[0];
                    if (!picked) return;
                    setFile(picked);
                    setFormat(formatFromName(picked.name));
                  }}
                />
                <SelectInput
                  options={
                    databaseScope
                      ? [
                          { label: 'SQL', value: 'sql' },
                          { label: 'ZIP', value: 'zip' }
                        ]
                      : [
                          { label: 'SQL', value: 'sql' },
                          { label: 'JSON', value: 'json' },
                          { label: 'CSV', value: 'csv' }
                        ]
                  }
                  value={format}
                  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
                  // @ts-ignore
                  onChange={(option) => setFormat(option.value as ImportFormat)}
                  label={locales.format}
                />
                {format === 'csv' && (
                  <FieldInput
                    label={locales.import_delimiter}
                    value={delimiter}
                    onChange={(e) => setDelimiter(e.target.value.slice(0, 1))}
                    fullWidth
                  />
                )}
              </>
            )}

            {step === 1 && !databaseScope && preview && (
              <Box data-testid='import-mapping'>
                <Typography variant='body2' color='textSubdued' gutterBottom>
                  {locales.import_rows_found.replace('{count}', String(preview.totalRows))}
                </Typography>
                {preview.columns.map((col, i) => (
                  <Box key={col} sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, mb: 1 }}>
                    <Box>
                      <Typography variant='body2'>{col}</Typography>
                      <Typography variant='caption' color='textSubdued' noWrap>
                        {(preview.rows ?? []).map((r) => r[i]).join(' · ')}
                      </Typography>
                    </Box>
                    <SelectInput
                      testId={`import-map-${col}`}
                      options={[
                        { label: locales.import_skip_column, value: '' },
                        ...tableColumns.map((name) => ({ label: name, value: name }))
                      ]}
                      value={mapping[col] ?? ''}
                      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
                      // @ts-ignore
                      onChange={(option) => setMapping({ ...mapping, [col]: option.value as string })}
                    />
                  </Box>
                ))}
                {problem && (
                  <Typography variant='body2' color='error'>
                    {problem === 'none' ? locales.import_no_mapping : locales.import_duplicate_target}
                  </Typography>
                )}
              </Box>
            )}

            {step === 1 && databaseScope && (
              <Box data-testid='import-table-mapping'>
                {fileMaps.map((row, index) => (
                  <Box key={row.file} sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto auto', gap: 1, mb: 1 }}>
                    <Typography variant='body2'>{row.file}</Typography>
                    <SelectInput
                      testId={`import-table-${row.file}`}
                      options={[
                        { label: locales.import_skip_file, value: '' },
                        ...knownTables.map((name) => ({ label: name, value: name })),
                        ...(row.table && !knownTables.includes(row.table)
                          ? [{ label: row.table, value: row.table }]
                          : [])
                      ]}
                      value={row.skip ? '' : row.table}
                      onChange={(selected) => {
                        const option = selected as SelectInputOption | null;
                        if (!option) return;
                        const value = option.value as string;
                        setFileMaps((current) =>
                          current.map((item, i) =>
                            i === index
                              ? {
                                  ...item,
                                  table: value,
                                  skip: value === '',
                                  create: value !== '' && !knownTables.includes(value)
                                }
                              : item
                          )
                        );
                      }}
                    />
                    <FormControlLabel
                      control={
                        <Checkbox
                          checked={row.create}
                          onChange={(e) =>
                            setFileMaps((current) =>
                              current.map((item, i) => (i === index ? { ...item, create: e.target.checked } : item))
                            )
                          }
                        />
                      }
                      label={locales.import_create_table}
                    />
                    <FormControlLabel
                      control={
                        <Checkbox
                          checked={row.skip}
                          onChange={(e) =>
                            setFileMaps((current) =>
                              current.map((item, i) => (i === index ? { ...item, skip: e.target.checked } : item))
                            )
                          }
                        />
                      }
                      label={locales.import_skip_file}
                    />
                  </Box>
                ))}
                {fileMaps.flatMap((row) =>
                  row.skip
                    ? []
                    : row.columns.map((col) => (
                        <Box
                          key={`${row.file}-${col}`}
                          sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 1, mb: 1 }}
                        >
                          <Typography variant='caption'>{row.file}</Typography>
                          <Typography variant='body2'>{col}</Typography>
                          <SelectInput
                            testId={`import-map-${row.file}-${col}`}
                            options={[
                              { label: locales.import_skip_column, value: '' },
                              ...row.columns.map((name) => ({ label: name, value: name }))
                            ]}
                            value={row.mapping[col] ?? ''}
                            onChange={(selected) => {
                              const option = selected as SelectInputOption | null;
                              if (!option) return;
                              setFileMaps((current) =>
                                current.map((item) =>
                                  item.file === row.file
                                    ? { ...item, mapping: { ...item.mapping, [col]: option.value as string } }
                                    : item
                                )
                              );
                            }}
                          />
                        </Box>
                      ))
                )}
              </Box>
            )}

            {step === lastStep && step > 0 && (
              <>
                {preview && (
                  <Typography variant='body2' color='textSubdued' data-testid='import-estimate'>
                    {preview.statements
                      ? locales.import_statements.replace('{count}', String(preview.statements))
                      : locales.import_estimate
                          .replace('{rows}', String(preview.totalRows))
                          .replace('{size}', formatBytes(preview.fileSize ?? file?.size ?? 0))}
                  </Typography>
                )}
                <FieldInput
                  label={locales.import_chunk_size}
                  type='number'
                  value={chunkSize}
                  onChange={(e) => setChunkSize(Math.min(1000, Math.max(1, Number.parseInt(e.target.value) || 1000)))}
                  fullWidth
                />
                <FormControlLabel
                  control={
                    <Checkbox checked={continueOnError} onChange={(e) => setContinueOnError(e.target.checked)} />
                  }
                  label={locales.continue_on_error}
                />
                <FormControlLabel
                  control={<Checkbox checked={skipErrors} onChange={(e) => setSkipErrors(e.target.checked)} />}
                  label={locales.skip_errors}
                />
                <FieldInput
                  label={locales.max_errors_before_stopping}
                  type='number'
                  value={maxErrors}
                  onChange={(e) => setMaxErrors(Math.min(100, Math.max(0, Number.parseInt(e.target.value) || 0)))}
                  fullWidth
                />
              </>
            )}
          </ImportModalBodyStyled>
          <ModalFooter>
            <Button type='button' onClick={handleClose}>
              {locales.cancel}
            </Button>
            {step > 0 && (
              <Button type='button' onClick={() => setStep(step - 1)}>
                {locales.back}
              </Button>
            )}
            <Button type='submit' variant='contained' disabled={!canNext || isPending}>
              {step === lastStep ? locales.import : locales.next}
            </Button>
          </ModalFooter>
        </ImportModalContainerStyled>
      </Modal>
      <JobProgressModal
        open={showProgress}
        jobId={jobId}
        onClose={() => setShowProgress(false)}
        title={locales.importing_data}
      />
    </>
  );
}
