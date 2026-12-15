/**
 * Re-extract product capabilities from a PDF and publish (replace live catalog).
 * Usage: npx tsx scripts/rebuild-product-catalog.ts <absolute-pdf-path> [workspaceId]
 */
import fs from 'fs';
import path from 'path';
import { connectDatabase } from '../src/config/database';
import { initPostgres } from '../src/db/postgres';
import { User, Workspace } from '../src/models';
import {
  ensureLiveContext,
  ensureVersionEmbeddings,
  importCatalog,
  cleanCatalog,
  publishVersion,
} from '../src/services/product.service';
import { ProductContextVersion } from '../src/models';
import { env } from '../src/config/env';
import { getAiConfig } from '../src/services/admin.service';
import { Types } from 'mongoose';
import * as capEmbed from '../src/services/capability-embedding.service';

async function main() {
  const pdfPath = process.argv[2];
  if (!pdfPath || !fs.existsSync(pdfPath)) {
    console.error('Usage: npx tsx scripts/rebuild-product-catalog.ts <pdf-path>');
    process.exit(1);
  }

  await connectDatabase();
  await initPostgres();

  const workspaceId =
    process.argv[3] ||
    (await Workspace.findOne({ name: env.defaultWorkspaceName }))?._id.toString();
  if (!workspaceId) throw new Error('No workspace');

  const admin =
    (await User.findOne({ email: env.seedSuperAdminEmail })) ||
    (await User.findOne({ role: 'super_admin' })) ||
    (await User.findOne({}));
  if (!admin) throw new Error('No user in database');

  const user = {
    id: admin._id.toString(),
    email: admin.email,
    name: admin.name,
    role: 'super_admin' as const,
    permissions: ['*'],
    workspaceIds: [workspaceId],
    activeWorkspaceId: workspaceId,
  };

  const base = await ensureLiveContext(workspaceId, user.id);
  const config = await getAiConfig();

  console.log('Extracting from', pdfPath, '…');
  const { execFile } = await import('child_process');
  const { promisify } = await import('util');
  const execFileAsync = promisify(execFile);
  const pyScript = path.resolve(__dirname, '../../ai-service/scripts/export_product_catalog.py');
  const pyExe = path.resolve(__dirname, '../../ai-service/.venv/Scripts/python.exe');
  const { stdout } = await execFileAsync(pyExe, [pyScript, path.resolve(pdfPath)], {
    env: {
      ...process.env,
      SKIP_CATALOG_LLM_ENRICH: process.env.SKIP_CATALOG_LLM_ENRICH || '1',
      OLLAMA_BASE_URL: config.ollamaBaseUrl,
      LLM_MODEL: config.llmModel,
    },
    maxBuffer: 20 * 1024 * 1024,
  });

  const jsonStart = stdout.indexOf('{');
  if (jsonStart < 0) {
    console.error('No JSON from extract:', stdout.slice(0, 500));
    process.exit(1);
  }
  const catalog = JSON.parse(stdout.slice(jsonStart)) as {
    product_name?: string;
    modules?: Array<{
      key?: string;
      name?: string;
      description?: string;
      capabilities?: Array<Record<string, unknown>>;
    }>;
    extraction_source?: string;
    enriched?: boolean;
    capability_count?: number;
  };

  console.log(
    'Extracted:',
    catalog.extraction_source,
    'enriched:',
    catalog.enriched,
    'caps:',
    catalog.capability_count
  );

  const next = await ProductContextVersion.create({
    workspaceId: new Types.ObjectId(workspaceId),
    productName: catalog.product_name || base.productName || 'Product 9.0',
    versionLabel: `V${(await ProductContextVersion.countDocuments({ workspaceId })) + 1}`,
    status: 'draft',
    parentVersionId: base._id,
    sourceDocumentName: path.basename(pdfPath),
    notes: `Rebuilt from ${path.basename(pdfPath)}`,
    createdBy: admin._id,
  });

  await importCatalog(
    user,
    {
      contextVersionId: next._id.toString(),
      productName: catalog.product_name,
      modules: (catalog.modules || []).map((m) => ({
        key: m.key,
        name: m.name,
        description: m.description,
        capabilities: (m.capabilities || []).map((c) => ({
          key: String(c.key || ''),
          name: String(c.name || ''),
          description: String(c.description || ''),
          functionalSpecs: String(c.functional_specs || c.functionalSpecs || c.description || ''),
          technicalSpecs: String(c.technical_specs || c.technicalSpecs || ''),
          status: (c.status as string) || 'AVAILABLE',
          limitations: (c.limitations as string[]) || [],
          tags: [...((c.tags as string[]) || []), 'from-document', 'rebuilt'],
        })),
      })),
    },
    undefined,
    { embed: false }
  );

  const cleaned = await cleanCatalog(user, next._id.toString(), undefined, {
    syncEmbeddings: false,
  });
  console.log('Cleaned — deactivated junk:', cleaned.deactivated?.length ?? 0);

  await publishVersion(user, next._id.toString());
  await ensureVersionEmbeddings(next._id.toString());
  const n = await capEmbed.countEmbeddingsForVersion(next._id.toString());
  console.log('Published version', next.versionLabel, '| pgvector embeddings:', n);

  const sample = (catalog.modules || [])[0]?.capabilities?.[0];
  if (sample) {
    console.log('Sample cap:', sample.name);
    console.log('Description:', String(sample.description || '').slice(0, 280), '…');
  }
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});