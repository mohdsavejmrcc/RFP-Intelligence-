import mongoose, { Document, Schema, Types } from 'mongoose';

export type CapabilityStatus =
  | 'AVAILABLE'
  | 'PARTIALLY_AVAILABLE'
  | 'NOT_AVAILABLE'
  | 'PLANNED'
  | 'NEEDS_CLARIFICATION';

export interface IProductCapability extends Document {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  contextVersionId: Types.ObjectId;
  moduleId: Types.ObjectId;
  key: string;
  name: string;
  description: string;
  functionalSpecs?: string;
  technicalSpecs?: string;
  status: CapabilityStatus;
  supportedConfigurations?: string[];
  limitations?: string[];
  dependencies?: string[];
  tags: string[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const productCapabilitySchema = new Schema<IProductCapability>(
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
    moduleId: {
      type: Schema.Types.ObjectId,
      ref: 'ProductModule',
      required: true,
      index: true,
    },
    key: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, required: true },
    functionalSpecs: { type: String },
    technicalSpecs: { type: String },
    status: {
      type: String,
      enum: [
        'AVAILABLE',
        'PARTIALLY_AVAILABLE',
        'NOT_AVAILABLE',
        'PLANNED',
        'NEEDS_CLARIFICATION',
      ],
      default: 'AVAILABLE',
      index: true,
    },
    supportedConfigurations: [{ type: String }],
    limitations: [{ type: String }],
    dependencies: [{ type: String }],
    tags: [{ type: String }],
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true }
);

productCapabilitySchema.index(
  { contextVersionId: 1, key: 1 },
  { unique: true }
);
productCapabilitySchema.index({ contextVersionId: 1, name: 'text', description: 'text' });

export const ProductCapability = mongoose.model<IProductCapability>(
  'ProductCapability',
  productCapabilitySchema
);
