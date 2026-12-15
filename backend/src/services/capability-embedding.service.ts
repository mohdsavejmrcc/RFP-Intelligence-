import { env } from '../config/env';
import { getPostgresPool } from '../db/postgres';
import { capabilityEmbedText } from './canonical-embed-text';
import { embedTextWithTask } from './ollama-embed';

export interface CapabilityEmbedInput {
  workspaceId: string;
  contextVersionId: string;
  capabilityId: string;
  capabilityKey: string;
  moduleName?: string;
  name: string;
  description?: string;
  functionalSpecs?: string;
  technicalSpecs?: string;
  status?: string;
}

function toVectorLiteral(values: number[]): string {
  return `[${values.map((v) => Number(v) || 0).join(',')}]`;
}

function embedSource(input: CapabilityEmbedInput): string {
  return capabilityEmbedText({
    name: input.name,
    description: input.description,
    functionalSpecs: input.functionalSpecs,
    technicalSpecs: input.technicalSpecs,
    moduleName: input.moduleName,
    status: input.status,
  });
}

export async function upsertCapabilityEmbedding(input: CapabilityEmbedInput) {
  const embedding = await embedTextWithTask(embedSource(input), 'document');
  if (!embedding) {
    console.warn('[cap-embed] skip upsert — no embedding', input.capabilityKey);
    return;
  }
  await getPostgresPool().query(
    `INSERT INTO product_capability_embeddings (
       workspace_id, context_version_id, capability_id, capability_key,
       module_name, name, description, status, embedding
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::vector)
     ON CONFLICT (context_version_id, capability_id) DO UPDATE SET
       capability_key = EXCLUDED.capability_key,
       module_name = EXCLUDED.module_name,
       name = EXCLUDED.name,
       description = EXCLUDED.description,
       status = EXCLUDED.status,
       embedding = EXCLUDED.embedding,
       updated_at = NOW()`,
    [
      input.workspaceId,
      input.contextVersionId,
      input.capabilityId,
      input.capabilityKey,
      input.moduleName || '',
      input.name,
      input.description || '',
      input.status || 'AVAILABLE',
      toVectorLiteral(embedding),
    ]
  );
}

export async function deleteCapabilityEmbedding(
  contextVersionId: string,
  capabilityId: string
) {
  await getPostgresPool().query(
    `DELETE FROM product_capability_embeddings
     WHERE context_version_id = $1 AND capability_id = $2`,
    [contextVersionId, capabilityId]
  );
}

export async function deleteEmbeddingsForVersion(contextVersionId: string) {
  await getPostgresPool().query(
    `DELETE FROM product_capability_embeddings WHERE context_version_id = $1`,
    [contextVersionId]
  );
}

/** Reuse vectors from a source version for copied capabilities (ids differ per version). */
export async function copyEmbeddings(
  sourceVersionId: string,
  targetVersionId: string,
  idMap: Array<{ sourceId: string; targetId: string }>
): Promise<number> {
  if (!idMap.length) return 0;
  const { rowCount } = await getPostgresPool().query(
    `INSERT INTO product_capability_embeddings (
       workspace_id, context_version_id, capability_id, capability_key,
       module_name, name, description, status, embedding
     )
     SELECT e.workspace_id, $2, m.target_id, e.capability_key,
            e.module_name, e.name, e.description, e.status, e.embedding
     FROM product_capability_embeddings e
     JOIN unnest($3::text[], $4::text[]) AS m(source_id, target_id)
       ON e.capability_id = m.source_id
     WHERE e.context_version_id = $1
     ON CONFLICT (context_version_id, capability_id) DO NOTHING`,
    [
      sourceVersionId,
      targetVersionId,
      idMap.map((m) => m.sourceId),
      idMap.map((m) => m.targetId),
    ]
  );
  return rowCount || 0;
}

