import path from 'path';
import { Types } from 'mongoose';
import {
  ActionItem,
  Rfp,
  RfpRequirement,
} from '../models';
import { ApiError } from '../utils/ApiError';
import { AuthUser } from '../types/express';
import { saveUploadedFile } from './storage.service';
import { env } from '../config/env';
import { getAiConfig } from './admin.service';
import { writeAuditLog } from './audit.service';
import {
  ensureLiveContext,
  ensureVersionEmbeddings,
  getVersionSnapshot,
} from './product.service';
import {
  runPointerMatchingBatch,
  summarizeRfpAssessment,
  isOutOfProductScope as matchIsOutOfProductScope,
} from './rfp-match.service';
import * as pointerService from './pointer.service';
import { Request } from 'express';
import { Server } from 'socket.io';
import {
  ComplianceStatus,
  Importance,
  RequirementCategory,
} from '../models/RfpRequirement';

let io: Server | null = null;
export function setRfpIo(server: Server) {
  io = server;
}

function requireWorkspace(user: AuthUser): string {
  const workspaceId = user.activeWorkspaceId || user.workspaceIds[0];
  if (!workspaceId) throw ApiError.badRequest('No active workspace assigned');
  return workspaceId;
}

/** Repair UTF-8 mojibake (e.g. "â€“" → "—") then tidy titles. */
function fixMojibake(raw: string): string {
  let title = raw;
  if (/[âðÃÄÅÂï]/.test(title)) {
    try {
      title = Buffer.from(title, 'latin1').toString('utf8');
      if (title.includes('\uFFFD')) {
        title = raw;
      }
    } catch {
      title = raw;
    }
  }
  return title
    .replace(/\u00a0/g, ' ')
    .replace(/â€“|â€”|â€"/g, '—')
    .replace(/â€™|â€˜/g, "'")
    .replace(/â€œ|â€\u009d/g, '"')
    .replace(/[\uFFFD\u0000-\u001F\u007F]/g, '');
}

/** Strip extraction artifacts like `[Page 1]` / markdown headings from RFP titles. */
export function sanitizeRfpTitle(
  raw: string | undefined | null,
  fallback = 'Uploaded RFP'
): string {
  let title = fixMojibake(String(raw || ''))
    .replace(/\s+/g, ' ')
    .trim();
  if (!title) return fallback;
  for (let i = 0; i < 3; i += 1) {
    const next = title
      .replace(/^\[?\s*Page\s+\d+\s*\]?\s*[-–—:#]*/i, '')
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[\s\-–—:#\[\]]+/, '')
      .trim();
    if (next === title) break;
    title = next;
  }
  if (!title || /^Page\s+\d+$/i.test(title)) return fallback;
  return title.slice(0, 160);
}

function importanceWeight(importance: Importance): number {
  switch (importance) {
    case 'critical':
      return 4;
    case 'high':
      return 3;
    case 'medium':
      return 2;
    default:
      return 1;
  }
}

function effectiveAssessment(req: InstanceType<typeof RfpRequirement>) {
  if (req.assessmentStatus === 'overridden' && req.override) {
    return {
      complianceStatus: req.override.complianceStatus,
      compliancePercentage: req.override.compliancePercentage,
      overridden: true,
    };
  }
  return {
    complianceStatus: req.complianceStatus,
    compliancePercentage: req.compliancePercentage,
    overridden: false,
  };
}

function toPublicRfp(rfp: InstanceType<typeof Rfp>) {
  return {
    id: rfp._id.toString(),
    title: sanitizeRfpTitle(rfp.title, rfp.title || 'Uploaded RFP'),
    originalName: sanitizeRfpTitle(rfp.originalName, rfp.originalName || ''),
    fileType: rfp.fileType,
    fileSize: rfp.fileSize,
    issuingOrganization: rfp.issuingOrganization,
    submissionDeadline: rfp.submissionDeadline,
    scopeSummary: rfp.scopeSummary,
    status: rfp.status,
    processingError: rfp.processingError,
    requirementCount: rfp.requirementCount,
    fullyCompliant: rfp.fullyCompliant,
    partiallyCompliant: rfp.partiallyCompliant,
    notCompliant: rfp.notCompliant,
    needsClarification: rfp.needsClarification ?? 0,
    assessmentCoverage: rfp.assessmentCoverage,
    pointerLinkCoverage: rfp.pointerLinkCoverage ?? null,
    overallCompliance: rfp.overallCompliance,
    weightedCompliance: rfp.weightedCompliance,
    productContextVersionId: rfp.productContextVersionId?.toString(),
    executiveSummary: rfp.executiveSummary,
    finalAssessment: rfp.finalAssessment,
    pointersAdded: rfp.pointersAdded ?? 0,
    pointersEdited: rfp.pointersEdited ?? 0,
    pointersReviewedAt: rfp.pointersReviewedAt,
    uploadedBy: rfp.uploadedBy.toString(),
    analysedAt: rfp.analysedAt,
    createdAt: rfp.createdAt,
    updatedAt: rfp.updatedAt,
  };
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const run = async () => {
    while (true) {
      const i = next;
      next += 1;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  };
  const n = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: n }, () => run()));
  return results;
}

function toPublicRequirement(req: InstanceType<typeof RfpRequirement>) {
  const effective = effectiveAssessment(req);
  return {
    id: req._id.toString(),
    rfpId: req.rfpId.toString(),
    requirementKey: req.requirementKey,
    title: req.title,
    description: req.description,
    originalClause: req.originalClause,
    interpretation: req.intelligence?.interpretation,
    pageNumber: req.pageNumber,
    category: req.category,
    mandatory: req.mandatory,
    importance: req.importance,
    assessmentStatus: req.assessmentStatus,
    complianceStatus: effective.complianceStatus,
    compliancePercentage: effective.compliancePercentage,
    overridden: effective.overridden,
    aiAnalysis: req.aiAnalysis,
    missingElements: req.missingElements,
    recommendedActions: req.recommendedActions,
    // Evidence / citations intentionally omitted from user-facing API shape
    evidence: [],
    confidenceScore: req.confidenceScore,
    modelUsed: req.modelUsed,
    assessedAt: req.assessedAt,
    matchedCapabilityKey: req.matchedCapabilityKey,
    matchedCapabilityName: req.matchedCapabilityName,
    matchStrength: req.matchStrength,
    recommendationType: req.recommendationType,
    relatedModule: req.relatedModule,
    identifiedGap: req.identifiedGap,
    override: req.override
      ? {
          ...req.override,
          overriddenBy: req.override.overriddenBy?.toString(),
        }
      : undefined,
    originalAiAssessment: req.originalAiAssessment,
    createdAt: req.createdAt,
    updatedAt: req.updatedAt,
  };
}

function buildInternalEvidence(a: {
  compliance_status?: ComplianceStatus;
  ai_analysis?: string;
  confidence_score?: number;
  matched_capability_key?: string | null;
  matched_capability_name?: string | null;
  recommendation_type?: string | null;
  related_module?: string | null;
}) {
  if (!a.matched_capability_key && !a.matched_capability_name) return [];
  return [
    {
      documentId: 'product-9.0',
      documentName: 'Product 9.0 catalog',
      excerpt: (a.ai_analysis || '').slice(0, 800),
      score: a.confidence_score,
      checklistStatus: (a.compliance_status || 'GREY') as ComplianceStatus,
      matchedCapabilityKey: a.matched_capability_key || undefined,
      matchedCapabilityName: a.matched_capability_name || undefined,
      recommendationType: a.recommendation_type || undefined,
      relatedModule: a.related_module || undefined,
    },
  ];
}

const isOutOfProductScope = matchIsOutOfProductScope;

export async function refreshRfpTotals(rfpId: string) {
  const requirements = await RfpRequirement.find({ rfpId });
  let fully = 0;
  let partial = 0;
  let none = 0;
  let grey = 0;
  let bidResponse = 0;
  let assessedScoreSum = 0;
  let assessedCount = 0;
  let weightedSum = 0;
  let weightTotal = 0;
  let productScoped = 0;
  let linkedCount = 0;

  for (const req of requirements) {
    if (isOutOfProductScope(req)) {
      bidResponse += 1;
      continue;
    }
    productScoped += 1;
    const effective = effectiveAssessment(req);
    const w = importanceWeight(req.importance);
    if (effective.complianceStatus === 'GREEN') {
      fully += 1;
      linkedCount += 1;
      assessedScoreSum += 100;
      assessedCount += 1;
      weightedSum += 100 * w;
      weightTotal += w;
    } else if (effective.complianceStatus === 'ORANGE') {
      partial += 1;
      linkedCount += 1;
      assessedScoreSum += 50;
      assessedCount += 1;
      weightedSum += 50 * w;
      weightTotal += w;
    } else if (effective.complianceStatus === 'GREY') {
      grey += 1;
    } else {
      none += 1;
      assessedScoreSum += 0;
      assessedCount += 1;
      weightedSum += 0;
      weightTotal += w;
    }
  }

  const total = requirements.length;
  const compliance =
    assessedCount === 0
      ? null
      : Math.round((assessedScoreSum / assessedCount) * 100) / 100;
  const coverage =
    productScoped === 0
      ? null
      : Math.round((assessedCount / productScoped) * 10000) / 100;
  const pointerLinkCoverage =
    productScoped === 0
      ? null
      : Math.round((linkedCount / productScoped) * 10000) / 100;

  await Rfp.findByIdAndUpdate(rfpId, {
    requirementCount: total,
    fullyCompliant: fully,
    partiallyCompliant: partial,
    notCompliant: none,
    needsClarification: grey,
    overallCompliance: compliance,
    assessmentCoverage: coverage,
    pointerLinkCoverage,
    weightedCompliance:
      weightTotal === 0
        ? null
        : Math.round((weightedSum / weightTotal) * 100) / 100,
  });
}

export async function listRfps(user: AuthUser, query: { page?: number; limit?: number; search?: string }) {
  const workspaceId = requireWorkspace(user);
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 20));
  const filter: Record<string, unknown> = {
    workspaceId,
    isDeleted: false,
  };
  if (query.search) {
    filter.$or = [
      { title: { $regex: query.search, $options: 'i' } },
      { originalName: { $regex: query.search, $options: 'i' } },
      { issuingOrganization: { $regex: query.search, $options: 'i' } },
    ];
  }
  const [items, total] = await Promise.all([
    Rfp.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Rfp.countDocuments(filter),
  ]);
  return { items: items.map(toPublicRfp), page, limit, total };
}

