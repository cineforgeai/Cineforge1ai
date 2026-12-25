import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import {
  attemptCharacterImageRender,
  classifyAiError,
  discoverLocationReferencesAI,
  generateCastingCandidatesAI,
  generateCharacterDossierAI,
  generateCharacterViewPlanAI,
  generatePosterConceptAI,
  generateStoryPackage,
  generateStoryboardAI,
  generateVideoShotPlanAI,
  isGeminiConfigured,
  researchCurrentAffairsAI,
  researchGroundedTopicAI,
  researchLocationAI,
} from './ai';
import { CostBlockedError, evaluateCostEligibility, getCostPolicySummary, isSearchGroundingAllowed } from './costGuard';
import {
  clearGroundingCache,
  evaluateGroundingGuard,
  executeGroundedResearch,
  listGroundingCacheSummary,
} from './grounding';
import { getAiClient, DEFAULT_MODEL } from './ai';
import {
  DriveApiError,
  backupProjectZipToDrive,
  downloadDriveFileBuffer,
  ensureProjectFolder,
  extractBearerToken,
  getDriveAccountAndQuota,
  getLocalDriveStatusSummary,
  initResumableUploadSession,
  restoreBackupFromDrive,
  retryFailedDriveQueue,
  revokeDriveAccess,
  syncProjectToDrive,
  testDriveReadWrite,
  uploadFileToDriveWithSafeguards,
  uploadResumableChunk,
} from './driveService';
import {
  buildAllServerAssetsZipBuffer,
  buildAssetManifest,
  buildProjectZipBuffer,
  deleteLocalAsset,
  getRuntimeStorageStatus,
  listLocalAssets,
  readLocalAsset,
  restoreProjectFromZipBuffer,
  saveLocalAssetFromDataUrl,
} from './assets';
import { listImageProviders } from './imageProviders';
import { registerGitHubRoutes } from './githubRoutes';
import { listJobs } from './jobs';
import { MCP_TOOL_CATALOG } from './mcp';
import { buildOpenApiSpec } from './openapi';
import {
  claimAdminPasscode,
  countGenerationsToday,
  createRateLimiter,
  isAdminClaimAllowed,
  isAdminConfigured,
  issueStoredToken,
  recordAuditLog,
  requireAuth,
  resolveAuthFromRequest,
  revokeStoredTokenById,
  sanitizeTokenForClient,
  verifyAdminPasscode,
  type AuthedRequest,
} from './security';
import {
  ServiceError,
  archiveProject,
  assignLocationToScene,
  cancelProductionJob,
  createCharacter,
  createEpisodeProductionPlan,
  createLocationProfile,
  createProject,
  executeEpisodeProductionStep,
  generateDialogueAudio,
  generateEpisodeScript,
  generateSceneImage,
  generateSeriesBible,
  generateSoundDesign,
  generateStoryboard,
  generateVideoScene,
  getCharacter,
  getCharacterReferences,
  getEpisode,
  getEpisodeExport,
  getEpisodeProductionProgress,
  getEpisodeScript,
  getLocationProfile,
  getLocationVisualReferences,
  getMediaDetails,
  getProductionJobStatus,
  getProject,
  getProjectProductionStatus,
  getStoryboard,
  getStudioCapabilities,
  listCharacters,
  listLocationProfiles,
  listMedia,
  listProjects,
  researchLocationProfile,
  startEpisodeRender,
  updateCharacter,
  updateProject,
  updateScript,
} from './services';
import {
  ALL_SCOPES,
  DEFAULT_CONNECTOR_SCOPES,
  getPublicBaseUrl,
  getStoreSummary,
  loadStore,
  mutateStore,
  type TokenScope,
} from './store';

function handleRouteError(res: Response, err: unknown, fallback = 'Request failed.') {
  if (err instanceof ServiceError) {
    return res.status(err.status).json({
      error: {
        code: err.code,
        message: err.message,
        retryable: err.retryable,
        details: err.details,
      },
    });
  }
  if (err instanceof z.ZodError) {
    return res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request payload.',
        retryable: false,
        details: err.issues,
      },
    });
  }
  const msg = err instanceof Error ? err.message : fallback;
  return res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: msg, retryable: false },
  });
}

function handleLegacyAiError(res: Response, error: any, fallbackMessage: string) {
  console.error(fallbackMessage, error);
  const classified = classifyAiError(error);
  return res.status(classified.status).json({
    error: classified.message,
    code: classified.code,
    retryable: classified.retryable,
  });
}

const ROUTES_DIR = path.dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = path.resolve(ROUTES_DIR, 'data', 'assets');
const SAFE_ASSET_NAME_RE = /^[a-f0-9-]{16,64}\.(png|jpg|jpeg|webp)$/i;
const ALLOWED_IMAGE_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

function ensureAssetsDir(): string {
  if (!fs.existsSync(ASSETS_DIR)) {
    fs.mkdirSync(ASSETS_DIR, { recursive: true, mode: 0o700 });
  }
  return ASSETS_DIR;
}

const authRateLimit = createRateLimiter({
  name: 'auth',
  maxRequests: 20,
  windowMs: 60_000,
});

const apiRateLimit = createRateLimiter({
  name: 'api_v1',
  maxRequests: 120,
  windowMs: 60_000,
  keyFn: (req) => (req as AuthedRequest).auth?.tokenId || req.ip || 'unknown',
});

