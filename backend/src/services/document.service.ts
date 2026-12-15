import crypto from 'crypto';
import path from 'path';
import { Types } from 'mongoose';
import {
  DocumentChunk,
  DocumentModel,
  DocumentVersion,
  Folder,
  ProcessingJob,
} from '../models';
import {
  ALLOWED_EXTENSIONS,
  DOCUMENT_CATEGORIES,
  DocumentCategory,
} from '../constants/documents';
import { ApiError } from '../utils/ApiError';
import { AuthUser } from '../types/express';
import { deleteStoredFile, saveUploadedFile } from './storage.service';
import { enqueueDocumentJob } from '../queues/documentQueue';
import { writeAuditLog } from './audit.service';
import { Request } from 'express';
import { deleteDocumentVectors } from './aiClient.service';
import { env } from '../config/env';
import { getAiConfig } from './admin.service';

function requireWorkspace(user: AuthUser): string {
  const workspaceId = user.activeWorkspaceId || user.workspaceIds[0];
  if (!workspaceId) {
    throw ApiError.badRequest('No active workspace assigned');
  }
  return workspaceId;
}

function toPublicDoc(doc: InstanceType<typeof DocumentModel>) {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspaceId.toString(),
    folderId: doc.folderId?.toString(),
    name: doc.name,
    originalName: doc.originalName,
    fileType: doc.fileType,
    mimeType: doc.mimeType,
    fileSize: doc.fileSize,
    category: doc.category,
    tags: doc.tags,
    version: doc.version,
    uploadedBy: doc.uploadedBy.toString(),
    uploadedDate: doc.createdAt,
    processingStatus: doc.processingStatus,
    pageCount: doc.pageCount,
    chunkCount: doc.chunkCount,
    embeddingStatus: doc.embeddingStatus,
    lastProcessedAt: doc.lastProcessedAt,
    processingError: doc.processingError,
    duplicateOf: doc.duplicateOf?.toString(),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function listFolders(user: AuthUser, parentId?: string) {
  const workspaceId = requireWorkspace(user);
  const filter: Record<string, unknown> = {
    workspaceId: new Types.ObjectId(workspaceId),
  };
  if (parentId) filter.parentId = new Types.ObjectId(parentId);
  else filter.parentId = { $exists: false };

  const folders = await Folder.find(filter).sort({ name: 1 });
  return folders.map((f) => ({
    id: f._id.toString(),
    name: f.name,
    parentId: f.parentId?.toString(),
    path: f.path,
    createdAt: f.createdAt,
  }));
}

export async function createFolder(
  user: AuthUser,
  input: { name: string; parentId?: string },
  req?: Request
) {
  const workspaceId = requireWorkspace(user);
  let parentPath = '';
  if (input.parentId) {
    const parent = await Folder.findOne({
      _id: input.parentId,
      workspaceId,
    });
    if (!parent) throw ApiError.notFound('Parent folder not found');
    parentPath = parent.path;
  }

  const folder = await Folder.create({
    workspaceId,
    name: input.name.trim(),
    parentId: input.parentId
      ? new Types.ObjectId(input.parentId)
      : undefined,
    path: parentPath ? `${parentPath}/${input.name.trim()}` : input.name.trim(),
    createdBy: new Types.ObjectId(user.id),
  });

  await writeAuditLog({
    action: 'folder.create',
    resourceType: 'folder',
    resourceId: folder._id.toString(),
    workspaceId,
    actorId: user.id,
    req,
  });

  return {
    id: folder._id.toString(),
    name: folder.name,
    parentId: folder.parentId?.toString(),
    path: folder.path,
    createdAt: folder.createdAt,
  };
}

export async function listDocuments(
  user: AuthUser,
  query: {
    page?: number;
    limit?: number;
    search?: string;
    category?: string;
    status?: string;
    folderId?: string;
    tags?: string;
  }
) {
  const workspaceId = requireWorkspace(user);
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 20));
  const filter: Record<string, unknown> = {
    workspaceId: new Types.ObjectId(workspaceId),
    isDeleted: false,
  };

  if (query.category && DOCUMENT_CATEGORIES.includes(query.category as DocumentCategory)) {
    filter.category = query.category;
  }
  if (query.status) filter.processingStatus = query.status;
  if (query.folderId) filter.folderId = new Types.ObjectId(query.folderId);
  if (query.tags) filter.tags = { $all: query.tags.split(',').map((t) => t.trim()) };
  if (query.search) {
    filter.$or = [
      { name: { $regex: query.search, $options: 'i' } },
      { originalName: { $regex: query.search, $options: 'i' } },
      { tags: { $regex: query.search, $options: 'i' } },
    ];
  }

  const [items, total] = await Promise.all([
    DocumentModel.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    DocumentModel.countDocuments(filter),
  ]);

  return {
    items: items.map(toPublicDoc),
    page,
    limit,
    total,
  };
}