export async function getRfp(user: AuthUser, id: string) {
  const workspaceId = requireWorkspace(user);
  const rfp = await Rfp.findOne({ _id: id, workspaceId, isDeleted: false });
  if (!rfp) throw ApiError.notFound('RFP not found');
  return toPublicRfp(rfp);
}

export async function uploadRfp(
  user: AuthUser,
  file: Express.Multer.File,
  req?: Request
) {
  const workspaceId = requireWorkspace(user);
  const ext = path.extname(file.originalname).toLowerCase();
  const allowed = [
    '.pdf',
    '.docx',
    '.doc',
    '.txt',
    '.md',
    '.xls',
    '.xlsx',
    '.ppt',
    '.pptx',
  ];
  if (!allowed.includes(ext)) {
    throw ApiError.badRequest(`Unsupported RFP type: ${ext}`);
  }

  const rfpId = new Types.ObjectId();
  const saved = await saveUploadedFile({
    workspaceId,
    documentId: `rfps/${rfpId.toString()}`,
    version: 1,
    originalName: file.originalname,
    buffer: file.buffer,
  });

  const rfp = await Rfp.create({
    _id: rfpId,
    workspaceId,
    title: path.basename(file.originalname, ext),
    originalName: file.originalname,
    fileType: ext.replace('.', ''),
    mimeType: file.mimetype,
    fileSize: saved.fileSize,
    storagePath: saved.storagePath,
    contentHash: saved.contentHash,
    status: 'Uploaded',
    uploadedBy: new Types.ObjectId(user.id),
  });

  await writeAuditLog({
    action: 'rfp.upload',
    resourceType: 'rfp',
    resourceId: rfp._id.toString(),
    workspaceId,
    actorId: user.id,
    req,
  });

  const { enqueueRfpJob } = await import('../queues/rfpQueue');
  await enqueueRfpJob({
    workspaceId,
    rfpId: rfp._id.toString(),
    type: 'rfp_extract',
    createdBy: user.id,
  });
  await Rfp.findByIdAndUpdate(rfp._id, { $set: { status: 'Extracting' } });
  const updated = await Rfp.findById(rfp._id);
  return toPublicRfp(updated || rfp);
}

