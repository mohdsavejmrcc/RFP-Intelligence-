import { api } from './api';

export type CapabilityStatus =
  | 'AVAILABLE'
  | 'PARTIALLY_AVAILABLE'
  | 'NOT_AVAILABLE'
  | 'PLANNED'
  | 'NEEDS_CLARIFICATION';

export type ProductVersion = {
  id: string;
  productName: string;
  versionLabel: string;
  status: 'draft' | 'published' | 'archived';
  notes?: string;
  publishedAt?: string;
  archivedAt?: string;
  parentVersionId?: string;
  sourceDocumentName?: string;
  createdAt?: string;
  capabilityCount?: number;
  documentCount?: number;
};

export type ProductModule = {
  id: string;
  key: string;
  name: string;
  description?: string;
  sortOrder?: number;
};

export type ProductCapability = {
  id: string;
  key: string;
  name: string;
  description: string;
  moduleName?: string;
  moduleId?: string;
  status: CapabilityStatus;
  functionalSpecs?: string;
  technicalSpecs?: string;
  limitations?: string[];
  tags?: string[];
  isActive?: boolean;
};

export type ProductSnapshot = {
  version: ProductVersion | null;
  modules?: ProductModule[];
  capabilities: ProductCapability[];
  importedCapabilities?: number;
};

export type CatalogModuleInput = {
  key?: string;
  name: string;
  description?: string;
  capabilities: Array<{
    key?: string;
    name: string;
    description: string;
    functionalSpecs?: string;
    technicalSpecs?: string;
    status?: CapabilityStatus;
    limitations?: string[];
    tags?: string[];
  }>;
};

export async function listProductVersions() {
  const { data } = await api.get('/product/versions');
  return data.data as ProductVersion[];
}

export async function getProductCapabilities(versionId?: string) {
  const { data } = await api.get('/product/capabilities', {
    params: versionId ? { versionId } : undefined,
  });
  return data.data as ProductSnapshot;
}

export async function seedProductBaseline() {
  const { data } = await api.post('/product/seed');
  return data.data as ProductSnapshot;
}

export async function createProductVersion(payload: {
  versionLabel: string;
  notes?: string;
  productName?: string;
}) {
  const { data } = await api.post('/product/versions', payload);
  return data.data as ProductVersion;
}

export async function cloneProductVersion(payload: {
  sourceVersionId?: string;
  versionLabel: string;
  notes?: string;
}) {
  const { data } = await api.post('/product/versions/clone', payload);
  return data.data as ProductSnapshot;
}

export async function publishProductVersion(versionId: string) {
  const { data } = await api.post(`/product/versions/${versionId}/publish`);
  return data.data as ProductVersion;
}

export async function restoreProductVersion(versionId: string) {
  const { data } = await api.post(`/product/versions/${versionId}/restore`);
  return data.data as ProductVersion;
}

export async function upsertProductModule(payload: {
  contextVersionId: string;
  key: string;
  name: string;
  description?: string;
}) {
  const { data } = await api.post('/product/modules', payload);
  return data.data as ProductModule;
}

export async function upsertProductCapability(payload: {
  contextVersionId: string;
  moduleKey: string;
  key: string;
  name: string;
  description: string;
  functionalSpecs?: string;
  technicalSpecs?: string;
  status?: CapabilityStatus;
  limitations?: string[];
  tags?: string[];
}) {
  const { data } = await api.post('/product/capabilities', payload);
  return data.data as ProductCapability;
}

export async function deactivateProductCapability(id: string) {
  const { data } = await api.delete(`/product/capabilities/${id}`);
  return data.data as { id: string; isActive: boolean };
}

export async function importProductCatalog(payload: {
  contextVersionId: string;
  productName?: string;
  modules: CatalogModuleInput[];
  replace?: boolean;
}) {
  const { data } = await api.post('/product/import', payload);
  return data.data as ProductSnapshot;
}

export type ProductSourceDocument = {
  id: string;
  contextVersionId: string;
  originalName: string;
  fileType: string;
  fileSize: number;
  replaceMode: boolean;
  importedCapabilities: number;
  importedModules: number;
  uploadedBy?: string;
  createdAt?: string;
};

export async function listProductSourceDocuments() {
  const { data } = await api.get('/product/source-documents');
  return data.data as ProductSourceDocument[];
}

export async function processProductDocument(payload: {
  contextVersionId?: string;
  file: File;
  replace?: boolean;
}) {
  const form = new FormData();
  form.append('file', payload.file);
  if (payload.contextVersionId) {
    form.append('contextVersionId', payload.contextVersionId);
  }
  if (payload.replace) form.append('replace', 'true');
  const { data } = await api.post('/product/process-document', form, {
    headers: { 'Content-Type': undefined },
  });
  return data.data as ProductSnapshot & {
    sourceDocument?: ProductSourceDocument;
    archivedVersion?: ProductVersion | null;
    junkRemoved?: number;
  };
}

export function slugifyKey(value: string) {
  return (
    value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'item'
  );
}
