import mongoose, { Document, Schema, Types } from 'mongoose';

export interface IAiConfiguration extends Document {
  _id: Types.ObjectId;
  workspaceId?: Types.ObjectId;
  llmProvider: string;
  ollamaBaseUrl: string;
  llmModel: string;
  embeddingModel: string;
  rerankerModel?: string;
  chunkSize: number;
  chunkOverlap: number;
  topK: number;
  similarityThreshold: number;
  temperature: number;
  maxTokens: number;
  contextWindow: number;
  isActive: boolean;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const aiConfigurationSchema = new Schema<IAiConfiguration>(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', index: true },
    llmProvider: { type: String, default: 'ollama' },
    ollamaBaseUrl: { type: String, required: true },
    llmModel: { type: String, required: true },
    embeddingModel: { type: String, required: true },
    rerankerModel: { type: String },
    chunkSize: { type: Number, default: 800 },
    chunkOverlap: { type: Number, default: 120 },
    topK: { type: Number, default: 8 },
    similarityThreshold: { type: Number, default: 0.55 },
    temperature: { type: Number, default: 0.1 },
    maxTokens: { type: Number, default: 2048 },
    contextWindow: { type: Number, default: 8192 },
    isActive: { type: Boolean, default: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

export const AiConfiguration = mongoose.model<IAiConfiguration>(
  'AiConfiguration',
  aiConfigurationSchema
);