/** Extract pointers only and pause for human review (ReviewPending). */
export async function extractRfpPointers(
  user: AuthUser,
  id: string,
  req?: Request,
  options?: { fromJob?: boolean }
) {
  const workspaceId = requireWorkspace(user);
  const existing = await Rfp.findOne({ _id: id, workspaceId, isDeleted: false });
  if (!existing) throw ApiError.notFound('RFP not found');
  if (existing.status === 'Matching') {
    throw ApiError.conflict('Matching is in progress for this RFP');
  }
  if (existing.status === 'Extracting' && !options?.fromJob) {
    throw ApiError.conflict('Extraction already in progress for this RFP');
  }

  const rfp =
    existing.status === 'Extracting'
      ? await Rfp.findOneAndUpdate(
          { _id: id, workspaceId, isDeleted: false, status: 'Extracting' },
          { $unset: { processingError: 1 } },
          { new: true }
        )
      : await Rfp.findOneAndUpdate(
          {
            _id: id,
            workspaceId,
            isDeleted: false,
            status: { $nin: ['Extracting', 'Matching'] },
          },
          {
            $set: { status: 'Extracting' },
            $unset: { processingError: 1 },
          },
          { new: true }
        );

  if (!rfp) {
    throw ApiError.conflict('Extraction already in progress for this RFP');
  }

  const emit = (status: string, progress: number, extra?: Record<string, unknown>) => {
    io?.to(`workspace:${workspaceId}`).emit('rfp:status', {
      rfpId: id,
      status,
      progress,
      ...extra,
    });
  };

  try {
    emit('Extracting', 10, { stage: 'extract_document' });
    const config = await getAiConfig();
    const extractPayload = {
      file_path: rfp.storagePath,
      file_type: rfp.fileType,
      ollama_base_url: config.ollamaBaseUrl,
      llm_model: config.llmModel,
      temperature: config.temperature,
      extract_mode: env.extractMode,
    };
    const extractTimeoutMs = env.extractMode === 'fast' ? 180_000 : 600_000;
    let extractRes: Response | null = null;
    let lastExtractErr: unknown;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        extractRes = await fetch(`${env.aiServiceUrl}/v1/rfp/extract`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            attempt === 1
              ? extractPayload
              : { ...extractPayload, extract_mode: 'balanced' }
          ),
          signal: AbortSignal.timeout(extractTimeoutMs),
        });
        if (extractRes.ok) break;
        lastExtractErr = new Error(await extractRes.text());
        extractRes = null;
      } catch (err) {
        lastExtractErr = err;
        extractRes = null;
      }
    }
    if (!extractRes?.ok) {
      const detail =
        lastExtractErr instanceof Error ? lastExtractErr.message : String(lastExtractErr || '');
      throw new Error(detail || 'RFP extract failed');
    }
    const extracted = (await extractRes.json()) as {
      title?: string;
      issuing_organization?: string;
      submission_deadline?: string;
      scope_summary?: string;
      requirements?: Array<{
        title: string;
        description: string;
        original_clause: string;
        page_number?: number;
        category?: string;
        mandatory?: boolean;
        importance?: string;
        normalized_text?: string;
        interpretation?: string;
        extraction_confidence?: number;
        parent_clause?: string;
      }>;
    };

    rfp.title = sanitizeRfpTitle(extracted.title || rfp.title, rfp.title || 'Uploaded RFP');
    rfp.issuingOrganization = extracted.issuing_organization || undefined;
    rfp.scopeSummary = extracted.scope_summary || undefined;
    if (extracted.submission_deadline) {
      const d = new Date(extracted.submission_deadline);
      if (!Number.isNaN(d.getTime())) rfp.submissionDeadline = d;
    }

    const requirements = extracted.requirements || [];
    emit('Decomposing', 45, { stage: 'normalize_requirements', requirementCount: requirements.length });

    const { deleteTemporaryRfpEmbeddings } = await import('./rfp-embedding.service');
    const createdReqs = await pointerService.replacePointersForRfp(
      workspaceId,
      id,
      requirements.map((item, i) => ({
        pointerKey: `REQ-${String(i + 1).padStart(3, '0')}`,
        title: item.title,
        description: item.description,
        originalClause: item.original_clause,
        category: item.category || 'Other',
        mandatory: item.mandatory !== false,
        importance: item.importance || 'medium',
        pageNumber: item.page_number,
        sortOrder: i,
        intelligence: {
          normalizedText: item.normalized_text || item.description,
          interpretation: item.interpretation,
          extractionConfidence: item.extraction_confidence,
          parentClause: item.parent_clause,
        },
      }))
    );
    await deleteTemporaryRfpEmbeddings(id);
    await Rfp.findByIdAndUpdate(rfp._id, {
      $set: {
        title: rfp.title,
        issuingOrganization: rfp.issuingOrganization,
        scopeSummary: rfp.scopeSummary,
        submissionDeadline: rfp.submissionDeadline,
        status: 'ReviewPending',
        requirementCount: createdReqs.length,
        pointersAdded: 0,
        pointersEdited: 0,
      },
      $unset: { processingError: 1, analysedAt: 1, executiveSummary: 1, finalAssessment: 1 },
    });

    emit('ReviewPending', 100, { requirementCount: createdReqs.length });

    await writeAuditLog({
      action: 'rfp.extract',
      resourceType: 'rfp',
      resourceId: id,
      workspaceId,
      actorId: user.id,
      req,
    });

    const fresh = await Rfp.findById(rfp._id);
    return toPublicRfp(fresh!);
  } catch (err) {
    const message = (err as Error).message;
    await Rfp.findByIdAndUpdate(id, {
      $set: { status: 'Failed', processingError: message },
    });
    emit('Failed', 100, { error: message });
    return null;
  }
}

