import { api } from '@/core/api';
import type {
  ExportEstimateType,
  ExportRequestType,
  ImportPreviewType,
  ImportRequestType,
  JobResponseType
} from './types';

const endpoint = {
  import: (): string => '/import',
  importPreview: (): string => '/import/preview',
  export: (): string => '/export',
  exportEstimate: (): string => '/export/estimate'
};

export const importData = async (request: ImportRequestType): Promise<JobResponseType> => {
  const formData = new FormData();
  formData.append('data', request.data);
  formData.append('connectionId', request.connectionId.toString());
  if (request.table) formData.append('table', request.table);
  formData.append('format', request.format);
  if (request.delimiter) formData.append('delimiter', request.delimiter);
  if (request.mapping) formData.append('mapping', JSON.stringify(request.mapping));
  if (request.tables) formData.append('tables', JSON.stringify(request.tables));
  if (request.scope) formData.append('scope', request.scope);
  if (request.database) formData.append('database', request.database);
  if (request.schema) formData.append('schema', request.schema);
  if (request.chunkSize) formData.append('chunkSize', request.chunkSize.toString());
  formData.append('continueOnError', request.continueOnError.toString());
  formData.append('skipErrors', request.skipErrors.toString());
  formData.append('maxErrors', request.maxErrors.toString());

  const response = await api.post<{ data: JobResponseType }>(endpoint.import(), formData, {
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  });

  return response.data.data;
};

export const exportData = async (request: ExportRequestType): Promise<JobResponseType> => {
  return (await api.post<{ data: JobResponseType }>(endpoint.export(), request)).data.data;
};

export const estimateExport = async (request: ExportRequestType): Promise<ExportEstimateType> => {
  return (await api.post<{ data: ExportEstimateType }>(endpoint.exportEstimate(), request)).data.data;
};

export const previewImport = async (
  data: File,
  format: string,
  delimiter?: string,
  scope?: 'table' | 'database',
  target?: { connectionId: number; database?: string; schema?: string }
): Promise<ImportPreviewType> => {
  const formData = new FormData();
  formData.append('data', data);
  formData.append('format', format);
  if (delimiter) formData.append('delimiter', delimiter);
  if (scope) formData.append('scope', scope);
  if (target) {
    formData.append('connectionId', target.connectionId.toString());
    if (target.database) formData.append('database', target.database);
    if (target.schema) formData.append('schema', target.schema);
  }

  return (
    await api.post<{ data: ImportPreviewType }>(endpoint.importPreview(), formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
  ).data.data;
};
