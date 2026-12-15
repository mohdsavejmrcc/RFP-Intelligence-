import type { RequirementItem } from '../services/rfp.service';

export const GAP_REVIEW_HELP =
  'Download pointers that are not fully matched, align Title and Description with Product 9.0 wording in Excel, then upload and rematch. This does not change the product catalog.';

/** Shown while gap rematch runs — sets expectations on duration. */
export const GAP_REMATCH_DURATION_HINT =
  'Rematch edited: usually seconds to under a minute (only rows changed in your gap workbook). Rematch all non-green: may take several minutes (~150–230 pointers × full Product 9.0 catalog).';

export const GAP_REMATCH_STAGES = [
  { stage: 'gap_rematch', label: 'Start rematch' },
  { stage: 'temporary_embeddings', label: 'Embed pointers' },
  { stage: 'cross_matrix_matching', label: 'Score vs Product 9.0' },
  { stage: 'semantic_matching', label: 'Score vs Product 9.0' },
  { stage: 'saving_results', label: 'Save results' },
  { stage: 'refreshing_totals', label: 'Update scores' },
  { stage: 'summarizing', label: 'Refresh summary' },
] as const;

export const COMPLIANCE_LABEL: Record<string, string> = {
  GREEN: 'Fully Matched',
  ORANGE: 'Partially Matched',
  RED: 'Not Matched',
  GREY: 'Needs Clarification',
};

const SECTION_KEYS = ['Verdict', 'Match', 'Why', 'Gap', 'Next step'] as const;
export type AnalysisSectionKey = (typeof SECTION_KEYS)[number];

export type AnalysisSections = Partial<Record<AnalysisSectionKey, string>>;

/** Short clean title for stakeholders (strip noisy FR prefixes when redundant). */
export function cleanRequirementTitle(title?: string | null): string {
  const raw = String(title || '').replace(/\s+/g, ' ').trim();
  if (!raw) return 'Untitled requirement';
  const cleaned = raw
    .replace(/^[|\-–—•\s]+/, '')
    .replace(/^FR-[A-Z]{2,6}-\d{2,4}\s*[:\-–—]?\s*/i, '')
    .trim();
  return (cleaned || raw).slice(0, 180);
}

export function cleanCapabilityName(name?: string | null): string {
  const raw = String(name || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  const afterFr = raw.replace(/^FR-[A-Z]{2,6}-\d{2,4}\s*[:\-–—]?\s*/i, '').trim();
  return (afterFr || raw).slice(0, 140);
}

/** Parse labeled matcher copy into sections; null when format is legacy prose. */
export function parseAnalysisSections(text?: string | null): AnalysisSections | null {
  const raw = String(text || '')
    .replace(/\b(GREEN|ORANGE|RED|GREY)\b/g, '')
    .trim();
  if (!raw) return null;

  const found: AnalysisSections = {};
  const pattern = /^(Verdict|Match|Why|Gap|Next step)\s*:\s*(.+)$/gim;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(raw)) !== null) {
    const label = match[1].toLowerCase();
    const normalized = SECTION_KEYS.find((k) => k.toLowerCase() === label);
    if (!normalized) continue;
    const value = match[2].replace(/\s+/g, ' ').trim();
    if (value) found[normalized] = value;
  }

  if (!found.Verdict) return null;
  return found;
}

function fallbackSections(req: RequirementItem): AnalysisSections {
  const matched = cleanCapabilityName(req.matchedCapabilityName);
  switch (req.complianceStatus) {
    case 'GREEN':
      return {
        Verdict: 'Fully Matched',
        ...(matched ? { Match: matched } : {}),
        Why: matched
          ? `Product 9.0 can meet this through “${matched}”.`
          : 'Covered in the current Product 9.0 context.',
        'Next step': 'Include as supported in the response',
      };
    case 'ORANGE':
      return {
        Verdict: 'Partially Matched',
        ...(matched ? { Match: matched } : {}),
        Why: 'Some of this need is available today.',
        Gap: stakeholderGap(req),
        'Next step': 'Show what is ready, and call out the remaining gap',
      };
    case 'RED':
      return {
        Verdict: 'Not Matched',
        ...(matched ? { Match: matched } : {}),
        Why: matched
          ? `Related to “${matched}”, but not available to promise yet.`
          : 'No matching Product 9.0 capability was found.',
        Gap: stakeholderGap(req),
        'Next step': 'Build it, find an equivalent, or discuss scope with the buyer',
      };
    case 'GREY':
      return {
        Verdict: 'Needs clarification',
        ...(matched ? { Match: matched } : {}),
        Why: 'Product detail is not clear enough to confirm.',
        Gap: 'Do not promise this until clarified.',
        'Next step': 'Clarify product detail, then re-assess',
      };
    default:
      return { Verdict: 'Assessment pending' };
  }
}

/** Structured sections for client UI — prefers new labeled matcher copy. */
export function stakeholderSections(req: RequirementItem): AnalysisSections {
  const parsed = parseAnalysisSections(req.aiAnalysis);
  if (parsed) return parsed;
  return fallbackSections(req);
}

/** Stakeholder-facing analysis string (legacy consumers / PDF text). */
export function stakeholderAnalysis(req: RequirementItem): string {
  const sections = stakeholderSections(req);
  return SECTION_KEYS.filter((k) => sections[k])
    .map((k) => `${k}: ${sections[k]}`)
    .join('\n');
}

export function stakeholderAction(req: RequirementItem): string | null {
  const sections = stakeholderSections(req);
  if (sections['Next step']) return sections['Next step']!;
  if (req.complianceStatus === 'GREEN') {
    return req.recommendedActions?.[0] || 'Include as supported in the response';
  }
  if (req.recommendedActions?.[0]) return req.recommendedActions[0];
  switch (req.complianceStatus) {
    case 'ORANGE':
      return 'Show what is ready, and call out the remaining gap';
    case 'RED':
      return 'Build it, find an equivalent, or discuss scope with the buyer';
    case 'GREY':
      return 'Clarify product detail, then re-assess';
    default:
      return null;
  }
}

export function stakeholderGap(req: RequirementItem): string {
  if (req.complianceStatus === 'GREEN') return 'None';
  if (req.identifiedGap && !/partial coverage/i.test(req.identifiedGap)) {
    return req.identifiedGap;
  }
  if (req.missingElements?.length) {
    const joined = req.missingElements.filter((x) => !/partial coverage/i.test(x)).join('; ');
    if (joined) return joined;
  }
  switch (req.complianceStatus) {
    case 'ORANGE':
      return 'Full coverage not yet confirmed';
    case 'RED':
      return cleanRequirementTitle(req.title);
    case 'GREY':
      return 'Insufficient product detail';
    default:
      return 'Review required';
  }
}
