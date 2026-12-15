import { Request, Response } from 'express';
import { z } from 'zod';
import * as rfpService from '../services/rfp.service';
import * as reportService from '../services/report.service';
import * as gapReviewService from '../services/gap-review.service';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/response';
import { ApiError } from '../utils/ApiError';

export const listRfps = asyncHandler(async (req: Request, res: Response) => {
  const query = z
    .object({
      page: z.coerce.number().optional(),
      limit: z.coerce.number().optional(),
      search: z.string().optional(),
    })
    .parse(req.query);
  const result = await rfpService.listRfps(req.user!, query);
  return sendPaginated(res, result.items, {
    page: result.page,
    limit: result.limit,
    total: result.total,
  });
});

export const uploadRfp = asyncHandler(async (req: Request, res: Response) => {
  if (!req.file) throw ApiError.badRequest('RFP file is required');
  const rfp = await rfpService.uploadRfp(req.user!, req.file, req);
  return sendSuccess(res, { rfp }, 'RFP uploaded. Pointer extraction started.', 201);
});

export const getRfp = asyncHandler(async (req: Request, res: Response) => {
  const rfp = await rfpService.getRfp(req.user!, req.params.id);
  return sendSuccess(res, { rfp });
});

export const analyzeRfp = asyncHandler(async (req: Request, res: Response) => {
  // Re-extract pointers (review step); matching requires confirm-match
  void rfpService.extractRfpPointers(req.user!, req.params.id, req);
  return sendSuccess(res, { rfpId: req.params.id }, 'Pointer extraction queued');
});

export const listPointers = asyncHandler(async (req: Request, res: Response) => {
  const pointers = await rfpService.listRfpPointers(req.user!, req.params.id);
  return sendSuccess(res, { pointers });
});

export const createPointer = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      title: z.string().min(1),
      description: z.string().optional(),
      originalClause: z.string().optional(),
      category: z.string().optional(),
      mandatory: z.boolean().optional(),
      importance: z.string().optional(),
      pageNumber: z.number().nullable().optional(),
      pointerKey: z.string().optional(),
    })
    .parse(req.body);
  const pointer = await rfpService.createRfpPointer(req.user!, req.params.id, body);
  return sendSuccess(res, { pointer }, 'Pointer added', 201);
});

export const updatePointer = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      title: z.string().min(1).optional(),
      description: z.string().optional(),
      originalClause: z.string().optional(),
      category: z.string().optional(),
      mandatory: z.boolean().optional(),
      importance: z.string().optional(),
      pageNumber: z.number().nullable().optional(),
      pointerKey: z.string().optional(),
    })
    .parse(req.body);
  const pointer = await rfpService.updateRfpPointer(
    req.user!,
    req.params.id,
    req.params.pointerId,
    body
  );
  return sendSuccess(res, { pointer }, 'Pointer updated');
});

export const deletePointer = asyncHandler(async (req: Request, res: Response) => {
  await rfpService.deleteRfpPointer(req.user!, req.params.id, req.params.pointerId);
  return sendSuccess(res, { deleted: true }, 'Pointer removed');
});

export const reprocessPointers = asyncHandler(async (req: Request, res: Response) => {
  void rfpService.reprocessRfpPointers(req.user!, req.params.id, req);
  return sendSuccess(res, { rfpId: req.params.id }, 'Reprocess queued');
});

export const confirmMatch = asyncHandler(async (req: Request, res: Response) => {
  void rfpService.confirmAndMatchRfp(req.user!, req.params.id, req);
  return sendSuccess(res, { rfpId: req.params.id }, 'Matching queued');
});

export const getRequirements = asyncHandler(async (req: Request, res: Response) => {
  const query = z
    .object({
      status: z.string().optional(),
      category: z.string().optional(),
      mandatory: z.string().optional(),
      search: z.string().optional(),
      sort: z.string().optional(),
    })
    .parse(req.query);
  const requirements = await rfpService.listRequirements(
    req.user!,
    req.params.id,
    query
  );
  return sendSuccess(res, { requirements });
});

