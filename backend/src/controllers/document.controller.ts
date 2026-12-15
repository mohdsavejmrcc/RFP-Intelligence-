import { Request, Response } from 'express';
import path from 'path';
import * as documentService from '../services/document.service';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/response';
import {
  bulkDeleteSchema,
  createFolderSchema,
  listDocumentsQuerySchema,
  replaceMetaSchema,
  uploadMetaSchema,
} from '../validators/document.validators';
import { ApiError } from '../utils/ApiError';
import { DocumentModel } from '../models';
import { readStoredFile } from '../services/storage.service';

export const listDocuments = asyncHandler(async (req: Request, res: Response) => {
  const query = listDocumentsQuerySchema.parse(req.query);
  const result = await documentService.listDocuments(req.user!, query);
  return sendPaginated(res, result.items, {
    page: result.page,
    limit: result.limit,
    total: result.total,
  });
});

export const getDocument = asyncHandler(async (req: Request, res: Response) => {
  const document = await documentService.getDocument(req.user!, req.params.id);
  return sendSuccess(res, { document });
});

export const getDocumentStatus = asyncHandler(async (req: Request, res: Response) => {
  const status = await documentService.getDocumentStatus(req.user!, req.params.id);
  return sendSuccess(res, { status });
});

export const uploadDocuments = asyncHandler(async (req: Request, res: Response) => {
  const meta = uploadMetaSchema.parse(req.body);
  const files = req.files as Express.Multer.File[];
  const documents = await documentService.uploadDocuments(
    req.user!,
    files,
    meta,
    req
  );
  return sendSuccess(res, { documents }, 'Documents uploaded', 201);
});

export const replaceDocument = asyncHandler(async (req: Request, res: Response) => {
  const meta = replaceMetaSchema.parse(req.body);
  const file = req.file;
  if (!file) throw ApiError.badRequest('File is required');
  const document = await documentService.replaceDocument(
    req.user!,
    req.params.id,
    file,
    meta.changeNote,
    req
  );
  return sendSuccess(res, { document }, 'Document replaced');
});

export const reprocessDocument = asyncHandler(async (req: Request, res: Response) => {
  const document = await documentService.reprocessDocument(
    req.user!,
    req.params.id,
    req
  );
  return sendSuccess(res, { document }, 'Reprocessing queued');
});

export const deleteDocument = asyncHandler(async (req: Request, res: Response) => {
  await documentService.deleteDocument(req.user!, req.params.id, req);
  return sendSuccess(res, null, 'Document deleted');
});

export const bulkDelete = asyncHandler(async (req: Request, res: Response) => {
  const body = bulkDeleteSchema.parse(req.body);
  const ids = await documentService.bulkDelete(req.user!, body.ids, req);
  return sendSuccess(res, { ids }, 'Documents deleted');
});

export const listFolders = asyncHandler(async (req: Request, res: Response) => {
  const folders = await documentService.listFolders(
    req.user!,
    req.query.parentId as string | undefined
  );
  return sendSuccess(res, { folders });
});

export const createFolder = asyncHandler(async (req: Request, res: Response) => {
  const body = createFolderSchema.parse(req.body);
  const folder = await documentService.createFolder(req.user!, body, req);
  return sendSuccess(res, { folder }, 'Folder created', 201);
});

export const getVersions = asyncHandler(async (req: Request, res: Response) => {
  const versions = await documentService.getDocumentVersions(
    req.user!,
    req.params.id
  );
  return sendSuccess(res, { versions });
});

export const getProcessingSummary = asyncHandler(
  async (req: Request, res: Response) => {
    const summary = await documentService.getProcessingSummary(req.user!);
    return sendSuccess(res, summary);
  }
);

export const downloadDocument = asyncHandler(async (req: Request, res: Response) => {
  const document = await documentService.getDocument(req.user!, req.params.id);
  const raw = await DocumentModel.findById(document.id);
  if (!raw) throw ApiError.notFound('Document not found');
  const buffer = await readStoredFile(raw.storagePath);
  res.setHeader('Content-Type', raw.mimeType);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${path.basename(raw.originalName)}"`
  );
  return res.send(buffer);
});

export const previewDocument = asyncHandler(async (req: Request, res: Response) => {
  const document = await documentService.getDocument(req.user!, req.params.id);
  const raw = await DocumentModel.findById(document.id);
  if (!raw) throw ApiError.notFound('Document not found');

  const textTypes = ['txt', 'md', 'csv'];
  if (textTypes.includes(raw.fileType)) {
    const buffer = await readStoredFile(raw.storagePath);
    return sendSuccess(res, {
      type: 'text',
      content: buffer.toString('utf8').slice(0, 200000),
      document,
    });
  }

  return sendSuccess(res, {
    type: 'binary',
    message:
      'Binary preview is available via download. Text extraction appears after indexing.',
    document,
    downloadPath: `/api/v1/documents/${document.id}/download`,
  });
});

export const listCategories = asyncHandler(async (_req: Request, res: Response) => {
  const { DOCUMENT_CATEGORIES } = await import('../constants/documents');
  return sendSuccess(res, { categories: DOCUMENT_CATEGORIES });
});
