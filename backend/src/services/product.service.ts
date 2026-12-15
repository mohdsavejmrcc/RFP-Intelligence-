import crypto from 'crypto';
import path from 'path';
import { Types } from 'mongoose';
import {
  AuditLog,
  ProductCapability,
  ProductContextDocument,
  ProductContextVersion,
  ProductModule,
  Workspace,
} from '../models';
import { ApiError } from '../utils/ApiError';
import { AuthUser } from '../types/express';
import { CapabilityStatus } from '../models/ProductCapability';
import { writeAuditLog } from './audit.service';
import { saveUploadedFile } from './storage.service';
import { getAiConfig } from './admin.service';
import { env } from '../config/env';
import { Request } from 'express';
import * as capEmbed from './capability-embedding.service';
import { getDefaultOrgWorkspaceId } from './workspace-provision.service';

function requireWorkspace(user: AuthUser): string {
  const workspaceId = user.activeWorkspaceId || user.workspaceIds[0];
  if (!workspaceId) throw ApiError.badRequest('No active workspace assigned');
  return workspaceId;
}

function isProductCatalogAdmin(user: AuthUser): boolean {
  return user.role === 'super_admin' || user.role === 'admin';
}

/** Canonical Product 9.0 workspace — org default for admins; own workspace for others. */
export async function resolveProductWorkspace(user: AuthUser): Promise<string> {
  if (isProductCatalogAdmin(user)) {
    return (await getDefaultOrgWorkspaceId()).toString();
  }
  return requireWorkspace(user);
}

/** Live catalog row and the workspace that owns versions, docs, and capabilities. */
async function resolveLiveCatalogContext(user: AuthUser) {
  const homeWorkspaceId = await resolveProductWorkspace(user);
  const live = await ensureLiveContext(homeWorkspaceId, user.id);
  const catalogWorkspaceId = live.workspaceId.toString();
  return {
    live,
    catalogWorkspaceId,
    homeWorkspaceId,
    usesOrgCatalog: catalogWorkspaceId !== homeWorkspaceId,
  };
}

export function toPublicVersion(
  v: InstanceType<typeof ProductContextVersion>
) {
  return {
    id: v._id.toString(),
    workspaceId: v.workspaceId.toString(),
    productName: v.productName,
    versionLabel: v.versionLabel,
    status: v.status,
    notes: v.notes,
    publishedAt: v.publishedAt,
    archivedAt: v.archivedAt,
    parentVersionId: v.parentVersionId?.toString(),
    sourceDocumentName: v.sourceDocumentName,
    createdAt: v.createdAt,
    updatedAt: v.updatedAt,
  };
}

export function toPublicModule(m: InstanceType<typeof ProductModule>) {
  return {
    id: m._id.toString(),
    contextVersionId: m.contextVersionId.toString(),
    key: m.key,
    name: m.name,
    description: m.description,
    parentModuleId: m.parentModuleId?.toString(),
    sortOrder: m.sortOrder,
  };
}

export function toPublicCapability(
  c: InstanceType<typeof ProductCapability>,
  moduleName?: string
) {
  return {
    id: c._id.toString(),
    contextVersionId: c.contextVersionId.toString(),
    moduleId: c.moduleId.toString(),
    moduleName,
    key: c.key,
    name: c.name,
    description: c.description,
    functionalSpecs: c.functionalSpecs,
    technicalSpecs: c.technicalSpecs,
    status: c.status,
    supportedConfigurations: c.supportedConfigurations,
    limitations: c.limitations,
    dependencies: c.dependencies,
    tags: c.tags,
    isActive: c.isActive,
    updatedAt: c.updatedAt,
  };
}

export async function listVersions(user: AuthUser) {
  const { catalogWorkspaceId: workspaceId } = await resolveLiveCatalogContext(user);
  const items = await ProductContextVersion.find({ workspaceId }).sort({
    createdAt: -1,
  });
  const ids = items.map((v) => v._id);
  const [capCounts, docCounts] = await Promise.all([
    ProductCapability.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { contextVersionId: { $in: ids }, isActive: true } },
      { $group: { _id: '$contextVersionId', n: { $sum: 1 } } },
    ]),
    ProductContextDocument.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { contextVersionId: { $in: ids } } },
      { $group: { _id: '$contextVersionId', n: { $sum: 1 } } },
    ]),
  ]);
  const caps = new Map(capCounts.map((c) => [c._id.toString(), c.n]));
  const docs = new Map(docCounts.map((c) => [c._id.toString(), c.n]));
  return items.map((v) => ({
    ...toPublicVersion(v),
    capabilityCount: caps.get(v._id.toString()) || 0,
    documentCount: docs.get(v._id.toString()) || 0,
  }));
}

export async function getPublishedVersion(workspaceId: string) {
  return ProductContextVersion.findOne({
    workspaceId,
    status: 'published',
  }).sort({ publishedAt: -1, createdAt: -1 });
}

/** Live catalog is a single published (or draft-if-none) context — continuous adds go here. */
function assertMutableContext(
  version: InstanceType<typeof ProductContextVersion>
) {
  if (version.status === 'archived') {
    throw ApiError.badRequest('Cannot edit archived product context');
  }
}

async function getOrgCatalogFallback() {
  const slug = env.defaultWorkspaceName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  const orgWorkspace = await Workspace.findOne({ slug, isActive: true });
  if (!orgWorkspace) return null;
  const published = await getPublishedVersion(orgWorkspace._id.toString());
  if (!published) return null;
  const caps = await ProductCapability.countDocuments({
    contextVersionId: published._id,
  });
  return caps > 0 ? published : null;
}