export function registerApiRoutes(app: Express): void {
  // ---------------- PUBLIC HEALTH & DOCS ----------------
  app.get('/api/health', (req: Request, res: Response) => {
    const baseUrl = getPublicBaseUrl(req);
    res.json({
      status: 'ok',
      service: 'cineforge-ai',
      version: '1.0.0',
      timestamp: new Date().toISOString(),
      endpoints: {
        mcp: `${baseUrl}/mcp`,
        openapi: `${baseUrl}/api/openapi.json`,
        oauthProtectedResource: `${baseUrl}/.well-known/oauth-protected-resource`,
        oauthAuthorizationServer: `${baseUrl}/.well-known/oauth-authorization-server`,
        restApiBase: `${baseUrl}/api/v1`,
      },
      capabilities: getStudioCapabilities(),
      costPolicy: {
        zeroBudgetMode: getCostPolicySummary().zeroBudgetMode,
        maxPermittedChargeUsd: 0,
      },
      toolCount: MCP_TOOL_CATALOG.length,
      summary: getStoreSummary(),
    });
  });

  app.get('/api/cost-policy', (_req: Request, res: Response) => {
    res.json(getCostPolicySummary());
  });

  // ---------------- GITHUB PRIVATE REPO BACKUP (ZERO-BUDGET OAUTH / SERVER PAT) ----------------
  registerGitHubRoutes(app);

  // ---------------- GOOGLE DRIVE PERSISTENT STORAGE (ZERO-BUDGET OAUTH) ----------------
  const handleDriveErr = (res: Response, err: unknown) => {
    if (err instanceof DriveApiError) {
      return res.status(err.status).json({
        error: err.message,
        code: err.code,
        reauthRequired: err.reauthRequired,
        quotaExceeded: err.quotaExceeded,
      });
    }
    const msg = err instanceof Error ? err.message : 'Google Drive operation failed.';
    return res.status(500).json({ error: msg, code: 'DRIVE_INTERNAL_ERROR' });
  };

  app.get('/api/drive/status', (_req: Request, res: Response) => {
    return res.json(getLocalDriveStatusSummary());
  });

  app.put('/api/drive/preferences', (req: Request, res: Response) => {
    const schema = z.object({
      autoSyncEnabled: z.boolean().optional(),
      allowLargeVideos: z.boolean().optional(),
      warnLowQuotaPercent: z.number().int().min(50).max(99).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid Drive storage preferences.' });
    }
    mutateStore((s) => {
      if (!s.driveMeta) return;
      if (parsed.data.autoSyncEnabled !== undefined) {
        s.driveMeta.preferences.autoSyncEnabled = parsed.data.autoSyncEnabled;
      }
      if (parsed.data.allowLargeVideos !== undefined) {
        s.driveMeta.preferences.allowLargeVideos = parsed.data.allowLargeVideos;
      }
      if (parsed.data.warnLowQuotaPercent !== undefined) {
        s.driveMeta.preferences.warnLowQuotaPercent = parsed.data.warnLowQuotaPercent;
      }
    });
    return res.json(getLocalDriveStatusSummary());
  });

  app.post('/api/drive/account', async (req: Request, res: Response) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const measureFolder = Boolean(req.body?.measureFolder);
      const info = await getDriveAccountAndQuota(token, { measureFolder });
      return res.json({ ...info, summary: getLocalDriveStatusSummary() });
    } catch (err) {
      return handleDriveErr(res, err);
    }
  });

  app.post('/api/drive/test-rw', async (req: Request, res: Response) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const result = await testDriveReadWrite(token);
      return res.json(result);
    } catch (err) {
      return handleDriveErr(res, err);
    }
  });

  app.post('/api/drive/ensure-folders', async (req: Request, res: Response) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const schema = z.object({
        projectId: z.string().min(1).max(120),
        projectTitle: z.string().min(1).max(160),
        neededSubfolders: z.array(z.string().max(60)).optional(),
        episodeNumbers: z.array(z.number().int().min(1).max(999)).optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid folder request.' });
      }
      const tree = await ensureProjectFolder(
        token,
        parsed.data.projectId,
        parsed.data.projectTitle,
        parsed.data.neededSubfolders || ['Project Metadata', 'Scripts', 'Character Library', 'Location Library', 'Backups'],
        parsed.data.episodeNumbers || []
      );
      return res.json({ success: true, tree });
    } catch (err) {
      return handleDriveErr(res, err);
    }
  });

  app.post('/api/drive/upload', async (req: Request, res: Response) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const schema = z.object({
        projectId: z.string().min(1).max(120),
        projectTitle: z.string().min(1).max(160),
        category: z.enum([
          'metadata', 'series_bible', 'script', 'storyboard', 'casting',
          'character_reference', 'location', 'audio', 'video', 'final_export',
          'asset', 'backup', 'archive',
        ]),
        subfolder: z.string().min(1).max(60),
        fileName: z.string().min(1).max(160),
        mimeType: z.string().min(3).max(120),
        base64Data: z.string().min(4).max(20_000_000),
        logicalKey: z.string().min(1).max(160),
        protected: z.boolean().optional(),
        allowLargeVideo: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid upload payload.' });
      }
      const buffer = Buffer.from(parsed.data.base64Data, 'base64');
      const tree = await ensureProjectFolder(token, parsed.data.projectId, parsed.data.projectTitle, [parsed.data.subfolder]);
      const result = await uploadFileToDriveWithSafeguards({
        accessToken: token,
        projectId: parsed.data.projectId,
        category: parsed.data.category,
        logicalKey: parsed.data.logicalKey,
        fileName: parsed.data.fileName,
        mimeType: parsed.data.mimeType,
        parentFolderId: tree.subfolders[parsed.data.subfolder],
        buffer,
        protected: parsed.data.protected,
        allowLargeVideo: parsed.data.allowLargeVideo,
      });
      return res.status(201).json({ success: true, ...result });
    } catch (err) {
      return handleDriveErr(res, err);
    }
  });

  app.post('/api/drive/resumable/init', async (req: Request, res: Response) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const schema = z.object({
        projectId: z.string().min(1).max(120),
        projectTitle: z.string().min(1).max(160),
        subfolder: z.string().min(1).max(60),
        fileName: z.string().min(1).max(160),
        mimeType: z.string().min(3).max(120),
        totalBytes: z.number().int().min(1),
        allowLargeVideo: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid resumable init payload.' });
      }
      const tree = await ensureProjectFolder(token, parsed.data.projectId, parsed.data.projectTitle, [parsed.data.subfolder]);
      const session = await initResumableUploadSession({
        accessToken: token,
        fileName: parsed.data.fileName,
        mimeType: parsed.data.mimeType,
        parentId: tree.subfolders[parsed.data.subfolder],
        totalBytes: parsed.data.totalBytes,
        allowLargeVideo: parsed.data.allowLargeVideo,
      });
      return res.json({ success: true, ...session, parentFolderId: tree.subfolders[parsed.data.subfolder] });
    } catch (err) {
      return handleDriveErr(res, err);
    }
  });

  app.put('/api/drive/resumable/chunk', async (req: Request, res: Response) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const schema = z.object({
        sessionUri: z.string().min(10),
        chunkBase64: z.string().min(4),
        startByte: z.number().int().min(0),
        totalBytes: z.number().int().min(1),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid resumable chunk payload.' });
      }
      const chunk = Buffer.from(parsed.data.chunkBase64, 'base64');
      const result = await uploadResumableChunk({
        accessToken: token,
        sessionUri: parsed.data.sessionUri,
        chunk,
        startByte: parsed.data.startByte,
        totalBytes: parsed.data.totalBytes,
      });
      return res.json(result);
    } catch (err) {
      return handleDriveErr(res, err);
    }
  });

  app.post('/api/drive/sync-project', async (req: Request, res: Response) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const schema = z.object({
        project: z.any().optional(),
        projectId: z.string().optional(),
        locations: z.array(z.any()).optional(),
        includeEphemeralAssets: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid project sync payload.' });
      }
      const store = loadStore();
      const project =
        parsed.data.project ||
        store.projects.find((p) => p.id === parsed.data.projectId) ||
        store.projects[0];
      if (!project) {
        return res.status(404).json({ error: 'Project not found.' });
      }
      const locations = Array.isArray(parsed.data.locations) ? parsed.data.locations : store.locations;
      const result = await syncProjectToDrive({
        accessToken: token,
        project,
        locations,
        includeEphemeralAssets: parsed.data.includeEphemeralAssets !== false,
      });
      return res.json({ success: true, ...result, summary: getLocalDriveStatusSummary() });
    } catch (err) {
      return handleDriveErr(res, err);
    }
  });

  app.post('/api/drive/backup-zip', async (req: Request, res: Response) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const store = loadStore();
      const project = req.body?.project || store.projects.find((p) => p.id === req.body?.projectId) || store.projects[0];
      if (!project) {
        return res.status(404).json({ error: 'Project not found.' });
      }
      const locations = Array.isArray(req.body?.locations) ? req.body.locations : store.locations;
      const backup = await backupProjectZipToDrive({ accessToken: token, project, locations });
      return res.status(201).json({ success: true, backup, summary: getLocalDriveStatusSummary() });
    } catch (err) {
      return handleDriveErr(res, err);
    }
  });

  app.get('/api/drive/backups', (_req: Request, res: Response) => {
    const summary = getLocalDriveStatusSummary();
    return res.json({ backups: summary.backups });
  });

  app.post('/api/drive/restore-preview', async (req: Request, res: Response) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const driveFileId = String(req.body?.driveFileId || '').trim();
      if (!driveFileId) return res.status(400).json({ error: 'driveFileId is required.' });
      const preview = await restoreBackupFromDrive({
        accessToken: token,
        driveFileId,
        previewOnly: true,
      });
      return res.json({ success: true, preview });
    } catch (err) {
      return handleDriveErr(res, err);
    }
  });

  app.post('/api/drive/restore-confirm', async (req: Request, res: Response) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const driveFileId = String(req.body?.driveFileId || '').trim();
      if (!driveFileId) return res.status(400).json({ error: 'driveFileId is required.' });
      const restored = await restoreBackupFromDrive({
        accessToken: token,
        driveFileId,
        previewOnly: false,
        persistToServerStore: Boolean(req.body?.persistToServerStore),
      });
      return res.status(201).json({ success: true, ...restored });
    } catch (err) {
      return handleDriveErr(res, err);
    }
  });

  app.post('/api/drive/migrate-assets', async (req: Request, res: Response) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const store = loadStore();
      const project = req.body?.project || store.projects.find((p) => p.id === req.body?.projectId) || store.projects[0];
      if (!project) return res.status(404).json({ error: 'Project not found.' });
      const locations = Array.isArray(req.body?.locations) ? req.body.locations : store.locations;
      const result = await syncProjectToDrive({
        accessToken: token,
        project,
        locations,
        includeEphemeralAssets: true,
      });
      return res.json({ success: true, ...result, summary: getLocalDriveStatusSummary() });
    } catch (err) {
      return handleDriveErr(res, err);
    }
  });

  app.post('/api/drive/file/:fileId/download', async (req: Request, res: Response) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const file = await downloadDriveFileBuffer(token, String(req.params.fileId || ''));
      res.setHeader('Content-Type', file.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${file.name.replace(/"/g, '')}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(file.buffer);
    } catch (err) {
      return handleDriveErr(res, err);
    }
  });

  app.post('/api/drive/revoke', async (req: Request, res: Response) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const result = await revokeDriveAccess(token);
      return res.json(result);
    } catch (err) {
      return handleDriveErr(res, err);
    }
  });

  app.post('/api/drive/retry-queue', async (req: Request, res: Response) => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const store = loadStore();
      const projects = Array.isArray(req.body?.projects) ? req.body.projects : store.projects;
      const locations = Array.isArray(req.body?.locations) ? req.body.locations : store.locations;
      const result = await retryFailedDriveQueue({
        accessToken: token,
        projects,
        locations,
      });
      return res.json({ success: true, ...result, summary: getLocalDriveStatusSummary() });
    } catch (err) {
      return handleDriveErr(res, err);
    }
  });

  app.post('/api/cost-policy/check', (req: Request, res: Response) => {
    const schema = z.object({
      provider: z.string().min(1).max(80),
      model: z.string().min(1).max(120),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return handleRouteError(res, parsed.error);
    }
    return res.json(evaluateCostEligibility(parsed.data));
  });

  app.get('/api/image-providers', (_req: Request, res: Response) => {
    res.json({
      zeroBudgetMode: getCostPolicySummary().zeroBudgetMode,
      maxPermittedChargeUsd: 0,
      providers: listImageProviders(),
    });
  });

  // ---------------- GOOGLE SEARCH GROUNDING GUARD & DASHBOARD ----------------
  app.get('/api/grounding/status', (_req: Request, res: Response) => {
    return res.json(evaluateGroundingGuard());
  });

  app.get('/api/grounding/cache', (_req: Request, res: Response) => {
    const entries = listGroundingCacheSummary();
    return res.json({ count: entries.length, entries });
  });

  app.delete('/api/grounding/cache', (_req: Request, res: Response) => {
    const cleared = clearGroundingCache();
    recordAuditLog({
      actor: 'studio_admin',
      actorType: 'admin',
      action: 'grounding_cache_cleared',
      outcome: 'completed',
      detail: `Cleared ${cleared} cached grounded research entry(s).`,
    });
    return res.json({ cleared });
  });

  app.post('/api/grounding/test', async (_req: Request, res: Response) => {
    const preGuard = evaluateGroundingGuard({ estimatedQueries: 1 });
    if (!preGuard.allowed) {
      // Still route through executeGroundedResearch so audit + blockedAttemptsTotal record properly
      try {
        await executeGroundedResearch({
          mode: 'location_intelligence',
          researchQuestion: 'Controlled zero-cost grounding test: Sokoto State Nigeria climate zone',
          context: { test: true },
          factClassifications: ['verified_fact'],
          bypassCache: true,
          actor: 'settings_test_grounding',
          executeCall: async () => {
            throw new Error('Should never execute while fail-closed guard blocks grounding.');
          },
        });
      } catch (err: any) {
        return res.status(403).json({
          executed: false,
          status: 'blocked_fail_closed',
          code: 'ZERO_BUDGET_BLOCKED',
          message: err?.message || 'Google Search grounding blocked by fail-closed zero-budget guard.',
          guard: evaluateGroundingGuard(),
        });
      }
    }

    try {
      const ai = getAiClient();
      const result = await executeGroundedResearch({
        mode: 'location_intelligence',
        researchQuestion: 'Controlled zero-cost grounding test: Sokoto State Nigeria climate zone',
        context: { test: true },
        factClassifications: ['verified_fact'],
        bypassCache: true,
        actor: 'settings_test_grounding',
        executeCall: async () => {
          const interaction = await ai.interactions.create({
            model: DEFAULT_MODEL,
            input: 'In one sentence, state the climate classification of Sokoto State, Nigeria, citing a web source.',
            tools: [{ type: 'google_search' }],
            store: false,
          });
          return {
            interaction,
            parsedPayload: { answer: interaction.output_text || '' },
          };
        },
      });
      return res.json({
        executed: true,
        status: 'completed',
        result,
        guard: evaluateGroundingGuard(),
      });
    } catch (error: any) {
      if (error instanceof CostBlockedError || error?.code === 'ZERO_BUDGET_BLOCKED') {
        return res.status(403).json({
          executed: false,
          status: 'blocked_fail_closed',
          code: 'ZERO_BUDGET_BLOCKED',
          message: error.message,
          guard: evaluateGroundingGuard(),
        });
      }
      return res.status(503).json({
        executed: false,
        status: 'error',
        message: error?.message || 'Controlled grounding test failed.',
        guard: evaluateGroundingGuard(),
      });
    }
  });

  app.get('/api/infrastructure-status', (_req: Request, res: Response) => {
    const storage = getRuntimeStorageStatus();
    const policy = getCostPolicySummary();
    return res.json({
      checkedAt: new Date().toISOString(),
      storage,
      costPolicy: {
        zeroBudgetMode: policy.zeroBudgetMode,
        maxPermittedChargeUsd: policy.maxPermittedChargeUsd,
        searchGroundingBlocked: policy.searchGroundingBlocked,
      },
      gemini: {
        configured: isGeminiConfigured(),
        modelId: 'gemini-helium',
        verifiedModelRegistryName: 'models/gemini-helium',
        alternateAlias: 'models/gemini-4-helium',
        inputTokenLimit: 1048576,
        outputTokenLimit: 65536,
        googleCloudProjectExposed: Boolean(process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT),
        billingStatusVerifiableFromApp: false,
        freeTierNote:
          'Exact model ID is available on the configured API key, but Cloud Billing linkage cannot be inspected from inside the container. Verify project tier in Google AI Studio > API Keys.',
        searchGroundingStatus: isSearchGroundingAllowed() ? 'explicitly_enabled' : 'blocked_unverified_cost',
        searchGroundingPricingNote:
          'Google Search grounding includes a free monthly allowance (5,000 queries/month on eligible tiers) and bills $14.00 per 1,000 grounding queries beyond it (counted per search query). Blocked by default.',
        rateLimitNote:
          'If free-tier quota or RPM is exhausted, HTTP 429 pauses the affected operation with zero paid fallback.',
      },
    });
  });

  app.get('/api/assets', (_req: Request, res: Response) => {
    return res.json({
      storage: getRuntimeStorageStatus(),
      assets: listLocalAssets(),
    });
  });

  app.get('/api/assets-archive', async (_req: Request, res: Response) => {
    try {
      const { buffer, filename } = await buildAllServerAssetsZipBuffer();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(buffer);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to build asset archive.' });
    }
  });

  app.post('/api/assets/upload', (req: Request, res: Response) => {
    try {
      const schema = z.object({
        dataUrl: z.string().min(30).max(6_500_000),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid image payload.' });
      }
      const saved = saveLocalAssetFromDataUrl(parsed.data.dataUrl);
      const storage = getRuntimeStorageStatus();
      return res.status(201).json({
        success: true,
        ...saved,
        storage: storage.containerStorageEphemeral ? 'ephemeral_cloud_run_disk' : 'local_disk_zero_cost',
        ephemeralWarning: storage.containerStorageEphemeral
          ? 'Uploaded image is on ephemeral Cloud Run disk. Download a ZIP backup to keep it permanently.'
          : undefined,
      });
    } catch (err: any) {
      const msg = err?.message || 'Failed to save uploaded image.';
      const status = msg.includes('4 MB') ? 413 : msg.includes('Only PNG') ? 400 : 500;
      return res.status(status).json({ error: msg });
    }
  });

  app.get('/api/assets/:filename', (req: Request, res: Response) => {
    const filename = String(req.params.filename || '');
    if (!SAFE_ASSET_NAME_RE.test(filename)) {
      return res.status(400).json({ error: 'Invalid asset filename.' });
    }
    const item = readLocalAsset(filename);
    if (!item) {
      return res.status(404).json({ error: 'Asset not found.' });
    }
    res.setHeader('Content-Type', item.info.mimeType);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(item.fullPath);
  });

  app.delete('/api/assets/:filename', (req: Request, res: Response) => {
    const filename = String(req.params.filename || '');
    if (!SAFE_ASSET_NAME_RE.test(filename)) {
      return res.status(400).json({ error: 'Invalid asset filename.' });
    }
    const deleted = deleteLocalAsset(filename);
    if (!deleted) {
      return res.status(404).json({ error: 'Asset not found.' });
    }
    return res.json({ deleted: true, filename });
  });

  app.get('/api/export/project/:projectId', (req: Request, res: Response) => {
    const store = loadStore();
    const project = store.projects.find((p) => p.id === req.params.projectId);
    if (!project) {
      return res.status(404).json({ error: 'Project not found.' });
    }
    const assetManifest = buildAssetManifest(project, store.locations);
    return res.json({
      schemaVersion: '1.0',
      exportedAt: new Date().toISOString(),
      zeroBudgetMode: true,
      maxPermittedChargeUsd: 0,
      runtimeStorage: getRuntimeStorageStatus(),
      project,
      locations: store.locations,
      assetManifest,
      localProductionTools: {
        ffmpegConcatCommand: 'ffmpeg -f concat -safe 0 -i clips.txt -c copy episode_master.mp4',
        kdenliveNote: 'Import local clips and dialogue audio into Kdenlive (free & open-source) for editing, subtitles, and color grading.',
        audacityNote: 'Record or edit voice-over / room tone WAV files in Audacity (free & open-source).',
      },
    });
  });

  app.get('/api/export/project/:projectId/zip', async (req: Request, res: Response) => {
    try {
      const store = loadStore();
      const project = store.projects.find((p) => p.id === req.params.projectId);
      if (!project) {
        return res.status(404).json({ error: 'Project not found.' });
      }
      const { buffer, filename, embeddedAssetsCount } = await buildProjectZipBuffer(
        project,
        store.locations
      );
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('X-Cineforge-Assets-Count', String(embeddedAssetsCount));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(buffer);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to build project ZIP archive.' });
    }
  });

  app.post('/api/export/project-zip', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        project: z.any(),
        locations: z.array(z.any()).optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success || !parsed.data.project?.title) {
        return res.status(400).json({ error: 'Valid project object with title is required.' });
      }
      const { buffer, filename, embeddedAssetsCount } = await buildProjectZipBuffer(
        parsed.data.project,
        parsed.data.locations || []
      );
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('X-Cineforge-Assets-Count', String(embeddedAssetsCount));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(buffer);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Failed to build project ZIP archive.' });
    }
  });

  app.post('/api/import/project-zip', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        zipBase64: z.string().min(20).max(36_000_000),
        persistToServerStore: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: 'Invalid ZIP archive payload.' });
      }
      const zipBuffer = Buffer.from(parsed.data.zipBase64, 'base64');
      if (zipBuffer.length === 0 || zipBuffer.length > 26 * 1024 * 1024) {
        return res.status(413).json({ error: 'ZIP archive must be under 26 MB.' });
      }
      const result = await restoreProjectFromZipBuffer(zipBuffer);

      if (parsed.data.persistToServerStore) {
        mutateStore((store) => {
          store.projects.unshift(result.project);
          for (const loc of result.locations) {
            if (loc?.id && !store.locations.some((l) => l.id === loc.id)) {
              store.locations.push(loc);
            }
          }
        });
      }

      recordAuditLog({
        actor: 'studio_admin',
        actorType: 'admin',
        action: 'project_zip_restored',
        projectId: result.project.id,
        outcome: 'completed',
        detail: `Restored "${result.project.title}" with ${result.restoredAssets.length} image asset(s).`,
      });

      return res.status(201).json({
        success: true,
        ...result,
      });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || 'Failed to restore project archive.' });
    }
  });

  app.get('/api/openapi.json', (req: Request, res: Response) => {
    res.json(buildOpenApiSpec(getPublicBaseUrl(req)));
  });

  app.get('/api/mcp/tools', (_req: Request, res: Response) => {
    res.json({
      tools: MCP_TOOL_CATALOG,
      capabilities: getStudioCapabilities(),
      availableScopes: ALL_SCOPES.filter((s) => s !== 'admin'),
      defaultScopes: DEFAULT_CONNECTOR_SCOPES,
    });
  });

  // ---------------- ADMIN AUTH & SESSION ----------------
  app.get('/api/auth/status', (req: Request, res: Response) => {
    const auth = resolveAuthFromRequest(req);
    res.json({
      adminConfigured: isAdminConfigured(),
      claimAllowed: isAdminClaimAllowed(),
      envPasscodeSet: Boolean(process.env.CINEFORGE_ADMIN_PASSCODE?.trim()),
      authenticated: Boolean(auth?.authenticated),
      actor: auth?.actor || null,
      scopes: auth?.scopes || [],
    });
  });

  app.post('/api/auth/claim-admin', authRateLimit, (req: Request, res: Response) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    const claimed = claimAdminPasscode(passcode);
    if (!claimed.ok) {
      return res.status(409).json({
        error: { code: 'CLAIM_REJECTED', message: claimed.error || 'Unable to claim admin.', retryable: false },
      });
    }
    const session = issueStoredToken({
      name: 'Studio Admin Session',
      kind: 'admin_session',
      prefix: 'cfsess',
      scopes: [...ALL_SCOPES],
      ttlSeconds: 12 * 3600,
    });
    recordAuditLog({
      actor: 'studio_admin',
      actorType: 'admin',
      action: 'admin_claimed',
      outcome: 'completed',
      ip: req.ip,
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({
      sessionToken: session.rawToken,
      expiresAt: session.record.expiresAt,
      scopes: session.record.scopes,
    });
  });

  app.post('/api/auth/login', authRateLimit, (req: Request, res: Response) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
    if (!isAdminConfigured()) {
      return res.status(409).json({
        error: {
          code: 'ADMIN_NOT_CLAIMED',
          message: 'Studio passcode has not been configured yet. Create one first.',
          retryable: false,
        },
      });
    }
    if (!verifyAdminPasscode(passcode)) {
      recordAuditLog({
        actor: 'anonymous',
        actorType: 'anonymous',
        action: 'admin_login',
        outcome: 'denied',
        detail: 'Invalid passcode.',
        ip: req.ip,
      });
      return res.status(401).json({
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid studio passcode.', retryable: false },
      });
    }
    const session = issueStoredToken({
      name: 'Studio Admin Session',
      kind: 'admin_session',
      prefix: 'cfsess',
      scopes: [...ALL_SCOPES],
      ttlSeconds: 12 * 3600,
    });
    recordAuditLog({
      actor: 'studio_admin',
      actorType: 'admin',
      action: 'admin_login',
      outcome: 'allowed',
      ip: req.ip,
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      sessionToken: session.rawToken,
      expiresAt: session.record.expiresAt,
      scopes: session.record.scopes,
    });
  });

  app.post('/api/auth/logout', requireAuth('admin'), (req: AuthedRequest, res: Response) => {
    if (req.auth?.tokenId) {
      revokeStoredTokenById(req.auth.tokenId);
    }
    recordAuditLog({
      actor: req.auth?.actor || 'studio_admin',
      actorType: 'admin',
      action: 'admin_logout',
      outcome: 'completed',
      ip: req.ip,
    });
    return res.json({ loggedOut: true });
  });

  // ---------------- TOKEN & OAUTH CLIENT MANAGEMENT (ADMIN) ----------------
  app.get('/api/auth/tokens', requireAuth('admin'), (_req: AuthedRequest, res: Response) => {
    const store = loadStore();
    const tokens = store.tokens
      .filter((t) => t.kind !== 'admin_session')
      .map(sanitizeTokenForClient)
      .reverse();
    const oauthClients = store.oauthClients.map((c) => ({
      clientId: c.clientId,
      clientName: c.clientName,
      redirectUris: c.redirectUris,
      createdAt: c.createdAt,
    }));
    res.json({ tokens, oauthClients });
  });

  app.post('/api/auth/tokens', requireAuth('admin'), (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      name: z.string().min(1).max(80),
      scopes: z.array(z.string()).optional(),
      expiresInDays: z.number().int().min(1).max(365).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return handleRouteError(res, parsed.error);
    }
    const requestedScopes = (parsed.data.scopes || DEFAULT_CONNECTOR_SCOPES).filter(
      (s): s is TokenScope => ALL_SCOPES.includes(s as TokenScope) && s !== 'admin'
    );
    const ttlSeconds = parsed.data.expiresInDays
      ? parsed.data.expiresInDays * 24 * 3600
      : 90 * 24 * 3600;
    const issued = issueStoredToken({
      name: parsed.data.name,
      kind: 'api_token',
      prefix: 'cf',
      scopes: requestedScopes.length ? requestedScopes : [...DEFAULT_CONNECTOR_SCOPES],
      ttlSeconds,
    });
    recordAuditLog({
      actor: req.auth!.actor,
      actorType: 'admin',
      action: 'token_created',
      resource: issued.record.id,
      scopes: issued.record.scopes,
      outcome: 'completed',
      detail: `Created token "${issued.record.name}"`,
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(201).json({
      rawToken: issued.rawToken,
      token: sanitizeTokenForClient(issued.record),
      notice: 'Copy this token now — it will not be shown again.',
    });
  });

  app.delete('/api/auth/tokens/:tokenId', requireAuth('admin'), (req: AuthedRequest, res: Response) => {
    const revoked = revokeStoredTokenById(req.params.tokenId);
    if (!revoked) {
      return res.status(404).json({
        error: { code: 'TOKEN_NOT_FOUND', message: 'Token not found or already revoked.', retryable: false },
      });
    }
    recordAuditLog({
      actor: req.auth!.actor,
      actorType: 'admin',
      action: 'token_revoked',
      resource: req.params.tokenId,
      outcome: 'completed',
    });
    return res.json({ revoked: true, tokenId: req.params.tokenId });
  });

  // ---------------- PERMISSIONS, USAGE, JOBS, AUDIT LOGS (ADMIN) ----------------
  app.get('/api/settings/permissions', requireAuth('admin'), (_req: AuthedRequest, res: Response) => {
    const store = loadStore();
    res.json({
      permissions: store.permissions,
      generationsUsedToday: countGenerationsToday(),
      capabilities: getStudioCapabilities(),
    });
  });

  app.put('/api/settings/permissions', requireAuth('admin'), (req: AuthedRequest, res: Response) => {
    const schema = z.object({
      allowReadOnlyWithoutApproval: z.boolean().optional(),
      requireApprovalForExpensive: z.boolean().optional(),
      maxDailyGenerations: z.number().int().min(1).max(1000).optional(),
      allowedExpensiveOperations: z.record(z.string(), z.boolean()).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return handleRouteError(res, parsed.error);
    const updated = mutateStore((store) => {
      if (parsed.data.allowReadOnlyWithoutApproval !== undefined) {
        store.permissions.allowReadOnlyWithoutApproval = parsed.data.allowReadOnlyWithoutApproval;
      }
      if (parsed.data.requireApprovalForExpensive !== undefined) {
        store.permissions.requireApprovalForExpensive = parsed.data.requireApprovalForExpensive;
      }
      if (parsed.data.maxDailyGenerations !== undefined) {
        store.permissions.maxDailyGenerations = parsed.data.maxDailyGenerations;
      }
      if (parsed.data.allowedExpensiveOperations) {
        for (const [k, v] of Object.entries(parsed.data.allowedExpensiveOperations)) {
          if (k in store.permissions.allowedExpensiveOperations) {
            (store.permissions.allowedExpensiveOperations as any)[k] = v;
          }
        }
      }
      store.permissions.updatedAt = new Date().toISOString();
      return structuredClone(store.permissions);
    });
    recordAuditLog({
      actor: req.auth!.actor,
      actorType: 'admin',
      action: 'permissions_updated',
      outcome: 'completed',
    });
    res.json({ permissions: updated });
  });

  app.get('/api/audit-logs', requireAuth('admin'), (_req: AuthedRequest, res: Response) => {
    const store = loadStore();
    res.json({ logs: [...store.auditLogs].reverse().slice(0, 150) });
  });

  app.get('/api/usage', requireAuth('admin'), (_req: AuthedRequest, res: Response) => {
    const store = loadStore();
    res.json({
      generationsUsedToday: countGenerationsToday(),
      maxDailyGenerations: store.permissions.maxDailyGenerations,
      records: [...store.usageRecords].reverse().slice(0, 150),
    });
  });

  app.get('/api/admin/jobs', requireAuth('admin'), (_req: AuthedRequest, res: Response) => {
    res.json({ jobs: listJobs({ limit: 50 }) });
  });

  app.post('/api/admin/jobs/:jobId/cancel', requireAuth('admin'), (req: AuthedRequest, res: Response) => {
    try {
      res.json(cancelProductionJob(req.params.jobId, req.auth!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ---------------- SECURE REST API /api/v1/* (SHARED WITH MCP) ----------------
  app.get('/api/v1/projects', requireAuth('projects:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json({
        projects: listProjects({
          includeArchived: req.query.includeArchived === 'true',
          genre: typeof req.query.genre === 'string' ? req.query.genre : undefined,
          query: typeof req.query.query === 'string' ? req.query.query : undefined,
        }),
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/projects', requireAuth('projects:write'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      const created = createProject(req.body, req.auth!);
      res.status(201).json(created);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/projects/:projectId', requireAuth('projects:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(getProject(req.params.projectId));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.patch('/api/v1/projects/:projectId', requireAuth('projects:write'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(updateProject(req.params.projectId, req.body, req.auth!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/projects/:projectId/archive', requireAuth('projects:write'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(archiveProject(req.params.projectId, req.body?.archived !== false, req.auth!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/projects/:projectId/series-bible', requireAuth('story:write'), apiRateLimit, async (req: AuthedRequest, res: Response) => {
    try {
      const result = await generateSeriesBible(
        { projectId: req.params.projectId, ...req.body },
        req.auth!
      );
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/projects/:projectId/episodes/:episodeNumber/script', requireAuth('story:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(getEpisodeScript(req.params.projectId, Number(req.params.episodeNumber)));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/projects/:projectId/episodes/:episodeNumber/script', requireAuth('story:write'), apiRateLimit, async (req: AuthedRequest, res: Response) => {
    try {
      res.json(
        await generateEpisodeScript(
          { ...req.body, projectId: req.params.projectId, episodeNumber: Number(req.params.episodeNumber) },
          req.auth!
        )
      );
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.put('/api/v1/projects/:projectId/episodes/:episodeNumber/script', requireAuth('story:write'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(
        updateScript(
          {
            projectId: req.params.projectId,
            episodeNumber: Number(req.params.episodeNumber),
            scenes: req.body?.scenes || [],
          },
          req.auth!
        )
      );
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/projects/:projectId/storyboards', requireAuth('story:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      const sc = req.query.sceneNumber ? Number(req.query.sceneNumber) : undefined;
      res.json(getStoryboard(req.params.projectId, sc));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/projects/:projectId/storyboards', requireAuth('story:write'), apiRateLimit, async (req: AuthedRequest, res: Response) => {
    try {
      res.json(await generateStoryboard({ ...req.body, projectId: req.params.projectId }, req.auth!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/characters', requireAuth('characters:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      const pid = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
      res.json({ characters: listCharacters(pid) });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/characters', requireAuth('characters:write'), apiRateLimit, async (req: AuthedRequest, res: Response) => {
    try {
      res.status(201).json(await createCharacter(req.body, req.auth!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/characters/:characterId', requireAuth('characters:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      const pid = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
      res.json(getCharacter(req.params.characterId, pid));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.patch('/api/v1/characters/:characterId', requireAuth('characters:write'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(updateCharacter(req.params.characterId, req.body, req.auth!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/characters/:characterId/references', requireAuth('characters:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      const pid = typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
      res.json(getCharacterReferences(req.params.characterId, pid));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/locations', requireAuth('locations:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json({
        locations: listLocationProfiles({
          country: typeof req.query.country === 'string' ? req.query.country : undefined,
          city: typeof req.query.city === 'string' ? req.query.city : undefined,
          query: typeof req.query.query === 'string' ? req.query.query : undefined,
        }),
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/locations', requireAuth('locations:write'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.status(201).json(createLocationProfile(req.body, req.auth!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/locations/:locationId', requireAuth('locations:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(getLocationProfile(req.params.locationId));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/locations/:locationId/research', requireAuth('locations:write'), apiRateLimit, async (req: AuthedRequest, res: Response) => {
    try {
      res.json(
        await researchLocationProfile(
          { ...req.body, locationId: req.params.locationId },
          req.auth!
        )
      );
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/locations/:locationId/references', requireAuth('locations:read'), apiRateLimit, async (req: AuthedRequest, res: Response) => {
    try {
      res.json(
        await getLocationVisualReferences(
          req.params.locationId,
          req.query.discover === 'true'
        )
      );
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/projects/:projectId/locations/assign', requireAuth('locations:write'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(
        assignLocationToScene({ ...req.body, projectId: req.params.projectId }, req.auth!)
      );
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/production/scene-image', requireAuth('production:execute'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(generateSceneImage(req.body, req.auth!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/production/video-scene', requireAuth('production:execute'), apiRateLimit, async (req: AuthedRequest, res: Response) => {
    try {
      res.json(await generateVideoScene(req.body, req.auth!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/production/dialogue-audio', requireAuth('production:execute'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(generateDialogueAudio(req.body, req.auth!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/production/sound-design', requireAuth('production:execute'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(generateSoundDesign(req.body, req.auth!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/production/episode-render', requireAuth('production:execute'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(startEpisodeRender(req.body, req.auth!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/jobs/:jobId', requireAuth('production:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(getProductionJobStatus(req.params.jobId));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/jobs/:jobId/cancel', requireAuth('production:execute'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(cancelProductionJob(req.params.jobId, req.auth!));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/media', requireAuth('media:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json({
        items: listMedia({
          projectId: typeof req.query.projectId === 'string' ? req.query.projectId : undefined,
          mediaType: typeof req.query.mediaType === 'string' ? req.query.mediaType : undefined,
        }),
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/media/:mediaId', requireAuth('media:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(getMediaDetails(req.params.mediaId));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/projects/:projectId/episodes/:episodeNumber', requireAuth('media:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(getEpisode(req.params.projectId, Number(req.params.episodeNumber)));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/projects/:projectId/episodes/:episodeNumber/export', requireAuth('media:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(getEpisodeExport(req.params.projectId, Number(req.params.episodeNumber)));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/projects/:projectId/status', requireAuth('media:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.json(getProjectProductionStatus(req.params.projectId));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/projects/:projectId/plans', requireAuth('workflow:execute'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      res.status(201).json(
        createEpisodeProductionPlan({ ...req.body, projectId: req.params.projectId }, req.auth!)
      );
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.post('/api/v1/projects/:projectId/plans/:planId/steps/:stepId/execute', requireAuth('workflow:execute'), apiRateLimit, async (req: AuthedRequest, res: Response) => {
    try {
      res.json(
        await executeEpisodeProductionStep(
          {
            projectId: req.params.projectId,
            planId: req.params.planId,
            stepId: req.params.stepId,
            approvedByUser: req.body?.approvedByUser,
          },
          req.auth!
        )
      );
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  app.get('/api/v1/projects/:projectId/plans/progress', requireAuth('production:read'), apiRateLimit, (req: AuthedRequest, res: Response) => {
    try {
      const planId = typeof req.query.planId === 'string' ? req.query.planId : undefined;
      res.json(getEpisodeProductionProgress(req.params.projectId, planId));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // ---------------- EXISTING STUDIO UI ROUTES (/api/ai/*) ----------------
  // Preserved intact so existing React studio views continue working seamlessly.
  app.post('/api/ai/story', async (req: Request, res: Response) => {
    try {
      if (!isGeminiConfigured()) {
        return res.status(500).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
      }
      const data = await generateStoryPackage(req.body || {});
      res.json({ success: true, data, locationGrounded: Boolean(req.body?.locationProfile) });
    } catch (error: any) {
      handleLegacyAiError(res, error, 'Story AI Error');
    }
  });

  app.post('/api/ai/character', async (req: Request, res: Response) => {
    try {
      if (!isGeminiConfigured()) {
        return res.status(500).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
      }
      const data = await generateCharacterDossierAI(req.body || {});
      res.json({ success: true, data });
    } catch (error: any) {
      handleLegacyAiError(res, error, 'Character AI Error');
    }
  });

  app.post('/api/ai/casting-candidates', async (req: Request, res: Response) => {
    try {
      if (!isGeminiConfigured()) {
        return res.status(503).json({
          success: false,
          error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
        });
      }
      const schema = z.object({
        name: z.string().min(1).max(120),
        role: z.string().min(1).max(80).default('Protagonist'),
        age: z.string().max(40).optional(),
        gender: z.string().max(40).optional(),
        ethnicity: z.string().max(120).optional(),
        background: z.string().max(2000).optional(),
        genre: z.string().max(80).optional(),
        lightingPreset: z.string().max(120).optional(),
        lensFocalLength: z.string().max(80).optional(),
        shotFraming: z.string().max(80).optional(),
        environmentStyle: z.string().max(160).optional(),
        locationProfile: z.any().optional(),
        candidateCount: z.number().int().min(1).max(6).optional(),
        excludeDescriptions: z.array(z.string().max(400)).max(12).optional(),
        defectFeedback: z.string().max(600).optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: 'Invalid casting candidate request.',
          details: parsed.error.issues,
        });
      }
      const candidates = await generateCastingCandidatesAI(parsed.data);
      return res.json({
        success: true,
        candidates,
        imageProviderAvailable: false,
        zeroBudgetMode: true,
      });
    } catch (error: any) {
      handleLegacyAiError(res, error, 'Casting Candidates AI Error');
    }
  });

  app.post('/api/ai/character-view', async (req: Request, res: Response) => {
    try {
      if (!isGeminiConfigured()) {
        return res.status(503).json({
          success: false,
          error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
        });
      }
      const schema = z.object({
        character: z.any(),
        canonicalCandidate: z.any().optional(),
        framing: z.enum([
          'Close-Up',
          'Medium Portrait',
          'Three-Quarter',
          'Full-Body',
          'Profile',
          'Low-Light / Night',
        ]),
        lighting: z.string().min(1).max(120),
        lens: z.string().min(1).max(80),
        locationProfile: z.any().optional(),
        notes: z.string().max(800).optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: 'Invalid character view request.',
          details: parsed.error.issues,
        });
      }
      const viewPlan = await generateCharacterViewPlanAI(parsed.data);
      return res.json({
        success: true,
        viewPlan,
        imageProviderAvailable: false,
        zeroBudgetMode: true,
      });
    } catch (error: any) {
      handleLegacyAiError(res, error, 'Character View AI Error');
    }
  });

  app.post('/api/ai/character-image', async (req: Request, res: Response) => {
    try {
      const schema = z.object({
        prompt: z.string().min(10).max(6000),
        aspectRatio: z.string().max(16).optional(),
        referenceImageDataUrl: z.string().max(12_000_000).optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          available: false,
          status: 'unavailable',
          reason: 'Prompt must be at least 10 characters.',
        });
      }
      const result = await attemptCharacterImageRender(parsed.data);
      return res.json(result);
    } catch (error: any) {
      return res.status(500).json({
        available: false,
        status: 'unavailable',
        provider: 'none',
        reason: error?.message || 'Image rendering failed.',
      });
    }
  });

  app.post('/api/ai/storyboard', async (req: Request, res: Response) => {
    try {
      if (!isGeminiConfigured()) {
        return res.status(500).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
      }
      const data = await generateStoryboardAI(req.body || {});
      res.json({ success: true, data });
    } catch (error: any) {
      handleLegacyAiError(res, error, 'Storyboard AI Error');
    }
  });

  app.post('/api/ai/video-shot-plan', async (req: Request, res: Response) => {
    try {
      if (!isGeminiConfigured()) {
        return res.status(500).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
      }
      const data = await generateVideoShotPlanAI(req.body || {});
      res.json({ success: true, data });
    } catch (error: any) {
      handleLegacyAiError(res, error, 'Video Shot Plan AI Error');
    }
  });

  app.post('/api/ai/poster', async (req: Request, res: Response) => {
    try {
      if (!isGeminiConfigured()) {
        return res.status(500).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
      }
      const data = await generatePosterConceptAI(req.body || {});
      res.json({ success: true, data });
    } catch (error: any) {
      handleLegacyAiError(res, error, 'Poster AI Error');
    }
  });

  app.post('/api/ai/location-research', async (req: Request, res: Response) => {
    try {
      if (!isGeminiConfigured()) {
        return res.status(500).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
      }
      try {
        const result = await researchLocationAI(req.body || {});
        return res.json({ success: true, ...result });
      } catch (searchErr: any) {
        if (searchErr instanceof CostBlockedError || searchErr?.code === 'ZERO_BUDGET_BLOCKED') {
          return res.status(403).json({
            success: false,
            code: 'ZERO_BUDGET_BLOCKED',
            liveSearchAvailable: false,
            researchStatus: 'blocked_zero_budget',
            error: searchErr.message,
          });
        }
        if (!req.body?.isFictional) {
          console.warn('Live google_search unavailable during location research:', searchErr?.message);
          return res.status(503).json({
            success: false,
            liveSearchAvailable: false,
            researchStatus: 'live_unavailable',
            error: `Live web-grounded location research is currently unavailable (${searchErr?.message || 'search tool error'}). You can fill or override profile fields manually without fake verification.`,
          });
        }
        throw searchErr;
      }
    } catch (error: any) {
      handleLegacyAiError(res, error, 'Location Research AI Error');
    }
  });

  app.post('/api/ai/current-affairs', async (req: Request, res: Response) => {
    try {
      if (!isGeminiConfigured()) {
        return res.status(500).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
      }
      try {
        const data = await researchCurrentAffairsAI(req.body || {});
        return res.json({ success: true, data });
      } catch (searchErr: any) {
        if (searchErr instanceof CostBlockedError || searchErr?.code === 'ZERO_BUDGET_BLOCKED') {
          return res.status(403).json({
            success: false,
            code: 'ZERO_BUDGET_BLOCKED',
            liveSearchUsed: false,
            error: searchErr.message,
          });
        }
        return res.status(503).json({
          success: false,
          liveSearchUsed: false,
          error: `Live current affairs web research is currently unavailable (${searchErr?.message || 'search error'}). No unverified briefing was fabricated.`,
        });
      }
    } catch (error: any) {
      handleLegacyAiError(res, error, 'Current Affairs AI Error');
    }
  });

  app.post('/api/ai/location-references', async (req: Request, res: Response) => {
    try {
      if (!isGeminiConfigured()) {
        return res.status(500).json({ error: 'GEMINI_API_KEY is not configured in Settings > Secrets.' });
      }
      const data = await discoverLocationReferencesAI(req.body || {});
      res.json({ success: true, ...data });
    } catch (error: any) {
      handleLegacyAiError(res, error, 'Location References Search Error');
    }
  });

  app.post('/api/ai/grounded-research', async (req: Request, res: Response) => {
    try {
      if (!isGeminiConfigured()) {
        return res.status(503).json({
          success: false,
          error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
        });
      }
      const schema = z.object({
        mode: z.enum([
          'landmark_research',
          'architecture_environment',
          'historical_research',
          'cultural_context',
          'script_fact_check',
          'documentary_research',
          'authenticity_check',
        ]),
        question: z.string().min(5).max(1500),
        locationContext: z.string().max(800).optional(),
        scriptExcerpt: z.string().max(4000).optional(),
        timeframe: z.string().max(120).optional(),
        projectId: z.string().max(120).optional(),
      });
      const parsed = schema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: 'Invalid grounded research request. Provide a mode and a question (5+ characters).',
          details: parsed.error.issues,
        });
      }
      const data = await researchGroundedTopicAI(parsed.data);
      return res.json({ success: true, data });
    } catch (error: any) {
      if (error instanceof CostBlockedError || error?.code === 'ZERO_BUDGET_BLOCKED') {
        return res.status(403).json({
          success: false,
          code: 'ZERO_BUDGET_BLOCKED',
          liveSearchUsed: false,
          researchStatus: 'blocked_zero_budget',
          error: error.message,
          guard: evaluateGroundingGuard(),
        });
      }
      return handleLegacyAiError(res, error, 'Grounded Research AI Error');
    }
  });
}
