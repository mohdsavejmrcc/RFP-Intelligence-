import { Pool } from 'pg';
import { env } from '../config/env';

let pool: Pool | null = null;

export function getPostgresPool(): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: env.databaseUrl,
      max: 10,
    });
  }
  return pool;
}

export async function initPostgres() {
  const client = await getPostgresPool().connect();
  try {
    await client.query('CREATE EXTENSION IF NOT EXISTS vector');
    await client.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');

    // Pointers no longer live in Postgres — Product 9.0 vectors only
    await client.query('DROP TABLE IF EXISTS rfp_pointers');

    await client.query(`
      CREATE TABLE IF NOT EXISTS product_capability_embeddings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id TEXT NOT NULL,
        context_version_id TEXT NOT NULL,
        capability_id TEXT NOT NULL,
        capability_key TEXT NOT NULL,
        module_name TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'AVAILABLE',
        embedding vector(${env.embeddingDims}),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (context_version_id, capability_id)
      )
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS product_cap_emb_version_idx
      ON product_capability_embeddings (context_version_id)
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS product_cap_emb_workspace_idx
      ON product_capability_embeddings (workspace_id, context_version_id)
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS rfp_requirement_embeddings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id TEXT NOT NULL,
        rfp_id TEXT NOT NULL,
        requirement_key TEXT NOT NULL,
        requirement_id TEXT NOT NULL,
        embedding vector(${env.embeddingDims}),
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (rfp_id, requirement_id)
      )
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS rfp_req_emb_rfp_idx
      ON rfp_requirement_embeddings (rfp_id, workspace_id)
    `);
    await client.query(`
      DELETE FROM rfp_requirement_embeddings WHERE expires_at < NOW()
    `);

    console.log('[boot] Postgres + pgvector ready (product_capability_embeddings, rfp_requirement_embeddings)');
  } finally {
    client.release();
  }
}

export async function closePostgres() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