/** Drop vectors for capabilities that are no longer active in a version. */
export async function pruneEmbeddings(
  contextVersionId: string,
  activeCapabilityIds: string[]
) {
  await getPostgresPool().query(
    `DELETE FROM product_capability_embeddings
     WHERE context_version_id = $1 AND NOT (capability_id = ANY($2::text[]))`,
    [contextVersionId, activeCapabilityIds]
  );
}

export async function syncVersionEmbeddings(
  inputs: CapabilityEmbedInput[]
): Promise<number> {
  const concurrency = 8;
  let ok = 0;
  let cursor = 0;

  async function worker() {
    while (cursor < inputs.length) {
      const idx = cursor;
      cursor += 1;
      const input = inputs[idx];
      try {
        await upsertCapabilityEmbedding(input);
        ok += 1;
      } catch (err) {
        console.warn('[cap-embed] sync failed', input.capabilityKey, err);
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, Math.max(1, inputs.length)) },
    () => worker()
  );
  await Promise.all(workers);
  return ok;
}

export interface SimilarCapability {
  capabilityId: string;
  capabilityKey: string;
  moduleName: string;
  name: string;
  description: string;
  status: string;
  score: number;
}

/** Cosine distance via pgvector <=> ; convert to similarity 1 - distance. */
export async function searchSimilarCapabilities(params: {
  contextVersionId: string;
  queryText: string;
  topK?: number;
}): Promise<SimilarCapability[]> {
  const embedding = await embedTextWithTask(params.queryText, 'query');
  if (!embedding) return [];
  const topK = params.topK ?? 40;
  const { rows } = await getPostgresPool().query<{
    capability_id: string;
    capability_key: string;
    module_name: string;
    name: string;
    description: string;
    status: string;
    distance: number;
  }>(
    `SELECT capability_id, capability_key, module_name, name, description, status,
            (embedding <=> $1::vector) AS distance
     FROM product_capability_embeddings
     WHERE context_version_id = $2 AND embedding IS NOT NULL
     ORDER BY embedding <=> $1::vector
     LIMIT $3`,
    [toVectorLiteral(embedding), params.contextVersionId, topK]
  );
  return rows.map((r) => ({
    capabilityId: r.capability_id,
    capabilityKey: r.capability_key,
    moduleName: r.module_name,
    name: r.name,
    description: r.description,
    status: r.status,
    score: Math.max(0, 1 - Number(r.distance || 1)),
  }));
}

export async function countEmbeddingsForVersion(
  contextVersionId: string
): Promise<number> {
  const { rows } = await getPostgresPool().query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM product_capability_embeddings
     WHERE context_version_id = $1 AND embedding IS NOT NULL`,
    [contextVersionId]
  );
  return Number(rows[0]?.count || 0);
}

function parseVector(raw: unknown): number[] | null {
  if (Array.isArray(raw)) {
    return raw.map((v) => Number(v) || 0);
  }
  if (typeof raw === 'string') {
    const s = raw.trim().replace(/^\[|\]$/g, '');
    if (!s) return null;
    return s.split(',').map((v) => Number(v.trim()) || 0);
  }
  return null;
}

export interface LoadedCapabilityVector {
  capabilityId: string;
  capabilityKey: string;
  embedding: number[];
}

/** All capability vectors for a published version (full-cross match session). */
export async function loadCapabilityVectors(
  contextVersionId: string
): Promise<LoadedCapabilityVector[]> {
  const { rows } = await getPostgresPool().query<{
    capability_id: string;
    capability_key: string;
    embedding: unknown;
  }>(
    `SELECT capability_id, capability_key, embedding::text AS embedding
     FROM product_capability_embeddings
     WHERE context_version_id = $1 AND embedding IS NOT NULL`,
    [contextVersionId]
  );
  const out: LoadedCapabilityVector[] = [];
  for (const r of rows) {
    const embedding = parseVector(r.embedding);
    if (!embedding?.length) continue;
    out.push({
      capabilityId: r.capability_id,
      capabilityKey: r.capability_key,
      embedding,
    });
  }
  return out;
}
