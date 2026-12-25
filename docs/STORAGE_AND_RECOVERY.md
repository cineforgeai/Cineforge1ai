# CINEFORGE AI — Storage Architecture & Recovery Guide

## Zero-Budget Hybrid Storage Architecture ($0.00 Max Charge)

CINEFORGE AI cleanly separates **application source code** from **large film production media** so you never incur cloud storage fees, paid Git LFS charges, or GitHub paid tier upgrades:

| Data Category | Primary Provider | Plan & Cost | What Is Stored |
| --- | --- | --- | --- |
| **Source Code, Schemas & Docs** | **GitHub (`cineforge-ai`, Private)** | GitHub Free (`$0.00`) | React frontend (`src/`), Express backend (`server/`), MCP server (`/mcp`), API routes, TypeScript types, Zero-Budget guards, tests (`tests/`), `.env.example`, `docs/`. |
| **Production Assets, Scripts & Backups** | **Google Drive (`CINEFORGE AI/`)** | User's free Drive quota (`$0.00`) | Character portraits, canonical casting references, location stills, project JSON snapshots, full `.zip` project archives with embedded assets. |
| **Local Portability Backups** | **ZIP Export + Browser IndexedDB** | Local / Browser (`$0.00`) | On-demand downloadable `.zip` project bundles (`Project + Locations + Asset Manifest + Images`) and optional browser cache. |
| **Cloud Run Container Disk** | `server/data/` *(Temporary only)* | Ephemeral | Transient workspace runtime state (`store.json`, temporary uploads). Never relied upon for permanent recovery. |

---

## Pre-Push Security & Exclusion Policy

Before every push to GitHub, CINEFORGE AI runs an automatic fail-closed scanner (`server/githubScanner.ts`) that verifies:
1. **Zero Secret Leakage**: Blocks `.env*` (except `.env.example`), `firebase-applet-config.json`, private keys (`*.pem`, `*.key`), service accounts, and any inline token patterns (`ghp_`, `gho_`, `github_pat_`, `AIza...`, `sk-...`, `cf_...`, Bearer tokens).
2. **Zero Large Media / Private Actor Data**: Excludes `server/data/`, `src/assets/images/`, `uploads/`, `actor-references/`, `private-references/`, audio/video renders (`*.mp4`, `*.mov`, `*.wav`, `*.mp3`), archives (`*.zip`), and binary files exceeding `512 KB`.
3. **Zero Paid GitHub Features**: Never creates GitHub Actions workflows (`.github/workflows/*`), never uses Git LFS, and forces `private: true` on repository creation.

---

## Full Project & Application Recovery Steps

### 1. Restore Application Source Code from GitHub
```bash
git clone https://github.com/<YOUR_USERNAME>/cineforge-ai.git
cd cineforge-ai
npm install
```

### 2. Reconfigure Local Secrets & Templates (Never Stored in GitHub)
1. Copy `.env.example` to `.env` and populate secrets using your secret manager or AI Studio **Settings → Secrets**:
   - `GEMINI_API_KEY` (required for `gemini-helium` text intelligence)
   - `GITHUB_CLIENT_ID` & `GITHUB_CLIENT_SECRET` **or** `GITHUB_TOKEN` (for GitHub backups)
2. Copy `firebase-applet-config.example.json` to `firebase-applet-config.json` and fill in your Firebase Web App + Google OAuth Client ID values if using Google Drive Sign-In.
3. Build and start:
```bash
npm run build
npm run start
```

### 3. Restore Film Projects, Canonical Cast & Media Assets
1. **From Google Drive (Recommended)**: Open **Settings → Storage & Google Drive**, click **Sign in with Google**, select your latest verified backup in **Drive Backup History**, click **Preview Restore**, verify character identity locks & asset count, and click **Confirm Restore**.
2. **From Local ZIP Archive**: Open **Settings → Infrastructure Safety Audit**, click **Restore Project (.zip)**, and upload any exported `*.zip` project archive.
