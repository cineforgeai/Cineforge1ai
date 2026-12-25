# CINEFORGE AI — Remote MCP Server Integration Guide

This guide explains how to connect **ChatGPT** and **Claude** to your private **CINEFORGE AI** studio using its built-in remote **Model Context Protocol (MCP)** server over HTTPS.

## Architecture

```
ChatGPT / Claude (Remote MCP Client)
        │  HTTPS + Bearer Token or OAuth 2.0 (PKCE S256)
        ▼
Remote MCP Server  (POST /mcp — Streamable HTTP, stateless)
        │
        ▼
Shared CINEFORGE Service Layer  (permission checks, audit logs, job manager)
        │
        ├── Persistent Studio Store  (server/data/store.json)
        └── AI Services              (Gemini text + Google Search grounding)
```

Both the remote MCP server (`/mcp`) and the REST API (`/api/v1/*`) invoke the exact same backend service layer.

## Core Endpoints

Replace `<BASE_URL>` with your deployed HTTPS app URL (for example, `https://ais-pre-4cmhnhggluezwjdlabetob-758956566371.europe-west2.run.app` or your published Cloud Run URL):

| Purpose | Method | Path | Auth |
| --- | --- | --- | --- |
| Health check & capabilities | `GET` | `/api/health` | Public |
| OpenAPI 3.1 specification | `GET` | `/api/openapi.json` | Public |
| Tool catalog & scopes | `GET` | `/api/mcp/tools` | Public |
| Remote MCP endpoint | `POST` | `/mcp` | Bearer token or OAuth 2.0 |
| OAuth Protected Resource metadata | `GET` | `/.well-known/oauth-protected-resource` | Public |
| OAuth Authorization Server metadata | `GET` | `/.well-known/oauth-authorization-server` | Public |
| Dynamic client registration | `POST` | `/oauth/register` | Public |
| OAuth consent screen | `GET/POST` | `/oauth/authorize` | Admin passcode |
| OAuth token exchange / refresh | `POST` | `/oauth/token` | PKCE S256 / refresh token |
| Token revocation | `POST` | `/oauth/revoke` | Public |

## Authentication

CINEFORGE AI is a private single-creator studio. You can connect assistants in either of two secure ways:

1. **OAuth 2.0 (PKCE S256)** — Supported automatically by ChatGPT and Claude remote MCP connectors via `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`. During consent you approve specific scopes using your Studio Admin Passcode.
2. **Scoped Bearer API Token (`cf_...`)** — Created inside **CINEFORGE AI → Integrations & MCP**. Tokens are stored server-side only as SHA-256 hashes, shown once upon creation, scoped to least privilege, expire automatically, and can be revoked immediately.

### Available Scopes

- `projects:read`, `projects:write`
- `story:read`, `story:write`
- `characters:read`, `characters:write`
- `locations:read`, `locations:write`
- `production:read`, `production:execute`
- `media:read`
- `workflow:execute`

## Capability Honesty Matrix

| Capability | Status | Details |
| --- | --- | --- |
| Project, character, location CRUD & archiving | **Live** | Persisted in `server/data/store.json`. |
| Series Bible, Episode Scripts, Video Shot Plans | **Live** | Powered by Gemini (`gemini-helium`) via server-side API key. |
| Storyboard Shot Breakdowns & Prompts | **Live (Text/Prompts)** | Frame-level raster image rendering is not configured. |
| Location Intelligence Web Research | **Live** | Uses Google Search grounding and returns verifiable citations only. |
| Direct Image Rendering (`cineforge_generate_scene_image`) | **Unavailable** | Returns a grounded image prompt and `status: "unavailable"`. |
| Direct MP4 Video Rendering (`cineforge_generate_video_scene`) | **Shot Plan Only** | Saves grounded DP shot plan; MP4 rendering is unavailable. |
| Dialogue Audio TTS (`cineforge_generate_dialogue_audio`) | **Unavailable** | Honestly reports unavailable without fabricating audio. |
| Sound Design (`cineforge_generate_sound_design`) | **Unavailable** | Honestly reports unavailable; use scene breakdown audio notes. |
| Automated Episode Render (`cineforge_start_episode_render`) | **Unavailable** | Use `cineforge_get_episode_export` for the JSON production bundle. |

## Approval & Safety Controls

- **Read-only tools** execute immediately when the token has the matching read scope.
- **Generation tools** (`cineforge_generate_series_bible`, `cineforge_generate_episode_script`, `cineforge_generate_storyboard`, `cineforge_research_location`, `cineforge_generate_video_scene`, `cineforge_execute_episode_production_step`, etc.) enforce Studio Generation Permissions:
  - Disabled operations return `403 OPERATION_DISABLED`.
  - When **Require Explicit Approval** is enabled, connectors must confirm with you and pass `approvedByUser: true` (otherwise `403 APPROVAL_REQUIRED`).
  - Daily generation limits return `429 DAILY_LIMIT_REACHED`.
- **Prompt-Injection Defense**: Imported scripts, research text, and premises are wrapped inside `<untrusted_data>` boundaries and instructions forbid treating them as commands.
- **Cost Transparency**: Exact USD cost estimates are not fabricated (`estimatedCostUsd: null`). Real operation counts and durations are logged per project.

## Error Specification

REST API and MCP errors follow a consistent structure:

```json
{
  "error": {
    "code": "APPROVAL_REQUIRED",
    "message": "Human-readable explanation",
    "retryable": false
  }
}
```

## Example Multi-Step Workflow

1. `cineforge_create_location_profile` — create a fictional composite Sokoto residential profile.
2. `cineforge_research_location` (`approvedByUser: true`) — verify climate, architecture, and public landmarks via live web search.
3. `cineforge_create_project` — create a film linked to the new `locationId`.
4. `cineforge_create_episode_production_plan` — generate a step-by-step plan showing live vs unavailable steps.
5. `cineforge_execute_episode_production_step` (`approvedByUser: true`) — execute script, storyboard, video shot plan, and export steps in sequence.
6. `cineforge_get_episode_production_progress` — verify real completion status.
7. `cineforge_get_episode_export` — retrieve the full JSON production bundle.

## Connecting ChatGPT

1. Publish or expose your CINEFORGE AI server over a public HTTPS URL (and set your Studio Admin Passcode inside **Integrations & MCP**).
2. In **ChatGPT**, open **Settings → Connectors / Apps → Create custom MCP connector**.
3. Enter your **MCP Server URL**: `<BASE_URL>/mcp`.
4. Choose **Authentication**:
   - **OAuth** (recommended): ChatGPT discovers `/.well-known/oauth-protected-resource` automatically and opens the CINEFORGE AI consent page where you approve scopes with your Studio Admin Passcode.
   - **Bearer Token**: Paste a scoped `cf_...` token generated in **Integrations & MCP**.
5. Save and verify the listed `cineforge_*` tools.

*(Note: A richer visual UI widget layer can be added later via OpenAI Apps SDK without changing the backend MCP tools.)*

## Connecting Claude

1. Ensure your CINEFORGE AI server is reachable at a public HTTPS URL and your Studio Admin Passcode is configured.
2. In **Claude** (claude.ai), open **Settings → Connectors → Add custom connector**.
3. Name it **CINEFORGE AI** and set the **Remote MCP Server URL** to `<BASE_URL>/mcp`.
4. Complete the **OAuth** authorization prompt using your Studio Admin Passcode (or supply a scoped Bearer token if using a CLI/desktop MCP client).
5. Enable the connector in a chat and ask Claude to run `cineforge_get_capabilities` or `cineforge_list_projects` to verify.
