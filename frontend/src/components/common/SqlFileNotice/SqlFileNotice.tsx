import { convertSqlToUtf8, isLargeSql, reloadSqlFile, saveSqlFile } from '@/store/tabStore/sqlDocuments';
import { keepSqlEdits } from '@/store/tabStore/sqlDisk';
import { useSqlDisk } from '@/store/tabStore/sqlDisk.store';
import type { EditorTabType } from '@/types';
import locales from '@/locales';
import { Button } from '@mui/material';
import { type JSX, useState } from 'react';
import SqlCompareDialog from './SqlCompareDialog/SqlCompareDialog';
import { SqlFileNoticeStyled } from './SqlFileNotice.styled';

type SqlFileNoticeProps = { tab: EditorTabType; text: string };

/** Inline bar over the editor for what the user should know about the open file. */
export default function SqlFileNotice({ tab, text }: SqlFileNoticeProps): JSX.Element | null {
  const disk = useSqlDisk((state) => state.byTab[tab.id]);
  const [comparing, setComparing] = useState(false);

  const settle = (action: () => void): void => {
    setComparing(false);
    action();
  };
  const choices = (
    <>
      <Button color='inherit' onClick={() => settle(() => void reloadSqlFile(tab.id))}>
        {locales.sql_file_reload}
      </Button>
      <Button color='inherit' onClick={() => settle(() => keepSqlEdits(tab.id))}>
        {locales.sql_file_keep_mine}
      </Button>
    </>
  );

  if (disk && disk !== 'missing') {
    return (
      <>
        <SqlFileNoticeStyled
          severity='warning'
          data-testid='sql-file-notice'
          action={
            <>
              {choices}
              <Button color='inherit' onClick={() => setComparing(true)}>
                {locales.sql_file_compare}
              </Button>
            </>
          }
        >
          {locales.sql_file_changed_notice}
        </SqlFileNoticeStyled>
        {comparing && (
          <SqlCompareDialog disk={disk.text} mine={text} actions={choices} onClose={() => setComparing(false)} />
        )}
      </>
    );
  }

  if (disk === 'missing') {
    return (
      <SqlFileNoticeStyled
        severity='warning'
        data-testid='sql-file-notice'
        action={
          <Button color='inherit' onClick={() => void saveSqlFile(tab.id, true)}>
            {locales.sql_file_save_as}
          </Button>
        }
      >
        {locales.sql_file_missing_notice}
      </SqlFileNoticeStyled>
    );
  }

  if (tab.file?.encoding === 'other') {
    return (
      <SqlFileNoticeStyled
        severity='info'
        data-testid='sql-file-notice'
        action={
          <Button color='inherit' onClick={() => convertSqlToUtf8(tab.id)}>
            {locales.sql_file_convert}
          </Button>
        }
      >
        {locales.sql_file_encoding_notice.replace('{encoding}', tab.file.detected ?? '')}
      </SqlFileNoticeStyled>
    );
  }

  if (isLargeSql(text)) {
    return (
      <SqlFileNoticeStyled severity='info' data-testid='sql-file-notice'>
        {locales.sql_file_large_notice}
      </SqlFileNoticeStyled>
    );
  }

  return null;
}