export async function ensureLiveContext(
  workspaceId: string,
  actorId?: string
) {
  const published = await getPublishedVersion(workspaceId);
  if (published) {
    const caps = await ProductCapability.countDocuments({
      contextVersionId: published._id,
    });
    if (caps > 0) return published;
  }

  // Client / empty workspaces reuse the org Product 9.0 catalog for matching.
  const orgCatalog = await getOrgCatalogFallback();
  if (orgCatalog && orgCatalog.workspaceId.toString() !== workspaceId) {
    return orgCatalog;
  }

  if (published) return published;

  const draft = await ProductContextVersion.findOne({
    workspaceId,
    status: 'draft',
  }).sort({ createdAt: -1 });
  if (draft) {
    draft.status = 'published';
    draft.publishedAt = new Date();
    draft.productName = draft.productName || 'Product 9.0';
    await draft.save();
    return draft;
  }

  return ProductContextVersion.create({
    workspaceId,
    productName: 'Product 9.0',
    versionLabel: await nextVersionLabel(workspaceId),
    status: 'published',
    notes: 'Live Product 9.0 context',
    publishedAt: new Date(),
    createdBy: actorId ? new Types.ObjectId(actorId) : undefined,
  });
}

export async function getVersionSnapshot(contextVersionId: string) {
  const version = await ProductContextVersion.findById(contextVersionId);
  if (!version) throw ApiError.notFound('Product context version not found');

  const modules = await ProductModule.find({
    contextVersionId: version._id,
  }).sort({ sortOrder: 1, name: 1 });
  const moduleMap = new Map(modules.map((m) => [m._id.toString(), m.name]));

  const capabilities = await ProductCapability.find({
    contextVersionId: version._id,
    isActive: true,
  }).sort({ name: 1 });

  return {
    version: toPublicVersion(version),
    modules: modules.map(toPublicModule),
    capabilities: capabilities.map((c) =>
      toPublicCapability(c, moduleMap.get(c.moduleId.toString()))
    ),
  };
}

export async function createVersion(
  user: AuthUser,
  input: { versionLabel: string; notes?: string; productName?: string },
  req?: Request
) {
  const workspaceId = await resolveProductWorkspace(user);
  const existing = await ProductContextVersion.findOne({
    workspaceId,
    versionLabel: input.versionLabel,
  });
  if (existing) {
    throw ApiError.conflict('Version label already exists');
  }
  const version = await ProductContextVersion.create({
    workspaceId,
    productName: input.productName || 'Product 9.0',
    versionLabel: input.versionLabel,
    status: 'draft',
    notes: input.notes,
    createdBy: new Types.ObjectId(user.id),
  });
  await writeAuditLog({
    action: 'product.version.create',
    resourceType: 'product_context_version',
    resourceId: version._id.toString(),
    workspaceId,
    actorId: user.id,
    req,
  });
  return toPublicVersion(version);
}

/** Make `version` the live context; the previous live one is archived, never deleted. */
async function activateVersion(
  workspaceId: string,
  version: InstanceType<typeof ProductContextVersion>
) {
  await ProductContextVersion.updateMany(
    { workspaceId, status: 'published', _id: { $ne: version._id } },
    { $set: { status: 'archived', archivedAt: new Date() } }
  );
  version.status = 'published';
  version.publishedAt = new Date();
  version.archivedAt = undefined;
  await version.save();
}

async function nextVersionLabel(workspaceId: string): Promise<string> {
  let n = (await ProductContextVersion.countDocuments({ workspaceId })) + 1;
  while (await ProductContextVersion.exists({ workspaceId, versionLabel: `v${n}` })) {
    n += 1;
  }
  return `v${n}`;
}

export async function restoreVersion(
  user: AuthUser,
  versionId: string,
  req?: Request
) {
  const workspaceId = await resolveProductWorkspace(user);
  const version = await ProductContextVersion.findOne({ _id: versionId, workspaceId });
  if (!version) throw ApiError.notFound('Version not found');
  if (version.status !== 'archived') {
    throw ApiError.badRequest('Only archived versions can be restored');
  }
  const previous = await getPublishedVersion(workspaceId);

  await ensureVersionEmbeddings(version._id.toString());
  await activateVersion(workspaceId, version);

  await writeAuditLog({
    action: 'product.version.restore',
    resourceType: 'product_context_version',
    resourceId: version._id.toString(),
    workspaceId,
    actorId: user.id,
    req,
    metadata: { archivedVersionId: previous?._id.toString() },
  });
  return toPublicVersion(version);
}

export async function publishVersion(
  user: AuthUser,
  versionId: string,
  req?: Request
) {
  const workspaceId = await resolveProductWorkspace(user);
  const version = await ProductContextVersion.findOne({
    _id: versionId,
    workspaceId,
  });
  if (!version) throw ApiError.notFound('Version not found');

  await activateVersion(workspaceId, version);
  void resyncVersionEmbeddings(version._id.toString()).catch((err) =>
    console.warn('[product] publish embedding resync failed', err)
  );

  await writeAuditLog({
    action: 'product.version.publish',
    resourceType: 'product_context_version',
    resourceId: version._id.toString(),
    workspaceId,
    actorId: user.id,
    req,
  });
  return toPublicVersion(version);
}

export async function upsertModule(
  user: AuthUser,
  input: {
    contextVersionId: string;
    key: string;
    name: string;
    description?: string;
    sortOrder?: number;
  }
) {
  const workspaceId = await resolveProductWorkspace(user);
  const version = await ProductContextVersion.findOne({
    _id: input.contextVersionId,
    workspaceId,
  });
  if (!version) throw ApiError.notFound('Version not found');
  assertMutableContext(version);

  const module = await ProductModule.findOneAndUpdate(
    { contextVersionId: version._id, key: input.key },
    {
      $set: {
        workspaceId: version.workspaceId,
        name: input.name,
        description: input.description,
        sortOrder: input.sortOrder ?? 0,
      },
      $setOnInsert: {
        contextVersionId: version._id,
        key: input.key,
      },
    },
    { upsert: true, new: true }
  );
  return toPublicModule(module);
}

