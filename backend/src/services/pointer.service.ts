/**
 * RFP pointer review — Mongo `RfpRequirement` is the source of truth.
 * Product 9.0 vectors live in Postgres+pgvector (capability-embedding.service).
 */
import { Types } from 'mongoose';
import { Rfp, RfpRequirement } from '../models';
import { ApiError } from '../utils/ApiError';
import {
  Importance,
  RequirementCategory,
} from '../models/RfpRequirement';
import { invalidateRequirementEmbedding } from './rfp-embedding.service';

export interface PointerInput {
  pointerKey?: string;
  title: string;
  description?: string;
  originalClause?: string;
  category?: string;
  mandatory?: boolean;
  importance?: string;
  pageNumber?: number | null;
  sortOrder?: number;
  intelligence?: {
    normalizedText?: string;
    interpretation?: string;
    extractionConfidence?: number;
    parentClause?: string;
  };
}

export function toPublicPointer(doc: InstanceType<typeof RfpRequirement>) {
  return {
    id: doc._id.toString(),
    workspaceId: doc.workspaceId.toString(),
    rfpId: doc.rfpId.toString(),
    pointerKey: doc.requirementKey,
    title: doc.title,
    description: doc.description,
    originalClause: doc.originalClause,
    category: doc.category,
    mandatory: doc.mandatory,
    importance: doc.importance,
    pageNumber: doc.pageNumber ?? null,
    sortOrder: 0,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function listPointers(rfpId: string) {
  const docs = await RfpRequirement.find({ rfpId }).sort({
    requirementKey: 1,
    createdAt: 1,
  });
  return docs;
}

export async function replacePointersForRfp(
  workspaceId: string,
  rfpId: string,
  items: PointerInput[]
) {
  await RfpRequirement.deleteMany({ rfpId });
  const created: InstanceType<typeof RfpRequirement>[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const doc = await RfpRequirement.create({
      rfpId,
      workspaceId,
      requirementKey: item.pointerKey || `REQ-${String(i + 1).padStart(3, '0')}`,
      title: item.title,
      description: item.description || '',
      originalClause: item.originalClause || item.description || '',
      intelligence: item.intelligence,
      pageNumber: item.pageNumber ?? undefined,
      category: (item.category as RequirementCategory) || 'Other',
      mandatory: item.mandatory !== false,
      importance: (item.importance as Importance) || 'medium',
      assessmentStatus: 'pending',
      complianceStatus: 'RED',
      compliancePercentage: 0,
    });
    created.push(doc);
  }
  await Rfp.findByIdAndUpdate(rfpId, {
    $set: { requirementCount: created.length },
  });
  return created;
}

export async function createPointer(
  workspaceId: string,
  rfpId: string,
  input: PointerInput
) {
  const count = await RfpRequirement.countDocuments({ rfpId });
  const key =
    input.pointerKey || `REQ-${String(count + 1).padStart(3, '0')}`;
  const doc = await RfpRequirement.create({
    rfpId,
    workspaceId,
    requirementKey: key,
    title: input.title,
    description: input.description || '',
    originalClause: input.originalClause || input.description || '',
    pageNumber: input.pageNumber ?? undefined,
    category: (input.category as RequirementCategory) || 'Other',
    mandatory: input.mandatory !== false,
    importance: (input.importance as Importance) || 'medium',
    assessmentStatus: 'pending',
    complianceStatus: 'RED',
    compliancePercentage: 0,
  });
  await Rfp.findByIdAndUpdate(rfpId, {
    $set: { requirementCount: count + 1 },
  });
  return doc;
}

export async function updatePointer(
  rfpId: string,
  pointerId: string,
  patch: Partial<PointerInput>
) {
  if (!Types.ObjectId.isValid(pointerId)) {
    throw ApiError.notFound('Pointer not found');
  }
  const existing = await RfpRequirement.findOne({ _id: pointerId, rfpId });
  if (!existing) throw ApiError.notFound('Pointer not found');

  if (patch.pointerKey !== undefined) existing.requirementKey = patch.pointerKey;
  if (patch.title !== undefined) existing.title = patch.title;
  if (patch.description !== undefined) existing.description = patch.description;
  if (patch.originalClause !== undefined) {
    existing.originalClause = patch.originalClause;
  }
  if (patch.category !== undefined) {
    existing.category = patch.category as RequirementCategory;
  }
  if (patch.mandatory !== undefined) existing.mandatory = patch.mandatory;
  if (patch.importance !== undefined) {
    existing.importance = patch.importance as Importance;
  }
  if (patch.pageNumber !== undefined) {
    existing.pageNumber = patch.pageNumber ?? undefined;
  }

  const titleChanged = patch.title !== undefined && patch.title !== existing.title;
  const descChanged =
    patch.description !== undefined && patch.description !== (existing.description || '');
  if (titleChanged || descChanged) {
    if (existing.intelligence) {
      existing.intelligence.normalizedText = undefined;
      existing.intelligence.interpretation = undefined;
    }
    existing.markModified('intelligence');
    await invalidateRequirementEmbedding(existing._id.toString());
  }

  // Edits reset assessment so confirm rematches cleanly
  existing.assessmentStatus = 'pending';
  existing.complianceStatus = 'RED';
  existing.compliancePercentage = 0;
  await existing.save();
  return existing;
}

export async function deletePointer(rfpId: string, pointerId: string) {
  if (!Types.ObjectId.isValid(pointerId)) {
    throw ApiError.notFound('Pointer not found');
  }
  const result = await RfpRequirement.deleteOne({ _id: pointerId, rfpId });
  if (result.deletedCount === 0) throw ApiError.notFound('Pointer not found');
  const count = await RfpRequirement.countDocuments({ rfpId });
  await Rfp.findByIdAndUpdate(rfpId, { $set: { requirementCount: count } });
}

export async function deletePointersForRfp(rfpId: string) {
  await RfpRequirement.deleteMany({ rfpId });
  await Rfp.findByIdAndUpdate(rfpId, { $set: { requirementCount: 0 } });
}
