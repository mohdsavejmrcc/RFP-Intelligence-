import mongoose, { Document, Schema, Types } from 'mongoose';

export interface IUserPreferences extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  workspaceId?: Types.ObjectId;
  language: string;
  timezone: string;
  dateFormat: string;
  theme: 'light' | 'dark' | 'system';
  responseStyle: 'concise' | 'balanced' | 'detailed';
  responseLanguage: string;
  responseFormat: 'paragraphs' | 'bullets' | 'structured';
  citationPreference: 'always' | 'when_available' | 'panel_only';
  defaultKnowledgeScope: {
    mode: 'all' | 'documents' | 'folder' | 'category' | 'rfp';
    documentIds: string[];
    folderId?: string;
    category?: string;
    rfpId?: string;
  };
  enterToSend: boolean;
  showTimestamps: boolean;
  autoScroll: boolean;
  showSuggestions: boolean;
  notificationPreferences: {
    documentProcessing: boolean;
    rfpAnalysis: boolean;
    complianceReassessment: boolean;
    actionItems: boolean;
    securityEvents: boolean;
  };
  createdAt: Date;
  updatedAt: Date;
}

const userPreferencesSchema = new Schema<IUserPreferences>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace' },
    language: { type: String, default: 'en' },
    timezone: { type: String, default: 'Asia/Kolkata' },
    dateFormat: { type: String, default: 'DD MMM YYYY' },
    theme: { type: String, enum: ['light', 'dark', 'system'], default: 'light' },
    responseStyle: {
      type: String,
      enum: ['concise', 'balanced', 'detailed'],
      default: 'balanced',
    },
    responseLanguage: { type: String, default: 'en' },
    responseFormat: {
      type: String,
      enum: ['paragraphs', 'bullets', 'structured'],
      default: 'paragraphs',
    },
    citationPreference: {
      type: String,
      enum: ['always', 'when_available', 'panel_only'],
      default: 'always',
    },
    defaultKnowledgeScope: {
      mode: {
        type: String,
        enum: ['all', 'documents', 'folder', 'category', 'rfp'],
        default: 'all',
      },
      documentIds: [{ type: String }],
      folderId: String,
      category: String,
      rfpId: String,
    },
    enterToSend: { type: Boolean, default: true },
    showTimestamps: { type: Boolean, default: true },
    autoScroll: { type: Boolean, default: true },
    showSuggestions: { type: Boolean, default: true },
    notificationPreferences: {
      documentProcessing: { type: Boolean, default: true },
      rfpAnalysis: { type: Boolean, default: true },
      complianceReassessment: { type: Boolean, default: true },
      actionItems: { type: Boolean, default: true },
      securityEvents: { type: Boolean, default: true },
    },
  },
  { timestamps: true }
);

export const UserPreferences = mongoose.model<IUserPreferences>(
  'UserPreferences',
  userPreferencesSchema
);
