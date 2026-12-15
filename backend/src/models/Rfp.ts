import mongoose, { Document, Schema, Types } from 'mongoose';

export type RfpStatus =
  | 'Uploaded'
  | 'Extracting'
  | 'ReviewPending'
  | 'Decomposing'
  | 'Matching'
  | 'Analysed'
  | 'Failed';

export interface IRfp extends Document {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  title: string;
  originalName: string;
  fileType: string;
  mimeType: string;
  fileSize: number;
  storagePath: string;
  contentHash: string;
  issuingOrganization?: string;
  submissionDeadline?: Date;
  scopeSummary?: string;
  status: RfpStatus;
  processingError?: string;
  requirementCount: number;
  fullyCompliant: number;
  partiallyCompliant: number;
  notCompliant: number;
  overallCompliance: number | null;
  weightedCompliance: number | null;
  needsClarification: number;
  assessmentCoverage: number | null;
  pointerLinkCoverage: number | null;
  productContextVersionId?: Types.ObjectId;
  executiveSummary?: string;
  finalAssessment?: string;
  pointersAdded?: number;
  pointersEdited?: number;
  pointersReviewedAt?: Date;
  uploadedBy: Types.ObjectId;
  analysedAt?: Date;
  metadata: Record<string, unknown>;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const rfpSchema = new Schema<IRfp>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true, index: true },
    originalName: { type: String, required: true },
    fileType: { type: String, required: true },
    mimeType: { type: String, required: true },
    fileSize: { type: Number, required: true },
    storagePath: { type: String, required: true },
    contentHash: { type: String, required: true, index: true },
    issuingOrganization: { type: String },
    submissionDeadline: { type: Date },
    scopeSummary: { type: String },
    status: {
      type: String,
      enum: [
        'Uploaded',
        'Extracting',
        'ReviewPending',
        'Decomposing',
        'Matching',
        'Analysed',
        'Failed',
      ],
      default: 'Uploaded',
      index: true,
    },
    processingError: { type: String },
    requirementCount: { type: Number, default: 0 },
    fullyCompliant: { type: Number, default: 0 },
    partiallyCompliant: { type: Number, default: 0 },
    notCompliant: { type: Number, default: 0 },
    overallCompliance: { type: Number, default: null },
    weightedCompliance: { type: Number, default: null },
    needsClarification: { type: Number, default: 0 },
    assessmentCoverage: { type: Number, default: null },
    pointerLinkCoverage: { type: Number, default: null },
    productContextVersionId: {
      type: Schema.Types.ObjectId,
      ref: 'ProductContextVersion',
      index: true,
    },
    executiveSummary: { type: String },
    finalAssessment: { type: String },
    pointersAdded: { type: Number, default: 0 },
    pointersEdited: { type: Number, default: 0 },
    pointersReviewedAt: { type: Date },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    analysedAt: { type: Date },
    metadata: { type: Schema.Types.Mixed, default: {} },
    isDeleted: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

rfpSchema.index({ workspaceId: 1, createdAt: -1 });

export const Rfp = mongoose.model<IRfp>('Rfp', rfpSchema);
