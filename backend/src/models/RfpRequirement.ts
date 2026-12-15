import mongoose, { Document, Schema, Types } from 'mongoose';

export type RequirementCategory =
  | 'Technical'
  | 'Functional'
  | 'Infrastructure'
  | 'Security'
  | 'Compliance'
  | 'Certification'
  | 'Experience'
  | 'Resource Requirements'
  | 'SLA'
  | 'Financial'
  | 'Legal'
  | 'Operational'
  | 'Other';

export type ComplianceStatus = 'GREEN' | 'ORANGE' | 'RED' | 'GREY';
export type Importance = 'critical' | 'high' | 'medium' | 'low';

export interface IEvidenceItem {
  documentId: string;
  documentName: string;
  pageNumber?: number;
  sectionTitle?: string;
  excerpt: string;
  score?: number;
  checklistStatus: 'GREEN' | 'ORANGE' | 'RED' | 'GREY';
  note?: string;
  matchedCapabilityKey?: string;
  matchedCapabilityName?: string;
  recommendationType?: string;
  relatedModule?: string;
}

export interface IRequirementIntelligence {
  normalizedText?: string;
  interpretation?: string;
  extractionConfidence?: number;
  parentClause?: string;
}

export interface IRfpRequirement extends Document {
  _id: Types.ObjectId;
  rfpId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  requirementKey: string;
  title: string;
  description: string;
  originalClause: string;
  intelligence?: IRequirementIntelligence;
  pageNumber?: number;
  category: RequirementCategory;
  mandatory: boolean;
  importance: Importance;
  assessmentStatus: 'pending' | 'assessed' | 'overridden';
  complianceStatus: ComplianceStatus;
  compliancePercentage: number;
  aiAnalysis: string;
  missingElements: string[];
  recommendedActions: string[];
  evidence: IEvidenceItem[];
  confidenceScore: number;
  modelUsed?: string;
  assessedAt?: Date;
  matchedCapabilityKey?: string;
  matchedCapabilityName?: string;
  matchStrength?: string;
  recommendationType?: string;
  relatedModule?: string;
  identifiedGap?: string;
  override?: {
    complianceStatus: ComplianceStatus;
    compliancePercentage: number;
    reason: string;
    overriddenBy: Types.ObjectId;
    overriddenAt: Date;
  };
  originalAiAssessment?: {
    complianceStatus: ComplianceStatus;
    compliancePercentage: number;
    aiAnalysis: string;
  };
  /** Set when gap workbook edits Title/Description; cleared after edited-scope rematch. */
  gapReviewPendingRematch?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const evidenceSchema = new Schema<IEvidenceItem>(
  {
    documentId: String,
    documentName: String,
    pageNumber: Number,
    sectionTitle: String,
    excerpt: String,
    score: Number,
    checklistStatus: {
      type: String,
      enum: ['GREEN', 'ORANGE', 'RED', 'GREY'],
      default: 'ORANGE',
    },
    note: String,
    matchedCapabilityKey: String,
    matchedCapabilityName: String,
    recommendationType: String,
    relatedModule: String,
  },
  { _id: false }
);

const rfpRequirementSchema = new Schema<IRfpRequirement>(
  {
    rfpId: { type: Schema.Types.ObjectId, ref: 'Rfp', required: true, index: true },
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    requirementKey: { type: String, required: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    originalClause: { type: String, required: true },
    intelligence: {
      normalizedText: String,
      interpretation: String,
      extractionConfidence: Number,
      parentClause: String,
    },
    pageNumber: { type: Number },
    category: {
      type: String,
      enum: [
        'Technical',
        'Functional',
        'Infrastructure',
        'Security',
        'Compliance',
        'Certification',
        'Experience',
        'Resource Requirements',
        'SLA',
        'Financial',
        'Legal',
        'Operational',
        'Other',
      ],
      default: 'Other',
      index: true,
    },
    mandatory: { type: Boolean, default: true, index: true },
    importance: {
      type: String,
      enum: ['critical', 'high', 'medium', 'low'],
      default: 'medium',
      index: true,
    },
    assessmentStatus: {
      type: String,
      enum: ['pending', 'assessed', 'overridden'],
      default: 'pending',
      index: true,
    },
    complianceStatus: {
      type: String,
      enum: ['GREEN', 'ORANGE', 'RED', 'GREY'],
      default: 'RED',
      index: true,
    },
    compliancePercentage: { type: Number, default: 0, min: 0, max: 100 },
    aiAnalysis: { type: String, default: '' },
    missingElements: [{ type: String }],
    recommendedActions: [{ type: String }],
    evidence: { type: [evidenceSchema], default: [] },
    confidenceScore: { type: Number, default: 0 },
    modelUsed: { type: String },
    assessedAt: { type: Date },
    matchedCapabilityKey: { type: String },
    matchedCapabilityName: { type: String },
    matchStrength: { type: String },
    recommendationType: { type: String },
    relatedModule: { type: String },
    identifiedGap: { type: String },
    override: {
      complianceStatus: {
        type: String,
        enum: ['GREEN', 'ORANGE', 'RED', 'GREY'],
      },
      compliancePercentage: Number,
      reason: String,
      overriddenBy: { type: Schema.Types.ObjectId, ref: 'User' },
      overriddenAt: Date,
    },
    originalAiAssessment: {
      complianceStatus: {
        type: String,
        enum: ['GREEN', 'ORANGE', 'RED', 'GREY'],
      },
      compliancePercentage: Number,
      aiAnalysis: String,
    },
    gapReviewPendingRematch: { type: Boolean, default: false },
  },
  { timestamps: true }
);

rfpRequirementSchema.index({ rfpId: 1, requirementKey: 1 }, { unique: true });
rfpRequirementSchema.index({ rfpId: 1, gapReviewPendingRematch: 1 });
rfpRequirementSchema.index({ rfpId: 1, complianceStatus: 1 });
rfpRequirementSchema.index({ rfpId: 1, compliancePercentage: -1 });

export const RfpRequirement = mongoose.model<IRfpRequirement>(
  'RfpRequirement',
  rfpRequirementSchema
);
