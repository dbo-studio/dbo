import { api } from '@/core/api';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Checkbox,
  FormControlLabel,
  Typography,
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

type Team = { id: number; name: string; members: { userId: string }[] };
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
  const teams = useQuery({
    queryKey: ['collectionTeams', connectionId],
    enabled: !!members.data?.length,
    queryFn: async () => (await api.get<{ data: Team[] }>(path + '/teams', { params: { connectionId } })).data.data
  });
  const [editingTeam, setEditingTeam] = useState<Team>();
  const [teamError, setTeamError] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const saveTeam = async (remove = false): Promise<void> => {
    if (!editingTeam) return;
    setPending(true);
    try {
      await api.put(path, {
        connectionId,
        action: remove ? 'deleteTeam' : 'saveTeam',
        id: editingTeam.id,
        name: editingTeam.name,
        members: editingTeam.members.map((member) => member.userId)
      });
      if (remove) {
        const next = { ...grants };
        delete next['team:' + editingTeam.id];
        setGrants(next);
      }
      await teams.refetch();
      setEditingTeam(undefined);
    } catch {
      setTeamError(true);
    } finally {
      setPending(false);
    }
  };
  const editTeam = (team: Team): void => {
    setConfirmDelete(false);
    setTeamError(false);
    setEditingTeam(team);
  };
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
  if (editingTeam)
    return (
      <Dialog open onClose={() => setEditingTeam(undefined)} fullWidth maxWidth='xs'>
        <DialogTitle>{editingTeam.id ? 'Edit team' : 'New team'}</DialogTitle>
        <DialogContent>
          <Stack spacing={1} sx={{ pt: 1 }}>
            <TextField
              autoFocus
              label='Team name'
              value={editingTeam.name}
              onChange={(event) => setEditingTeam({ ...editingTeam, name: event.target.value })}
            />
            <Typography variant='body2'>
              Changes apply to every collection on this connection that uses this team.
            </Typography>
            {members.data?.map(({ userId, email }) => (
              <FormControlLabel
                key={userId}
                label={email}
                control={
                  <Checkbox
                    checked={editingTeam.members.some((m) => m.userId === userId)}
                    onChange={(_, checked) =>
                      setEditingTeam({
                        ...editingTeam,
                        members: checked
                          ? [...editingTeam.members, { userId }]
                          : editingTeam.members.filter((m) => m.userId !== userId)
                      })
                    }
                  />
                }
              />
            ))}
            {confirmDelete && (
              <Alert severity='warning'>Delete this team and its access grants from all collections?</Alert>
            )}
            {teamError && <Alert severity='error'>Check the team name and current connection members.</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          {editingTeam.id > 0 && (
            <Button
              color='error'
              disabled={pending}
              onClick={() => (confirmDelete ? void saveTeam(true) : setConfirmDelete(true))}
            >
              {confirmDelete ? 'Confirm deletion' : 'Delete team'}
            </Button>
          )}
          <Button disabled={pending} onClick={() => setEditingTeam(undefined)}>
            Cancel
          </Button>
          <Button disabled={pending || !editingTeam.name.trim() || confirmDelete} onClick={() => void saveTeam()}>
            Save team
          </Button>
        </DialogActions>
      </Dialog>
    );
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
          {folder && !!members.data?.length && (
            <>
              <Stack direction='row' sx={{ flexWrap: 'wrap' }}>
                <Button onClick={() => editTeam({ id: 0, name: '', members: [] })}>New team</Button>
                {(teams.data ?? []).map((team) => (
                  <Button key={team.id} onClick={() => editTeam(team)}>
                    Edit {team.name}
                  </Button>
                ))}
              </Stack>
              <Typography variant='caption'>
                An individual setting overrides teams. Edit takes priority over read across teams.
              </Typography>
              {[
                { userId: '*', email: 'Connection default' },
                ...(teams.data ?? []).map((team) => ({ userId: 'team:' + team.id, email: 'Team · ' + team.name })),
                ...members.data
              ].map(({ userId, email }) => (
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
                  <MenuItem value=''>
                    {userId === '*'
                      ? 'Private'
                      : userId.startsWith('team:')
                        ? 'Use connection default'
                        : 'Use team access'}
                  </MenuItem>
                  <MenuItem value='read'>Read</MenuItem>
                  <MenuItem value='edit'>Edit</MenuItem>
                  {userId !== '*' && !userId.startsWith('team:') && <MenuItem value='none'>No access</MenuItem>}
                </TextField>
              ))}
            </>
          )}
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
