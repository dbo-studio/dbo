import { api } from '@/core/api';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField
} from '@mui/material';
import { useState, type JSX } from 'react';
import type { ConnectionSharesType } from '@/api/connection/types';

export type Folder = { id: number; parentId: number; name: string; owned: boolean; grants?: Record<string, string> };
export type Destination = {
  action: 'save' | 'dashboard' | 'report';
  id: number;
  name: string;
  parentId: number;
  grants?: Record<string, string>;
};
const path = '/dashboards/collections';
export const foldersFor = async (connectionId: number): Promise<Folder[]> =>
  (await api.get<{ data: Folder[] }>(path, { params: { connectionId } })).data.data;

export default function Collections({
  connectionId,
  folders,
  target,
  close
}: {
  connectionId: number;
  folders: Folder[];
  target: Destination;
  close: (changed: boolean) => void;
}): JSX.Element {
  const [name, setName] = useState(target.name);
  const [parentId, setParentId] = useState(target.parentId);
  const [grants, setGrants] = useState(target.grants ?? {});
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const folder = target.action === 'save';
  const members = useQuery({
    queryKey: ['collectionMembers', connectionId],
    enabled: folder,
    retry: false,
    queryFn: async () =>
      (await api.get<{ data: ConnectionSharesType }>(`/connections/${connectionId}/shares`)).data.data.members
  });
  const submit = async (action: string): Promise<void> => {
    setPending(true);
    try {
      await api.put(path, { connectionId, action, id: target.id, parentId, name, grants });
      close(true);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog open onClose={() => close(false)} fullWidth maxWidth='xs'>
      <DialogTitle>{folder ? 'Collection' : `Move ${name}`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {folder && (
            <TextField autoFocus label='Name' value={name} onChange={(event) => setName(event.target.value)} />
          )}
          <TextField
            select
            label='Parent collection'
            value={parentId}
            onChange={(event) => setParentId(Number(event.target.value))}
          >
            <MenuItem value={0}>Root</MenuItem>
            {folders
              .filter((f) => f.owned && (!folder || f.id !== target.id))
              .map((f) => (
                <MenuItem key={f.id} value={f.id}>
                  {f.name}
                </MenuItem>
              ))}
          </TextField>
          {folder &&
            !!members.data?.length &&
            [{ userId: '*', email: 'Connection team' }, ...members.data].map(({ userId, email }) => (
              <TextField
                key={userId}
                select
                label={email}
                value={grants[userId] ?? ''}
                onChange={(event) => {
                  const next = { ...grants };
                  if (event.target.value) next[userId] = event.target.value;
                  else delete next[userId];
                  setGrants(next);
                }}
              >
                <MenuItem value=''>{userId === '*' ? 'Private' : 'Use team access'}</MenuItem>
                <MenuItem value='read'>Read</MenuItem>
                <MenuItem value='edit'>Edit</MenuItem>
                {userId !== '*' && <MenuItem value='none'>No access</MenuItem>}
              </TextField>
            ))}
          {failed && (
            <Alert severity='error'>Check the destination and name. Only empty collections can be deleted.</Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        {folder && target.id > 0 && (
          <Button disabled={pending} color='error' onClick={() => void submit('delete')}>
            Delete
          </Button>
        )}
        <Button onClick={() => close(false)}>Cancel</Button>
        <Button disabled={pending || !name.trim()} onClick={() => void submit(target.action)}>
          Save
        </Button>
      </DialogActions>
    </Dialog>
  );
}
