import mongoose, { Document, Schema, Types } from 'mongoose';

export interface IProductModule extends Document {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  contextVersionId: Types.ObjectId;
  key: string;
  name: string;
  description?: string;
  parentModuleId?: Types.ObjectId;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const productModuleSchema = new Schema<IProductModule>(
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
    key: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    description: { type: String },
    parentModuleId: { type: Schema.Types.ObjectId, ref: 'ProductModule' },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true }
);

productModuleSchema.index(
  { contextVersionId: 1, key: 1 },
  { unique: true }
);

export const ProductModule = mongoose.model<IProductModule>(
  'ProductModule',
  productModuleSchema
);
