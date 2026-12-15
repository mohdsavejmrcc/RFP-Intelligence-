import mongoose, { Document, Schema, Types } from 'mongoose';

export type ConversationType =
  | 'general_knowledge'
  | 'rfp_analysis'
  | 'requirement_analysis';

export type KnowledgeScopeMode =
  | 'all'
  | 'documents'
  | 'folder'
  | 'category'
  | 'rfp'
  | 'requirement';

export interface IConversation extends Document {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  userId: Types.ObjectId;
  title: string;
  status: 'active' | 'archived';
  isPinned: boolean;
  isArchived: boolean;
  conversationType: ConversationType;
  selectedRfpId?: Types.ObjectId;
  selectedRequirementId?: Types.ObjectId;
  knowledgeScope: {
    mode: KnowledgeScopeMode;
    documentIds: string[];
    folderId?: string;
    category?: string;
  };
  lastMessagePreview?: string;
  lastMessageAt?: Date;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const conversationSchema = new Schema<IConversation>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, default: 'New conversation' },
    status: { type: String, enum: ['active', 'archived'], default: 'active', index: true },
    isPinned: { type: Boolean, default: false, index: true },
    isArchived: { type: Boolean, default: false, index: true },
    conversationType: {
      type: String,
      enum: ['general_knowledge', 'rfp_analysis', 'requirement_analysis'],
      default: 'general_knowledge',
      index: true,
    },
    selectedRfpId: { type: Schema.Types.ObjectId, ref: 'Rfp', index: true },
    selectedRequirementId: {
      type: Schema.Types.ObjectId,
      ref: 'RfpRequirement',
      index: true,
    },
    knowledgeScope: {
      mode: {
        type: String,
        enum: ['all', 'documents', 'folder', 'category', 'rfp', 'requirement'],
        default: 'all',
      },
      documentIds: [{ type: String }],
      folderId: { type: String },
      category: { type: String },
    },
    lastMessagePreview: { type: String },
    lastMessageAt: { type: Date },
    isDeleted: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

conversationSchema.index({ workspaceId: 1, userId: 1, updatedAt: -1 });
conversationSchema.index({ workspaceId: 1, userId: 1, isPinned: -1, lastMessageAt: -1 });
conversationSchema.index({ title: 'text', lastMessagePreview: 'text' });

export const Conversation = mongoose.model<IConversation>(
  'Conversation',
  conversationSchema
);
