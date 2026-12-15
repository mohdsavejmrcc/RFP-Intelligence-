import http from 'http';
import { Server as SocketServer } from 'socket.io';
import { createApp } from './app';
import { connectDatabase } from './config/database';
import { env } from './config/env';
import { initPostgres } from './db/postgres';
import { initDocumentProcessor } from './jobs/documentProcessor';
import { initRfpProcessor } from './jobs/rfpProcessor';
import { ensureStorageDirs } from './services/storage.service';
import { aiHealth } from './services/aiClient.service';
import { setRfpIo } from './services/rfp.service';

async function bootstrap() {
  await connectDatabase();
  console.log('[boot] MongoDB connected');
  try {
    await initPostgres();
  } catch (err) {
    console.error(
      '[boot] Postgres unavailable — pointer review requires DATABASE_URL / pgvector',
      err
    );
    throw err;
  }
  await ensureStorageDirs();
  console.log('[boot] Storage directories ready');

  const app = createApp();
  const server = http.createServer(app);

  const io = new SocketServer(server, {
    cors: {
      origin: env.corsOrigin.split(',').map((o) => o.trim()),
      credentials: true,
    },
    path: process.env.SOCKET_PATH || '/socket.io',
  });

  io.on('connection', (socket) => {
    socket.emit('connected', { message: 'Realtime channel ready', phase: 2 });
    socket.on('workspace:join', (workspaceId: string) => {
      if (workspaceId) {
        socket.join(`workspace:${workspaceId}`);
      }
    });
    socket.on('disconnect', () => undefined);
  });

  app.set('io', io);
  initDocumentProcessor(io);
  initRfpProcessor(io);
  setRfpIo(io);

  server.listen(env.port, () => {
    console.log(`[boot] ${env.appName} API listening on port ${env.port}`);
    console.log(`[boot] API prefix: ${env.apiPrefix}`);
    void aiHealth().then((health) => {
      console.log(`[boot] AI service: ${health.status}`);
    });
  });

  const shutdown = async (signal: string) => {
    console.log(`[boot] Received ${signal}, shutting down...`);
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('[boot] Failed to start server', err);
  process.exit(1);
});