export const getSummary = asyncHandler(async (req: Request, res: Response) => {
  const summary = await rfpService.getRfpSummary(req.user!, req.params.id);
  return sendSuccess(res, summary);
});

export const getComplianceReport = asyncHandler(async (req: Request, res: Response) => {
  const format = String(req.query.format || 'json').toLowerCase();
  if (format === 'xlsx' || format === 'excel') {
    const buffer = await reportService.buildExcelReport(req.user!, req.params.id);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="rfp-${req.params.id}-compliance.xlsx"`
    );
    return res.send(buffer);
  }
  if (format === 'pdf') {
    const buffer = await reportService.buildPdfReport(req.user!, req.params.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="rfp-${req.params.id}-compliance.pdf"`
    );
    return res.send(buffer);
  }
  if (format === 'csv') {
    const csv = await reportService.buildCsvReport(req.user!, req.params.id);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="rfp-${req.params.id}-compliance.csv"`
    );
    return res.send(csv);
  }
  const summary = await rfpService.getRfpSummary(req.user!, req.params.id);
  return sendSuccess(res, summary);
});

export const getRequirement = asyncHandler(async (req: Request, res: Response) => {
  const requirement = await rfpService.getRequirement(req.user!, req.params.id);
  return sendSuccess(res, { requirement });
});

export const getEvidence = asyncHandler(async (req: Request, res: Response) => {
  const requirement = await rfpService.getRequirement(req.user!, req.params.id);
  return sendSuccess(res, { evidence: requirement.evidence });
});

export const overrideAssessment = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      complianceStatus: z.enum(['GREEN', 'ORANGE', 'RED', 'GREY']),
      compliancePercentage: z.number().min(0).max(100),
      reason: z.string().min(3),
    })
    .parse(req.body);
  const requirement = await rfpService.overrideAssessment(
    req.user!,
    req.params.id,
    body,
    req
  );
  return sendSuccess(res, { requirement }, 'Assessment overridden');
});

export const reassess = asyncHandler(async (req: Request, res: Response) => {
  const requirement = await rfpService.reassessRequirement(
    req.user!,
    req.params.id
  );
  return sendSuccess(res, { requirement }, 'Requirement reassessed');
});

export const getGaps = asyncHandler(async (req: Request, res: Response) => {
  const gaps = await rfpService.getGapAnalysis(
    req.user!,
    req.query.rfpId as string | undefined
  );
  return sendSuccess(res, gaps);
});

export const getGapReview = asyncHandler(async (req: Request, res: Response) => {
  const buffer = await gapReviewService.buildGapReviewWorkbook(
    req.user!,
    req.params.id
  );
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="rfp-${req.params.id}-gap-review.xlsx"`
  );
  return res.send(buffer);
});

export const importGapReview = asyncHandler(async (req: Request, res: Response) => {
  if (!req.file) throw ApiError.badRequest('Workbook file is required');
  const rematch = String(req.query.rematch || '').toLowerCase() === 'true';
  const result = await gapReviewService.importGapReviewWorkbook(
    req.user!,
    req.params.id,
    req.file.buffer,
    req,
    { rematch }
  );
  return sendSuccess(res, result, 'Gap workbook imported');
});

export const rematchGaps = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      scope: z.enum(['edited', 'all_non_green']).optional(),
    })
    .parse(req.body ?? {});
  void rfpService.rematchGapPointers(req.user!, req.params.id, req, {
    scope: body.scope ?? 'edited',
  });
  return sendSuccess(res, { rfpId: req.params.id }, 'Gap rematch queued');
});

export const createGapAction = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      requirementId: z.string(),
      title: z.string().optional(),
      description: z.string().optional(),
      assignedTo: z.string().optional(),
      priority: z.enum(['critical', 'high', 'medium', 'low']).optional(),
      dueDate: z.string().optional(),
    })
    .parse(req.body);
  const action = await rfpService.createActionFromGap(req.user!, body);
  return sendSuccess(res, { action }, 'Action item created', 201);
});
