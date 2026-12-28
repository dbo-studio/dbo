import type {
  DynamicFieldRequestType,
  DynamicFieldResponse,
  ExecuteActionResponseType,
  FormObjectResponseType,
  ObjectRequestType,
  PreviewExecuteResponseType,
  SaveObjectRequestType,
  TabRequestType,
  TabResponseType,
  TreeIndexRequestType,
  TreeRequestType,
  TreeResponseType,
  TreeSearchRequestType,
  TreeSearchResponseType
} from '@/api/tree/types';
import { api } from '@/core/api';

/** A node id can hold a slash (a collection is db/name); keep it one path segment. */
const seg = (nodeId: string): string => nodeId.replaceAll('/', '%2F');

const endpoints = {
  getTree: (): string => '/tree',
  search: (): string => '/tree/search',
  index: (): string => '/tree/index',
  getTabs: (nodeId: string, action: string): string => `/tree/${seg(nodeId)}/tabs/${action}`,
  getObject: (nodeId: string, action: string, tabId: string): string =>
    `/tree/${seg(nodeId)}/tabs/${action}/fields/${tabId}/object`,
  executeAction: (nodeId: string, action: string): string => `/tree/${seg(nodeId)}/tabs/${action}/fields/object`,
  previewExecute: (nodeId: string, action: string): string =>
    `/tree/${seg(nodeId)}/tabs/${action}/fields/object/preview`,
  getDynamicFieldOptions: (nodeId: string): string => `/tree/${seg(nodeId)}/dynamic`
};

export const getTree = async (params: TreeRequestType): Promise<TreeResponseType> => {
  return (
    await api.get<{ data: TreeResponseType }>(endpoints.getTree(), {
      params
    })
  ).data.data;
};

export const searchTree = async (params: TreeSearchRequestType): Promise<TreeSearchResponseType> => {
  return (
    await api.get<{ data: TreeSearchResponseType }>(endpoints.search(), {
      params
    })
  ).data.data;
};

/** Reads every object name of the connection again in the background. */
export const indexTree = async (params: TreeIndexRequestType): Promise<void> => {
  await api.post(endpoints.index(), params);
};

export const getTabs = async (params: TabRequestType): Promise<TabResponseType> => {
  return (
    await api.get<{ data: TabResponseType }>(endpoints.getTabs(params.nodeId, params.action), {
      params: {
        connectionId: params.connectionId
      }
    })
  ).data.data;
};

export const getObject = async (params: ObjectRequestType): Promise<FormObjectResponseType> => {
  return (
    await api.get<{ data: FormObjectResponseType }>(endpoints.getObject(params.nodeId, params.action, params.tabId), {
      params: {
        connectionId: params.connectionId
      }
    })
  ).data.data;
};

export const executeAction = async (params: SaveObjectRequestType): Promise<ExecuteActionResponseType> => {
  return (
    (
      await api.post<{ data: ExecuteActionResponseType | null }>(
        endpoints.executeAction(params.nodeId, params.action),
        params.data,
        {
          params: {
            connectionId: params.connectionId,
            confirmed: params.confirmed ? true : undefined
          }
        }
      )
    ).data.data ?? {}
  );
};

export const previewExecute = async (params: SaveObjectRequestType): Promise<PreviewExecuteResponseType> => {
  return (
    await api.post<{ data: PreviewExecuteResponseType }>(
      endpoints.previewExecute(params.nodeId, params.action),
      params.data,
      {
        params: {
          connectionId: params.connectionId
        }
      }
    )
  ).data.data;
};

export const getDynamicFieldOptions = async (
  params: DynamicFieldRequestType,
  signal?: AbortSignal
): Promise<DynamicFieldResponse> => {
  return (
    await api.get<{ data: DynamicFieldResponse }>(endpoints.getDynamicFieldOptions(params.nodeId), {
      params: {
        connectionId: params.connectionId,
        ...params.parameters
      },
      signal
    })
  ).data.data;
};
