import { connectDatabase, disconnectDatabase } from '../src/config/database';
import { env } from '../src/config/env';
import { ROLE_PERMISSIONS } from '../src/constants/roles';
import {
  AiConfiguration,
  SystemSettings,
  User,
  Workspace,
} from '../src/models';
import { hashPassword } from '../src/services/auth.service';
import { ensureProductContextSeeded } from '../src/services/product.service';

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

async function seed() {
  await connectDatabase();
  console.log('Connected to MongoDB');

  let workspace = await Workspace.findOne({
    slug: slugify(env.defaultWorkspaceName),
  });

  if (!workspace) {
    workspace = await Workspace.create({
      name: env.defaultWorkspaceName,
      slug: slugify(env.defaultWorkspaceName),
      description: 'Default organizational workspace',
      isActive: true,
    });
    console.log(`Created workspace: ${workspace.name}`);
  } else {
    console.log(`Workspace already exists: ${workspace.name}`);
  }

  let admin = await User.findOne({ email: env.seedSuperAdminEmail.toLowerCase() });

  if (!admin) {
    admin = await User.create({
      email: env.seedSuperAdminEmail.toLowerCase(),
      name: env.seedSuperAdminName,
      passwordHash: await hashPassword(env.seedSuperAdminPassword),
      role: 'super_admin',
      workspaceIds: [workspace._id],
      activeWorkspaceId: workspace._id,
      isActive: true,
      mustChangePassword: false,
    });
    console.log(`Created Super Admin: ${admin.email}`);
  } else {
    console.log(`Super Admin already exists: ${admin.email}`);
  }

  const demoUsers: Array<{
    email: string;
    name: string;
    role: 'admin' | 'manager' | 'client' | 'viewer';
  }> = [
    { email: 'manager@rfp.local', name: 'Workspace Manager', role: 'manager' },
    { email: 'client@rfp.local', name: 'RFP Client', role: 'client' },
    { email: 'viewer@rfp.local', name: 'Workspace Viewer', role: 'viewer' },
  ];

  const demoPasswordHash = await hashPassword(env.seedSuperAdminPassword);
  for (const demo of demoUsers) {
    const existing = await User.findOne({ email: demo.email }).select(
      '+passwordHash'
    );
    if (existing) {
      existing.passwordHash = demoPasswordHash;
      existing.role = demo.role;
      existing.workspaceIds = [workspace._id];
      existing.activeWorkspaceId = workspace._id;
      existing.isActive = true;
      existing.mustChangePassword = false;
      if (!existing.displayName) existing.displayName = demo.name;
      await existing.save();
      console.log(`Updated demo user: ${demo.email} (${demo.role})`);
      continue;
    }
    await User.create({
      email: demo.email,
      name: demo.name,
      displayName: demo.name,
      passwordHash: demoPasswordHash,
      role: demo.role,
      workspaceIds: [workspace._id],
      activeWorkspaceId: workspace._id,
      isActive: true,
      mustChangePassword: false,
      createdBy: admin._id,
    });
    console.log(`Created demo user: ${demo.email} (${demo.role})`);
  }

  const existingAi = await AiConfiguration.findOne({ isActive: true });
  if (!existingAi) {
    await AiConfiguration.create({
      workspaceId: workspace._id,
      llmProvider: env.llmProvider,
      ollamaBaseUrl: env.ollamaBaseUrl,
      llmModel: env.llmModel,
      embeddingModel: env.embeddingModel,
      rerankerModel: env.rerankerModel || undefined,
      chunkSize: env.chunkSize,
      chunkOverlap: env.chunkOverlap,
      topK: env.retrievalTopK,
      similarityThreshold: env.similarityThreshold,
      temperature: env.llmTemperature,
      maxTokens: env.llmMaxTokens,
      contextWindow: env.llmContextWindow,
      isActive: true,
      updatedBy: admin._id,
    });
    console.log('Created default AI configuration');
  }

  await SystemSettings.findOneAndUpdate(
    { key: 'platform' },
    {
      value: {
        appName: env.appName,
        phase: 10,
        roles: Object.keys(ROLE_PERMISSIONS),
      },
      updatedBy: admin._id,
    },
    { upsert: true }
  );

  const productVersion = await ensureProductContextSeeded(
    workspace._id.toString(),
    admin._id.toString()
  );
  console.log(
    `Product 9.0 context ready: ${productVersion.productName} ${productVersion.versionLabel} (${productVersion.status})`
  );

  console.log('\nSeed complete.');
  console.log(`Admin login: ${env.seedSuperAdminEmail}`);
  console.log(`User logins: manager@rfp.local | client@rfp.local | viewer@rfp.local`);
  console.log(`Password (all): ${env.seedSuperAdminPassword}`);

  await disconnectDatabase();
}

seed().catch(async (err) => {
  console.error('Seed failed', err);
  await disconnectDatabase().catch(() => undefined);
  process.exit(1);
});
