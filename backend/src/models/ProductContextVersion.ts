import mongoose, { Document, Schema, Types } from 'mongoose';

export type ProductContextStatus = 'draft' | 'published' | 'archived';

export interface IProductContextVersion extends Document {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  productName: string;
  versionLabel: string;
  status: ProductContextStatus;
  notes?: string;
  publishedAt?: Date;
  archivedAt?: Date;
  parentVersionId?: Types.ObjectId;
  sourceDocumentName?: string;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const productContextVersionSchema = new Schema<IProductContextVersion>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    productName: { type: String, required: true, default: 'Product 9.0' },
    versionLabel: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ['draft', 'published', 'archived'],
      default: 'draft',
      index: true,
    },
    notes: { type: String },
    publishedAt: { type: Date },
    archivedAt: { type: Date },
    parentVersionId: { type: Schema.Types.ObjectId, ref: 'ProductContextVersion' },
    sourceDocumentName: { type: String },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

productContextVersionSchema.index(
  { workspaceId: 1, versionLabel: 1 },
  { unique: true }
);

export const ProductContextVersion = mongoose.model<IProductContextVersion>(
  'ProductContextVersion',
  productContextVersionSchema
);
