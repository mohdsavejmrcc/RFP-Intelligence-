import mongoose, { Document, Schema, Types } from 'mongoose';

export type ActionStatus =
  | 'Open'
  | 'In Progress'
  | 'Under Review'
  | 'Completed'
  | 'Closed';

export interface IActionItem extends Document {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  title: string;
  description: string;
  rfpId?: Types.ObjectId;
  requirementId?: Types.ObjectId;
  assignedTo?: Types.ObjectId;
  priority: 'critical' | 'high' | 'medium' | 'low';
  dueDate?: Date;
  status: ActionStatus;
  comments: Array<{
    userId: Types.ObjectId;
    text: string;
    createdAt: Date;
  }>;
  attachments: Array<{
    name: string;
    storagePath: string;
    uploadedBy: Types.ObjectId;
    uploadedAt: Date;
  }>;
  createdBy: Types.ObjectId;
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const actionItemSchema = new Schema<IActionItem>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true },
    description: { type: String, required: true },
    rfpId: { type: Schema.Types.ObjectId, ref: 'Rfp', index: true },
    requirementId: {
      type: Schema.Types.ObjectId,
      ref: 'RfpRequirement',
      index: true,
    },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    priority: {
      type: String,
      enum: ['critical', 'high', 'medium', 'low'],
      default: 'medium',
      index: true,
    },
    dueDate: { type: Date },
    status: {
      type: String,
      enum: ['Open', 'In Progress', 'Under Review', 'Completed', 'Closed'],
      default: 'Open',
      index: true,
    },
    comments: [
      {
        userId: { type: Schema.Types.ObjectId, ref: 'User' },
        text: String,
        createdAt: { type: Date, default: Date.now },
      },
    ],
    attachments: [
      {
        name: String,
        storagePath: String,
        uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
        uploadedAt: { type: Date, default: Date.now },
      },
    ],
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    completedAt: { type: Date },
  },
  { timestamps: true }
);

actionItemSchema.index({ workspaceId: 1, status: 1, createdAt: -1 });

export const ActionItem = mongoose.model<IActionItem>('ActionItem', actionItemSchema);
