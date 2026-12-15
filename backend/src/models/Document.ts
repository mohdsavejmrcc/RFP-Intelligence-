import mongoose, { Document as MongooseDocument, Schema, Types } from 'mongoose';
import {
  DOCUMENT_CATEGORIES,
  DocumentCategory,
  PROCESSING_STATUSES,
  ProcessingStatus,
} from '../constants/documents';

export interface IDocument extends MongooseDocument {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  folderId?: Types.ObjectId;
  name: string;
  originalName: string;
  fileType: string;
  mimeType: string;
  fileSize: number;
  storagePath: string;
  category: DocumentCategory;
  tags: string[];
  version: number;
  contentHash: string;
  uploadedBy: Types.ObjectId;
  processingStatus: ProcessingStatus;
  pageCount: number;
  chunkCount: number;
  embeddingStatus: 'pending' | 'complete' | 'failed' | 'stale';
  lastProcessedAt?: Date;
  processingError?: string;
  duplicateOf?: Types.ObjectId;
  currentVersionId?: Types.ObjectId;
  metadata: Record<string, unknown>;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const documentSchema = new Schema<IDocument>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    folderId: { type: Schema.Types.ObjectId, ref: 'Folder', index: true },
    name: { type: String, required: true, trim: true, index: true },
    originalName: { type: String, required: true },
    fileType: { type: String, required: true, index: true },
    mimeType: { type: String, required: true },
    fileSize: { type: Number, required: true },
    storagePath: { type: String, required: true },
    category: {
      type: String,
      enum: DOCUMENT_CATEGORIES,
      default: 'Other',
      index: true,
    },
    tags: [{ type: String, index: true }],
    version: { type: Number, default: 1 },
    contentHash: { type: String, required: true, index: true },
    uploadedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    processingStatus: {
      type: String,
      enum: PROCESSING_STATUSES,
      default: 'Uploaded',
      index: true,
    },
    pageCount: { type: Number, default: 0 },
    chunkCount: { type: Number, default: 0 },
    embeddingStatus: {
      type: String,
      enum: ['pending', 'complete', 'failed', 'stale'],
      default: 'pending',
      index: true,
    },
    lastProcessedAt: { type: Date },
    processingError: { type: String },
    duplicateOf: { type: Schema.Types.ObjectId, ref: 'Document' },
    currentVersionId: { type: Schema.Types.ObjectId, ref: 'DocumentVersion' },
    metadata: { type: Schema.Types.Mixed, default: {} },
    isDeleted: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

documentSchema.index({ workspaceId: 1, contentHash: 1 });
documentSchema.index({ workspaceId: 1, processingStatus: 1, createdAt: -1 });
documentSchema.index({ workspaceId: 1, name: 'text', tags: 'text' });

export const DocumentModel = mongoose.model<IDocument>('Document', documentSchema);
