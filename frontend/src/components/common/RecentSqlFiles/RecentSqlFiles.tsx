import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import Modal from '@/components/base/Modal/Modal';
import { sqlFileName } from '@/core/sqlFiles/binding';
import { commands, type RecentSqlFile } from '@/core/tauri';
import { openSqlPaths } from '@/hooks/useSqlFiles';
import locales from '@/locales';
import { Button, IconButton, List, ListItem, ListItemButton, ListItemText, Tooltip } from '@mui/material';
import type { JSX } from 'react';

type RecentSqlFilesProps = {
  files: RecentSqlFile[];
  onChange: (files: RecentSqlFile[]) => void;
};

/** The full recent list: open, pin or clear. The native menu shows the first 15. */
export default function RecentSqlFiles({ files, onChange }: RecentSqlFilesProps): JSX.Element {
  const close = (): void => onChange([]);

  return (
    <Modal
      open={files.length > 0}
      compact
      title={locales.recent_files}
      onClose={close}
      footer={
        <>
          <Button onClick={() => void commands.clearRecentSqlFiles().then(onChange)}>
            {locales.recent_files_clear}
          </Button>
          <Button onClick={close}>{locales.close}</Button>
        </>
      }
    >
      <List dense>
        {files.map(({ path, pinned }) => {
          const pinLabel = pinned ? locales.recent_files_unpin : locales.recent_files_pin;
          return (
            <ListItem
              key={path}
              disablePadding
              secondaryAction={
                <Tooltip title={pinLabel}>
                  <IconButton
                    aria-label={`${pinLabel} ${sqlFileName(path)}`}
                    onClick={() => void commands.pinRecentSqlFile(path, !pinned).then(onChange)}
                  >
                    <CustomIcon type={pinned ? 'pinOff' : 'pin'} size='s' />
                  </IconButton>
                </Tooltip>
              }
            >
              <ListItemButton
                onClick={() => {
                  close();
                  void openSqlPaths([path]);
                }}
              >
                <ListItemText
                  primary={sqlFileName(path)}
                  secondary={path}
                  slotProps={{ primary: { noWrap: true }, secondary: { noWrap: true } }}
                />
              </ListItemButton>
            </ListItem>
          );
        })}
      </List>
    </Modal>
  );
}