/** Re-run extraction (replace pointers). Alias used by analyze route / reprocess. */
export async function analyzeRfp(user: AuthUser, id: string, req?: Request) {
  return extractRfpPointers(user, id, req);
}

export async function reprocessRfpPointers(user: AuthUser, id: string, req?: Request) {
  return extractRfpPointers(user, id, req, { fromJob: true });
}

/** After human review: match reviewed pointers against Product 9.0 and build report. */
export async function confirmAndMatchRfp(user: AuthUser, id: string, req?: Request) {
  const workspaceId = requireWorkspace(user);
  const rfp = await Rfp.findOneAndUpdate(
    {
      _id: id,
      workspaceId,
      isDeleted: false,
      status: 'ReviewPending',
    },
    {
      $set: { status: 'Matching', pointersReviewedAt: new Date() },
      $unset: { processingError: 1 },
    },
    { new: true }
  );
  if (!rfp) {
    const existing = await Rfp.findOne({ _id: id, workspaceId, isDeleted: false });
    if (!existing) throw ApiError.notFound('RFP not found');
    if (existing.status === 'Matching') {
      throw ApiError.conflict('Matching already in progress for this RFP');
    }
    throw ApiError.badRequest('RFP must be in ReviewPending before confirming match');
  }

  const emit = (status: string, progress: number, extra?: Record<string, unknown>) => {
    io?.to(`workspace:${workspaceId}`).emit('rfp:status', {
      rfpId: id,
      status,
      progress,
      ...extra,
    });
  };

  try {
    emit('Matching', 45);
    const createdReqs = await pointerService.listPointers(id);
    if (!createdReqs.length) {
      throw new Error('No pointers to match — add or reprocess pointers first');
    }

    await Rfp.findByIdAndUpdate(rfp._id, {
      $set: { requirementCount: createdReqs.length, status: 'Matching' },
    });

    await runPointerMatchingBatch({
      workspaceId,
      rfpId: id,
      userId: user.id,
      reqDocs: createdReqs,
      emit,
      progressFrom: 50,
      progressTo: 90,
    });

    await refreshRfpTotals(rfp._id.toString());
    await summarizeRfpAssessment(rfp._id);

    await Rfp.findByIdAndUpdate(rfp._id, {
      $set: { status: 'Analysed', analysedAt: new Date() },
      $unset: { processingError: 1 },
    });
    await refreshRfpTotals(rfp._id.toString());
    const fresh = await Rfp.findById(rfp._id);

    emit('Analysed', 100, {
      overallCompliance: fresh?.overallCompliance,
      requirementCount: fresh?.requirementCount,
    });

    await writeAuditLog({
      action: 'rfp.confirm_match',
      resourceType: 'rfp',
      resourceId: id,
      workspaceId,
      actorId: user.id,
      req,
    });

    return toPublicRfp(fresh!);
  } catch (err) {
    const message = (err as Error).message;
    await Rfp.findByIdAndUpdate(id, {
      $set: { status: 'Failed', processingError: message },
    });
    emit('Failed', 100, { error: message });
    return null;
  }
}

