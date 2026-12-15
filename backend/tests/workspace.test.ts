import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../src/app';
import {
  Conversation,
  Message,
  User,
  UserPreferences,
  Workspace,
} from '../src/models';
import { hashPassword } from '../src/services/auth.service';

describe('User Workspace API', () => {
  const app = createApp();
  const uri =
    process.env.TEST_MONGODB_URI ||
    'mongodb://127.0.0.1:27017/rfp_intelligence_workspace_test';

  let analystToken = '';
  let managerToken = '';
  let analystConversationId = '';

  beforeAll(async () => {
    await mongoose.connect(uri);
    await Promise.all([
      User.deleteMany({}),
      Workspace.deleteMany({}),
      Conversation.deleteMany({}),
      Message.deleteMany({}),
      UserPreferences.deleteMany({}),
    ]);

    const workspace = await Workspace.create({
      name: 'Workspace Test',
      slug: 'workspace-test',
      isActive: true,
    });

    const passwordHash = await hashPassword('Password12345');

    await User.create({
      email: 'client@test.local',
      name: 'Client',
      displayName: 'Client',
      passwordHash,
      role: 'client',
      workspaceIds: [workspace._id],
      activeWorkspaceId: workspace._id,
      isActive: true,
    });

    await User.create({
      email: 'manager@test.local',
      name: 'Manager',
      displayName: 'Manager',
      passwordHash,
      role: 'manager',
      workspaceIds: [workspace._id],
      activeWorkspaceId: workspace._id,
      isActive: true,
    });

    const analystLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'client@test.local',
      password: 'Password12345',
    });
    analystToken = analystLogin.body.data.accessToken;

    const managerLogin = await request(app).post('/api/v1/auth/login').send({
      email: 'manager@test.local',
      password: 'Password12345',
    });
    managerToken = managerLogin.body.data.accessToken;
  }, 60000);

  afterAll(async () => {
    await Promise.all([
      User.deleteMany({}),
      Workspace.deleteMany({}),
      Conversation.deleteMany({}),
      Message.deleteMany({}),
      UserPreferences.deleteMany({}),
    ]);
    await mongoose.disconnect();
  }, 60000);

  it('loads profile and preferences for authenticated user', async () => {
    const profile = await request(app)
      .get('/api/v1/users/me/profile')
      .set('Authorization', `Bearer ${analystToken}`);
    expect(profile.status).toBe(200);
    expect(profile.body.data.profile.email).toBe('client@test.local');

    const prefs = await request(app)
      .patch('/api/v1/users/me/preferences')
      .set('Authorization', `Bearer ${analystToken}`)
      .send({ responseStyle: 'detailed', theme: 'light' });
    expect(prefs.status).toBe(200);
    expect(prefs.body.data.preferences.responseStyle).toBe('detailed');
  });

  it('creates, lists, pins, and isolates conversations by user', async () => {
    const created = await request(app)
      .post('/api/v1/chat/conversations')
      .set('Authorization', `Bearer ${analystToken}`)
      .send({ title: 'Analyst private chat' });
    expect(created.status).toBe(201);
    analystConversationId = created.body.data.conversation.id;

    const pin = await request(app)
      .post(`/api/v1/chat/conversations/${analystConversationId}/pin`)
      .set('Authorization', `Bearer ${analystToken}`);
    expect(pin.status).toBe(200);
    expect(pin.body.data.conversation.isPinned).toBe(true);

    const managerList = await request(app)
      .get('/api/v1/chat/conversations')
      .set('Authorization', `Bearer ${managerToken}`);
    expect(managerList.status).toBe(200);
    expect(
      (managerList.body.data as Array<{ id: string }>).some(
        (c) => c.id === analystConversationId
      )
    ).toBe(false);

    const managerGet = await request(app)
      .get(`/api/v1/chat/conversations/${analystConversationId}`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect(managerGet.status).toBe(404);
  });

  it('rejects unauthenticated workspace access', async () => {
    const res = await request(app).get('/api/v1/users/me/workspace');
    expect(res.status).toBe(401);
  });
});
