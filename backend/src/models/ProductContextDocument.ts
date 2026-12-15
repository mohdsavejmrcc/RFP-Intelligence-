import { Document, Schema, Types, model } from 'mongoose';

export interface IProductContextDocument extends Document {
  workspaceId: Types.ObjectId;
  contextVersionId: Types.ObjectId;
  originalName: string;
  fileType: string;
  fileSize: number;
  storagePath: string;
  replaceMode: boolean;
  importedCapabilities: number;
  importedModules: number;
  uploadedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const productContextDocumentSchema = new Schema<IProductContextDocument>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    contextVersionId: {
      type: Schema.Types.ObjectId,
      ref: 'ProductContextVersion',
      required: true,
      index: true,
    },
    originalName: { type: String, required: true },
    fileType: { type: String, required: true },
    fileSize: { type: Number, required: true },
    storagePath: { type: String, default: '' },
    replaceMode: { type: Boolean, default: false },
    importedCapabilities: { type: Number, default: 0 },
    importedModules: { type: Number, default: 0 },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

productContextDocumentSchema.index({ workspaceId: 1, createdAt: -1 });

export const ProductContextDocument = model<IProductContextDocument>(
  'ProductContextDocument',
  productContextDocumentSchema
);
