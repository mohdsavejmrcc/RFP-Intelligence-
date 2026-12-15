import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../src/app';
import { User, Workspace } from '../src/models';
import { hashPassword } from '../src/services/auth.service';

describe('Auth API', () => {
  const app = createApp();
  const uri =
    process.env.TEST_MONGODB_URI ||
    'mongodb://127.0.0.1:27017/rfp_intelligence_auth_test';

  beforeAll(async () => {
    await mongoose.connect(uri);
    await Promise.all([
      User.deleteMany({}),
      Workspace.deleteMany({}),
    ]);

    const workspace = await Workspace.create({
      name: 'Test Workspace',
      slug: 'test-workspace',
      isActive: true,
    });

    await User.create({
      email: 'admin@test.local',
      name: 'Test Admin',
      passwordHash: await hashPassword('Password12345'),
      role: 'super_admin',
      workspaceIds: [workspace._id],
      activeWorkspaceId: workspace._id,
      isActive: true,
    });
  }, 60000);

  afterAll(async () => {
    await Promise.all([
      User.deleteMany({}),
      Workspace.deleteMany({}),
    ]);
    await mongoose.disconnect();
  }, 60000);

  it('logs in with valid credentials', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({
      email: 'admin@test.local',
      password: 'Password12345',
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.accessToken).toBeTruthy();
    expect(res.body.data.user.role).toBe('super_admin');
  });

  it('rejects invalid credentials', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({
      email: 'admin@test.local',
      password: 'wrong-password',
    });

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('returns current user with valid token', async () => {
    const login = await request(app).post('/api/v1/auth/login').send({
      email: 'admin@test.local',
      password: 'Password12345',
    });

    const res = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${login.body.data.accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe('admin@test.local');
  });
});
