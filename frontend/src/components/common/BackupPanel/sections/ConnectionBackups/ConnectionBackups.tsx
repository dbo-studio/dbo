import api from '@/api';
import type { BackupArtifactType } from '@/api/backup/types';
import FieldInput from '@/components/base/FieldInput/FieldInput';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import EmptyState from '@/components/base/EmptyState/EmptyState';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import { openSettings } from '@/core/settings/openSettings';
import { isMongoDriver, isMysqlDriver, isPostgresDriver } from '@/core/db/connectionAliases';
import { tools } from '@/core/utils/tools';
import locales from '@/locales';
import { useConfirmModalStore } from '@/store/confirmModal/confirmModal.store';
import type { ConnectionType } from '@/types';
import { Box, Button, Chip, IconButton, InputBase, Switch, Tooltip, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { open } from '@tauri-apps/plugin-dialog';
import { type ChangeEvent, type JSX, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { JobProgressModal } from '../../../JobProgressModal/JobProgressModal';
import {
  CardRowIconStyled,
  CardRowMainStyled,
  CardRowStyled,
  CardStyled,
  SectionActionsStyled,
  SectionHeadStyled
} from '../../BackupPanel.styled';
import { FormGroup } from '../../FormGroup/FormGroup';
import { FormRow } from '../../FormRow';
import PassphraseInput from '../../PassphraseInput';
import ScopePicker, { type Scope } from '../../ScopePicker';
import RestoreConfirm from '../../RestoreConfirm';
import { formatDate, formatSize } from '../../format';

type Progress = { jobId: string; title: string };

const methodLabel = (a: BackupArtifactType): string =>
  a.method === 'native'
    ? `${locales.backup_method_native}: ${a.tool} ${a.toolVersion}`.trim()
    : a.method === 'uploaded'
      ? locales.backup_method_uploaded
      : locales.backup_method_basic;

export default function ConnectionBackups({
  connection,
  connections,
  scope,
  onScopeChange
}: {
  connection: ConnectionType;
  connections: ConnectionType[];
  scope: Scope;
  onScopeChange: (scope: Scope) => void;
}): JSX.Element {
  const queryClient = useQueryClient();
  const confirm = useConfirmModalStore((s) => s.danger);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isPostgres = isPostgresDriver(connection.type);
  const isMongo = isMongoDriver(connection.type);
  const isSqlite = !isPostgres && !isMysqlDriver(connection.type) && !isMongo;
  const canWrite = (connection.access ?? 'owner') !== 'viewer';

  const { database, schema } = scope;
  const [note, setNote] = useState('');
  const [compress, setCompress] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [destinationId, setDestinationId] = useState(0);
  const [isTauri, setIsTauri] = useState(false);
  const [savePath, setSavePath] = useState('');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<BackupArtifactType | null>(null);

  const { data: destinations = [] } = useQuery({
    queryKey: ['backup-connectors', 'destination'],
    queryFn: () => api.backup.connectors('destination')
  });
  useEffect(() => {
    tools
      .isTauri()
      .then(setIsTauri)
      .catch(() => undefined);
  }, []);
  const historyKey = ['backups', connection.id];
  const { data: history = [] } = useQuery({ queryKey: historyKey, queryFn: () => api.backup.history(connection.id) });
  const historySize = history.reduce((sum, artifact) => sum + Math.max(0, artifact.size), 0);
  const historyUsage =
    history.length === 1
      ? locales.backup_history_usage_one.replace('{size}', formatSize(historySize))
      : locales.backup_history_usage
          .replace('{count}', String(history.length))
          .replace('{size}', formatSize(historySize));
  const historyGroups = [
    {
      key: 'taken' as const,
      title: locales.backup_history_taken,
      items: history.filter((a) => a.method !== 'uploaded')
    },
    {
      key: 'uploaded' as const,
      title: locales.backup_history_uploaded,
      items: history.filter((a) => a.method === 'uploaded')
    }
  ].filter((group) => group.items.length > 0);
  const refresh = (): void => {
    void queryClient.invalidateQueries({ queryKey: historyKey });
    void queryClient.invalidateQueries({ queryKey: ['backup-runs'] });
  };
  const track = (jobId: number, title: string): void => setProgress({ jobId: String(jobId), title });

  const handleSelectFolder = async (): Promise<void> => {
    try {
      const folder = await open({ directory: true, multiple: false });
      if (typeof folder === 'string') setSavePath(folder);
    } catch (error) {
      console.error('Error selecting folder:', error);
    }
  };

  const handleBackup = async (): Promise<void> => {
    try {
      const { jobId } = await api.backup.create({
        connectionId: connection.id,
        database: isSqlite ? undefined : database,
        schema: isPostgres ? schema : undefined,
        note: note.trim() || undefined,
        compress,
        passphrase: passphrase || undefined,
        destinationId: destinationId || undefined,
        savePath: isTauri && savePath ? savePath : undefined
      });
      setNote('');
      setPassphrase('');
      track(jobId, locales.backup_in_progress);
    } catch {
      /* the api layer already toasted */
    }
  };

  const handleUpload = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    try {
      await api.backup.upload(connection.id, file);
      toast.success(locales.backup_uploaded);
      refresh();
    } catch {
      toast.error(locales.backup_upload_failed);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDownload = async (artifact: BackupArtifactType): Promise<void> => {
    try {
      tools.fileDownload(await api.backup.download(artifact.id), artifact.fileName);
    } catch {
      toast.error(locales.download_failed);
    }
  };

  const handleDelete = (artifact: BackupArtifactType): void => {
    confirm(locales.backup_delete_title, locales.backup_delete_confirm, () => {
      void (async (): Promise<void> => {
        try {
          await api.backup.remove(artifact.id);
          toast.success(locales.backup_deleted);
          refresh();
        } catch {
          /* the api layer already toasted */
        }
      })();
    });
  };

  const handleVerify = async (artifact: BackupArtifactType): Promise<void> => {
    try {
      const result = await api.backup.verify(artifact.id, undefined);
      if (result.ok) toast.success(`${locales.backup_verify_ok}: ${result.message}`);
      else toast.error(`${locales.backup_verify_failed}: ${result.message}`);
    } catch {
      /* the api layer already toasted */
    }
  };

  return (
    <>
      <FormGroup>
        <ScopePicker connections={connections} value={scope} onChange={onScopeChange} />
        <FormRow label={locales.backup_note}>
          <InputBase name='backup-note' value={note} onChange={(e) => setNote(e.target.value)} margin='none' />
        </FormRow>
        <FormRow label={locales.backup_destination}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <SelectInput
                emptylabel=''
                value={String(destinationId)}
                onChange={(e) => setDestinationId(Number((e as SelectInputOption)?.value))}
                options={[
                  { label: locales.backup_destination_local, value: '0' },
                  ...destinations.filter((d) => d.enabled).map((d) => ({ label: d.name, value: String(d.id) }))
                ]}
                testId='backup-destination-select'
              />
            </Box>
            <Tooltip title={locales.backup_destination_manage}>
              <IconButton
                aria-label={locales.backup_destination_manage}
                data-testid='backup-destination-settings'
                onClick={() => openSettings({ section: 8, highlightId: 'backup.destinations' })}
              >
                <CustomIcon type='externalLink' size='s' />
              </IconButton>
            </Tooltip>
          </Box>
        </FormRow>
        {isTauri && (
          <FormRow label={locales.backup_save_folder}>
            <FieldInput
              fullWidth
              value={savePath}
              onClick={() => void handleSelectFolder()}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setSavePath(e.target.value)}
              placeholder={locales.backup_save_folder_placeholder}
              endAdornment={<CustomIcon type='ellipsisVertical' onClick={() => void handleSelectFolder()} />}
            />
          </FormRow>
        )}
        <FormRow label={locales.backup_compress}>
          <Switch checked={compress} onChange={(e: ChangeEvent<HTMLInputElement>) => setCompress(e.target.checked)} />
        </FormRow>
        <FormRow
          label={locales.backup_encrypt_passphrase}
          hint={passphrase !== '' ? locales.backup_encrypt_warning : undefined}
        >
          <PassphraseInput name='backup-passphrase' value={passphrase} onChange={setPassphrase} />
        </FormRow>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1.5 }}>
          <SectionActionsStyled>
            <input
              ref={fileInputRef}
              hidden
              type='file'
              accept={isSqlite ? '.sqlite' : isMongo ? '.archive' : '.sql'}
              onChange={(e) => void handleUpload(e.target.files?.[0])}
            />
            {canWrite && (
              <Button variant='outlined' onClick={() => fileInputRef.current?.click()}>
                {locales.backup_upload}
              </Button>
            )}
            <Button variant='contained' onClick={() => void handleBackup()}>
              {locales.backup_now}
            </Button>
          </SectionActionsStyled>
        </Box>
      </FormGroup>

      <SectionHeadStyled>
        <Typography variant='subtitle2' color='textTitle'>
          {locales.backup_history}
        </Typography>
        {history.length > 0 && (
          <Typography variant='caption' color='textSecondary' sx={{ marginLeft: 'auto' }}>
            {historyUsage}
          </Typography>
        )}
      </SectionHeadStyled>
      {history.length === 0 ? (
        <CardStyled>
          <EmptyState icon='backup' title={locales.backup_empty} />
        </CardStyled>
      ) : (
        <CardStyled>
          {historyGroups.map((group) => (
            <Box key={group.key} data-testid={`backup-history-${group.key}`}>
              <Typography variant='caption' color='textSecondary' component='p' sx={{ pt: 1.5 }}>
                {group.title} ({group.items.length})
              </Typography>
              {group.items.map((artifact) => {
                const uploaded = artifact.method === 'uploaded';
                return (
                  <CardRowStyled
                    key={artifact.id}
                    data-testid={`backup-artifact-${artifact.id}`}
                    sx={(theme) => ({
                      borderLeft: `2px solid ${uploaded ? theme.palette.text.disabled : theme.palette.primary.main}`,
                      paddingLeft: theme.spacing(1)
                    })}
                  >
                    <CardRowIconStyled>
                      <CustomIcon type={uploaded ? 'upload' : 'backup'} />
                    </CardRowIconStyled>
                    <CardRowMainStyled>
                      <Typography variant='body2' color='textTitle' noWrap>
                        {artifact.note || artifact.fileName}
                      </Typography>
                      <Typography variant='caption' color='textSecondary' noWrap component='p'>
                        {formatDate(artifact.startedAt)} · {formatSize(artifact.size)} · {methodLabel(artifact)}
                        {artifact.database ? ` · ${artifact.database}` : ''}
                      </Typography>
                      {artifact.note && (
                        <Typography variant='caption' color='textSecondary' noWrap component='p'>
                          {artifact.fileName}
                        </Typography>
                      )}
                      {artifact.status === 'failed' && (
                        <Typography variant='caption' color='error' noWrap component='p'>
                          {artifact.error}
                        </Typography>
                      )}
                    </CardRowMainStyled>
                    <Chip
                      variant={uploaded ? 'outlined' : 'filled'}
                      label={uploaded ? locales.backup_method_uploaded : locales.backup_origin_taken}
                    />
                    {artifact.status === 'failed' && <Chip color='error' label={locales.backup_status_failed} />}
                    {artifact.status === 'running' && <Chip label={locales.backup_status_running} />}
                    {artifact.encrypted && <Chip label={locales.backup_encrypted} />}
                    {artifact.remoteStatus === 'uploaded' && (
                      <Chip color='success' label={locales.backup_remote_uploaded} />
                    )}
                    {artifact.remoteStatus === 'failed' && (
                      <Chip color='error' label={locales.backup_remote_failed} title={artifact.remoteError} />
                    )}
                    {artifact.status === 'completed' && (
                      <>
                        <Button onClick={() => void handleVerify(artifact)}>{locales.backup_verify}</Button>
                        <Button onClick={() => void handleDownload(artifact)}>{locales.backup_download}</Button>
                        {canWrite && (
                          <Button color='error' onClick={() => setRestoreTarget(artifact)}>
                            {locales.backup_restore_action}
                          </Button>
                        )}
                      </>
                    )}
                    {artifact.status !== 'running' && (
                      <Button
                        color='error'
                        data-testid={`backup-delete-${artifact.id}`}
                        onClick={() => handleDelete(artifact)}
                      >
                        {locales.delete}
                      </Button>
                    )}
                  </CardRowStyled>
                );
              })}
            </Box>
          ))}
        </CardStyled>
      )}

      {restoreTarget && (
        <RestoreConfirm
          candidates={[connection]}
          artifact={restoreTarget}
          defaultDatabase={database}
          schema={isPostgres ? schema : undefined}
          onCancel={() => setRestoreTarget(null)}
          onStarted={(jobId) => {
            setRestoreTarget(null);
            track(jobId, locales.restore_in_progress);
          }}
        />
      )}

      <JobProgressModal
        open={progress !== null}
        jobId={progress?.jobId ?? null}
        title={progress?.title ?? ''}
        onClose={() => {
          setProgress(null);
          refresh();
        }}
      />
    </>
  );
}
