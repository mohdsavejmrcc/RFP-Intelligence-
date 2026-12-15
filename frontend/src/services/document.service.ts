import { api } from './api';
import type { ApiResponse, PaginatedMeta } from '../types';

export interface DocumentItem {
  id: string;
  workspaceId: string;
  folderId?: string;
  name: string;
  originalName: string;
  fileType: string;
  mimeType: string;
  fileSize: number;
  category: string;
  tags: string[];
  version: number;
  uploadedBy: string;
  uploadedDate: string;
  processingStatus: string;
  pageCount: number;
  chunkCount: number;
  embeddingStatus: string;
  lastProcessedAt?: string;
  processingError?: string;
  duplicateOf?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProcessingSummary {
  totalDocuments: number;
  pendingProcessing: number;
  currentlyProcessing: number;
  successfullyIndexed: number;
  failedDocuments: number;
  totalVectors: number;
  averageProcessingTimeMs: number;
  queueStatus: number;
}

export async function listDocuments(params?: {
  page?: number;
  limit?: number;
  search?: string;
  category?: string;
  status?: string;
  folderId?: string;
}) {
  const { data } = await api.get('/documents', { params });
  return data as { data: DocumentItem[]; meta: PaginatedMeta };
}

export async function uploadDocuments(form: FormData) {
  const { data } = await api.post<ApiResponse<{ documents: DocumentItem[] }>>(
    '/documents/upload',
    form,
    { headers: { 'Content-Type': undefined } }
  );
  return data.data.documents;
}

export async function deleteDocument(id: string) {
  await api.delete(`/documents/${id}`);
}

export async function bulkDeleteDocuments(ids: string[]) {
  await api.post('/documents/bulk-delete', { ids });
}

export async function reprocessDocument(id: string) {
  const { data } = await api.post<ApiResponse<{ document: DocumentItem }>>(
    `/documents/${id}/reprocess`
  );
  return data.data.document;
}

export async function getDocumentPreview(id: string) {
  const { data } = await api.get(`/documents/${id}/preview`);
  return data.data;
}

export async function listFolders(parentId?: string) {
  const { data } = await api.get<ApiResponse<{ folders: Array<{ id: string; name: string; path: string }> }>>(
    '/documents/folders',
    { params: parentId ? { parentId } : undefined }
  );
  return data.data.folders;
}

export async function createFolder(name: string, parentId?: string) {
  const { data } = await api.post('/documents/folders', { name, parentId });
  return data.data.folder;
}

export async function getCategories() {
  const { data } = await api.get<ApiResponse<{ categories: string[] }>>(
    '/documents/categories'
  );
  return data.data.categories;
}

export async function getProcessingSummary() {
  const { data } = await api.get<ApiResponse<ProcessingSummary>>(
    '/documents/processing/summary'
  );
  return data.data;
}

export function downloadUrl(id: string) {
  return `/api/v1/documents/${id}/download`;
}