export async function upsertCapability(
  user: AuthUser,
  input: {
    contextVersionId: string;
    moduleKey: string;
    key: string;
    name: string;
    description: string;
    functionalSpecs?: string;
    technicalSpecs?: string;
    status?: CapabilityStatus;
    supportedConfigurations?: string[];
    limitations?: string[];
    dependencies?: string[];
    tags?: string[];
  },
  opts: { embed?: boolean } = {}
) {
  const workspaceId = await resolveProductWorkspace(user);
  const version = await ProductContextVersion.findOne({
    _id: input.contextVersionId,
    workspaceId,
  });
  if (!version) throw ApiError.notFound('Version not found');
  assertMutableContext(version);

  let module = await ProductModule.findOne({
    contextVersionId: version._id,
    key: input.moduleKey,
  });
  if (!module) {
    module = await ProductModule.create({
      workspaceId: version.workspaceId,
      contextVersionId: version._id,
      key: input.moduleKey,
      name: input.moduleKey
        .replace(/[-_]/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase()),
    });
  }

  const capability = await ProductCapability.findOneAndUpdate(
    { contextVersionId: version._id, key: input.key },
    {
      $set: {
        workspaceId: version.workspaceId,
        moduleId: module._id,
        name: input.name,
        description: input.description,
        functionalSpecs: input.functionalSpecs,
        technicalSpecs: input.technicalSpecs,
        status: input.status || 'AVAILABLE',
        supportedConfigurations: input.supportedConfigurations || [],
        limitations: input.limitations || [],
        dependencies: input.dependencies || [],
        tags: input.tags || [],
        isActive: true,
      },
      $setOnInsert: {
        contextVersionId: version._id,
        key: input.key,
      },
    },
    { upsert: true, new: true }
  );

  if (opts.embed === false) return toPublicCapability(capability, module.name);

  void capEmbed
    .upsertCapabilityEmbedding({
      workspaceId: version.workspaceId.toString(),
      contextVersionId: version._id.toString(),
      capabilityId: capability._id.toString(),
      capabilityKey: capability.key,
      moduleName: module.name,
      name: capability.name,
      description: capability.description,
      functionalSpecs: capability.functionalSpecs,
      technicalSpecs: capability.technicalSpecs,
      status: capability.status,
    })
    .catch((err) => console.warn('[product] embed sync failed', err));

  return toPublicCapability(capability, module.name);
}

/** Ensure Product 9.0 capability vectors exist in pgvector for this version. */
export async function ensureVersionEmbeddings(contextVersionId: string) {
  const version = await ProductContextVersion.findById(contextVersionId);
  if (!version) throw ApiError.notFound('Product context version not found');

  const modules = await ProductModule.find({ contextVersionId: version._id });
  const moduleMap = new Map(modules.map((m) => [m._id.toString(), m.name]));
  const capabilities = await ProductCapability.find({
    contextVersionId: version._id,
    isActive: true,
  });

  const existing = await capEmbed.countEmbeddingsForVersion(
    version._id.toString()
  );
  if (existing >= capabilities.length && capabilities.length > 0) {
    return existing;
  }

  return capEmbed.syncVersionEmbeddings(
    capabilities.map((c) => ({
      workspaceId: version.workspaceId.toString(),
      contextVersionId: version._id.toString(),
      capabilityId: c._id.toString(),
      capabilityKey: c.key,
      moduleName: moduleMap.get(c.moduleId.toString()) || '',
      name: c.name,
      description: c.description,
      functionalSpecs: c.functionalSpecs,
      technicalSpecs: c.technicalSpecs,
      status: c.status,
    }))
  );
}

/** Re-upsert all capability vectors (e.g. after canonical embed text change). */
export async function resyncVersionEmbeddings(contextVersionId: string) {
  const version = await ProductContextVersion.findById(contextVersionId);
  if (!version) throw ApiError.notFound('Product context version not found');

  const modules = await ProductModule.find({ contextVersionId: version._id });
  const moduleMap = new Map(modules.map((m) => [m._id.toString(), m.name]));
  const capabilities = await ProductCapability.find({
    contextVersionId: version._id,
    isActive: true,
  });
  return capEmbed.syncVersionEmbeddings(
    capabilities.map((c) => ({
      workspaceId: version.workspaceId.toString(),
      contextVersionId: version._id.toString(),
      capabilityId: c._id.toString(),
      capabilityKey: c.key,
      moduleName: moduleMap.get(c.moduleId.toString()) || '',
      name: c.name,
      description: c.description,
      functionalSpecs: c.functionalSpecs,
      technicalSpecs: c.technicalSpecs,
      status: c.status,
    }))
  );
}

export async function listCapabilities(
  user: AuthUser,
  contextVersionId?: string
) {
  const { live, catalogWorkspaceId } = await resolveLiveCatalogContext(user);
  const versionId = contextVersionId || live._id.toString();
  if (contextVersionId) {
    const exists = await ProductContextVersion.findOne({
      _id: contextVersionId,
      workspaceId: catalogWorkspaceId,
    });
    if (!exists) throw ApiError.notFound('Product context version not found');
  }
  return getVersionSnapshot(versionId);
}