export type GapRematchScope = 'edited' | 'all_non_green';

/** Re-match gap pointers on an analysed RFP (edited-only by default). */
export async function rematchGapPointers(
  user: AuthUser,
  id: string,
  req?: Request,
  options?: { scope?: GapRematchScope }
) {
  const scope: GapRematchScope = options?.scope ?? 'edited';
  const workspaceId = requireWorkspace(user);
  const rfp = await Rfp.findOne({
    _id: id,
    workspaceId,
    isDeleted: false,
  });
  if (!rfp) throw ApiError.notFound('RFP not found');
  if (rfp.status === 'Matching') {
    throw ApiError.conflict('Matching already in progress for this RFP');
  }
  if (rfp.status !== 'Analysed') {
    throw ApiError.badRequest('Gap rematch is only available after the report is analysed');
  }

  let gapReqs: InstanceType<typeof RfpRequirement>[];
  if (scope === 'edited') {
    const pending = await RfpRequirement.find({
      rfpId: id,
      gapReviewPendingRematch: true,
    });
    gapReqs = pending.filter((row) => !isOutOfProductScope(row));
    if (!gapReqs.length) {
      throw ApiError.badRequest(
        'No edited pointers pending rematch. Upload a gap workbook with changes, or use all non-green rematch.'
      );
    }
  } else {
    const allGap = await RfpRequirement.find({
      rfpId: id,
      complianceStatus: { $in: ['ORANGE', 'RED', 'GREY'] },
    });
    gapReqs = allGap.filter((row) => !isOutOfProductScope(row));
    if (!gapReqs.length) {
      throw ApiError.badRequest('No non-green pointers to rematch');
    }
  }

  const emit = (status: string, progress: number, extra?: Record<string, unknown>) => {
    io?.to(`workspace:${workspaceId}`).emit('rfp:status', {
      rfpId: id,
      status,
      progress,
      ...extra,
    });
  };

  try {
    await Rfp.findByIdAndUpdate(id, {
      $set: { status: 'Matching' },
      $unset: { processingError: 1 },
    });
    emit('Matching', 40, {
      stage: 'gap_rematch',
      gapCount: gapReqs.length,
      rematchScope: scope,
    });

    await runPointerMatchingBatch({
      workspaceId,
      rfpId: id,
      userId: user.id,
      reqDocs: gapReqs,
      emit,
      progressFrom: 45,
      progressTo: 92,
      lightProductSync: true,
    });

    emit('Matching', 93, { stage: 'refreshing_totals', rematchScope: scope });
    await refreshRfpTotals(id);

    await Rfp.findByIdAndUpdate(id, {
      $set: { status: 'Analysed', analysedAt: new Date() },
      $unset: { processingError: 1 },
    });
    const fresh = await Rfp.findById(id);
    emit('Analysed', 100, {
      overallCompliance: fresh?.overallCompliance,
      pointerLinkCoverage: fresh?.pointerLinkCoverage,
      gapRematched: gapReqs.length,
      rematchScope: scope,
    });

    void RfpRequirement.updateMany(
      { _id: { $in: gapReqs.map((r) => r._id) } },
      { $set: { gapReviewPendingRematch: false } }
    ).catch((err) => console.warn('[rfp] clear gap pending flags', err));

  void summarizeRfpAssessment(id).catch((err) =>
      console.warn('[rfp] gap rematch summary failed', err)
    );

    void writeAuditLog({
      action: 'rfp.gap.rematch',
      resourceType: 'rfp',
      resourceId: id,
      workspaceId,
      actorId: user.id,
      req,
      metadata: { scope, gapCount: gapReqs.length },
    });

    return toPublicRfp(fresh!);
  } catch (err) {
    const message = (err as Error).message;
    await Rfp.findByIdAndUpdate(id, {
      $set: { status: 'Analysed', processingError: message },
    });
    emit('Failed', 100, { error: message });
    throw err;
  }
}

