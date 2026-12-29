import type { CreateConnectionRequestType, ElasticAuthType, ElasticOptionsType } from '@/api/connection/types';
import FieldInput from '@/components/base/FieldInput/FieldInput';
import { FormError } from '@/components/base/FormError/FormError';
import ModalFooter from '@/components/base/Modal/ModalFooter/ModalFooter';
import SelectInput from '@/components/base/SelectInput/SelectInput';
import locales from '@/locales';
import { Box, Button, Checkbox, Chip, FormControlLabel, Stack, Typography } from '@mui/material';
import { useForm } from '@tanstack/react-form';
import type { JSX } from 'react';
import * as v from 'valibot';

import {
  ConnectionFormBodyStyled,
  ConnectionFormCheckboxRowStyled,
  ConnectionFormContainerStyled,
  ConnectionFormRowStyled
} from '../AddConnection.styled';
import ConnectionEnvField from '../ConnectionEnvField';
import ConnectionFormSection from '../ConnectionFormSection';
import ConnectionFormTabs from '../ConnectionFormTabs';
import ConnectionSSHFields from '../ConnectionSSHFields';
import SSLCertField from '../SSLCertField';
import { sshFormDefaults, sshFormSchema, sshOptionsFromForm } from '../ssh';
import type { ConnectionSettingsProps } from '../types';

const AUTH_OPTIONS: { value: ElasticAuthType; label: string }[] = [
  { value: 'none', label: locales.elastic_auth_none },
  { value: 'basic', label: locales.elastic_auth_basic },
  { value: 'apiKey', label: locales.elastic_auth_api_key },
  { value: 'bearer', label: locales.elastic_auth_bearer },
  { value: 'aws', label: locales.elastic_auth_aws }
];

const SECRET_LABEL: Record<Exclude<ElasticAuthType, 'none'>, string> = {
  basic: locales.password,
  apiKey: locales.elastic_api_key,
  bearer: locales.elastic_bearer,
  aws: locales.elastic_aws_secret_key
};

