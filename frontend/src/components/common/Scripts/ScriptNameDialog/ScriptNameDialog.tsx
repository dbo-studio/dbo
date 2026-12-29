import FieldInput from '@/components/base/FieldInput/FieldInput';
import Modal from '@/components/base/Modal/Modal';
import locales from '@/locales';
import { Box, Button } from '@mui/material';
import { type JSX, useState } from 'react';
import type { ScriptNameTarget } from '../types';

const FORM_ID = 'script-name-form';

type ScriptNameDialogProps = {
  target: ScriptNameTarget;
  onSubmit: (name: string) => Promise<boolean>;
  onClose: () => void;
};

export default function ScriptNameDialog({ target, onSubmit, onClose }: ScriptNameDialogProps): JSX.Element {
  const [name, setName] = useState(target.mode === 'rename' ? target.item.name : '');
  const [busy, setBusy] = useState(false);
  const title = target.mode === 'rename' ? locales.rename : locales.script_new;

  const submit = async (): Promise<void> => {
    setBusy(true);
    if (await onSubmit(name.trim())) onClose();
    else setBusy(false);
  };

  return (
    <Modal
      open
      compact
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{locales.cancel}</Button>
          <Button variant='contained' type='submit' form={FORM_ID} disabled={!name.trim() || busy}>
            {target.mode === 'rename' ? locales.rename : locales.create}
          </Button>
        </>
      }
    >
      <Box
        component='form'
        id={FORM_ID}
        sx={{ width: 360, maxWidth: '100%', pt: 1 }}
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() && !busy) void submit();
        }}
      >
        <FieldInput
          autoFocus
          fullWidth
          margin='none'
          label={locales.script_name}
          placeholder='report.sql'
          value={name}
          onChange={(event) => setName(event.target.value)}
          inputProps={{ 'data-testid': 'script-name-input', maxLength: 200 }}
        />
      </Box>
    </Modal>
  );
}
