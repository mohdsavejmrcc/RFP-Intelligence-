import { env } from '../config/env';
import { ApiError } from '../utils/ApiError';

export interface ProcessDocumentRequest {
  document_id: string;
  document_name: string;
  document_version: number;
  workspace_id: string;
  category: string;
  uploaded_by: string;
  file_path: string;
  file_type: string;
  chunk_size: number;
  chunk_overlap: number;
  ollama_base_url: string;
  embedding_model: string;
  qdrant_url: string;
  qdrant_collection: string;
}

export interface ProcessDocumentResult {
  page_count: number;
  chunk_count: number;
  vector_count: number;
  chunks: Array<{
    chunk_id: string;
    page_number?: number;
    section_title?: string;
    text: string;
    token_estimate: number;
    vector_point_id: string;
  }>;
}

async function request<T>(
  path: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    init?.timeoutMs ?? 300000
  );

  try {
    const res = await fetch(`${env.aiServiceUrl}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers || {}),
      },
    });

    const body = (await res.json().catch(() => ({}))) as {
      detail?: string | Array<{ msg?: string }>;
      message?: string;
    } & T;

    if (!res.ok) {
      const detail =
        typeof body.detail === 'string'
          ? body.detail
          : Array.isArray(body.detail)
            ? body.detail.map((d) => d.msg).join('; ')
            : body.message || `AI service error (${res.status})`;
      throw ApiError.internal(detail);
    }

    return body as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if ((err as Error).name === 'AbortError') {
      throw ApiError.internal('AI service request timed out');
    }
    throw ApiError.internal(
      `AI service unavailable: ${(err as Error).message}`
    );
  } finally {
    clearTimeout(timeout);
  }
}

export async function aiHealth() {
  try {
    return await request<{
      status: string;
      ollama?: string;
      qdrant?: string;
      embedding_model?: string;
    }>('/health', { timeoutMs: 5000 });
  } catch {
    return { status: 'unavailable' as const };
  }
}

export async function processDocument(payload: ProcessDocumentRequest) {
  return request<ProcessDocumentResult>('/v1/process', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 600000,
  });
}

export async function deleteDocumentVectors(payload: {
  document_id: string;
  qdrant_url: string;
  qdrant_collection: string;
}) {
  return request<{ deleted: number }>('/v1/vectors/delete', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 60000,
  });
}

export async function qdrantStats(payload: {
  qdrant_url: string;
  qdrant_collection: string;
}) {
  return request<{
    collection: string;
    points_count: number;
    status: string;
  }>('/v1/vectors/stats', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 10000,
  });
}