export async function listRfpPointers(user: AuthUser, rfpId: string) {
  await getRfp(user, rfpId);
  const rows = await pointerService.listPointers(rfpId);
  return rows.map(pointerService.toPublicPointer);
}

export async function createRfpPointer(
  user: AuthUser,
  rfpId: string,
  input: {
    title: string;
    description?: string;
    originalClause?: string;
    category?: string;
    mandatory?: boolean;
    importance?: string;
    pageNumber?: number | null;
    pointerKey?: string;
  }
) {
  const rfp = await getRfp(user, rfpId);
  if (rfp.status !== 'ReviewPending') {
    throw ApiError.badRequest('Pointers can only be edited while status is ReviewPending');
  }
  const workspaceId = requireWorkspace(user);
  const row = await pointerService.createPointer(workspaceId, rfpId, input);
  await Rfp.findByIdAndUpdate(rfpId, { $inc: { pointersAdded: 1 } });
  return pointerService.toPublicPointer(row);
}

export async function updateRfpPointer(
  user: AuthUser,
  rfpId: string,
  pointerId: string,
  patch: {
    title?: string;
    description?: string;
    originalClause?: string;
    category?: string;
    mandatory?: boolean;
    importance?: string;
    pageNumber?: number | null;
    pointerKey?: string;
  }
) {
  const rfp = await getRfp(user, rfpId);
  if (rfp.status !== 'ReviewPending') {
    throw ApiError.badRequest('Pointers can only be edited while status is ReviewPending');
  }
  const workspaceId = requireWorkspace(user);
  const row = await pointerService.updatePointer(rfpId, pointerId, patch);
  await Rfp.findByIdAndUpdate(rfpId, { $inc: { pointersEdited: 1 } });
  return pointerService.toPublicPointer(row);
}

export async function deleteRfpPointer(user: AuthUser, rfpId: string, pointerId: string) {
  const rfp = await getRfp(user, rfpId);
  if (rfp.status !== 'ReviewPending') {
    throw ApiError.badRequest('Pointers can only be edited while status is ReviewPending');
  }
  const workspaceId = requireWorkspace(user);
  await pointerService.deletePointer(rfpId, pointerId);
  return { deleted: true };
}

export async function listRequirements(
  user: AuthUser,
  rfpId: string,
  query: {
    status?: string;
    category?: string;
    mandatory?: string;
    search?: string;
    sort?: string;
  }
) {
  await getRfp(user, rfpId);
  const filter: Record<string, unknown> = { rfpId };
  if (query.status) filter.complianceStatus = query.status;
  if (query.category) filter.category = query.category;
  if (query.mandatory === 'true' || query.mandatory === 'false') {
    filter.mandatory = query.mandatory === 'true';
  }
  if (query.search) {
    filter.$or = [
      { title: { $regex: query.search, $options: 'i' } },
      { description: { $regex: query.search, $options: 'i' } },
      { originalClause: { $regex: query.search, $options: 'i' } },
    ];
  }

  const sort: Record<string, 1 | -1> =
    query.sort === 'compliance_asc'
      ? { compliancePercentage: 1 }
      : { compliancePercentage: -1 };

  const items = await RfpRequirement.find(filter).sort(sort);
  return items.map(toPublicRequirement);
}

