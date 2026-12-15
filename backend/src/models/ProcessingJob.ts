import mongoose, { Document, Schema, Types } from 'mongoose';

export type JobType =
  | 'document_ingest'
  | 'document_reprocess'
  | 'document_delete_vectors'
  | 'rfp_extract'
  | 'rfp_match';
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface IProcessingJob extends Document {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  documentId?: Types.ObjectId;
  rfpId?: Types.ObjectId;
  type: JobType;
  status: JobStatus;
  progress: number;
  stage?: string;
  attempts: number;
  maxAttempts: number;
  error?: string;
  result?: Record<string, unknown>;
  startedAt?: Date;
  finishedAt?: Date;
  createdBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const processingJobSchema = new Schema<IProcessingJob>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    documentId: { type: Schema.Types.ObjectId, ref: 'Document', index: true },
    rfpId: { type: Schema.Types.ObjectId, ref: 'Rfp', index: true },
    type: {
      type: String,
      enum: [
        'document_ingest',
        'document_reprocess',
        'document_delete_vectors',
        'rfp_extract',
        'rfp_match',
      ],
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['queued', 'running', 'completed', 'failed', 'cancelled'],
      default: 'queued',
      index: true,
    },
    progress: { type: Number, default: 0 },
    stage: { type: String },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 3 },
    error: { type: String },
    result: { type: Schema.Types.Mixed },
    startedAt: { type: Date },
    finishedAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

processingJobSchema.index({ status: 1, createdAt: 1 });

export const ProcessingJob = mongoose.model<IProcessingJob>(
  'ProcessingJob',
  processingJobSchema
);
