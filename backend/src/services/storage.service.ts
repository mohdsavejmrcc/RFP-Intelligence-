import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { env } from '../config/env';

export function getStorageRoots() {
  const root = path.isAbsolute(env.storageRoot)
    ? env.storageRoot
    : path.resolve(process.cwd(), '..', env.storageRoot.replace(/^\.\//, ''));

  return {
    root,
    documents: path.join(root, 'documents'),
    reports: path.join(root, 'reports'),
    temp: path.join(root, 'temp'),
  };
}

export async function ensureStorageDirs() {
  const roots = getStorageRoots();
  await Promise.all([
    fs.mkdir(roots.documents, { recursive: true }),
    fs.mkdir(roots.reports, { recursive: true }),
    fs.mkdir(roots.temp, { recursive: true }),
  ]);
  return roots;
}

export async function hashFile(filePath: string): Promise<string> {
  const data = await fs.readFile(filePath);
  return crypto.createHash('sha256').update(data).digest('hex');
}

export async function saveUploadedFile(input: {
  workspaceId: string;
  documentId: string;
  version: number;
  originalName: string;
  buffer: Buffer;
}) {
  const roots = await ensureStorageDirs();
  const ext = path.extname(input.originalName).toLowerCase();
  const dir = path.join(roots.documents, input.workspaceId, input.documentId);
  await fs.mkdir(dir, { recursive: true });
  const filename = `v${input.version}${ext}`;
  const storagePath = path.join(dir, filename);
  await fs.writeFile(storagePath, input.buffer);
  const contentHash = crypto
    .createHash('sha256')
    .update(input.buffer)
    .digest('hex');
  return { storagePath, contentHash, fileSize: input.buffer.length };
}

export async function deleteStoredFile(storagePath: string) {
  try {
    await fs.unlink(storagePath);
  } catch {
    // ignore missing files
  }
}

export async function readStoredFile(storagePath: string) {
  return fs.readFile(storagePath);
}