export async function getRequirement(user: AuthUser, id: string) {
  const workspaceId = requireWorkspace(user);
  const req = await RfpRequirement.findOne({ _id: id, workspaceId });
  if (!req) throw ApiError.notFound('Requirement not found');
  return toPublicRequirement(req);
}

export async function getRfpSummary(user: AuthUser, rfpId: string) {
  const rfp = await getRfp(user, rfpId);
  const requirements = await RfpRequirement.find({ rfpId });
  const byCategory: Record<string, { total: number; avg: number; sum: number }> =
    {};
  const highRisk = [];
  const missingCerts = [];
  const missingCapabilities = [];

  for (const req of requirements) {
    const effective = effectiveAssessment(req);
    if (!byCategory[req.category]) {
      byCategory[req.category] = { total: 0, avg: 0, sum: 0 };
    }
    byCategory[req.category].total += 1;
    byCategory[req.category].sum += effective.compliancePercentage;

    if (
      effective.complianceStatus !== 'GREEN' &&
      (req.importance === 'critical' || req.importance === 'high' || req.mandatory)
    ) {
      highRisk.push(toPublicRequirement(req));
    }
    if (
      req.category === 'Certification' &&
      effective.complianceStatus !== 'GREEN'
    ) {
      missingCerts.push(toPublicRequirement(req));
    }
    if (
      effective.complianceStatus === 'RED' &&
      req.category !== 'Certification'
    ) {
      missingCapabilities.push(toPublicRequirement(req));
    }
  }

  const categoryStats = Object.entries(byCategory).map(([category, stats]) => ({
    category,
    total: stats.total,
    averageCompliance: Math.round(stats.sum / Math.max(stats.total, 1)),
  }));

  const mandatory = requirements.filter((r) => r.mandatory);
  const optional = requirements.filter((r) => !r.mandatory);
  const avg = (list: typeof requirements) =>
    list.length
      ? Math.round(
          list.reduce(
            (s, r) => s + effectiveAssessment(r).compliancePercentage,
            0
          ) / list.length
        )
      : 0;

  const gapPendingRematchCount = await RfpRequirement.countDocuments({
    rfpId,
    gapReviewPendingRematch: true,
  });

  return {
    rfp,
    gapPendingRematchCount,
    distribution: {
      green: rfp.fullyCompliant,
      orange: rfp.partiallyCompliant,
      red: rfp.notCompliant,
      grey: rfp.needsClarification ?? 0,
    },
    overallCompliance: rfp.overallCompliance,
    assessmentCoverage: rfp.assessmentCoverage,
    pointerLinkCoverage: rfp.pointerLinkCoverage ?? null,
    weightedCompliance: rfp.weightedCompliance,
    executiveSummary: rfp.executiveSummary,
    finalAssessment: rfp.finalAssessment,
    productContextVersionId: rfp.productContextVersionId?.toString(),
    categoryStats,
    mandatoryCompliance: avg(mandatory),
    optionalCompliance: avg(optional),
    highRisk: highRisk.slice(0, 20),
    missingCertifications: missingCerts.slice(0, 20),
    missingCapabilities: missingCapabilities.slice(0, 20),
  };
}

export async function overrideAssessment(
  user: AuthUser,
  id: string,
  input: {
    complianceStatus: ComplianceStatus;
    compliancePercentage: number;
    reason: string;
  },
  req?: Request
) {
  const workspaceId = requireWorkspace(user);
  const requirement = await RfpRequirement.findOne({ _id: id, workspaceId });
  if (!requirement) throw ApiError.notFound('Requirement not found');

  if (!requirement.originalAiAssessment) {
    requirement.originalAiAssessment = {
      complianceStatus: requirement.complianceStatus,
      compliancePercentage: requirement.compliancePercentage,
      aiAnalysis: requirement.aiAnalysis,
    };
  }

  requirement.override = {
    complianceStatus: input.complianceStatus,
    compliancePercentage: input.compliancePercentage,
    reason: input.reason,
    overriddenBy: new Types.ObjectId(user.id),
    overriddenAt: new Date(),
  };
  requirement.assessmentStatus = 'overridden';
  await requirement.save();
  await refreshRfpTotals(requirement.rfpId.toString());

  await writeAuditLog({
    action: 'assessment.override',
    resourceType: 'requirement',
    resourceId: id,
    workspaceId,
    actorId: user.id,
    metadata: input,
    req,
  });

  return toPublicRequirement(requirement);
}

