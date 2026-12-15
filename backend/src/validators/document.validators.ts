import { z } from 'zod';
import { DOCUMENT_CATEGORIES, PROCESSING_STATUSES } from '../constants/documents';

export const listDocumentsQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  search: z.string().optional(),
  category: z.enum(DOCUMENT_CATEGORIES).optional(),
  status: z.enum(PROCESSING_STATUSES).optional(),
  folderId: z.string().optional(),
  tags: z.string().optional(),
});

export const createFolderSchema = z.object({
  name: z.string().min(1).max(120),
  parentId: z.string().optional(),
});

export const uploadMetaSchema = z.object({
  category: z.enum(DOCUMENT_CATEGORIES).optional(),
  tags: z.string().optional(),
  folderId: z.string().optional(),
});

export const bulkDeleteSchema = z.object({
  ids: z.array(z.string()).min(1).max(50),
});

export const replaceMetaSchema = z.object({
  changeNote: z.string().max(500).optional(),
});
