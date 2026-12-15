/**
 * Dump live Product 9.0 catalog to JSON (stdout or file).
 * Usage: npx tsx scripts/export-live-catalog.ts [out-path]
 */
import fs from 'fs';
import path from 'path';
import { connectDatabase } from '../src/config/database';
import { initPostgres } from '../src/db/postgres';
import { Workspace } from '../src/models';
import { ensureLiveContext, getVersionSnapshot } from '../src/services/product.service';
import { env } from '../src/config/env';
import { Types } from 'mongoose';

async function main() {
  await connectDatabase();
  await initPostgres();

  const workspace =
    (await Workspace.findOne({ slug: 'product-9-0' })) ||
    (await Workspace.findOne({ name: env.defaultWorkspaceName }));
  if (!workspace) throw new Error('No workspace');

  const live = await ensureLiveContext(workspace._id.toString(), new Types.ObjectId().toString());
  const snapshot = await getVersionSnapshot(live._id.toString());
  const moduleById = new Map(snapshot.modules.map((m) => [m.id, m]));
  const grouped = new Map<
    string,
    { name: string; key: string; capabilities: { key: string; name: string; description: string; status: string }[] }
  >();
  for (const cap of snapshot.capabilities) {
    const mod = moduleById.get(cap.moduleId);
    const modName = cap.moduleName || mod?.name || 'General';
    const modKey = mod?.key || 'general';
    if (!grouped.has(modKey)) {
      grouped.set(modKey, { name: modName, key: modKey, capabilities: [] });
    }
    grouped.get(modKey)!.capabilities.push({
      key: cap.key,
      name: cap.name,
      description: cap.description,
      status: cap.status,
    });
  }
  const payload = {
    versionLabel: live.versionLabel,
    versionId: live._id.toString(),
    productName: snapshot.version.productName,
    modules: [...grouped.values()],
    capability_count: snapshot.capabilities.length,
  };

  const outArg = process.argv[2];
  const json = JSON.stringify(payload, null, 2);
  if (outArg) {
    const outPath = path.resolve(outArg);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, json, 'utf-8');
    console.log('Wrote', outPath, 'caps', payload.capability_count);
  } else {
    process.stdout.write(json);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});