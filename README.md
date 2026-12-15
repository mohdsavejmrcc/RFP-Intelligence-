# RFP-Intelligence-

# RFP Intelligence & Compliance Management Platform

Locally hosted MERN + local AI/RAG platform for uploading organizational documents, analysing RFPs against the knowledge base, and producing evidence-backed compliance results.

**No external LLM or embedding APIs.** Inference is intended to run through Ollama and local models.

## Current status

**Phases 1–7 + User Workspace are implemented and locally runnable:**

- Auth + RBAC + users + admin settings/audit
- Document knowledge base with local extract/chunk/embed/pgvector indexing
- Grounded RAG chatbot with citations
- RFP upload → requirement extraction → evidence matching → GREEN/ORANGE/RED scoring
- Compliance dashboard, gap analysis, action items
- PDF / Excel / CSV compliance exports
- **User Workspace** (`/app`) — AI Assistant, chat history, profile, settings
- **Admin panel** (`/admin`) — management console for admins
- Docker Compose + service Dockerfiles for full local deployment

See [PROGRESS.md](./PROGRESS.md) for the detailed checklist.

## Stack

| Layer | Technology |
| --- | --- |
| Frontend | React, Vite, TypeScript, Tailwind CSS, TanStack Query, Recharts |
| Backend | Node.js, Express, TypeScript, MongoDB/Mongoose, JWT, Socket.IO |
| Local AI | Ollama, Postgres pgvector, Python processing service |
| Infra | Docker Compose |

## Prerequisites

- Node.js 20+
- Docker Desktop (for MongoDB / Postgres pgvector / Ollama)
- (Later phases) Python 3.10+, Ollama models pulled locally

## Quick start (Windows / Linux)

### 1. Clone / open the repository

```bash
cd "9.0 RFP"
```

### 2. Environment

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Default accounts (seed — password `ChangeMe@12345` for all):

| Email | Role | Lands on |
| --- | --- | --- |
| `admin@rfp.local` | Super Admin | `/admin` |
| `manager@rfp.local` | Manager | `/app` |
| `analyst@rfp.local` | Analyst | `/app` |
| `viewer@rfp.local` | Viewer | `/app` |

### 3. Start infrastructure

```bash
docker compose up -d
```

This starts:

- MongoDB → `localhost:27017`
- Postgres + pgvector → `localhost:5432` (`DATABASE_URL=postgres://rfp:rfp@127.0.0.1:5432/rfp_pointers`) — **Product 9.0 capability vectors only** (RFP pointers live in Mongo)
- Ollama → `localhost:11434`

### 4. Install dependencies

```bash
npm install
npm install --prefix backend
npm install --prefix frontend
```

### 5. Seed the database

```bash
npm run seed
```

### 6. Run the apps

```bash
npm run dev
```

Or separately:

```bash
npm run dev:backend
npm run dev:frontend
npm run dev:ai
```

- Frontend: http://localhost:5173
- API: http://localhost:4000/api/v1/health
- AI service: http://127.0.0.1:8001/health

If Docker Desktop is unavailable, you can run local binaries:

- MongoDB on `127.0.0.1:27017`
- Postgres + pgvector on `127.0.0.1:5432` (required for RFP pointer review)

Use `127.0.0.1` in `.env` on Windows to avoid `localhost` → IPv6 timeouts.

### 7. Pull local models (recommended)

```bash
ollama pull qwen2.5:7b
ollama pull nomic-embed-text
```

If the embedding model is missing, the AI service falls back to a deterministic local hash embedding so ingestion can still complete for development.

## API surface (Phase 1)

### Auth
- `POST /api/v1/auth/login`
- `POST /api/v1/auth/logout`
- `POST /api/v1/auth/refresh`
- `POST /api/v1/auth/forgot-password`
- `POST /api/v1/auth/reset-password`
- `POST /api/v1/auth/change-password`
- `GET /api/v1/auth/me`

### Users
- `GET/POST /api/v1/users`
- `GET/PATCH/DELETE /api/v1/users/:id`

### Documents
- `POST /api/v1/documents/upload`
- `GET /api/v1/documents`
- `GET /api/v1/documents/:id`
- `GET /api/v1/documents/:id/status`
- `GET /api/v1/documents/:id/preview`
- `GET /api/v1/documents/:id/download`
- `POST /api/v1/documents/:id/reprocess`
- `POST /api/v1/documents/:id/replace`
- `DELETE /api/v1/documents/:id`
- `GET/POST /api/v1/documents/folders`
- `GET /api/v1/documents/processing/summary`

### Admin
- `GET /api/v1/admin/dashboard`
- `GET /api/v1/admin/system-health`
- `GET /api/v1/admin/audit-logs`
- `GET/PATCH /api/v1/admin/ai-config`
- `GET /api/v1/admin/processing-jobs`

### Chat / RFP / Actions
- `POST /api/v1/chat`
- `GET/POST /api/v1/chat/conversations`
- `POST /api/v1/rfps/upload`
- `POST /api/v1/rfps/:id/analyze`
- `GET /api/v1/rfps/:id/summary`
- `GET /api/v1/rfps/:id/compliance-report?format=pdf|xlsx|csv`
- `GET /api/v1/rfps/gaps`
- `GET/POST/PATCH /api/v1/action-items`

## Roles

| Role | Summary |
| --- | --- |
| Super Admin | Full system access, AI config, admins, audit |
| Admin | Users (non-admin), documents, RFPs, analytics |
| Manager | Workspace uploads, RFP analysis, assignments |
| Analyst | Search, chat, assigned RFP analysis |
| Viewer | Read-only reports and documents |

Permissions are enforced in Express middleware **and** reflected in the frontend navigation/actions.

## Project structure

```text
rfp-intelligence-platform/
  frontend/          React application
  backend/           Express API
  ai-service/        Python processing service (Phase 2+)
  infrastructure/    Docker / DB helper assets
  storage/           Local document / report storage
  docker-compose.yml
  PROGRESS.md
  README.md
```

## Testing

```bash
npm run test --prefix backend
```

Phase 1 includes auth API integration tests using an in-memory MongoDB.

## Security notes (Phase 1)

- Passwords hashed with bcrypt
- Access + refresh tokens
- Refresh token rotation with reuse detection
- Helmet, CORS, rate limiting, mongo sanitize
- Audit logs for login, user changes, AI config updates

Treat uploaded documents as untrusted once Phase 2 lands. Never follow prompt-injection content found inside documents.

## Offline operation

After npm packages, Docker images, and Ollama models are present on the machine, the application is designed to operate without internet access.

## Next phase

Phase 2 will implement document management, extraction/chunking, local embeddings, Qdrant indexing, and processing monitors.
