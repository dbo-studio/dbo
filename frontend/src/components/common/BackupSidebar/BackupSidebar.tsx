import api from '@/api';
import type { BackupArtifactType, BackupScheduleType } from '@/api/backup/types';
import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import type { IconTypes } from '@/components/base/CustomIcon/types';
import { SidebarItemStyled, SidebarListStyled } from '@/components/base/SidebarList/SidebarList.styled';
import { formatSize } from '@/components/common/BackupPanel/format';
import BackupSidebarSection from './BackupSidebarSection/BackupSidebarSection';
import { openBackup } from '@/core/backup/openBackup';
import { PERM } from '@/core/auth/permissions';
import { TabMode } from '@/core/enums';
import { useCan } from '@/hooks/useFeaturePermissions';
import locales from '@/locales';
import { useConnectionStore } from '@/store/connectionStore/connection.store';
import { selectTabs, useTabStore } from '@/store/tabStore/tab.store';
import type { BackupSection, BackupTabType } from '@/types';
import { Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type JSX, useState } from 'react';
import { ScheduleDotStyled } from './BackupSidebar.styled';

const revealFile = (id: number, tries = 8): void => {
  const row = document.querySelector(`[data-testid="backup-artifact-${id}"]`);
  if (row) {
    row.scrollIntoView({ block: 'nearest' });
    return;
  }
  if (tries > 0) window.setTimeout(() => revealFile(id, tries - 1), 50);
};

const dotTone = (s: BackupScheduleType): 'success' | 'error' | 'idle' =>
  !s.enabled || s.lastStatus === '' ? 'idle' : s.lastStatus === 'failed' ? 'error' : 'success';

/**
 * Pages for this area. Backup files stay on the Backups page, where their actions are visible.
 * Schedules are the jobs themselves.
 */
export default function BackupSidebar(): JSX.Element {
  const tab = useTabStore(selectTabs).find((t): t is BackupTabType => t.mode === TabMode.Backup);
  const currentConnectionId = useConnectionStore((s) => s.currentConnectionId);
  const can = useCan();
  const [openFileId, setOpenFileId] = useState<number>();
  const rawConnectionId = tab?.targetConnectionId ?? currentConnectionId;
  const connectionId = rawConnectionId == null || rawConnectionId === '' ? undefined : Number(rawConnectionId);
  const { data: schedules = [] } = useQuery({
    queryKey: ['backup-schedules'],
    queryFn: api.backup.schedules,
    enabled: can(PERM.backupCreate)
  });
  const { data: files = [] } = useQuery({
    queryKey: ['backups', connectionId],
    queryFn: () => api.backup.history(connectionId ?? 0),
    enabled: can(PERM.backupCreate) && connectionId != null && !Number.isNaN(connectionId)
  });

  const section = tab?.section;

  const openFile = (artifact: BackupArtifactType): void => {
    setOpenFileId(artifact.id);
    openBackup({ section: 'backups', connectionId: artifact.connectionId });
    revealFile(artifact.id);
  };

  const page = (id: BackupSection, label: string, icon: keyof typeof IconTypes): JSX.Element => (
    <SidebarItemStyled
      key={id}
      tabIndex={0}
      role='button'
      selected={
        section === id &&
        (id !== 'schedules' || tab?.scheduleId === undefined) &&
        (id !== 'backups' || openFileId === undefined)
      }
      data-testid={`backup-nav-${id}`}
      onClick={() => {
        setOpenFileId(undefined);
        openBackup({ section: id });
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return;
        setOpenFileId(undefined);
        openBackup({ section: id });
      }}
    >
      <CustomIcon type={icon} size='xs' />
      <Typography variant='body2' noWrap sx={{ flex: 1, minWidth: 0 }}>
        {label}
      </Typography>
    </SidebarItemStyled>
  );

  return (
    <SidebarListStyled>
      <BackupSidebarSection title={locales.backup_sidebar_data} count={files.length}>
        {can(PERM.backupCreate) && page('backups', locales.backup_nav_backups, 'backup')}
        {files.map((artifact) => (
          <SidebarItemStyled
            key={artifact.id}
            tabIndex={0}
            role='button'
            selected={section === 'backups' && openFileId === artifact.id}
            title={artifact.fileName}
            data-testid={`backup-sidebar-file-${artifact.id}`}
            onClick={() => openFile(artifact)}
            onKeyDown={(event) => event.key === 'Enter' && openFile(artifact)}
          >
            <CustomIcon type={artifact.method === 'uploaded' ? 'upload' : 'backup'} size='xs' />
            <Typography variant='body2' noWrap sx={{ flex: 1, minWidth: 0 }}>
              {artifact.note || artifact.fileName}
            </Typography>
            <Typography variant='caption' color='textSubdued'>
              {artifact.status === 'failed' ? locales.backup_status_failed : formatSize(artifact.size)}
            </Typography>
          </SidebarItemStyled>
        ))}
      </BackupSidebarSection>

      {can(PERM.backupCreate) && (
        <BackupSidebarSection
          title={locales.backup_jobs}
          count={schedules.length}
          action={{
            label: locales.backup_job_new,
            testId: 'backup-sidebar-new-schedule',
            onClick: () => openBackup({ section: 'schedules', scheduleId: 'new' })
          }}
        >
          {page('schedules', locales.backup_sidebar_all_schedules, 'clock')}
          {schedules.map((s) => (
            <SidebarItemStyled
              key={s.id}
              tabIndex={0}
              role='button'
              selected={section === 'schedules' && tab?.scheduleId === s.id}
              data-testid={`backup-sidebar-schedule-${s.name}`}
              onClick={() => openBackup({ section: 'schedules', scheduleId: s.id })}
              onKeyDown={(event) => event.key === 'Enter' && openBackup({ section: 'schedules', scheduleId: s.id })}
            >
              <ScheduleDotStyled tone={dotTone(s)} />
              <Typography variant='body2' noWrap sx={{ flex: 1, minWidth: 0 }}>
                {s.name}
              </Typography>
              {!s.enabled && (
                <Typography variant='caption' color='textSubdued'>
                  {locales.backup_schedule_paused}
                </Typography>
              )}
            </SidebarItemStyled>
          ))}
        </BackupSidebarSection>
      )}
    </SidebarListStyled>
  );
}
