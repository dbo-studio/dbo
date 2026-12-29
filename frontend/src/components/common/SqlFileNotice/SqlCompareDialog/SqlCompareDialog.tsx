import Modal from '@/components/base/Modal/Modal';
import { editorText } from '@/core/sqlFiles/binding';
import locales from '@/locales';
import { useSettingStore } from '@/store/settingStore/setting.store';
import { DiffEditor } from '@monaco-editor/react';
import { Box, Button, Typography } from '@mui/material';
import type { editor } from 'monaco-editor';
import { type JSX, type ReactNode, useEffect, useRef } from 'react';

type SqlCompareDialogProps = {
  disk: string;
  mine: string;
  /** Reload and Keep mine; choosing one settles the conflict and closes the dialog. */
  actions: ReactNode;
  onClose: () => void;
};

export default function SqlCompareDialog({ disk, mine, actions, onClose }: SqlCompareDialogProps): JSX.Element {
  const theme = useSettingStore((state) => state.theme);
  const modelsRef = useRef<editor.IDiffEditorModel | null>(null);

  // The wrapper disposes the models before the editor that uses them, which throws; dispose them after it instead.
  useEffect(
    () => () => {
      const used = modelsRef.current;
      // eslint-disable-next-line @eslint-react/web-api-no-leaked-timeout -- runs after unmount on purpose
      setTimeout(() => {
        used?.original.dispose();
        used?.modified.dispose();
      });
    },
    []
  );

  return (
    <Modal
      open
      size='xl'
      title={locales.sql_file_compare}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{locales.close}</Button>
          {actions}
        </>
      }
    >
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', py: 0.5 }}>
        <Typography variant='caption'>{locales.sql_file_on_disk}</Typography>
        <Typography variant='caption'>{locales.sql_file_my_edits}</Typography>
      </Box>
      <Box data-testid='sql-file-diff'>
        <DiffEditor
          height='55vh'
          language='sql'
          theme={theme.editorTheme}
          original={editorText(disk)}
          modified={mine}
          keepCurrentOriginalModel
          keepCurrentModifiedModel
          onMount={(diff) => {
            modelsRef.current = diff.getModel();
          }}
          options={{
            readOnly: true,
            renderSideBySide: true,
            useInlineViewWhenSpaceIsLimited: false,
            minimap: { enabled: false },
            fontSize: theme.editorFontSize
          }}
        />
      </Box>
    </Modal>
  );
}
