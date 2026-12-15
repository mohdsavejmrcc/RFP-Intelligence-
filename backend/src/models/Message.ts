import mongoose, { Document, Schema, Types } from 'mongoose';

export interface ICitation {
  documentId: string;
  documentName: string;
  pageNumber?: number;
  sectionTitle?: string;
  excerpt: string;
  score?: number;
  chunkId?: string;
}

export interface IStructuredResponse {
  summary: string;
  sections: Array<{ heading: string; content: string; type?: string }>;
  gaps: string[];
  followUpQuestions: string[];
  sources: Array<{
    documentId?: string;
    documentName: string;
    pageNumber?: number;
    section?: string;
  }>;
}

export interface IMessage extends Document {
  _id: Types.ObjectId;
  conversationId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  role: 'user' | 'assistant' | 'system';
  content: string;
  citations: ICitation[];
  structuredResponse?: IStructuredResponse;
  confidence?: 'high' | 'medium' | 'low' | 'none';
  evidenceFound: boolean;
  modelUsed?: string;
  requestId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const citationSchema = new Schema<ICitation>(
  {
    documentId: String,
    documentName: String,
    pageNumber: Number,
    sectionTitle: String,
    excerpt: String,
    score: Number,
    chunkId: String,
  },
  { _id: false }
);

const messageSchema = new Schema<IMessage>(
  {
    conversationId: {
      type: Schema.Types.ObjectId,
      ref: 'Conversation',
      required: true,
      index: true,
    },
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    role: { type: String, enum: ['user', 'assistant', 'system'], required: true },
    content: { type: String, required: true },
    citations: { type: [citationSchema], default: [] },
    // Mixed avoids nested cast issues with dynamic structured RAG payloads
    structuredResponse: { type: Schema.Types.Mixed },
    confidence: {
      type: String,
      enum: ['high', 'medium', 'low', 'none'],
    },
    evidenceFound: { type: Boolean, default: false },
    modelUsed: { type: String },
    requestId: { type: String, index: true },
  },
  { timestamps: true }
);

messageSchema.index({ conversationId: 1, createdAt: 1 });

export const Message = mongoose.model<IMessage>('Message', messageSchema);
