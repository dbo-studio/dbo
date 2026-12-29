import { api } from '@/core/api';
import type {
  AiAction,
  AiChangeset,
  AiChangesetOpStatus,
  AiChatType,
  SchemaChangeOp,
  TableStructure,
  WritePreview
} from '@/types';
import type { AiChatDetailRequestType, AiChatRequestType, ChangesetPreview, CreateChatRequestType } from './types';

const endpoint = {
  list: (): string => '/ai/chats',
  detail: (chatID: string | number): string => `/ai/chats/${chatID}`,
  create: (): string => '/ai/chats',
  update: (chatID: string | number): string => `/ai/chats/${chatID}`,
  feedback: (chatID: string | number): string => `/ai/chats/${chatID}/feedback`,
  changesets: (chatID: number): string => `/ai/chats/${chatID}/changesets`,
  changeset: (chatID: number, id: number): string => `/ai/chats/${chatID}/changesets/${id}`,
  delete: (chatID: string | number): string => `/ai/chats/${chatID}`
};

export const getChats = async (params: AiChatRequestType): Promise<AiChatType[]> => {
  return (await api.get<{ data: AiChatType[] }>(endpoint.list(), { params })).data.data;
};

export const getChatDetail = async (params: AiChatDetailRequestType): Promise<AiChatType> => {
  return (
    await api.get<{ data: AiChatType }>(endpoint.detail(params.id), {
      params: {
        beforeId: params.beforeId,
        page: params.page,
        count: params.count
      }
    })
  ).data.data;
};

export const createChat = async (data: CreateChatRequestType): Promise<AiChatType> => {
  return (await api.post<{ data: AiChatType }>(endpoint.create(), data)).data.data;
};

export const updateChat = async (
  id: string | number,
  data: { title?: string; pinned?: boolean }
): Promise<AiChatType> => {
  return (await api.patch<{ data: AiChatType }>(endpoint.update(id), data)).data.data;
};

export const getChangesets = async (chatId: number): Promise<AiChangeset[]> => {
  return (await api.get<{ data: AiChangeset[] }>(endpoint.changesets(chatId))).data.data;
};

/** Accepts, rejects or resets one op, or every op not applied yet when `position` is omitted. */
export const reviewChangeset = async (
  changeset: AiChangeset,
  status: Exclude<AiChangesetOpStatus, 'applied' | 'failed'>,
  position?: number
): Promise<AiChangeset> => {
  return (
    await api.patch<{ data: AiChangeset }>(endpoint.changeset(changeset.chatId, changeset.id), { status, position })
  ).data.data;
};

/** The live definition of the tables the changeset changes, by table name. */
export const getChangesetBefore = async (
  changeset: Pick<AiChangeset, 'chatId' | 'id'>
): Promise<Record<string, TableStructure>> => {
  return (
    await api.get<{ data: Record<string, TableStructure> }>(
      `${endpoint.changeset(changeset.chatId, changeset.id)}/before`
    )
  ).data.data;
};

/** What a data change of the changeset would do right now, without doing it. */
export const getWritePreview = async (chatId: number, id: number, position: number): Promise<WritePreview> => {
  return (await api.get<{ data: WritePreview }>(`${endpoint.changeset(chatId, id)}/ops/${position}/preview`)).data.data;
};

/** Replaces the definition of an op that was not applied yet; the op goes back to pending. */
export const editChangesetOp = async (
  changeset: AiChangeset,
  position: number,
  op: SchemaChangeOp
): Promise<AiChangeset> => {
  return (
    await api.put<{ data: AiChangeset }>(`${endpoint.changeset(changeset.chatId, changeset.id)}/ops/${position}`, op)
  ).data.data;
};

/** The SQL the server would run for the ops still open, and the version that names exactly these ops. */
export const previewChangeset = async (changeset: AiChangeset): Promise<ChangesetPreview> => {
  return (await api.post<{ data: ChangesetPreview }>(`${endpoint.changeset(changeset.chatId, changeset.id)}/preview`))
    .data.data;
};

/** Stores ops the user picked, such as a schema review fix, as a proposal of the chat to review. */
export const proposeChangeset = async (
  chatId: number,
  data: { database?: string; schema?: string; ops: SchemaChangeOp[] }
): Promise<AiChangeset> => {
  return (await api.post<{ data: AiChangeset }>(endpoint.changesets(chatId), data)).data.data;
};

/**
 * Applies the ops still open under Safe Mode — call through withSafeModeRetry. The server answers 409 when the ops
 * are no longer the ones `version` names.
 */
export const applyChangeset = async (
  changeset: AiChangeset,
  version: string,
  confirmed: boolean
): Promise<AiChangeset> => {
  return (
    await api.post<{ data: AiChangeset }>(`${endpoint.changeset(changeset.chatId, changeset.id)}/apply`, {
      confirmed,
      version
    })
  ).data.data;
};

/** Turns the applied ops of a changeset into a new changeset of undo SQL, to review and apply like any other. */
export const undoChangeset = async (changeset: AiChangeset): Promise<AiChangeset> => {
  return (await api.post<{ data: AiChangeset }>(`${endpoint.changeset(changeset.chatId, changeset.id)}/undo`)).data
    .data;
};

/** Approves (running it as jobs) or rejects a restore or copy the agent proposed; confirmName repeats the target database. */
export const reviewAction = async (
  chatId: number,
  actionId: string,
  data: { approve: boolean; confirmName?: string; passphrase?: string }
): Promise<AiAction> => {
  return (await api.post<{ data: AiAction }>(`/ai/chats/${chatId}/actions/${encodeURIComponent(actionId)}`, data)).data
    .data;
};

/** Sends a rating of the newest answer, with its question and answer, to the DBO team. Nothing is kept locally. */
export const sendFeedback = async (
  chatId: string | number,
  data: { rating: 'up' | 'down'; comment?: string }
): Promise<void> => {
  await api.post(endpoint.feedback(chatId), data);
};

export const deleteChat = async (id: string | number): Promise<void> => {
  return await api.delete(endpoint.delete(id));
};