/** Seed Product 9.0 baseline capabilities for a workspace if none exist. */
export async function ensureProductContextSeeded(
  workspaceId: string,
  actorId?: string
) {
  const existing = await ProductContextVersion.findOne({ workspaceId });
  if (existing) {
    const published =
      (await getPublishedVersion(workspaceId)) ||
      (existing.status === 'published' ? existing : null);
    if (published) return published;
    existing.status = 'published';
    existing.publishedAt = new Date();
    await existing.save();
    return existing;
  }

  const version = await ProductContextVersion.create({
    workspaceId,
    productName: 'Product 9.0',
    versionLabel: '9.0.0',
    status: 'published',
    notes: 'Baseline Product 9.0 capability catalog',
    publishedAt: new Date(),
    createdBy: actorId ? new Types.ObjectId(actorId) : undefined,
  });

  const catalog: Array<{
    moduleKey: string;
    moduleName: string;
    capabilities: Array<{
      key: string;
      name: string;
      description: string;
      functionalSpecs?: string;
      technicalSpecs?: string;
      status?: CapabilityStatus;
      limitations?: string[];
      tags?: string[];
    }>;
  }> = [
    {
      moduleKey: 'identity-access',
      moduleName: 'Identity & Access Management',
      capabilities: [
        {
          key: 'rbac',
          name: 'Role-Based Access Control',
          description:
            'Administrators can define roles and assign granular permissions to users across modules.',
          functionalSpecs:
            'Configurable roles, permission matrices, role assignment per workspace.',
          status: 'AVAILABLE',
          tags: ['security', 'rbac', 'permissions'],
        },
        {
          key: 'sso-saml',
          name: 'SSO with SAML 2.0',
          description:
            'Product 9.0 supports enterprise single sign-on via SAML 2.0 identity providers.',
          technicalSpecs: 'SAML 2.0 SP-initiated and IdP-initiated flows.',
          status: 'AVAILABLE',
          limitations: ['OIDC SSO is not documented as available'],
          tags: ['sso', 'saml', 'authentication'],
        },
        {
          key: 'mfa-otp',
          name: 'Multi-Factor Authentication (OTP)',
          description:
            'Supports OTP-based multi-factor authentication for interactive logins.',
          functionalSpecs: 'Email/SMS OTP verification as second factor.',
          status: 'PARTIALLY_AVAILABLE',
          limitations: [
            'Authenticator apps not established',
            'Hardware security keys not established',
          ],
          tags: ['mfa', 'otp', 'security'],
        },
        {
          key: 'audit-logs',
          name: 'Audit Logging',
          description:
            'Records authentication events, permission changes and critical administrative actions.',
          status: 'AVAILABLE',
          limitations: ['Advanced audit export formats not fully specified'],
          tags: ['audit', 'compliance'],
        },
        {
          key: 'central-identity',
          name: 'Centralized User Management',
          description:
            'Administrators manage users, access permissions and authentication centrally from the admin console.',
          status: 'AVAILABLE',
          tags: ['identity', 'users'],
        },
      ],
    },
    {
      moduleKey: 'core-platform',
      moduleName: 'Core Platform',
      capabilities: [
        {
          key: 'document-management',
          name: 'Document Management',
          description:
            'Upload, version, search and organize organizational documents within workspaces.',
          status: 'AVAILABLE',
          tags: ['documents', 'storage'],
        },
        {
          key: 'reporting',
          name: 'Reporting & Analytics',
          description:
            'Generate compliance dashboards, requirement summaries and exportable assessment reports.',
          status: 'AVAILABLE',
          tags: ['reporting', 'analytics'],
        },
        {
          key: 'workflow-approval',
          name: 'Approval Workflows',
          description:
            'Configurable multi-step approval workflows for assessments and content publishing.',
          status: 'PARTIALLY_AVAILABLE',
          limitations: ['Complex branching workflows limited'],
          tags: ['workflow'],
        },
        {
          key: 'api-rest',
          name: 'REST API Access',
          description:
            'Authenticated REST APIs for documents, RFPs, assessments and user management.',
          technicalSpecs: 'JWT-secured REST endpoints under /api/v1',
          status: 'AVAILABLE',
          tags: ['api', 'integration'],
        },
      ],
    },
    {
      moduleKey: 'security',
      moduleName: 'Security & Compliance',
      capabilities: [
        {
          key: 'encryption-transit',
          name: 'Encryption in Transit',
          description: 'TLS encryption for all client-server communication.',
          status: 'AVAILABLE',
          tags: ['security', 'tls'],
        },
        {
          key: 'encryption-rest',
          name: 'Encryption at Rest',
          description:
            'Stored files and sensitive fields can be protected with at-rest encryption depending on deployment configuration.',
          status: 'PARTIALLY_AVAILABLE',
          limitations: [
            'Customer-managed keys (CMK) not established in baseline specs',
          ],
          tags: ['security', 'encryption'],
        },
        {
          key: 'data-residency',
          name: 'Data Residency Controls',
          description:
            'Deployment can be constrained to designated regions when infrastructure is provisioned accordingly.',
          status: 'NEEDS_CLARIFICATION',
          tags: ['compliance', 'residency'],
        },
      ],
    },
    {
      moduleKey: 'integrations',
      moduleName: 'Integrations',
      capabilities: [
        {
          key: 'webhook-events',
          name: 'Webhook Notifications',
          description:
            'Outbound webhooks for assessment completion and document indexing events.',
          status: 'PLANNED',
          tags: ['integration', 'webhooks'],
        },
        {
          key: 'ldap-sync',
          name: 'LDAP / Directory Sync',
          description:
            'Scheduled synchronization of users and groups from enterprise directories.',
          status: 'NOT_AVAILABLE',
          tags: ['ldap', 'directory'],
        },
      ],
    },
    {
      moduleKey: 'infrastructure',
      moduleName: 'Infrastructure & Deployment',
      capabilities: [
        {
          key: 'cloud-deploy',
          name: 'Cloud Deployment',
          description:
            'Supports containerized cloud deployment for private or public cloud environments.',
          status: 'AVAILABLE',
          tags: ['deployment', 'cloud'],
        },
        {
          key: 'on-prem',
          name: 'On-Premises Deployment',
          description:
            'Can be deployed on customer-managed infrastructure with local LLM and vector store.',
          status: 'AVAILABLE',
          tags: ['deployment', 'on-prem'],
        },
        {
          key: 'ha-sla',
          name: 'High Availability SLA',
          description:
            'High-availability topology guidance exists; contractual uptime SLA commitments are environment-specific.',
          status: 'NEEDS_CLARIFICATION',
          limitations: ['No fixed 99.99% SLA in product baseline'],
          tags: ['sla', 'availability'],
        },
      ],
    },
    {
      moduleKey: 'rfp-intelligence',
      moduleName: 'RFP Intelligence',
      capabilities: [
        {
          key: 'rfp-upload',
          name: 'RFP Document Ingestion',
          description:
            'Upload PDF, DOCX and text RFPs for automated requirement extraction.',
          status: 'AVAILABLE',
          tags: ['rfp', 'ingestion'],
        },
        {
          key: 'requirement-decomp',
          name: 'Atomic Requirement Decomposition',
          description:
            'Breaks compound RFP statements into independently assessable atomic requirements.',
          status: 'AVAILABLE',
          tags: ['rfp', 'requirements'],
        },
        {
          key: 'capability-matching',
          name: 'Product Capability Matching',
          description:
            'Matches RFP requirements against versioned Product 9.0 capability catalog with compliance scoring.',
          status: 'AVAILABLE',
          tags: ['rfp', 'matching'],
        },
        {
          key: 'gap-recommendations',
          name: 'Gap Analysis & Recommendations',
          description:
            'Identifies missing or partial capabilities and generates actionable product recommendations.',
          status: 'AVAILABLE',
          tags: ['gaps', 'recommendations'],
        },
      ],
    },
  ];

  let sort = 0;
  for (const mod of catalog) {
    const moduleDoc = await ProductModule.create({
      workspaceId,
      contextVersionId: version._id,
      key: mod.moduleKey,
      name: mod.moduleName,
      sortOrder: sort++,
    });
    for (const cap of mod.capabilities) {
      await ProductCapability.create({
        workspaceId,
        contextVersionId: version._id,
        moduleId: moduleDoc._id,
        key: cap.key,
        name: cap.name,
        description: cap.description,
        functionalSpecs: cap.functionalSpecs,
        technicalSpecs: cap.technicalSpecs,
        status: cap.status || 'AVAILABLE',
        limitations: cap.limitations || [],
        tags: cap.tags || [],
        isActive: true,
      });
    }
  }

  void ensureVersionEmbeddings(version._id.toString()).catch((err) =>
    console.warn('[product] seed embed sync failed', err)
  );

  return version;
}