export async function getDocument(user: AuthUser, id: string) {
  const workspaceId = requireWorkspace(user);
  if (!Types.ObjectId.isValid(id)) throw ApiError.badRequest('Invalid document id');
  const doc = await DocumentModel.findOne({
    _id: id,
    workspaceId,
    isDeleted: false,
  });
  if (!doc) throw ApiError.notFound('Document not found');
  return toPublicDoc(doc);
}

export async function getDocumentStatus(user: AuthUser, id: string) {
  const doc = await getDocument(user, id);
  const job = await ProcessingJob.findOne({
    documentId: id,
    status: { $in: ['queued', 'running'] },
  }).sort({ createdAt: -1 });

  return {
    ...doc,
    job: job
      ? {
          id: job._id.toString(),
          status: job.status,
          progress: job.progress,
          stage: job.stage,
        }
      : null,
  };
}

export async function uploadDocuments(
  user: AuthUser,
  files: Express.Multer.File[],
  input: {
    category?: string;
    tags?: string;
    folderId?: string;
  },
  req?: Request
) {
  if (!files?.length) throw ApiError.badRequest('No files uploaded');
  const workspaceId = requireWorkspace(user);
  const category = (input.category || 'Other') as DocumentCategory;
  if (!DOCUMENT_CATEGORIES.includes(category)) {
    throw ApiError.badRequest('Invalid category');
  }

  if (input.folderId) {
    const folder = await Folder.findOne({ _id: input.folderId, workspaceId });
    if (!folder) throw ApiError.notFound('Folder not found');
  }

  const tags = (input.tags || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  const created = [];

  for (const file of files) {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) {
      throw ApiError.badRequest(`Unsupported file type: ${ext}`);
    }

    const contentHash = crypto
      .createHash('sha256')
      .update(file.buffer)
      .digest('hex');

    const duplicate = await DocumentModel.findOne({
      workspaceId,
      contentHash,
      isDeleted: false,
    });

    const documentId = new Types.ObjectId();
    const saved = await saveUploadedFile({
      workspaceId,
      documentId: documentId.toString(),
      version: 1,
      originalName: file.originalname,
      buffer: file.buffer,
    });

    const doc = await DocumentModel.create({
      _id: documentId,
      workspaceId,
      folderId: input.folderId
        ? new Types.ObjectId(input.folderId)
        : undefined,
      name: path.basename(file.originalname, ext),
      originalName: file.originalname,
      fileType: ext.replace('.', ''),
      mimeType: file.mimetype,
      fileSize: saved.fileSize,
      storagePath: saved.storagePath,
      category,
      tags,
      version: 1,
      contentHash: saved.contentHash,
      uploadedBy: new Types.ObjectId(user.id),
      processingStatus: 'Uploaded',
      embeddingStatus: 'pending',
      duplicateOf: duplicate?._id,
    });

    const version = await DocumentVersion.create({
      documentId: doc._id,
      workspaceId,
      version: 1,
      name: doc.name,
      storagePath: saved.storagePath,
      fileSize: saved.fileSize,
      contentHash: saved.contentHash,
      uploadedBy: new Types.ObjectId(user.id),
    });

    doc.currentVersionId = version._id;
    await doc.save();

    await enqueueDocumentJob({
      workspaceId,
      documentId: doc._id.toString(),
      type: 'document_ingest',
      createdBy: user.id,
    });

    await writeAuditLog({
      action: 'document.upload',
      resourceType: 'document',
      resourceId: doc._id.toString(),
      workspaceId,
      actorId: user.id,
      metadata: {
        name: doc.originalName,
        duplicateOf: duplicate?._id?.toString(),
      },
      req,
    });

    created.push(toPublicDoc(doc));
  }

  return created;
}

