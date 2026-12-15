import mongoose, { Document, Schema, Types } from 'mongoose';

export interface IDocumentVersion extends Document {
  _id: Types.ObjectId;
  documentId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  version: number;
  name: string;
  storagePath: string;
  fileSize: number;
  contentHash: string;
  uploadedBy: Types.ObjectId;
  changeNote?: string;
  pageCount: number;
  chunkCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const documentVersionSchema = new Schema<IDocumentVersion>(
  {
    documentId: {
      type: Schema.Types.ObjectId,
      ref: 'Document',
      required: true,
      index: true,
    },
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    version: { type: Number, required: true },
    name: { type: String, required: true },
    storagePath: { type: String, required: true },
    fileSize: { type: Number, required: true },
    contentHash: { type: String, required: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    changeNote: { type: String },
    pageCount: { type: Number, default: 0 },
    chunkCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

documentVersionSchema.index({ documentId: 1, version: -1 }, { unique: true });

export const DocumentVersion = mongoose.model<IDocumentVersion>(
  'DocumentVersion',
  documentVersionSchema
);
