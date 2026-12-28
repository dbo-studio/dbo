import api from '@/api';
import type { AdminUserType } from '@/api/adminUsers/types';
import FieldInput from '@/components/base/FieldInput/FieldInput';
import { FormError } from '@/components/base/FormError/FormError';
import Modal from '@/components/base/Modal/Modal';
import ModalFooter from '@/components/base/Modal/ModalFooter/ModalFooter';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import type { SelectInputOption } from '@/components/base/SelectInput/types';
import PasswordStrengthMeter from '@/components/common/Auth/PasswordStrengthMeter/PasswordStrengthMeter';
import { adminCreateUserSchema } from '@/core/auth/passwordSchema';
import locales from '@/locales';
import { Box, Button, Stack, Typography } from '@mui/material';
import { useForm } from '@tanstack/react-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { JSX } from 'react';
import { toast } from 'sonner';
import { adminRoleOptions } from '../adminRoleOptions';

type Props = { onClose: () => void; onCreated: (user: AdminUserType) => void };

/** Creates the account with the default permissions; the caller opens the new user's page to adjust them. */
export default function AdminCreateUserModal({ onClose, onCreated }: Props): JSX.Element {
  const queryClient = useQueryClient();

  const createMutation = useMutation({
    mutationFn: api.adminUsers.createUser,
    onSuccess: async (user) => {
      toast.success(locales.admin_user_created);
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      onCreated(user);
    },
    onError: () => toast.error(locales.admin_create_failed)
  });

  const form = useForm({
    validators: { onSubmit: adminCreateUserSchema },
    defaultValues: { email: '', password: '', role: 'member' },
    onSubmit: ({ value }): void => createMutation.mutate(value)
  });

  return (
    <Modal open compact size='sm' title={locales.admin_create_user} onClose={onClose}>
      <Box
        component='form'
        data-testid='admin-create-modal'
        sx={{ minHeight: 0, overflow: 'auto' }}
        onSubmit={(e): void => {
          e.preventDefault();
          e.stopPropagation();
          void form.handleSubmit();
        }}
      >
        <Stack spacing={2}>
          <Typography color='textText' variant='caption'>
            {locales.admin_create_user_hint}
          </Typography>
          <form.Field name='email'>
            {(field): JSX.Element => (
              <Box>
                <FieldInput
                  name='email'
                  type='email'
                  label={locales.email}
                  value={field.state.value}
                  error={field.state.meta.errors.length > 0}
                  fullWidth
                  autoFocus
                  inputProps={{ 'data-testid': 'admin-create-email' }}
                  onChange={(e): void => field.handleChange(e.target.value)}
                />
                <FormError mb={0} errors={field.state.meta.errors} />
              </Box>
            )}
          </form.Field>

          <form.Field name='password'>
            {(field): JSX.Element => (
              <Box>
                <FieldInput
                  name='password'
                  type='password'
                  label={locales.admin_temp_password}
                  value={field.state.value}
                  error={field.state.meta.errors.length > 0}
                  fullWidth
                  inputProps={{ 'data-testid': 'admin-create-password' }}
                  onChange={(e): void => field.handleChange(e.target.value)}
                />
                <PasswordStrengthMeter password={field.state.value} />
                <FormError mb={0} errors={field.state.meta.errors} />
              </Box>
            )}
          </form.Field>

          <form.Field name='role'>
            {(field): JSX.Element => (
              <SelectInput
                label={locales.admin_role}
                value={field.state.value}
                options={adminRoleOptions}
                onChange={(option): void => {
                  const next = (option as SelectInputOption | null)?.value;
                  if (typeof next === 'string') {
                    field.handleChange(next);
                  }
                }}
              />
            )}
          </form.Field>
        </Stack>

        <ModalFooter>
          <Button type='button' onClick={onClose}>
            {locales.cancel}
          </Button>
          <Button
            type='submit'
            variant='contained'
            data-testid='admin-create-submit'
            disabled={createMutation.isPending}
          >
            {locales.admin_create_user}
          </Button>
        </ModalFooter>
      </Box>
    </Modal>
  );
}
