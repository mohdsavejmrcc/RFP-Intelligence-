import { getPostgresPool } from '../db/postgres';
import { env } from '../config/env';
import { requirementEmbedText } from './canonical-embed-text';
import { embedTextsBatch, embedTextWithTask } from './ollama-embed';

function toVectorLiteral(values: number[]): string {
  return `[${values.map((v) => Number(v) || 0).join(',')}]`;
}

function parsePgVector(raw: unknown): number[] | null {
  if (Array.isArray(raw)) {
    return raw.length ? (raw as number[]) : null;
  }
  const s = String(raw ?? '').trim();
  if (!s) return null;
  try {
    if (s.startsWith('[')) {
      const parsed = JSON.parse(s) as unknown;
      return Array.isArray(parsed) && parsed.length ? (parsed as number[]) : null;
    }
    return s
      .replace(/^\[|\]$/g, '')
      .split(',')
      .map((x) => Number(x.trim()))
      .filter((n) => Number.isFinite(n));
  } catch {
    return null;
  }
}

export type RequirementEmbedInput = {
  workspaceId: string;
  rfpId: string;
  requirementId: string;
  requirementKey: string;
  title?: string;
  description?: string;
  originalClause?: string;
  normalizedText?: string;
  interpretation?: string;
  category?: string;
  retentionDays?: number;
};

function requirementText(input: RequirementEmbedInput): string {
  return requirementEmbedText({
    title: input.title,
    description: input.description,
    originalClause: input.originalClause,
    normalizedText: input.normalizedText,
    interpretation: input.interpretation,
    category: input.category,
  });
}

export async function invalidateRequirementEmbedding(requirementId: string) {
  await getPostgresPool().query(
    `DELETE FROM rfp_requirement_embeddings WHERE requirement_id = $1`,
    [requirementId]
  );
}

/** Temporary, tenant-scoped RFP requirement vectors — never merged into product knowledge. */
export async function upsertTemporaryRequirementEmbedding(
  input: RequirementEmbedInput & { text?: string }
): Promise<{ ok: boolean; embedding: number[] | null }> {
  const embedding = await embedTextWithTask(
    input.text?.trim() || requirementText(input),
    'query'
  );
  if (!embedding) return { ok: false, embedding: null };
  const days = input.retentionDays ?? 14;
  await getPostgresPool().query(
    `INSERT INTO rfp_requirement_embeddings (
       workspace_id, rfp_id, requirement_key, requirement_id, embedding, expires_at
     ) VALUES ($1,$2,$3,$4,$5::vector, NOW() + ($6 || ' days')::interval)
     ON CONFLICT (rfp_id, requirement_id) DO UPDATE SET
       requirement_key = EXCLUDED.requirement_key,
       embedding = EXCLUDED.embedding,
       expires_at = EXCLUDED.expires_at`,
    [
      input.workspaceId,
      input.rfpId,
      input.requirementKey,
      input.requirementId,
      toVectorLiteral(embedding),
      String(days),
    ]
  );
  return { ok: true, embedding };
}

async function loadCachedEmbeddingsForRfp(
  rfpId: string,
  requirementIds: string[]
): Promise<Map<string, number[]>> {
  const map = new Map<string, number[]>();
  if (!requirementIds.length) return map;
  const res = await getPostgresPool().query(
    `SELECT requirement_id, embedding::text AS embedding
     FROM rfp_requirement_embeddings
     WHERE rfp_id = $1 AND requirement_id = ANY($2::text[])
       AND expires_at > NOW()`,
    [rfpId, requirementIds]
  );
  for (const row of res.rows as { requirement_id: string; embedding: string }[]) {
    const vec = parsePgVector(row.embedding);
    if (vec?.length) map.set(row.requirement_id, vec);
  }
  return map;
}

export type EmbedSessionMetrics = { newlyEmbedded: number; reused: number };

/** Embed only missing/stale vectors; reuse Postgres cache for unchanged pointers (gap rematch). */
export async function embedRequirementsSession(
  inputs: RequirementEmbedInput[],
  metrics?: EmbedSessionMetrics
): Promise<(number[] | null)[]> {
  if (!inputs.length) return [];

  const rfpId = inputs[0].rfpId;
  const ids = inputs.map((i) => i.requirementId);
  const cached = await loadCachedEmbeddingsForRfp(rfpId, ids);

  const results: (number[] | null)[] = new Array(inputs.length).fill(null);
  const needEmbed: number[] = [];

  for (let i = 0; i < inputs.length; i += 1) {
    const hit = cached.get(inputs[i].requirementId);
    if (hit?.length) {
      results[i] = hit;
    } else {
      needEmbed.push(i);
    }
  }

  if (metrics) {
    metrics.reused = inputs.length - needEmbed.length;
    metrics.newlyEmbedded = needEmbed.length;
  }

  if (needEmbed.length) {
    const texts = needEmbed.map((i) => requirementText(inputs[i]));
    const vectors = await embedTextsBatch(texts, 'query', env.embedConcurrency);
    const days = inputs[0]?.retentionDays ?? 14;
    await Promise.all(
      needEmbed.map(async (inputIdx, batchIdx) => {
        const embedding = vectors[batchIdx];
        const input = inputs[inputIdx];
        results[inputIdx] = embedding;
        if (!embedding) return;
        await getPostgresPool().query(
          `INSERT INTO rfp_requirement_embeddings (
             workspace_id, rfp_id, requirement_key, requirement_id, embedding, expires_at
           ) VALUES ($1,$2,$3,$4,$5::vector, NOW() + ($6 || ' days')::interval)
           ON CONFLICT (rfp_id, requirement_id) DO UPDATE SET
             requirement_key = EXCLUDED.requirement_key,
             embedding = EXCLUDED.embedding,
             expires_at = EXCLUDED.expires_at`,
          [
            input.workspaceId,
            input.rfpId,
            input.requirementKey,
            input.requirementId,
            toVectorLiteral(embedding),
            String(days),
          ]
        );
      })
    );
  }

  return results;
}

export async function deleteTemporaryRfpEmbeddings(rfpId: string) {
  await getPostgresPool().query(`DELETE FROM rfp_requirement_embeddings WHERE rfp_id = $1`, [
    rfpId,
  ]);
}

export async function purgeExpiredRfpEmbeddings() {
  await getPostgresPool().query(`DELETE FROM rfp_requirement_embeddings WHERE expires_at < NOW()`);
}