const formSchema = v.pipe(
  v.object({
    isPing: v.boolean(),
    rememberPassword: v.boolean(),
    name: v.pipe(v.string(), v.minLength(1, 'At least 1 character')),
    env: v.picklist(['', 'dev', 'uat', 'prod']),
    uri: v.pipe(
      v.string(),
      v.trim(),
      v.regex(/^https?:\/\/[^/@?#\s]+[^@?#\s]*$/, 'Must start with http:// or https://, without a username')
    ),
    authType: v.picklist(['none', 'basic', 'apiKey', 'bearer', 'aws']),
    username: v.string(),
    password: v.string(),
    awsRegion: v.string(),
    awsSessionToken: v.string(),
    indexPattern: v.string(),
    tlsInsecure: v.boolean(),
    caCert: v.string(),
    clientCert: v.string(),
    clientKey: v.string(),
    ssh: sshFormSchema
  }),
  v.forward(
    v.partialCheck(
      [['authType'], ['username']],
      (i) => !['basic', 'aws'].includes(i.authType) || i.username.length > 0,
      'At least 1 character'
    ),
    ['username']
  ),
  v.forward(
    v.partialCheck(
      [['authType'], ['awsRegion']],
      (i) => i.authType !== 'aws' || i.awsRegion.trim().length > 0,
      'At least 1 character'
    ),
    ['awsRegion']
  ),
  // The token is stored together with the secret key, so a new token needs the key typed again.
  v.forward(
    v.partialCheck(
      [['authType'], ['password'], ['awsSessionToken']],
      (i) => i.authType !== 'aws' || !i.awsSessionToken || i.password.length > 0,
      'Enter the secret key together with its session token'
    ),
    ['password']
  )
);

/** The form of Elasticsearch and OpenSearch, which differ only in the stored type. */
export default function Elasticsearch({
  connection,
  submitLabel,
  engine = 'elasticsearch',
  onClose,
  onPing,
  onSubmit,
  pingLoading,
  submitLoading
}: ConnectionSettingsProps): JSX.Element {
  const options: ElasticOptionsType | undefined = connection?.options;
  const connectionType = connection?.type ?? engine;

  const form = useForm({
    validators: { onSubmit: formSchema },
    onSubmit: ({ value }): void => {
      const data = {
        name: value.name,
        type: connectionType,
        rememberPassword: value.rememberPassword,
        env: value.env,
        options: {
          uri: value.uri.trim(),
          authType: value.authType,
          username: ['basic', 'aws'].includes(value.authType) ? value.username.trim() : '',
          password:
            value.authType === 'none'
              ? ''
              : value.authType === 'aws' && value.awsSessionToken
                ? `${value.password.trim()}:${value.awsSessionToken.trim()}`
                : value.password,
          awsRegion: value.authType === 'aws' ? value.awsRegion.trim() : '',
          indexPattern: value.indexPattern.trim(),
          tlsInsecure: value.tlsInsecure,
          caCert: value.caCert,
          clientCert: value.clientCert,
          clientKey: value.clientKey.trim(),
          ssh: sshOptionsFromForm(value.ssh)
        }
      } as CreateConnectionRequestType;

      if (value.isPing) {
        onPing(data);
        return;
      }

      onSubmit(data);
    },
    defaultValues: {
      isPing: false,
      rememberPassword: false,
      name: connection?.name ?? '',
      env: connection?.env ?? '',
      uri: options?.uri ?? 'http://localhost:9200',
      authType: options?.authType ?? 'none',
      username: options?.username ?? '',
      password: '',
      awsRegion: options?.awsRegion ?? '',
      awsSessionToken: '',
      indexPattern: options?.indexPattern ?? '',
      tlsInsecure: options?.tlsInsecure ?? false,
      caCert: options?.caCert ?? '',
      clientCert: options?.clientCert ?? '',
      clientKey: options?.clientKey ?? '',
      ssh: sshFormDefaults(options?.ssh)
    }
  });

  const text = (
    name: 'name' | 'uri' | 'username' | 'password' | 'awsRegion' | 'awsSessionToken' | 'indexPattern' | 'clientKey',
    label: string,
    extra?: { placeholder?: string; type?: string }
  ): JSX.Element => (
    <form.Field name={name}>
      {(field): JSX.Element => (
        <Box>
          <FieldInput
            name={name}
            value={field.state.value}
            error={field.state.meta.errors.length > 0}
            label={label}
            placeholder={extra?.placeholder}
            type={extra?.type}
            onChange={(e): void => field.handleChange(e.target.value)}
          />
          <FormError mb={1} errors={field.state.meta.errors} />
        </Box>
      )}
    </form.Field>
  );

  const cert = (name: 'caCert' | 'clientCert', label: string): JSX.Element => (
    <form.Field name={name}>
      {(field): JSX.Element => (
        <SSLCertField
          name={name}
          testId={`elastic-${name}`}
          label={label}
          value={field.state.value}
          placeholder={locales.ssl_cert_placeholder}
          onChange={(next): void => field.handleChange(next)}
        />
      )}
    </form.Field>
  );

  const insecureChip = (
    <form.Subscribe selector={(state) => state.values.tlsInsecure}>
      {(insecure): JSX.Element | null =>
        insecure ? (
          <Chip
            color='warning'
            data-testid='elastic-insecure-chip'
            label={locales.elastic_tls_insecure_chip}
            sx={{ alignSelf: 'flex-start', mb: 1 }}
          />
        ) : null
      }
    </form.Subscribe>
  );

  return (
    <ConnectionFormContainerStyled
      component='form'
      onSubmit={(e): void => {
        e.preventDefault();
        e.stopPropagation();
        void form.setFieldValue('isPing', false);
        void form.handleSubmit().then();
      }}
    >
      <ConnectionFormBodyStyled>
        <ConnectionFormTabs
          general={
            <>
              {text('name', locales.name)}
              <form.Field name='env'>
                {(field): JSX.Element => (
                  <ConnectionEnvField value={field.state.value} onChange={(next): void => field.handleChange(next)} />
                )}
              </form.Field>
              <ConnectionFormSection title={locales.connection_section_server}>
                {text('uri', locales.elastic_url, { placeholder: 'https://localhost:9200' })}
                {insecureChip}
                {text('indexPattern', locales.elastic_index_pattern, { placeholder: 'logs-*,orders' })}
              </ConnectionFormSection>
              <ConnectionFormSection title={locales.connection_section_auth}>
                <form.Field name='authType'>
                  {(field): JSX.Element => (
                    <Box sx={{ mb: 1 }}>
                      <SelectInput
                        label={locales.elastic_auth}
                        testId='elastic-auth-type'
                        value={field.state.value}
                        options={AUTH_OPTIONS}
                        onChange={(o): void => field.handleChange((o as { value: ElasticAuthType }).value)}
                      />
                    </Box>
                  )}
                </form.Field>
                <form.Subscribe selector={(state) => state.values.authType}>
                  {(authType): JSX.Element | null =>
                    authType === 'none' ? null : (
                      <>
                        {authType === 'basic' ? (
                          <ConnectionFormRowStyled>
                            {text('username', locales.username, { placeholder: 'elastic' })}
                            {text('password', SECRET_LABEL.basic, { type: 'password' })}
                          </ConnectionFormRowStyled>
                        ) : (
                          <>
                            {authType === 'aws' && (
                              <ConnectionFormRowStyled>
                                {text('username', locales.elastic_aws_access_key)}
                                {text('awsRegion', locales.elastic_aws_region, { placeholder: 'us-east-1' })}
                              </ConnectionFormRowStyled>
                            )}
                            {text('password', SECRET_LABEL[authType], { type: 'password' })}
                            {authType === 'aws' &&
                              text('awsSessionToken', locales.elastic_aws_session_token, { type: 'password' })}
                          </>
                        )}
                        <ConnectionFormCheckboxRowStyled>
                          <form.Field name='rememberPassword'>
                            {(field): JSX.Element => (
                              <FormControlLabel
                                control={
                                  <Checkbox
                                    checked={field.state.value}
                                    size='small'
                                    onChange={(e): void => field.handleChange(e.target.checked)}
                                  />
                                }
                                label={locales.remember_password}
                              />
                            )}
                          </form.Field>
                        </ConnectionFormCheckboxRowStyled>
                      </>
                    )
                  }
                </form.Subscribe>
              </ConnectionFormSection>
              <Typography variant='caption' color='text.secondary'>
                {connectionType === 'elasticsearch' ? locales.elastic_trademark : ''}
              </Typography>
            </>
          }
          ssl={
            <>
              {cert('caCert', locales.ssl_ca_cert)}
              {cert('clientCert', locales.ssl_client_cert)}
              {text('clientKey', locales.elastic_client_key_path, { placeholder: '/etc/dbo/client.key' })}
              <form.Field name='tlsInsecure'>
                {(field): JSX.Element => (
                  <FormControlLabel
                    control={
                      <Checkbox
                        checked={field.state.value}
                        size='small'
                        slotProps={{ input: { 'data-testid': 'tls-insecure' } as object }}
                        onChange={(e): void => field.handleChange(e.target.checked)}
                      />
                    }
                    label={locales.elastic_tls_insecure}
                  />
                )}
              </form.Field>
            </>
          }
          ssh={
            <form.Subscribe selector={(state) => state.values.ssh}>
              {(ssh): JSX.Element => (
                <ConnectionSSHFields value={ssh} onChange={(next): void => form.setFieldValue('ssh', next)} />
              )}
            </form.Subscribe>
          }
        />
      </ConnectionFormBodyStyled>
      <ModalFooter spread>
        <Button
          type='button'
          data-testid='test-connection'
          loadingPosition='start'
          disabled={pingLoading}
          loading={pingLoading}
          onClick={(): void => {
            void form.setFieldValue('isPing', true);
            void form.handleSubmit().then();
          }}
          variant='outlined'
        >
          {locales.test}
        </Button>
        <Stack spacing={1} direction='row'>
          <Button type='button' onClick={onClose}>
            {locales.cancel}
          </Button>
          <Button
            type='submit'
            data-testid='create-connection'
            loadingPosition='start'
            disabled={submitLoading}
            loading={submitLoading}
            variant='contained'
          >
            {submitLabel ?? (connection ? locales.update : locales.create)}
          </Button>
        </Stack>
      </ModalFooter>
    </ConnectionFormContainerStyled>
  );
}