export async function reassessRequirement(user: AuthUser, id: string) {
  const workspaceId = requireWorkspace(user);
  const requirement = await RfpRequirement.findOne({ _id: id, workspaceId });
  if (!requirement) throw ApiError.notFound('Requirement not found');
  const config = await getAiConfig();
  const productVersion = await ensureLiveContext(workspaceId, user.id);
  const versionId = productVersion._id.toString();
  void ensureVersionEmbeddings(versionId).catch((err) =>
    console.warn('[rfp] background embedding sync failed', err)
  );
  const snapshot = await getVersionSnapshot(versionId);
  const productCapabilities = snapshot.capabilities;

  const assessRes = await fetch(`${env.aiServiceUrl}/v1/rfp/assess`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requirement: {
        title: requirement.title,
        description: requirement.description,
        original_clause: requirement.originalClause,
        normalized_text: requirement.intelligence?.normalizedText,
        interpretation: requirement.intelligence?.interpretation,
        category: requirement.category,
      },
      workspace_id: workspaceId,
      product_capabilities: productCapabilities,
      product_context_version: snapshot.version.versionLabel,
      top_k: config.topK,
      ollama_base_url: config.ollamaBaseUrl,
      llm_model: config.llmModel,
      embedding_model: config.embeddingModel,
      temperature: 0,
      // A deliberate single re-assess can afford the judge on every plausible match.
      match_mode: 'expert',
    }),
  });
  if (!assessRes.ok) throw ApiError.internal(await assessRes.text());
  const assessed = (await assessRes.json()) as {
    assessment: {
      compliance_status: ComplianceStatus;
      compliance_percentage: number;
      ai_analysis: string;
      missing_elements?: string[];
      recommended_actions?: string[];
      confidence_score?: number;
      evidence_checklist?: Array<{
        document_name?: string;
        page_number?: number;
        excerpt?: string;
        checklist_status?: ComplianceStatus;
        note?: string;
      }>;
    };
  };
  const a = assessed.assessment;

  requirement.complianceStatus = a.compliance_status;
  requirement.compliancePercentage = a.compliance_percentage;
  requirement.aiAnalysis = a.ai_analysis;
  requirement.missingElements = a.missing_elements || [];
  requirement.recommendedActions = a.recommended_actions || [];
  requirement.confidenceScore = a.confidence_score || 0;
  requirement.assessmentStatus = 'assessed';
  requirement.override = undefined;
  requirement.assessedAt = new Date();
  requirement.evidence = (a.evidence_checklist || []).map(
    (item: {
      document_name?: string;
      page_number?: number;
      excerpt?: string;
      checklist_status?: ComplianceStatus;
      note?: string;
    }) => ({
      documentId: '',
      documentName: item.document_name || 'Unknown',
      pageNumber: item.page_number,
      excerpt: item.excerpt || '',
      checklistStatus: item.checklist_status || 'ORANGE',
      note: item.note,
    })
  );
  await requirement.save();
  await refreshRfpTotals(requirement.rfpId.toString());
  return toPublicRequirement(requirement);
}

export async function getGapAnalysis(user: AuthUser, rfpId?: string) {
  const workspaceId = requireWorkspace(user);
  const filter: Record<string, unknown> = {
    workspaceId,
    complianceStatus: { $in: ['RED', 'ORANGE'] },
  };
  if (rfpId) filter.rfpId = rfpId;

  const gaps = await RfpRequirement.find(filter).sort({
    compliancePercentage: 1,
  });

  return {
    red: gaps.filter((g) => effectiveAssessment(g).complianceStatus === 'RED').map(toPublicRequirement),
    orange: gaps
      .filter((g) => effectiveAssessment(g).complianceStatus === 'ORANGE')
      .map(toPublicRequirement),
    missingCertifications: gaps
      .filter((g) => g.category === 'Certification')
      .map(toPublicRequirement),
    missingDocumentation: gaps
      .filter((g) =>
        g.missingElements.some((m) => m.toLowerCase().includes('document'))
      )
      .map(toPublicRequirement),
  };
}

export async function createActionFromGap(
  user: AuthUser,
  input: {
    requirementId: string;
    title?: string;
    description?: string;
    assignedTo?: string;
    priority?: 'critical' | 'high' | 'medium' | 'low';
    dueDate?: string;
  }
) {
  const workspaceId = requireWorkspace(user);
  const requirement = await RfpRequirement.findOne({
    _id: input.requirementId,
    workspaceId,
  });
  if (!requirement) throw ApiError.notFound('Requirement not found');

  const item = await ActionItem.create({
    workspaceId,
    title: input.title || `Close gap: ${requirement.title}`.slice(0, 160),
    description:
      input.description ||
      requirement.recommendedActions.join('\n') ||
      requirement.aiAnalysis,
    rfpId: requirement.rfpId,
    requirementId: requirement._id,
    assignedTo: input.assignedTo
      ? new Types.ObjectId(input.assignedTo)
      : undefined,
    priority: input.priority || requirement.importance,
    dueDate: input.dueDate ? new Date(input.dueDate) : undefined,
    createdBy: new Types.ObjectId(user.id),
  });

  return {
    id: item._id.toString(),
    title: item.title,
    status: item.status,
    priority: item.priority,
    rfpId: item.rfpId?.toString(),
    requirementId: item.requirementId?.toString(),
  };
}
