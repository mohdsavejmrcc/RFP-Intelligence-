import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { getRfp, getRfpSummary, listRequirements } from './rfp.service';
import { AuthUser } from '../types/express';
import { listActionItems } from './actionItem.service';

const C = {
  ink: '#0c1421',
  ink2: '#16233a',
  ink3: '#22324d',
  panel: '#ffffff',
  canvas: '#f4f6f9',
  line: '#e2e8f0',
  mute: '#64748b',
  text: '#0f172a',
  signal: '#1f5eff',
  ok: '#15803d',
  warn: '#c2410c',
  bad: '#b91c1c',
  grey: '#94a3b8',
  okSoft: '#e7f6ec',
  warnSoft: '#fdf0e7',
  badSoft: '#fdecec',
  greySoft: '#f1f5f9',
  signalSoft: '#e6edff',
};

type Dist = { green: number; orange: number; red: number; grey: number };

function statusLabel(status?: string | null) {
  switch (String(status || '').toUpperCase()) {
    case 'GREEN':
      return 'Fully covered';
    case 'ORANGE':
      return 'Partially covered';
    case 'RED':
      return 'Not covered';
    case 'GREY':
      return 'Needs clarification';
    default:
      return status || 'Unknown';
  }
}

function statusColor(status?: string | null) {
  switch (String(status || '').toUpperCase()) {
    case 'GREEN':
      return C.ok;
    case 'ORANGE':
      return C.warn;
    case 'RED':
      return C.bad;
    case 'GREY':
      return C.grey;
    default:
      return C.mute;
  }
}

function cleanAnalysis(text?: string | null) {
  return String(text || '')
    .replace(/\b(GREEN|ORANGE|RED|GREY)\b/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+\./g, '.')
    .trim();
}

function cleanTitle(title?: string | null) {
  return String(title || '')
    .replace(/\s+/g, ' ')
    .replace(/^[|\-–—•\s]+/, '')
    .trim()
    .slice(0, 160) || 'Untitled requirement';
}

/** Absolute-position layout cursor — never mix with PDFKit's auto-flow doc.y. */
class PdfLayout {
  y: number;
  readonly top = 36;
  readonly bottom = 40;
  readonly mx: number;
  readonly contentW: number;
  readonly pageW: number;
  readonly pageH: number;

  constructor(private doc: PDFKit.PDFDocument, mx = 40) {
    this.mx = mx;
    this.pageW = doc.page.width;
    this.pageH = doc.page.height;
    this.contentW = this.pageW - mx * 2;
    this.y = this.top;
    this.paintCanvas();
    doc.on('pageAdded', () => {
      this.paintCanvas();
      this.y = this.top;
    });
  }

  paintCanvas() {
    this.doc.rect(0, 0, this.pageW, this.pageH).fillColor(C.canvas).fill();
  }

  /** Ensure `needed` pts fit; start a new page and reset cursor if not. */
  ensure(needed: number) {
    if (this.y + needed > this.pageH - this.bottom) {
      this.doc.addPage();
      // pageAdded resets this.y
    }
  }

  newPage() {
    this.doc.addPage();
  }