export async function replaceDocument(
  user: AuthUser,
  id: string,
  file: Express.Multer.File,
  changeNote: string | undefined,
  req?: Request
) {
  const workspaceId = requireWorkspace(user);
  const doc = await DocumentModel.findOne({
    _id: id,
    workspaceId,
    isDeleted: false,
  });
  if (!doc) throw ApiError.notFound('Document not found');

  const ext = path.extname(file.originalname).toLowerCase();
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) {
    throw ApiError.badRequest(`Unsupported file type: ${ext}`);
  }

  const nextVersion = doc.version + 1;
  const saved = await saveUploadedFile({
    workspaceId,
    documentId: doc._id.toString(),
    version: nextVersion,
    originalName: file.originalname,
    buffer: file.buffer,
  });

  // Invalidate old vectors before reprocessing
  try {
    await deleteDocumentVectors({
      document_id: doc._id.toString(),
      qdrant_url: env.qdrantUrl,
      qdrant_collection: env.qdrantCollection,
    });
  } catch {
    // AI service may be down; worker will retry cleanup
  }

  await DocumentChunk.deleteMany({ documentId: doc._id });

  const oldPath = doc.storagePath;
  doc.name = path.basename(file.originalname, ext);
  doc.originalName = file.originalname;
  doc.fileType = ext.replace('.', '');
  doc.mimeType = file.mimetype;
  doc.fileSize = saved.fileSize;
  doc.storagePath = saved.storagePath;
  doc.contentHash = saved.contentHash;
  doc.version = nextVersion;
  doc.processingStatus = 'Reprocessing';
  doc.embeddingStatus = 'stale';
  doc.pageCount = 0;
  doc.chunkCount = 0;
  doc.processingError = undefined;
  await doc.save();

  const version = await DocumentVersion.create({
    documentId: doc._id,
    workspaceId,
    version: nextVersion,
    name: doc.name,
    storagePath: saved.storagePath,
    fileSize: saved.fileSize,
    contentHash: saved.contentHash,
    uploadedBy: new Types.ObjectId(user.id),
    changeNote,
  });
  doc.currentVersionId = version._id;
  await doc.save();

  if (oldPath !== saved.storagePath) {
    await deleteStoredFile(oldPath);
  }

  await enqueueDocumentJob({
    workspaceId,
    documentId: doc._id.toString(),
    type: 'document_reprocess',
    createdBy: user.id,
  });

  await writeAuditLog({
    action: 'document.update',
    resourceType: 'document',
    resourceId: doc._id.toString(),
    workspaceId,
    actorId: user.id,
    metadata: { version: nextVersion },
    req,
  });

  return toPublicDoc(doc);
}

export async function reprocessDocument(
  user: AuthUser,
  id: string,
  req?: Request
) {
  const workspaceId = requireWorkspace(user);
  const doc = await DocumentModel.findOne({
    _id: id,
    workspaceId,
    isDeleted: false,
  });
  if (!doc) throw ApiError.notFound('Document not found');

  doc.processingStatus = 'Reprocessing';
  doc.embeddingStatus = 'stale';
  doc.processingError = undefined;
  await doc.save();

  try {
    await deleteDocumentVectors({
      document_id: doc._id.toString(),
      qdrant_url: env.qdrantUrl,
      qdrant_collection: env.qdrantCollection,
    });
  } catch {
    // continue; worker retries
  }
  await DocumentChunk.deleteMany({ documentId: doc._id });

  await enqueueDocumentJob({
    workspaceId,
    documentId: doc._id.toString(),
    type: 'document_reprocess',
    createdBy: user.id,
  });

  await writeAuditLog({
    action: 'document.reprocess',
    resourceType: 'document',
    resourceId: id,
    workspaceId,
    actorId: user.id,
    req,
  });

  return toPublicDoc(doc);
}

