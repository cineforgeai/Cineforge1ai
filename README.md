# CINEFORGE AI — Private Cinematic Production Studio

CINEFORGE AI is a full-stack AI film & episodic series production studio built with **React + Vite + TypeScript** and an **Express + Remote MCP** backend, engineered around a strict **Zero-Budget Operating Policy (`$0.00` maximum charge)**.

## Core Architecture

- **Frontend Studios (`src/`)**: Story Studio, Character & Casting Studio (with canonical identity locks), Storyboard Studio, Video Shot Plan Studio, Voice Studio (browser speech preview), Poster Concept Studio, Location Intelligence, Projects, Asset Library, and Settings.
- **Backend API & MCP (`server/`, `server.ts`)**:
  - `server/ai.ts`: Server-side `@google/genai` integration using free-tier `gemini-helium` text generation.
  - `server/costGuard.ts` & `server/grounding.ts`: Fail-closed `$0.00` cost guard blocking paid image/video/music models and unverified-billing Google Search grounding.
  - `server/driveService.ts`: Primary persistent asset & project ZIP backup provider using Google Drive (`drive.file` narrow scope) and the creator's existing free storage quota.
  - `server/githubService.ts` & `server/githubScanner.ts`: Private GitHub source-code backup, branch/commit management, and fail-closed pre-push secret/media scanner.
  - `server/mcp.ts` & `server/oauth.ts`: Remote Model Context Protocol (`/mcp`) server with OAuth 2.0 PKCE (`/.well-known/oauth-*`).

## Quick Start

```bash
npm install
cp .env.example .env
cp firebase-applet-config.example.json firebase-applet-config.json
npm run dev
```

## Production Build & Tests

```bash
npm run lint
npm run build
npm test
npm run start
```

## Backup & Recovery

- **Source Code Backup**: Private GitHub repository `cineforge-ai` (**Settings → GitHub Repository**). Secrets, tokens, `server/data/`, and large media binaries are automatically blocked before every push.
- **Production Media & Project Backups**: **Google Drive** (`CINEFORGE AI/` folder) + downloadable `.zip` archives (**Settings → Storage & Google Drive**).
- Full recovery steps are documented in [`docs/STORAGE_AND_RECOVERY.md`](docs/STORAGE_AND_RECOVERY.md) and [`docs/MCP_INTEGRATION.md`](docs/MCP_INTEGRATION.md).
