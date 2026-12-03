import CustomIcon from '@/components/base/CustomIcon/CustomIcon';
import locales from '@/locales';
import { Box, IconButton, InputBase } from '@mui/material';
import { Stack } from '@mui/system';
import type { JSX } from 'react';
import { useEffect, useRef } from 'react';
import { SearchBarContainer, SearchMatchCountStyled } from '../DataGrid.styled';
import type { SearchDialogProps } from '../types';
import { isEnter } from '@/core/utils/keyboard';

export default function SearchDialog({ open, onClose, search }: SearchDialogProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [open]);

  const handleClose = (): void => {
    onClose();
    search.clearSearch();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (isEnter(e)) {
      search.nextMatch();
    }

    if (e.key === 'Escape') {
      handleClose();
    }
  };

  if (!open) return <></>;

  return (
    <SearchBarContainer>
      <Stack
        direction='row'
        spacing={1}
        sx={{
          alignItems: 'center',
          alignContent: 'center'
        }}
      >
        <InputBase
          margin='none'
          inputRef={inputRef}
          placeholder={locales.search}
          value={search.searchTerm}
          onChange={(e): void => search.setSearchTerm(e.target.value)}
          onKeyDown={handleKeyDown}
        />

        <SearchMatchCountStyled variant='caption'>
          {search.matches.length > 0 ? `${search.currentMatchIndex + 1} / ${search.matches.length}` : '0/0'}
        </SearchMatchCountStyled>
        <Box
          sx={{
            display: 'flex',
            gap: 0.5
          }}
        >
          <IconButton
            aria-label={locales.previous_page}
            onClick={search.previousMatch}
            disabled={search.matches.length === 0}
            sx={{ padding: '4px' }}
          >
            <CustomIcon type='arrowUp' size='xs' />
          </IconButton>
          <IconButton
            aria-label={locales.next_page}
            onClick={search.nextMatch}
            disabled={search.matches.length === 0}
            sx={{ padding: '4px' }}
          >
            <CustomIcon type='arrowDown' size='xs' />
          </IconButton>

          <IconButton aria-label={locales.close} onClick={handleClose} sx={{ padding: '4px' }}>
            <CustomIcon type='close' size='xs' />
          </IconButton>
        </Box>
      </Stack>
    </SearchBarContainer>
  );
}