export async function deleteDocument(
  user: AuthUser,
  id: string,
  req?: Request
) {
  const workspaceId = requireWorkspace(user);
  const doc = await DocumentModel.findOne({
    _id: id,
    workspaceId,
    isDeleted: false,
  });
  if (!doc) throw ApiError.notFound('Document not found');

  try {
    await deleteDocumentVectors({
      document_id: doc._id.toString(),
      qdrant_url: env.qdrantUrl,
      qdrant_collection: env.qdrantCollection,
    });
  } catch {
    // soft-delete even if vector cleanup fails; enqueue cleanup
    await enqueueDocumentJob({
      workspaceId,
      documentId: doc._id.toString(),
      type: 'document_delete_vectors',
      createdBy: user.id,
    });
  }

  await DocumentChunk.deleteMany({ documentId: doc._id });
  doc.isDeleted = true;
  doc.embeddingStatus = 'stale';
  await doc.save();
  await deleteStoredFile(doc.storagePath);

  await writeAuditLog({
    action: 'document.delete',
    resourceType: 'document',
    resourceId: id,
    workspaceId,
    actorId: user.id,
    req,
  });
}

export async function getDocumentVersions(user: AuthUser, id: string) {
  await getDocument(user, id);
  const versions = await DocumentVersion.find({ documentId: id }).sort({
    version: -1,
  });
  return versions.map((v) => ({
    id: v._id.toString(),
    version: v.version,
    name: v.name,
    fileSize: v.fileSize,
    changeNote: v.changeNote,
    pageCount: v.pageCount,
    chunkCount: v.chunkCount,
    createdAt: v.createdAt,
  }));
}

export async function bulkDelete(
  user: AuthUser,
  ids: string[],
  req?: Request
) {
  const results = [];
  for (const id of ids) {
    await deleteDocument(user, id, req);
    results.push(id);
  }
  return results;
}

export async function getProcessingSummary(user: AuthUser) {
  const workspaceId = requireWorkspace(user);
  const wid = new Types.ObjectId(workspaceId);
  const [
    total,
    indexed,
    pending,
    failed,
    extracting,
    queue,
    avgMs,
  ] = await Promise.all([
    DocumentModel.countDocuments({ workspaceId: wid, isDeleted: false }),
    DocumentModel.countDocuments({
      workspaceId: wid,
      isDeleted: false,
      processingStatus: 'Indexed',
    }),
    DocumentModel.countDocuments({
      workspaceId: wid,
      isDeleted: false,
      processingStatus: {
        $in: ['Uploaded', 'Extracting', 'Chunking', 'Embedding', 'Reprocessing'],
      },
    }),
    DocumentModel.countDocuments({
      workspaceId: wid,
      isDeleted: false,
      processingStatus: 'Failed',
    }),
    DocumentModel.countDocuments({
      workspaceId: wid,
      isDeleted: false,
      processingStatus: { $in: ['Extracting', 'Chunking', 'Embedding'] },
    }),
    ProcessingJob.countDocuments({
      workspaceId: wid,
      status: { $in: ['queued', 'running'] },
    }),
    ProcessingJob.aggregate([
      {
        $match: {
          workspaceId: wid,
          status: 'completed',
          startedAt: { $exists: true },
          finishedAt: { $exists: true },
        },
      },
      {
        $project: {
          duration: { $subtract: ['$finishedAt', '$startedAt'] },
        },
      },
      { $group: { _id: null, avg: { $avg: '$duration' } } },
    ]),
  ]);

  let vectors = 0;
  try {
    const config = await getAiConfig();
    const stats = await (
      await import('./aiClient.service')
    ).qdrantStats({
      qdrant_url: config.ollamaBaseUrl ? env.qdrantUrl : env.qdrantUrl,
      qdrant_collection: env.qdrantCollection,
    });
    vectors = stats.points_count || 0;
  } catch {
    vectors = await DocumentChunk.countDocuments({ workspaceId: wid });
  }

  return {
    totalDocuments: total,
    pendingProcessing: pending,
    currentlyProcessing: extracting,
    successfullyIndexed: indexed,
    failedDocuments: failed,
    totalVectors: vectors,
    averageProcessingTimeMs: Math.round(avgMs[0]?.avg || 0),
    queueStatus: queue,
  };
}
