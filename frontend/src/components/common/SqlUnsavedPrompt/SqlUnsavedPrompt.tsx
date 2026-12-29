import { useSqlPrompt } from '@/hooks/sqlRecovery';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import type { JSX } from 'react';

export default function SqlUnsavedPrompt(): JSX.Element {
  const prompt = useSqlPrompt((state) => state.prompt);

  return (
    <Dialog open={!!prompt} onClose={() => prompt?.resolve('cancel')}>
      <DialogTitle>Save changes before closing?</DialogTitle>
      <DialogContent>{prompt?.names.join(', ')}</DialogContent>
      <DialogActions>
        <Button onClick={() => prompt?.resolve('discard')}>Don’t Save</Button>
        <Button autoFocus onClick={() => prompt?.resolve('cancel')}>
          Cancel
        </Button>
        <Button variant='contained' onClick={() => prompt?.resolve('save')}>
          {prompt && prompt.names.length > 1 ? 'Save All' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
