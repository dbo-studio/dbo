import FieldInput from '@/components/base/FieldInput/FieldInput';
import { FormError } from '@/components/base/FormError/FormError';
import Modal from '@/components/base/Modal/Modal';
import ModalFooter from '@/components/base/Modal/ModalFooter/ModalFooter';
import PasswordStrengthMeter from '@/components/common/Auth/PasswordStrengthMeter/PasswordStrengthMeter';
import { adminResetPasswordSchema } from '@/core/auth/passwordSchema';
import locales from '@/locales';
import { Box, Button } from '@mui/material';
import { type JSX, useState } from 'react';
import * as v from 'valibot';
import { useUpdateAdminUser } from '../hooks/useAdminUsers';

export default function AdminResetPasswordModal({
  userId,
  onClose
}: {
  userId: string;
  onClose: () => void;
}): JSX.Element {
  const { mutate, isPending } = useUpdateAdminUser();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | undefined>();

  const submit = (): void => {
    if (isPending || password.length === 0) {
      return;
    }

    const parsed = v.safeParse(adminResetPasswordSchema, { password });
    if (!parsed.success) {
      setError(parsed.issues[0]?.message ?? locales.auth_password_rules);
      return;
    }

    mutate({ id: userId, payload: { password } }, { onSuccess: onClose });
  };

  return (
    <Modal open compact size='sm' title={locales.admin_reset_password} onClose={onClose}>
      <Box
        component='form'
        data-testid='admin-reset-password-modal'
        onSubmit={(e): void => {
          e.preventDefault();
          e.stopPropagation();
          submit();
        }}
      >
        <FieldInput
          label={locales.admin_temp_password}
          type='password'
          value={password}
          error={Boolean(error)}
          fullWidth
          autoFocus
          inputProps={{ 'data-testid': 'admin-reset-password-input' }}
          onChange={(e): void => {
            setPassword(e.target.value);
            setError(undefined);
          }}
        />
        <PasswordStrengthMeter password={password} />
        {error ? <FormError mb={0} errors={[error]} /> : null}
        <ModalFooter>
          <Button type='button' onClick={onClose}>
            {locales.cancel}
          </Button>
          <Button
            type='submit'
            variant='contained'
            disabled={isPending || password.length === 0}
            data-testid='admin-reset-password-submit'
          >
            {locales.admin_reset_password}
          </Button>
        </ModalFooter>
      </Box>
    </Modal>
  );
}
