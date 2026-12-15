import mongoose, { Document, Schema, Types } from 'mongoose';

export interface IDocumentChunk extends Document {
  _id: Types.ObjectId;
  documentId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  chunkId: string;
  documentVersion: number;
  pageNumber?: number;
  sectionTitle?: string;
  category: string;
  text: string;
  tokenEstimate: number;
  vectorPointId: string;
  uploadedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const documentChunkSchema = new Schema<IDocumentChunk>(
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
    chunkId: { type: String, required: true, index: true },
    documentVersion: { type: Number, required: true },
    pageNumber: { type: Number },
    sectionTitle: { type: String },
    category: { type: String, required: true },
    text: { type: String, required: true },
    tokenEstimate: { type: Number, default: 0 },
    vectorPointId: { type: String, required: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

documentChunkSchema.index({ documentId: 1, chunkId: 1 }, { unique: true });
documentChunkSchema.index({ workspaceId: 1, documentId: 1 });

export const DocumentChunk = mongoose.model<IDocumentChunk>(
  'DocumentChunk',
  documentChunkSchema
);
