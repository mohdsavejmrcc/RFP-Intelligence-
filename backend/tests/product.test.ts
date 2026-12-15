import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../src/config/database';
import { Workspace } from '../src/models';
import {
  ensureProductContextSeeded,
  getVersionSnapshot,
} from '../src/services/product.service';

describe('Product 9.0 context', () => {
  let workspaceId: string;

  beforeAll(async () => {
    process.env.MONGODB_URI =
      process.env.MONGODB_URI_TEST ||
      'mongodb://127.0.0.1:27017/rfp_product_test';
    await connectDatabase();
    const ws = await Workspace.create({
      name: 'Product Test WS',
      slug: `product-test-${Date.now()}`,
      isActive: true,
    });
    workspaceId = ws._id.toString();
  });

  afterAll(async () => {
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  });

  it('seeds and publishes a baseline catalog', async () => {
    const version = await ensureProductContextSeeded(workspaceId);
    expect(version.status).toBe('published');
    expect(version.versionLabel).toBe('9.0.0');

    const snapshot = await getVersionSnapshot(version._id.toString());
    expect(snapshot.capabilities.length).toBeGreaterThan(10);
    expect(snapshot.modules.length).toBeGreaterThan(3);

    const statuses = new Set(snapshot.capabilities.map((c) => c.status));
    expect(statuses.has('AVAILABLE')).toBe(true);
    expect(statuses.has('PARTIALLY_AVAILABLE')).toBe(true);
  });

  it('is idempotent on re-seed', async () => {
    const first = await ensureProductContextSeeded(workspaceId);
    const second = await ensureProductContextSeeded(workspaceId);
    expect(first._id.toString()).toBe(second._id.toString());
  });
});