function slugifyKey(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'item';
}

export type CatalogImportModule = {
  key?: string;
  name: string;
  description?: string;
  capabilities: Array<{
    key?: string;
    name: string;
    description: string;
    functionalSpecs?: string;
    technicalSpecs?: string;
    functional_specs?: string;
    technical_specs?: string;
    status?: CapabilityStatus;
    limitations?: string[];
    tags?: string[];
  }>;
};

export async function cloneVersion(
  user: AuthUser,
  input: {
    sourceVersionId?: string;
    versionLabel: string;
    notes?: string;
  },
  req?: Request
) {
  const workspaceId = await resolveProductWorkspace(user);
  let source = input.sourceVersionId
    ? await ProductContextVersion.findOne({
        _id: input.sourceVersionId,
        workspaceId,
      })
    : await getPublishedVersion(workspaceId);

  if (!source) {
    source = await ensureProductContextSeeded(workspaceId, user.id);
  }

  const conflict = await ProductContextVersion.findOne({
    workspaceId,
    versionLabel: input.versionLabel,
  });
  if (conflict) throw ApiError.conflict('Version label already exists');

  const version = await ProductContextVersion.create({
    workspaceId,
    productName: source.productName || 'Product 9.0',
    versionLabel: input.versionLabel,
    status: 'draft',
    notes: input.notes || `Draft cloned from ${source.versionLabel}`,
    createdBy: new Types.ObjectId(user.id),
  });

  const modules = await ProductModule.find({ contextVersionId: source._id });
  const moduleIdMap = new Map<string, Types.ObjectId>();
  for (const mod of modules) {
    const created = await ProductModule.create({
      workspaceId,
      contextVersionId: version._id,
      key: mod.key,
      name: mod.name,
      description: mod.description,
      parentModuleId: mod.parentModuleId,
      sortOrder: mod.sortOrder,
    });
    moduleIdMap.set(mod._id.toString(), created._id);
  }

  const capabilities = await ProductCapability.find({
    contextVersionId: source._id,
  });
  for (const cap of capabilities) {
    const mappedModuleId = moduleIdMap.get(cap.moduleId.toString());
    if (!mappedModuleId) continue;
    await ProductCapability.create({
      workspaceId,
      contextVersionId: version._id,
      moduleId: mappedModuleId,
      key: cap.key,
      name: cap.name,
      description: cap.description,
      functionalSpecs: cap.functionalSpecs,
      technicalSpecs: cap.technicalSpecs,
      status: cap.status,
      supportedConfigurations: cap.supportedConfigurations || [],
      limitations: cap.limitations || [],
      dependencies: cap.dependencies || [],
      tags: cap.tags || [],
      isActive: cap.isActive !== false,
    });
  }

  await ensureVersionEmbeddings(version._id.toString()).catch((err) =>
    console.warn('[product] clone embed sync failed', err)
  );

  await writeAuditLog({
    action: 'product.version.clone',
    resourceType: 'product_context_version',
    resourceId: version._id.toString(),
    workspaceId,
    actorId: user.id,
    req,
  });

  return getVersionSnapshot(version._id.toString());
}

