import { api, getAccessToken } from './api';

export interface RfpItem {
  id: string;
  title: string;
  originalName: string;
  status: string;
  issuingOrganization?: string;
  requirementCount: number;
  fullyCompliant: number;
  partiallyCompliant: number;
  notCompliant: number;
  needsClarification?: number;
  assessmentCoverage?: number | null;
  pointerLinkCoverage?: number | null;
  overallCompliance: number | null;
  weightedCompliance: number | null;
  productContextVersionId?: string;
  executiveSummary?: string;
  finalAssessment?: string;
  scopeSummary?: string;
  processingError?: string;
  pointersAdded?: number;
  pointersEdited?: number;
  pointersReviewedAt?: string;
  createdAt: string;
  analysedAt?: string;
}

export interface RfpPointerItem {
  id: string;
  workspaceId: string;
  rfpId: string;
  pointerKey: string;
  title: string;
  description: string;
  originalClause: string;
  category: string;
  mandatory: boolean;
  importance: string;
  pageNumber?: number | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface RequirementItem {
  id: string;
  requirementKey: string;
  title: string;
  description: string;
  originalClause: string;
  interpretation?: string;
  pageNumber?: number;
  category: string;
  mandatory: boolean;
  importance: string;
  complianceStatus: 'GREEN' | 'ORANGE' | 'RED' | 'GREY';
  compliancePercentage: number;
  aiAnalysis: string;
  missingElements: string[];
  recommendedActions: string[];
  matchedCapabilityKey?: string;
  matchedCapabilityName?: string;
  matchStrength?: string;
  recommendationType?: string;
  relatedModule?: string;
  identifiedGap?: string;
  evidence?: Array<{
    documentId: string;
    documentName: string;
    pageNumber?: number;
    sectionTitle?: string;
    excerpt: string;
    checklistStatus: 'GREEN' | 'ORANGE' | 'RED' | 'GREY';
    note?: string;
  }>;
  overridden?: boolean;
}

export async function listRfps(params?: {
  search?: string;
  page?: number;
  limit?: number;
}) {
  const { data } = await api.get('/rfps', {
    params: {
      search: params?.search,
      page: params?.page ?? 1,
      limit: params?.limit ?? 10,
    },
  });
  return data as {
    data: RfpItem[];
    meta: { page: number; limit: number; total: number; totalPages: number };
  };
}

export async function uploadRfp(file: File) {
  const form = new FormData();
  form.append('file', file);
  // Let the browser set multipart boundary — do not force Content-Type.
  const { data } = await api.post('/rfps/upload', form, {
    headers: { 'Content-Type': undefined },
    timeout: 120_000,
  });
  return data.data.rfp as RfpItem;
}

export async function getRfp(id: string) {
  const { data } = await api.get(`/rfps/${id}`);
  return data.data.rfp as RfpItem;
}

export async function analyzeRfp(id: string) {
  await api.post(`/rfps/${id}/analyze`);
}

export async function listRfpPointers(id: string) {
  const { data } = await api.get(`/rfps/${id}/pointers`);
  return data.data.pointers as RfpPointerItem[];
}

export async function createRfpPointer(
  id: string,
  payload: {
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
  const { data } = await api.post(`/rfps/${id}/pointers`, payload);
  return data.data.pointer as RfpPointerItem;
}

export async function updateRfpPointer(
  id: string,
  pointerId: string,
  payload: Partial<{
    title: string;
    description: string;
    originalClause: string;
    category: string;
    mandatory: boolean;
    importance: string;
    pageNumber: number | null;
    pointerKey: string;
  }>
) {
  const { data } = await api.patch(`/rfps/${id}/pointers/${pointerId}`, payload);
  return data.data.pointer as RfpPointerItem;
}

export async function deleteRfpPointer(id: string, pointerId: string) {
  await api.delete(`/rfps/${id}/pointers/${pointerId}`);
}

export async function reprocessRfpPointers(id: string) {
  await api.post(`/rfps/${id}/reprocess`);
}

export async function confirmRfpMatch(id: string) {
  await api.post(`/rfps/${id}/confirm-match`);
}

export async function getRfpSummary(id: string) {
  const { data } = await api.get(`/rfps/${id}/summary`);
  return data.data as {
    rfp: RfpItem;
    distribution: {
      green: number;
      orange: number;
      red: number;
      grey?: number;
    };
    overallCompliance: number | null;
    assessmentCoverage?: number | null;
    pointerLinkCoverage?: number | null;
    weightedCompliance: number | null;
    executiveSummary?: string;
    finalAssessment?: string;
    categoryStats?: Array<{
      category: string;
      total: number;
      averageCompliance: number;
    }>;
    highRisk?: RequirementItem[];
    missingCapabilities?: RequirementItem[];
    gapPendingRematchCount?: number;
  };
}

export async function getRequirements(
  id: string,
  params?: Record<string, string>
) {
  const { data } = await api.get(`/rfps/${id}/requirements`, { params });
  return data.data.requirements as RequirementItem[];
}

export async function getRequirement(id: string) {
  const { data } = await api.get(`/requirements/${id}`);
  return data.data.requirement as RequirementItem;
}

export async function overrideAssessment(
  id: string,
  payload: {
    complianceStatus: 'GREEN' | 'ORANGE' | 'RED' | 'GREY';
    compliancePercentage: number;
    reason: string;
  }
) {
  const { data } = await api.patch(`/requirements/${id}/assessment`, payload);
  return data.data.requirement as RequirementItem;
}

export async function getGaps(rfpId?: string) {
  const { data } = await api.get('/rfps/gaps', { params: { rfpId } });
  return data.data;
}

export async function downloadGapReview(rfpId: string) {
  const token = getAccessToken();
  const res = await api.get(`/rfps/${rfpId}/gap-review`, {
    responseType: 'blob',
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  const url = window.URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = `rfp-${rfpId}-gap-review.xlsx`;
  a.click();
  window.URL.revokeObjectURL(url);
}

export async function importGapReview(rfpId: string, file: File, rematch = false) {
  const form = new FormData();
  form.append('file', file);
  const { data } = await api.post(`/rfps/${rfpId}/gap-review/import`, form, {
    params: rematch ? { rematch: 'true' } : undefined,
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return data.data as {
    updated: number;
    skipped: number;
    errors: string[];
    rematched?: boolean;
  };
}

export async function rematchGaps(
  rfpId: string,
  scope: 'edited' | 'all_non_green' = 'edited'
) {
  const { data } = await api.post(`/rfps/${rfpId}/rematch-gaps`, { scope });
  return data.data as { rfpId: string };
}

export async function downloadReport(rfpId: string, format: 'pdf' | 'xlsx' | 'csv') {
  const token = getAccessToken();
  const res = await api.get(`/rfps/${rfpId}/compliance-report`, {
    params: { format },
    responseType: 'blob',
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
  const url = window.URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = `rfp-${rfpId}-compliance.${format === 'xlsx' ? 'xlsx' : format}`;
  a.click();
  window.URL.revokeObjectURL(url);
}