  text(
    str: string,
    x: number,
    y: number,
    opts: PDFKit.Mixins.TextOptions & { size?: number; color?: string; bold?: boolean } = {}
  ) {
    const { size = 10, color = C.text, bold = false, ...rest } = opts;
    this.doc
      .font(bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(size)
      .fillColor(color)
      .text(str, x, y, { lineBreak: false, ...rest });
  }

  label(str: string, x: number, y: number, color = C.mute) {
    this.text(str.toUpperCase(), x, y, {
      size: 8,
      color,
      characterSpacing: 1.1,
    });
  }
}

function roundedRect(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill?: string,
  stroke?: string
) {
  doc.save();
  if (fill) doc.fillColor(fill);
  if (stroke) doc.strokeColor(stroke);
  doc
    .moveTo(x + r, y)
    .lineTo(x + w - r, y)
    .quadraticCurveTo(x + w, y, x + w, y + r)
    .lineTo(x + w, y + h - r)
    .quadraticCurveTo(x + w, y + h, x + w - r, y + h)
    .lineTo(x + r, y + h)
    .quadraticCurveTo(x, y + h, x, y + h - r)
    .lineTo(x, y + r)
    .quadraticCurveTo(x, y, x + r, y);
  if (fill && stroke) doc.fillAndStroke();
  else if (fill) doc.fill();
  else doc.stroke();
  doc.restore();
}

function drawDonut(
  doc: PDFKit.PDFDocument,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  slices: Array<{ value: number; color: string }>
) {
  const total = slices.reduce((s, d) => s + d.value, 0);
  if (total <= 0) {
    doc.circle(cx, cy, outerR).fillColor(C.line).fill();
    doc.circle(cx, cy, innerR).fillColor(C.panel).fill();
    return;
  }
  let angle = -Math.PI / 2;
  for (const slice of slices) {
    if (slice.value <= 0) continue;
    const sweep = (slice.value / total) * Math.PI * 2;
    const end = angle + sweep;
    const pad = Math.min(0.018, sweep / 5);
    const a0 = angle + pad;
    const a1 = end - pad;
    if (a1 <= a0) {
      angle = end;
      continue;
    }
    doc.save();
    doc.fillColor(slice.color);
    doc.moveTo(cx + Math.cos(a0) * outerR, cy + Math.sin(a0) * outerR);
    const steps = Math.max(10, Math.ceil((a1 - a0) / (Math.PI / 48)));
    for (let i = 1; i <= steps; i++) {
      const t = a0 + ((a1 - a0) * i) / steps;
      doc.lineTo(cx + Math.cos(t) * outerR, cy + Math.sin(t) * outerR);
    }
    for (let i = steps; i >= 0; i--) {
      const t = a0 + ((a1 - a0) * i) / steps;
      doc.lineTo(cx + Math.cos(t) * innerR, cy + Math.sin(t) * innerR);
    }
    doc.closePath().fill();
    doc.restore();
    angle = end;
  }
  doc.circle(cx, cy, innerR - 0.5).fillColor(C.panel).fill();
}

function drawStackedBar(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  w: number,
  h: number,
  slices: Array<{ value: number; color: string }>
) {
  const total = slices.reduce((s, d) => s + d.value, 0) || 1;
  let cursor = x;
  roundedRect(doc, x, y, w, h, h / 2, C.line);
  for (const slice of slices) {
    if (slice.value <= 0) continue;
    const sw = Math.max(2, (slice.value / total) * w);
    doc.save();
    doc.rect(cursor, y, Math.min(sw, x + w - cursor), h).fillColor(slice.color).fill();
    doc.restore();
    cursor += sw;
  }
}

function drawHBar(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  w: number,
  h: number,
  value: number,
  max: number,
  color: string
) {
  roundedRect(doc, x, y, w, h, 3, C.greySoft);
  const fillW = max > 0 ? Math.max(value > 0 ? 4 : 0, (value / max) * w) : 0;
  if (fillW > 0) roundedRect(doc, x, y, fillW, h, 3, color);
}

export async function buildExcelReport(user: AuthUser, rfpId: string) {
  const summary = await getRfpSummary(user, rfpId);
  const requirements = await listRequirements(user, rfpId, {});
  const actions = await listActionItems(user, { rfpId, limit: 200 });

  const wb = new ExcelJS.Workbook();
  wb.creator = 'RFP Intelligence Platform';

  const exec = wb.addWorksheet('Executive Summary');
  exec.addRows([
    ['RFP Title', summary.rfp.title],
    ['Issuing Organization', summary.rfp.issuingOrganization || ''],
    ['Status', summary.rfp.status],
    ['Total Requirements', summary.rfp.requirementCount],
    ['Fully Compliant', summary.rfp.fullyCompliant],
    ['Partially Compliant', summary.rfp.partiallyCompliant],
    ['Not Compliant', summary.rfp.notCompliant],
    ['Needs Clarification', summary.rfp.needsClarification ?? 0],
    ['Confirmed Compliance %', summary.overallCompliance],
    ['Assessment Coverage %', summary.assessmentCoverage ?? ''],
    ['Weighted Compliance %', summary.weightedCompliance],
    ['Executive Summary', summary.executiveSummary || ''],
    ['Final Assessment', summary.finalAssessment || ''],
    ['Scope', summary.rfp.scopeSummary || ''],
  ]);

  const allSheet = wb.addWorksheet('All Requirements');
  allSheet.addRow([
    'Key',
    'Title',
    'Category',
    'Mandatory',
    'Importance',
    'Status',
    'Compliance %',
    'Analysis',
    'Missing',
    'Actions',
  ]);
  for (const req of requirements) {
    allSheet.addRow([
      req.requirementKey,
      req.title,
      req.category,
      req.mandatory ? 'Yes' : 'No',
      req.importance,
      statusLabel(req.complianceStatus),
      req.compliancePercentage,
      cleanAnalysis(req.aiAnalysis),
      req.missingElements.join('; '),
      req.recommendedActions.join('; '),
    ]);
  }

  const byStatus = {
    'Fully Covered': requirements.filter((r) => r.complianceStatus === 'GREEN'),
    'Partially Covered': requirements.filter(
      (r) => r.complianceStatus === 'ORANGE'
    ),
    'Not Covered': requirements.filter((r) => r.complianceStatus === 'RED'),
    'Needs Clarification': requirements.filter(
      (r) => r.complianceStatus === 'GREY'
    ),
  };

  for (const [name, rows] of Object.entries(byStatus)) {
    const sheet = wb.addWorksheet(name);
    sheet.addRow(['Key', 'Title', 'Category', 'Compliance %', 'Analysis']);
    for (const req of rows) {
      sheet.addRow([
        req.requirementKey,
        req.title,
        req.category,
        req.compliancePercentage,
        cleanAnalysis(req.aiAnalysis),
      ]);
    }
  }

  const missing = wb.addWorksheet('Gaps to Close');
  missing.addRow(['Key', 'Title', 'Module', 'Gap', 'Next step']);
  for (const req of requirements.filter((r) => r.complianceStatus === 'RED')) {
    missing.addRow([
      req.requirementKey,
      req.title,
      req.relatedModule || req.category,
      req.identifiedGap || req.missingElements.join('; '),
      req.recommendedActions.join('; '),
    ]);
  }

  const recs = wb.addWorksheet('Next Actions');
  recs.addRow([
    'Key',
    'Title',
    'Status',
    'Priority',
    'Type',
    'Gap',
    'Action',
    'Module',
  ]);
  for (const req of requirements.filter(
    (r) => r.complianceStatus === 'RED' || r.complianceStatus === 'ORANGE'
  )) {
    recs.addRow([
      req.requirementKey,
      req.title,
      statusLabel(req.complianceStatus),
      req.importance,
      req.recommendationType || '',
      req.identifiedGap || req.missingElements.join('; '),
      req.recommendedActions.join('; '),
      req.relatedModule || '',
    ]);
  }

  const actionSheet = wb.addWorksheet('Action Items');
  actionSheet.addRow(['Title', 'Status', 'Priority', 'Requirement', 'Due Date']);
  for (const item of actions.items) {
    actionSheet.addRow([
      item.title,
      item.status,
      item.priority,
      item.requirementId || '',
      item.dueDate ? new Date(item.dueDate).toISOString() : '',
    ]);
  }

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

export async function buildPdfReport(user: AuthUser, rfpId: string): Promise<Buffer> {
  const summary = await getRfpSummary(user, rfpId);
  const requirements = await listRequirements(user, rfpId, {
    sort: 'compliance_asc',
  });

  const dist: Dist = {
    green: summary.distribution?.green ?? summary.rfp.fullyCompliant ?? 0,
    orange: summary.distribution?.orange ?? summary.rfp.partiallyCompliant ?? 0,
    red: summary.distribution?.red ?? summary.rfp.notCompliant ?? 0,
    grey: summary.distribution?.grey ?? summary.rfp.needsClarification ?? 0,
  };
  const totalReqs =
    summary.rfp.requirementCount ||
    dist.green + dist.orange + dist.red + dist.grey ||
    requirements.length;
  const compliance =
    summary.overallCompliance == null ? null : Number(summary.overallCompliance);
  const coverage =
    summary.assessmentCoverage == null
      ? null
      : Number(summary.assessmentCoverage);
  const gaps = requirements.filter((r) => r.complianceStatus === 'RED');
  const nextActions = requirements
    .filter(
      (r) =>
        (r.complianceStatus === 'RED' || r.complianceStatus === 'ORANGE') &&
        (r.recommendedActions?.length || r.identifiedGap)
    )
    .sort((a, b) => {
      const rank = (r: (typeof requirements)[0]) =>
        r.importance === 'critical' || r.mandatory
          ? 0
          : r.importance === 'high'
            ? 1
            : r.importance === 'medium'
              ? 2
              : 3;
      return rank(a) - rank(b);
    });
  const mandatoryFails = requirements.filter(
    (r) =>
      r.mandatory &&
      (r.complianceStatus === 'RED' || r.complianceStatus === 'ORANGE')
  );
  const slices = [
    { label: 'Fully covered', value: dist.green, color: C.ok },
    { label: 'Partially covered', value: dist.orange, color: C.warn },
    { label: 'Not covered', value: dist.red, color: C.bad },
    { label: 'Needs clarification', value: dist.grey, color: C.grey },
  ];
  const assessedAt = summary.rfp.analysedAt
    ? new Date(summary.rfp.analysedAt).toLocaleString()
    : new Date().toLocaleString();

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      margin: 0,
      size: 'A4',
      bufferPages: true,
      autoFirstPage: true,
      info: {
        Title: `Intelligence Report — ${summary.rfp.title}`,
        Author: 'RFP Intelligence · Product 9.0',
        Subject: 'Product 9.0 compliance assessment',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const L = new PdfLayout(doc);
    const { mx, contentW, pageH } = L;
    const title = String(summary.rfp.title || 'Intelligence report');
    const pct = compliance == null ? '—' : `${compliance}%`;

    // ── PAGE 1: hero + KPIs + summary + donut ───────────────────
    roundedRect(doc, mx, L.y, contentW, 150, 12, C.ink);
    L.label('Intelligence report · Product 9.0', mx + 24, L.y + 18, C.signal);
    L.text(title, mx + 24, L.y + 40, {
      size: 20,
      color: '#ffffff',
      bold: true,
      width: contentW - 180,
      height: 56,
      lineBreak: true,
    });
    L.text(`Assessed ${assessedAt}`, mx + 24, L.y + 118, {
      size: 9,
      color: '#94a3b8',
    });
    L.text('CONFIRMED COMPLIANCE', mx + contentW - 160, L.y + 40, {
      size: 8,
      color: '#94a3b8',
      width: 136,
      align: 'right',
    });
    L.text(pct, mx + contentW - 160, L.y + 56, {
      size: 32,
      color: '#ffffff',
      bold: true,
      width: 136,
      align: 'right',
    });
    L.y += 166;

    roundedRect(doc, mx, L.y, contentW, 40, 8, C.panel, C.line);
    L.label('Pointer review', mx + 14, L.y + 8);
    L.text(
      `${totalReqs} pointers matched` +
        (summary.rfp.pointersAdded ? ` · ${summary.rfp.pointersAdded} added` : '') +
        (summary.rfp.pointersEdited ? ` · ${summary.rfp.pointersEdited} edited` : ''),
      mx + 14,
      L.y + 22,
      { size: 10, width: contentW - 28 }
    );
    L.y += 52;

    const kpis = [
      {
        label: 'Overall coverage',
        value: pct,
        hint: 'How much Product 9.0 covers',
        accent: C.ok,
      },
      {
        label: 'Assessed',
        value: coverage == null ? '—' : `${coverage}%`,
        hint: 'Share with a clear result',
        accent: C.signal,
      },
      {
        label: 'Requirements',
        value: String(totalReqs),
        hint: 'Pointers in this assessment',
        accent: C.ink,
      },
      {
        label: 'Needs clarification',
        value: String(dist.grey),
        hint: 'Not enough product detail',
        accent: C.grey,
      },
    ];
    const kpiGap = 8;
    const kpiW = (contentW - kpiGap * 3) / 4;
    kpis.forEach((kpi, i) => {
      const x = mx + i * (kpiW + kpiGap);
      roundedRect(doc, x, L.y, kpiW, 68, 8, C.panel, C.line);
      doc.rect(x, L.y, 3, 68).fillColor(kpi.accent).fill();
      L.label(kpi.label, x + 12, L.y + 10);
      L.text(kpi.value, x + 12, L.y + 26, { size: 18, bold: true, width: kpiW - 20 });
      L.text(kpi.hint, x + 12, L.y + 50, { size: 7, color: C.mute, width: kpiW - 20 });
    });
    L.y += 80;

    const leftW = Math.floor(contentW * 0.58);
    const rightW = contentW - leftW - 10;
    const boxH = 200;
    L.ensure(boxH + 8);

    roundedRect(doc, mx, L.y, leftW, boxH, 10, C.panel, C.line);
    L.label('Executive summary', mx + 16, L.y + 14);
    const summaryBody =
      summary.executiveSummary ||
      summary.rfp.scopeSummary ||
      'Assessment summary will appear when analysis completes.';
    L.text(summaryBody, mx + 16, L.y + 32, {
      size: 9.5,
      width: leftW - 32,
      height: mandatoryFails.length ? 110 : 150,
      lineBreak: true,
    });
    if (mandatoryFails.length) {
      roundedRect(doc, mx + 16, L.y + boxH - 48, leftW - 32, 32, 5, C.badSoft);
      L.text(
        `${mandatoryFails.length} mandatory requirement${mandatoryFails.length === 1 ? '' : 's'} not fully met — review before pursuit.`,
        mx + 24,
        L.y + boxH - 38,
        { size: 8.5, color: C.bad, bold: true, width: leftW - 48, lineBreak: true, height: 24 }
      );
    }

    const rx = mx + leftW + 10;
    roundedRect(doc, rx, L.y, rightW, boxH, 10, C.panel, C.line);
    L.label('Distribution', rx + 14, L.y + 14);
    drawDonut(
      doc,
      rx + rightW / 2,
      L.y + 84,
      46,
      26,
      slices.map((s) => ({ value: s.value, color: s.color }))
    );
    L.text(pct, rx + rightW / 2 - 28, L.y + 76, {
      size: 13,
      bold: true,
      width: 56,
      align: 'center',
    });
    let legendY = L.y + 142;
    for (const s of slices) {
      doc.circle(rx + 16, legendY + 3.5, 3).fillColor(s.color).fill();
      L.text(s.label, rx + 26, legendY, { size: 7.5, color: C.mute, width: rightW - 60 });
      L.text(String(s.value), rx + rightW - 32, legendY, {
        size: 8,
        bold: true,
        width: 20,
        align: 'right',
      });
      legendY += 13;
    }
    L.y += boxH + 12;

    // ── PAGE 2: charts + gaps + actions ─────────────────────────
    L.newPage();

    L.ensure(72);
    roundedRect(doc, mx, L.y, contentW, 64, 10, C.panel, C.line);
    L.label('Coverage mix', mx + 16, L.y + 12);
    drawStackedBar(
      doc,
      mx + 16,
      L.y + 30,
      contentW - 32,
      10,
      slices.map((s) => ({ value: s.value, color: s.color }))
    );
    L.text(
      slices.map((s) => `${s.label} ${s.value}`).join('   ·   '),
      mx + 16,
      L.y + 46,
      { size: 8, color: C.mute, width: contentW - 32 }
    );
    L.y += 76;

    L.ensure(120);
    roundedRect(doc, mx, L.y, contentW, 112, 10, C.panel, C.line);
    L.label('Status breakdown', mx + 16, L.y + 12);
    const maxBar = Math.max(1, ...slices.map((s) => s.value));
    let barY = L.y + 32;
    for (const s of slices) {
      L.text(s.label, mx + 16, barY, { size: 9, width: 108 });
      drawHBar(doc, mx + 128, barY + 1, contentW - 180, 9, s.value, maxBar, s.color);
      L.text(String(s.value), mx + contentW - 40, barY, {
        size: 9,
        bold: true,
        width: 28,
        align: 'right',
      });
      barY += 18;
    }
    L.y += 124;

    // Gaps
    L.ensure(60);
    L.label('Gaps to close', mx, L.y);
    L.text('Requirements Product 9.0 does not cover yet', mx + 96, L.y, {
      size: 9,
      color: C.mute,
    });
    L.y += 16;

    if (!gaps.length) {
      L.ensure(44);
      roundedRect(doc, mx, L.y, contentW, 36, 8, C.okSoft);
      L.text('No uncovered requirements in this assessment.', mx + 14, L.y + 12, {
        size: 10,
        color: C.ok,
        width: contentW - 28,
      });
      L.y += 48;
    } else {
      const moduleCounts = gaps.reduce<Record<string, number>>((acc, r) => {
        const key = r.relatedModule || r.category || 'Other';
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {});
      L.ensure(40);
      roundedRect(doc, mx, L.y, contentW, 32, 8, C.panel, C.line);
      let chipX = mx + 10;
      for (const [mod, n] of Object.entries(moduleCounts).slice(0, 8)) {
        const label = `${mod} ${n}`;
        doc.font('Helvetica-Bold').fontSize(8);
        const tw = Math.min(doc.widthOfString(label) + 14, 120);
        if (chipX + tw > mx + contentW - 10) break;
        roundedRect(doc, chipX, L.y + 7, tw, 16, 4, C.badSoft);
        L.text(label, chipX + 7, L.y + 10, { size: 8, color: C.bad, bold: true });
        chipX += tw + 6;
      }
      L.y += 40;

      for (const req of gaps.slice(0, 30)) {
        L.ensure(34);
        roundedRect(doc, mx, L.y, contentW, 30, 6, C.panel, C.line);
        doc.rect(mx, L.y, 3, 30).fillColor(C.bad).fill();
        L.text(cleanTitle(req.title), mx + 12, L.y + 6, {
          size: 9,
          bold: true,
          width: contentW - 24,
          height: 11,
          ellipsis: true,
        });
        L.text(
          `${req.requirementKey || ''}${req.mandatory ? ' · Mandatory' : ''} · ${req.relatedModule || req.category || 'Other'}`,
          mx + 12,
          L.y + 17,
          { size: 7.5, color: C.mute, width: contentW - 24 }
        );
        L.y += 34;
      }
      if (gaps.length > 30) {
        L.text(`…and ${gaps.length - 30} more gaps`, mx, L.y, { size: 8, color: C.mute });
        L.y += 14;
      }
    }

    // Next actions
    L.y += 6;
    L.ensure(50);
    L.label('Next actions', mx, L.y);
    L.text('What to fix first', mx + 88, L.y, { size: 9, color: C.mute });
    L.y += 16;

    if (!nextActions.length) {
      L.ensure(40);
      roundedRect(doc, mx, L.y, contentW, 36, 8, C.panel, C.line);
      L.text('No urgent actions for stakeholders right now.', mx + 14, L.y + 12, {
        size: 10,
        color: C.mute,
        width: contentW - 28,
      });
      L.y += 48;
    } else {
      nextActions.slice(0, 20).forEach((req, i) => {
        L.ensure(56);
        roundedRect(doc, mx, L.y, contentW, 52, 8, C.panel, C.line);
        L.text(String(i + 1).padStart(2, '0'), mx + 12, L.y + 10, {
          size: 10,
          bold: true,
          color: C.mute,
        });
        L.text(cleanTitle(req.title), mx + 40, L.y + 10, {
          size: 9,
          bold: true,
          width: contentW - 150,
          height: 11,
          ellipsis: true,
        });
        L.text(statusLabel(req.complianceStatus), mx + contentW - 110, L.y + 11, {
          size: 7.5,
          color: statusColor(req.complianceStatus),
          width: 95,
          align: 'right',
        });
        const gapText = (
          req.identifiedGap ||
          req.missingElements?.join('; ') ||
          'Coverage gap'
        ).slice(0, 100);
        const actionText = (
          req.recommendedActions?.[0] ||
          'Review with product and engineering owners'
        ).slice(0, 100);
        L.text(`Gap: ${gapText}`, mx + 40, L.y + 24, {
          size: 8,
          color: C.mute,
          width: contentW - 56,
        });
        L.text(`Action: ${actionText}`, mx + 40, L.y + 36, {
          size: 8,
          width: contentW - 56,
        });
        L.y += 56;
      });
    }

    // ── Checklist pages ─────────────────────────────────────────
    L.newPage();
    L.label('Requirement checklist', mx, L.y);
    L.y += 12;
    L.text('Lowest coverage first — plain language for stakeholders', mx, L.y, {
      size: 9,
      color: C.mute,
    });
    L.y += 16;

    for (const req of requirements) {
      L.ensure(52);
      const color = statusColor(req.complianceStatus);
      roundedRect(doc, mx, L.y, contentW, 48, 7, C.panel, C.line);
      doc.rect(mx, L.y, 3, 48).fillColor(color).fill();
      L.text(req.requirementKey || '', mx + 12, L.y + 7, { size: 7.5, color: C.mute });
      L.text(statusLabel(req.complianceStatus), mx + 88, L.y + 7, {
        size: 7.5,
        color,
      });
      if (req.mandatory) {
        L.text('MANDATORY', mx + 210, L.y + 7, { size: 7, bold: true, color: C.ink });
      }
      L.text(
        req.complianceStatus === 'GREY' ? '—' : `${req.compliancePercentage ?? 0}%`,
        mx + contentW - 62,
        L.y + 14,
        { size: 13, bold: true, width: 50, align: 'right' }
      );
      L.text(cleanTitle(req.title), mx + 12, L.y + 20, {
        size: 9,
        bold: true,
        width: contentW - 90,
        height: 11,
        ellipsis: true,
      });
      L.text(
        (cleanAnalysis(req.aiAnalysis) || 'No analysis available.').slice(0, 130),
        mx + 12,
        L.y + 33,
        { size: 7.5, color: C.mute, width: contentW - 90, height: 10, ellipsis: true }
      );
      L.y += 52;
    }

    // Final assessment
    L.ensure(96);
    L.y += 8;
    roundedRect(doc, mx, L.y, contentW, 88, 10, C.panel, C.line);
    doc.rect(mx, L.y, 4, 88).fillColor(C.signal).fill();
    L.label('Final assessment', mx + 16, L.y + 14, C.signal);
    L.text(
      summary.finalAssessment ||
        'Final readiness conclusion will appear after analysis.',
      mx + 16,
      L.y + 34,
      { size: 10, width: contentW - 32, height: 42, lineBreak: true }
    );

    // Footers
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor(C.mute)
        .text('RFP Intelligence · Product 9.0  ·  Confidential', mx, pageH - 24, {
          width: contentW / 2,
          lineBreak: false,
        })
        .text(`Page ${i - range.start + 1} of ${range.count}`, mx, pageH - 24, {
          width: contentW,
          align: 'right',
          lineBreak: false,
        });
    }

    doc.end();
  });
}

export async function buildCsvReport(user: AuthUser, rfpId: string) {
  await getRfp(user, rfpId);
  const requirements = await listRequirements(user, rfpId, {});
  const header = [
    'requirement_key',
    'title',
    'category',
    'mandatory',
    'importance',
    'status',
    'compliance_percentage',
    'analysis',
  ];
  const rows = requirements.map((r) =>
    [
      r.requirementKey,
      JSON.stringify(r.title),
      r.category,
      r.mandatory,
      r.importance,
      statusLabel(r.complianceStatus),
      r.compliancePercentage,
      JSON.stringify(cleanAnalysis(r.aiAnalysis)),
    ].join(',')
  );
  return [header.join(','), ...rows].join('\n');
}