export async function importCatalog(
  user: AuthUser,
  input: {
    contextVersionId: string;
    productName?: string;
    modules: CatalogImportModule[];
    replace?: boolean;
  },
  req?: Request,
  opts: { embed?: boolean } = {}
) {
  const workspaceId = await resolveProductWorkspace(user);
  const version = await ProductContextVersion.findOne({
    _id: input.contextVersionId,
    workspaceId,
  });
  if (!version) throw ApiError.notFound('Version not found');
  assertMutableContext(version);

  if (input.productName) {
    version.productName = input.productName;
    await version.save();
  }

  if (input.replace) {
    await ProductCapability.deleteMany({ contextVersionId: version._id });
    await ProductModule.deleteMany({ contextVersionId: version._id });
  }

  let importedCapabilities = 0;
  const importedKeys = new Set<string>();
  let sort = 0;
  for (const mod of input.modules || []) {
    const moduleKey = slugifyKey(mod.key || mod.name);
    const moduleDoc = await upsertModule(user, {
      contextVersionId: version._id.toString(),
      key: moduleKey,
      name: mod.name,
      description: mod.description,
      sortOrder: sort++,
    });

    for (const cap of mod.capabilities || []) {
      const capKey = slugifyKey(cap.key || cap.name);
      importedKeys.add(capKey);
      await upsertCapability(user, {
        contextVersionId: version._id.toString(),
        moduleKey,
        key: capKey,
        name: cap.name,
        description: cap.description,
        functionalSpecs: cap.functionalSpecs || cap.functional_specs,
        technicalSpecs: cap.technicalSpecs || cap.technical_specs,
        status: cap.status || 'AVAILABLE',
        limitations: cap.limitations || [],
        tags: cap.tags || [],
      }, opts);
      importedCapabilities += 1;
    }
    void moduleDoc;
  }

  await writeAuditLog({
    action: 'product.catalog.import',
    resourceType: 'product_context_version',
    resourceId: version._id.toString(),
    workspaceId,
    actorId: user.id,
    req,
    metadata: {
      modules: input.modules?.length || 0,
      capabilities: importedCapabilities,
      replace: Boolean(input.replace),
    },
  });

  return {
    ...(await getVersionSnapshot(version._id.toString())),
    importedCapabilities,
    importedKeys: [...importedKeys],
  };
}

export async function deactivateCapability(
  user: AuthUser,
  capabilityId: string,
  req?: Request
) {
  const workspaceId = await resolveProductWorkspace(user);
  const capability = await ProductCapability.findOne({
    _id: capabilityId,
    workspaceId,
  });
  if (!capability) throw ApiError.notFound('Capability not found');

  const version = await ProductContextVersion.findById(capability.contextVersionId);
  if (!version) throw ApiError.notFound('Version not found');
  assertMutableContext(version);

  capability.isActive = false;
  await capability.save();

  void capEmbed
    .deleteCapabilityEmbedding(
      capability.contextVersionId.toString(),
      capability._id.toString()
    )
    .catch((err) => console.warn('[product] embed delete failed', err));

  await writeAuditLog({
    action: 'product.capability.deactivate',
    resourceType: 'product_capability',
    resourceId: capability._id.toString(),
    workspaceId,
    actorId: user.id,
    req,
  });

  return { id: capability._id.toString(), isActive: false };
}

