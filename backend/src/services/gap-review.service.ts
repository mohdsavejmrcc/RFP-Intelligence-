import ExcelJS from 'exceljs';
import type { Request } from 'express';
import { Rfp, RfpRequirement } from '../models';
import { ApiError } from '../utils/ApiError';
import { AuthUser } from '../types/express';
import { getRfp } from './rfp.service';
import { isOutOfProductScope } from './rfp-match.service';
import { rematchGapPointers } from './rfp.service';
import { writeAuditLog } from './audit.service';
import { invalidateRequirementEmbedding } from './rfp-embedding.service';

const STATUS_LABEL: Record<string, string> = {
  GREEN: 'Fully Matched',
  ORANGE: 'Partially Matched',
  RED: 'Not Matched',
  GREY: 'Needs Clarification',
};

function suggestedProductWording(row: InstanceType<typeof RfpRequirement>): string {
  const name = (row.matchedCapabilityName || '').trim();
  const mod = (row.relatedModule || '').trim();
  if (name && mod) return `${name} (${mod})`;
  return name || mod || '';
}

async function listGapRows(rfpId: string) {
  const rows = await RfpRequirement.find({
    rfpId,
    complianceStatus: { $in: ['ORANGE', 'RED', 'GREY'] },
  }).sort({ requirementKey: 1 });
  return rows.filter((r) => !isOutOfProductScope(r));
}

function normalizeHeader(value: string): string {
  return value.replace(/\s+/g, '').toLowerCase();
}

export async function buildGapReviewWorkbook(user: AuthUser, rfpId: string) {
  await getRfp(user, rfpId);
  const gapRows = await listGapRows(rfpId);
  const rfp = await Rfp.findById(rfpId);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'RFP Intelligence Platform';

  const instructions = wb.addWorksheet('Instructions');
  instructions.addRows([
    ['Gap review workbook'],
    [''],
    ['Edit Title and Description only — do not change RequirementKey.'],
    ['After uploading, use Rematch non-green pointers on the report page.'],
    ['This updates RFP wording only; the Product 9.0 catalog is unchanged.'],
    [''],
    ['RFP', rfp?.title || rfpId],
    ['Non-green pointers', gapRows.length],
  ]);

  const sheet = wb.addWorksheet('GapReview');
  const headers = [
    'RequirementKey',
    'Title',
    'Description',
    'Category',
    'StatusBefore',
    'MatchedCapability',
    'SuggestedProductWording',
  ];
  sheet.addRow(headers);
  sheet.getRow(1).font = { bold: true };

  for (const row of gapRows) {
    sheet.addRow([
      row.requirementKey,
      row.title,
      row.description || '',
      row.category,
      STATUS_LABEL[row.complianceStatus] || row.complianceStatus,
      row.matchedCapabilityName || '',
      suggestedProductWording(row),
    ]);
  }

  sheet.getColumn(1).width = 16;
  sheet.getColumn(2).width = 42;
  sheet.getColumn(3).width = 56;
  sheet.getColumn(4).width = 14;
  sheet.getColumn(5).width = 20;
  sheet.getColumn(6).width = 28;
  sheet.getColumn(7).width = 36;

  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function importGapReviewWorkbook(
  user: AuthUser,
  rfpId: string,
  buffer: Buffer,
  req?: Request,
  options?: { rematch?: boolean }
) {
  const workspaceId = user.activeWorkspaceId || user.workspaceIds[0];
  if (!workspaceId) throw ApiError.badRequest('No active workspace assigned');

  const rfp = await getRfp(user, rfpId);
  if (rfp.status !== 'Analysed') {
    throw ApiError.badRequest('Gap import is available on analysed reports');
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(buffer));
  const sheet = wb.getWorksheet('GapReview') || wb.worksheets[0];
  if (!sheet) throw ApiError.badRequest('Workbook has no worksheets');

  const headerRow = sheet.getRow(1);
  const colByNorm = new Map<string, number>();
  headerRow.eachCell((cell, col) => {
    const text = String(cell.text || cell.value || '').trim();
    if (text) colByNorm.set(normalizeHeader(text), col);
  });

  const keyCol = colByNorm.get('requirementkey');
  const titleCol = colByNorm.get('title');
  const descCol = colByNorm.get('description');
  if (!keyCol) {
    throw ApiError.badRequest('Missing RequirementKey column');
  }

  let updated = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (let r = 2; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    const key = String(row.getCell(keyCol).text || row.getCell(keyCol).value || '').trim();
    if (!key) continue;

    const existing = await RfpRequirement.findOne({ rfpId, requirementKey: key });
    if (!existing) {
      errors.push(`Row ${r}: unknown key ${key}`);
      continue;
    }

    const newTitle =
      titleCol !== undefined
        ? String(row.getCell(titleCol).text || row.getCell(titleCol).value || '').trim()
        : existing.title;
    const newDesc =
      descCol !== undefined
        ? String(row.getCell(descCol).text || row.getCell(descCol).value || '').trim()
        : existing.description || '';

    const titleChanged = newTitle !== existing.title;
    const descChanged = newDesc !== (existing.description || '');
    if (!titleChanged && !descChanged) {
      skipped += 1;
      continue;
    }

    if (!newTitle) {
      errors.push(`Row ${r}: title cannot be empty`);
      continue;
    }

    const $set: Record<string, string | boolean> = {
      gapReviewPendingRematch: true,
    };
    if (titleChanged) $set.title = newTitle;
    if (descChanged) $set.description = newDesc;

    await RfpRequirement.findByIdAndUpdate(existing._id, {
      $set,
      $unset: {
        'intelligence.normalizedText': 1,
        'intelligence.interpretation': 1,
      },
    });
    await invalidateRequirementEmbedding(existing._id.toString());
    updated += 1;
  }

  if (updated > 0) {
    await Rfp.findByIdAndUpdate(rfpId, { $inc: { pointersEdited: updated } });
    await writeAuditLog({
      action: 'rfp.gap.import',
      resourceType: 'rfp',
      resourceId: rfpId,
      workspaceId: String(workspaceId),
      actorId: user.id,
      req,
      metadata: { updated, skipped, errorCount: errors.length },
    });
  }

  const result = { updated, skipped, errors };
  if (options?.rematch && updated > 0) {
    const rfpPublic = await rematchGapPointers(user, rfpId, req, {
      scope: 'edited',
    });
    return { ...result, rematched: true, rfp: rfpPublic };
  }
  return result;
}