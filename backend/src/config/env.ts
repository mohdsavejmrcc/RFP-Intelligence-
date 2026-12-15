import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProd: process.env.NODE_ENV === 'production',
  port: Number(process.env.PORT ?? 4000),
  appName: process.env.APP_NAME ?? 'RFP Intelligence Platform',
  appUrl: process.env.APP_URL ?? 'http://localhost:5173',
  apiUrl: process.env.API_URL ?? 'http://localhost:4000',
  apiPrefix: process.env.API_PREFIX ?? '/api/v1',
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173,http://localhost:5174',
  mongodbUri: required('MONGODB_URI', 'mongodb://localhost:27017/rfp_intelligence'),
  databaseUrl:
    process.env.DATABASE_URL ??
    'postgres://rfp:rfp@127.0.0.1:5432/rfp_pointers',
  /** pgvector dims for Product 9.0 capability embeddings (nomic-embed-text = 768) */
  embeddingDims: Number(
    process.env.EMBEDDING_DIMS ??
      process.env.POINTER_EMBEDDING_DIMS ??
      768
  ),
  jwtAccessSecret: required(
    'JWT_ACCESS_SECRET',
    'dev-access-secret-change-me-32chars!!'
  ),
  jwtRefreshSecret: required(
    'JWT_REFRESH_SECRET',
    'dev-refresh-secret-change-me-32chars!'
  ),
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN ?? '7d',
  seedSuperAdminEmail: process.env.SEED_SUPER_ADMIN_EMAIL ?? 'admin@rfp.local',
  seedSuperAdminPassword: process.env.SEED_SUPER_ADMIN_PASSWORD ?? 'ChangeMe@12345',
  seedSuperAdminName: process.env.SEED_SUPER_ADMIN_NAME ?? 'Super Admin',
  storageRoot: process.env.STORAGE_ROOT ?? path.resolve(process.cwd(), '../storage'),
  maxFileSizeMb: Number(process.env.MAX_FILE_SIZE_MB ?? 50),
  rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS ?? 900000),
  rateLimitMax: Number(process.env.RATE_LIMIT_MAX ?? 200),
  qdrantUrl: process.env.QDRANT_URL ?? 'http://127.0.0.1:6333',
  qdrantCollection: process.env.QDRANT_COLLECTION ?? 'document_chunks',
  ollamaBaseUrl: process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434',
  llmProvider: process.env.LLM_PROVIDER ?? 'ollama',
  llmModel: process.env.LLM_MODEL ?? 'qwen2.5:7b',
  embeddingModel: process.env.EMBEDDING_MODEL ?? 'nomic-embed-text',
  rerankerModel: process.env.RERANKER_MODEL ?? '',
  llmTemperature: Number(process.env.LLM_TEMPERATURE ?? 0.1),
  llmMaxTokens: Number(process.env.LLM_MAX_TOKENS ?? 2048),
  llmContextWindow: Number(process.env.LLM_CONTEXT_WINDOW ?? 8192),
  chunkSize: Number(process.env.CHUNK_SIZE ?? 800),
  chunkOverlap: Number(process.env.CHUNK_OVERLAP ?? 120),
  retrievalTopK: Number(process.env.RETRIEVAL_TOP_K ?? 8),
  similarityThreshold: Number(process.env.SIMILARITY_THRESHOLD ?? 0.55),
  aiServiceUrl: process.env.AI_SERVICE_URL ?? 'http://127.0.0.1:8001',
  /** quality (full RFP coverage + polish) | balanced | fast */
  extractMode: (['quality', 'balanced', 'fast'].includes(
    (process.env.EXTRACT_MODE ?? '').toLowerCase()
  )
    ? (process.env.EXTRACT_MODE as string).toLowerCase()
    : 'quality') as 'quality' | 'balanced' | 'fast',
  /** fast (no LLM) | balanced (LLM judge for ambiguous matches) | expert (judge every plausible match) */
  matchMode: (['fast', 'balanced', 'expert'].includes((process.env.MATCH_MODE ?? '').toLowerCase())
    ? (process.env.MATCH_MODE as string).toLowerCase()
    : 'fast') as 'fast' | 'balanced' | 'expert',
  /** Full N×M semantic cross when product catalog size is at most this (default 200). */
  matchFullCrossMax: Number(process.env.MATCH_FULL_CROSS_MAX ?? 200),
  /** Lexical/hybrid rerank only on top semantic candidates per requirement. */
  matchLexicalTopK: Number(process.env.MATCH_LEXICAL_TOP_K ?? 10),
  /** Parallel Ollama embed calls when (re)building RFP requirement vectors. */
  embedConcurrency: Number(process.env.EMBED_CONCURRENCY ?? 32),
  defaultWorkspaceName: process.env.DEFAULT_WORKSPACE_NAME ?? 'Default Workspace',
  tenneoAuthServerUrl: process.env.TENNEO_AUTH_SERVER_URL ?? '',
  tenneoUserinfoUrl: process.env.TENNEO_USERINFO_URL ?? '',
  tenneoAutoProvision: (process.env.TENNEO_AUTO_PROVISION ?? 'true').toLowerCase() !== 'false',
  tenneoDefaultRole: (process.env.TENNEO_DEFAULT_ROLE ?? 'client') as
    | 'super_admin'
    | 'admin'
    | 'manager'
    | 'client'
    | 'viewer',
  /** Dev-friendly: accept decoded JWT claims when userinfo/JWKS are unavailable. */
  tenneoTrustJwtDecode:
    (process.env.TENNEO_TRUST_JWT_DECODE ??
      (process.env.NODE_ENV === 'production' ? 'false' : 'true')).toLowerCase() === 'true',
  /** Used by local tenant by-code resolver when v9beta SPA hides the public tenant API. */
  tenneoTenantId: process.env.TENNEO_TENANT_ID ?? '',
  tenneoTenantCode: process.env.TENNEO_TENANT_CODE ?? process.env.TENNEO_TENANT_ID ?? '',
  tenneoClientId: process.env.TENNEO_CLIENT_ID ?? '',
};