/** Deactivate junk rows and apply status/text corrections from the AI catalog audit. */
export async function cleanCatalog(
  user: AuthUser,
  contextVersionId: string,
  req?: Request,
  opts: { syncEmbeddings?: boolean } = {}
) {
  const workspaceId = await resolveProductWorkspace(user);
  const version = await ProductContextVersion.findOne({ _id: contextVersionId, workspaceId });
  if (!version) throw ApiError.notFound('Version not found');
  assertMutableContext(version);

  const caps = await ProductCapability.find({ contextVersionId: version._id, isActive: true });
  const modules = await ProductModule.find({ contextVersionId: version._id });
  const moduleName = new Map(modules.map((m) => [m._id.toString(), m.name]));

  const auditRes = await fetch(`${env.aiServiceUrl}/v1/product/catalog-audit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      capabilities: caps.map((c) => ({
        id: c._id.toString(),
        key: c.key,
        name: c.name,
        description: c.description,
        status: c.status,
        moduleName: moduleName.get(c.moduleId.toString()) || '',
      })),
    }),
  });
  if (!auditRes.ok) throw ApiError.badRequest(await auditRes.text());
  const audit = (await auditRes.json()) as {
    items: Array<{
      id: string;
      junk_reason: string | null;
      name: string;
      description: string;
      status: string;
      added_limitations: string[];
    }>;
  };

  const byId = new Map(caps.map((c) => [c._id.toString(), c]));
  const deactivated: Array<{ name: string; reason: string }> = [];
  let corrected = 0;
  for (const item of audit.items) {
    const cap = byId.get(item.id);
    if (!cap) continue;
    if (item.junk_reason) {
      cap.isActive = false;
      await cap.save();
      deactivated.push({ name: cap.name, reason: item.junk_reason });
      void capEmbed
        .deleteCapabilityEmbedding(version._id.toString(), cap._id.toString())
        .catch((err) => console.warn('[product] embed delete failed', err));
      continue;
    }
    const limitations = [...(cap.limitations || [])];
    for (const lim of item.added_limitations || []) {
      if (!limitations.includes(lim)) limitations.push(lim);
    }
    const changed =
      item.name !== cap.name ||
      item.description !== cap.description ||
      item.status !== cap.status ||
      limitations.length !== (cap.limitations || []).length;
    if (changed) {
      cap.name = item.name;
      cap.description = item.description;
      cap.status = item.status as typeof cap.status;
      cap.limitations = limitations;
      await cap.save();
      corrected += 1;
    }
  }

  // Modules left without active capabilities are noise in the admin UI.
  const activeModuleIds = new Set(
    (await ProductCapability.find({ contextVersionId: version._id, isActive: true }).select('moduleId'))
      .map((c) => c.moduleId.toString())
  );
  const emptyModules = modules.filter((m) => !activeModuleIds.has(m._id.toString()));
  if (emptyModules.length) {
    await ProductModule.deleteMany({ _id: { $in: emptyModules.map((m) => m._id) } });
  }

  if ((deactivated.length || corrected) && opts.syncEmbeddings !== false) {
    await ensureVersionEmbeddings(version._id.toString());
  }

  await writeAuditLog({
    action: 'product.catalog.clean',
    resourceType: 'product_context_version',
    resourceId: version._id.toString(),
    workspaceId,
    actorId: user.id,
    req,
    metadata: { deactivated: deactivated.length, corrected, removedModules: emptyModules.length },
  });

  return {
    deactivated,
    corrected,
    removedModules: emptyModules.map((m) => m.name),
    activeCapabilities: caps.length - deactivated.length,
  };
}

export async function processProductDocument(
  user: AuthUser,
  input: {
    contextVersionId: string;
    file: Express.Multer.File;
    replace?: boolean;
  },
  req?: Request
) {
  const workspaceId = await resolveProductWorkspace(user);
  return withWorkspaceLock(workspaceId, () =>
    processDocumentIntoNewVersion(user, workspaceId, input, req)
  );
}

const workspaceLocks = new Map<string, Promise<unknown>>();

/** Uploads in a workspace run one at a time so each new version builds on the latest live one. */
function withWorkspaceLock<T>(workspaceId: string, fn: () => Promise<T>): Promise<T> {
  const previous = workspaceLocks.get(workspaceId) || Promise.resolve();
  const run = previous.catch(() => undefined).then(fn);
  workspaceLocks.set(workspaceId, run);
  run
    .catch(() => undefined)
    .finally(() => {
      if (workspaceLocks.get(workspaceId) === run) workspaceLocks.delete(workspaceId);
    });
  return run;
}

/** Copy active modules, capabilities, vectors and document history; returns source→target capability ids. */
async function copyVersionContent(
  source: InstanceType<typeof ProductContextVersion>,
  target: InstanceType<typeof ProductContextVersion>
): Promise<Map<string, string>> {
  const modules = await ProductModule.find({ contextVersionId: source._id }).lean();
  const moduleIdMap = new Map<string, Types.ObjectId>(
    modules.map((m) => [m._id.toString(), new Types.ObjectId()])
  );
  if (modules.length) {
    await ProductModule.insertMany(
      modules.map(({ _id, __v, createdAt, updatedAt, ...m }) => ({
        ...m,
        _id: moduleIdMap.get(_id.toString()),
        contextVersionId: target._id,
        parentModuleId: m.parentModuleId
          ? moduleIdMap.get(m.parentModuleId.toString())
          : undefined,
      }))
    );
  }

  const caps = await ProductCapability.find({
    contextVersionId: source._id,
    isActive: true,
  }).lean();
  const capIdMap = new Map<string, string>();
  const capDocs = [];
  for (const { _id, __v, createdAt, updatedAt, ...cap } of caps) {
    const moduleId = moduleIdMap.get(cap.moduleId.toString());
    if (!moduleId) continue;
    const newId = new Types.ObjectId();
    capIdMap.set(_id.toString(), newId.toString());
    capDocs.push({ ...cap, _id: newId, moduleId, contextVersionId: target._id });
  }
  if (capDocs.length) await ProductCapability.insertMany(capDocs);

  await capEmbed.copyEmbeddings(
    source._id.toString(),
    target._id.toString(),
    [...capIdMap].map(([sourceId, targetId]) => ({ sourceId, targetId }))
  );

  // Raw insert keeps the original upload timestamps in the carried-over history.
  const docs = await ProductContextDocument.find({ contextVersionId: source._id }).lean();
  if (docs.length) {
    await ProductContextDocument.collection.insertMany(
      docs.map(({ _id, ...d }) => ({ ...d, contextVersionId: target._id }))
    );
  }
  return capIdMap;
}

async function discardVersion(versionId: Types.ObjectId) {
  await Promise.all([
    ProductCapability.deleteMany({ contextVersionId: versionId }),
    ProductModule.deleteMany({ contextVersionId: versionId }),
    ProductContextDocument.deleteMany({ contextVersionId: versionId }),
    capEmbed.deleteEmbeddingsForVersion(versionId.toString()),
  ]);
  await ProductContextVersion.deleteOne({ _id: versionId });
}

/**
 * The live context is never edited in place by a document upload: a new version is
 * built (live + document for merge, document only for replace) and published, and the
 * previous live version is archived intact so past RFP matches stay traceable.
 */
async function processDocumentIntoNewVersion(
  user: AuthUser,
  workspaceId: string,
  input: {
    contextVersionId: string;
    file: Express.Multer.File;
    replace?: boolean;
  },
  req?: Request
) {
  const base = await ensureLiveContext(workspaceId, user.id);
  if (input.contextVersionId && input.contextVersionId !== base._id.toString()) {
    throw ApiError.conflict(
      'Product context changed since this page was loaded. Refresh and upload again.'
    );
  }

  const saved = await saveUploadedFile({
    workspaceId,
    documentId: `product-context-${crypto.randomBytes(8).toString('hex')}`,
    version: 1,
    originalName: input.file.originalname,
    buffer: input.file.buffer,
  });

  const config = await getAiConfig();
  const extractRes = await fetch(
    `${env.aiServiceUrl}/v1/product/extract-capabilities`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        file_path: saved.storagePath,
        file_type: path.extname(input.file.originalname).replace('.', '').toLowerCase(),
        ollama_base_url: config.ollamaBaseUrl,
        llm_model: config.llmModel,
        temperature: config.temperature,
      }),
      signal: AbortSignal.timeout(600_000),
    }
  );
  if (!extractRes.ok) {
    throw ApiError.badRequest(await extractRes.text());
  }

  const catalog = (await extractRes.json()) as {
    product_name?: string;
    modules?: CatalogImportModule[];
    module_count?: number;
    capability_count?: number;
  };

  if (!(catalog.modules || []).some((m) => (m.capabilities || []).length)) {
    throw ApiError.badRequest(
      'No capabilities could be extracted from this document. The live context is unchanged.'
    );
  }

  const next = await ProductContextVersion.create({
    workspaceId,
    productName: catalog.product_name || base.productName || 'Product 9.0',
    versionLabel: await nextVersionLabel(workspaceId),
    status: 'draft',
    parentVersionId: base._id,
    sourceDocumentName: input.file.originalname,
    notes: input.replace
      ? `${input.file.originalname} replaced ${base.versionLabel}`
      : `${input.file.originalname} merged into ${base.versionLabel}`,
    createdBy: new Types.ObjectId(user.id),
  });
  const nextId = next._id.toString();
  let published = false;

  try {
    const copied = input.replace
      ? new Map<string, string>()
      : await copyVersionContent(base, next);

    const imported = await importCatalog(
      user,
      {
        contextVersionId: nextId,
        productName: catalog.product_name,
        modules: (catalog.modules || []).map((m) => ({
          key: m.key,
          name: m.name,
          description: m.description,
          capabilities: (m.capabilities || []).map((c) => ({
            key: c.key,
            name: c.name,
            description: c.description,
            functionalSpecs: c.functionalSpecs || c.functional_specs,
            technicalSpecs: c.technicalSpecs || c.technical_specs,
            status: c.status,
            limitations: c.limitations,
            tags: [...(c.tags || []), 'from-document'],
          })),
        })),
      },
      req,
      { embed: false }
    );
    const cleaned = await cleanCatalog(user, nextId, req, { syncEmbeddings: false });

    const importedKeys = new Set(imported.importedKeys);
    const reusedIds = new Set(copied.values());
    const modules = await ProductModule.find({ contextVersionId: next._id });
    const moduleName = new Map(modules.map((m) => [m._id.toString(), m.name]));
    const active = await ProductCapability.find({ contextVersionId: next._id, isActive: true });
    const fromDocument = active.filter((c) => importedKeys.has(c.key));
    if (!fromDocument.length) {
      throw ApiError.badRequest(
        'This document produced no usable capabilities. The live context is unchanged.'
      );
    }

    await capEmbed.syncVersionEmbeddings(
      active
        .filter((c) => importedKeys.has(c.key) || !reusedIds.has(c._id.toString()))
        .map((c) => ({
          workspaceId,
          contextVersionId: nextId,
          capabilityId: c._id.toString(),
          capabilityKey: c.key,
          moduleName: moduleName.get(c.moduleId.toString()) || '',
          name: c.name,
          description: c.description,
          functionalSpecs: c.functionalSpecs,
          technicalSpecs: c.technicalSpecs,
          status: c.status,
        }))
    );
    await capEmbed.pruneEmbeddings(nextId, active.map((c) => c._id.toString()));

    const importedModules = new Set(fromDocument.map((c) => c.moduleId.toString())).size;

    const sourceDoc = await ProductContextDocument.create({
      workspaceId,
      contextVersionId: next._id,
      originalName: input.file.originalname,
      fileType:
        path.extname(input.file.originalname).replace('.', '').toLowerCase() || 'bin',
      fileSize: input.file.size || input.file.buffer?.length || 0,
      storagePath: saved.storagePath,
      replaceMode: Boolean(input.replace),
      importedCapabilities: fromDocument.length,
      importedModules,
      uploadedBy: new Types.ObjectId(user.id),
    });

    await activateVersion(workspaceId, next);
    published = true;
    const archived = await ProductContextVersion.findById(base._id);

    await writeAuditLog({
      action: 'product.document.process',
      resourceType: 'product_context_document',
      resourceId: sourceDoc._id.toString(),
      workspaceId,
      actorId: user.id,
      req,
      metadata: {
        file: input.file.originalname,
        modules: importedModules,
        capabilities: fromDocument.length,
        junkRemoved: cleaned.deactivated.length,
        contextVersionId: nextId,
        archivedVersionId: base._id.toString(),
        replace: Boolean(input.replace),
      },
    });

    return {
      ...(await getVersionSnapshot(nextId)),
      importedCapabilities: fromDocument.length,
      junkRemoved: cleaned.deactivated.length,
      archivedVersion: archived ? toPublicVersion(archived) : null,
      sourceDocument: toPublicSourceDocument(sourceDoc),
    };
  } catch (err) {
    if (!published) {
      await discardVersion(next._id).catch((e) =>
        console.warn('[product] failed to discard draft version', e)
      );
    }
    throw err;
  }
}

export function toPublicSourceDocument(
  doc: InstanceType<typeof ProductContextDocument>
) {
  return {
    id: doc._id.toString(),
    contextVersionId: doc.contextVersionId.toString(),
    originalName: doc.originalName,
    fileType: doc.fileType,
    fileSize: doc.fileSize,
    replaceMode: doc.replaceMode,
    importedCapabilities: doc.importedCapabilities,
    importedModules: doc.importedModules,
    uploadedBy: doc.uploadedBy?.toString(),
    createdAt: doc.createdAt,
  };
}

async function backfillSourceDocumentsFromAudit(
  workspaceId: string,
  contextVersionId: Types.ObjectId
) {
  const logs = await AuditLog.find({
    workspaceId,
    action: 'product.document.process',
  })
    .sort({ createdAt: -1 })
    .limit(100);

  for (const log of logs.reverse()) {
    const file = String(log.metadata?.file || '').trim();
    if (!file) continue;
    const createdAt = log.createdAt || new Date();
    const exists = await ProductContextDocument.findOne({
      workspaceId,
      originalName: file,
      createdAt,
    });
    if (exists) continue;
    await ProductContextDocument.create({
      workspaceId,
      contextVersionId,
      originalName: file,
      fileType: path.extname(file).replace('.', '').toLowerCase() || 'bin',
      fileSize: 0,
      storagePath: 'audit-backfill',
      replaceMode: Boolean(log.metadata?.replace),
      importedCapabilities: Number(log.metadata?.capabilities || 0),
      importedModules: Number(log.metadata?.modules || 0),
      uploadedBy: log.actorId,
      createdAt,
      updatedAt: createdAt,
    });
  }
}

export async function listSourceDocuments(user: AuthUser) {
  const { live, catalogWorkspaceId: workspaceId } = await resolveLiveCatalogContext(user);
  let items = await ProductContextDocument.find({
    workspaceId,
    contextVersionId: live._id,
  })
    .sort({ createdAt: -1 })
    .limit(200);

  if (!items.length) {
    await backfillSourceDocumentsFromAudit(workspaceId, live._id);
    items = await ProductContextDocument.find({
      workspaceId,
      contextVersionId: live._id,
    })
      .sort({ createdAt: -1 })
      .limit(200);
  }

  return items.map(toPublicSourceDocument);
}
