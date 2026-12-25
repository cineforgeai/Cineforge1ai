import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Project, LocationProfile } from '../src/types';
import { INITIAL_PROJECTS } from '../src/data/mockData';
import { INITIAL_LOCATIONS } from '../src/data/initialLocations';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, 'data');
const STORE_FILE = path.resolve(DATA_DIR, 'store.json');

function assertSafeDataPath(target: string): string {
  const resolved = path.resolve(target);
  const rootWithSep = DATA_DIR.endsWith(path.sep) ? DATA_DIR : DATA_DIR + path.sep;
  if (resolved !== DATA_DIR && !resolved.startsWith(rootWithSep)) {
    throw new Error('Refusing to access path outside server data directory.');
  }
  return resolved;
}

export type TokenScope =
  | 'projects:read'
  | 'projects:write'
  | 'story:read'
  | 'story:write'
  | 'characters:read'
  | 'characters:write'
  | 'locations:read'
  | 'locations:write'
  | 'production:read'
  | 'production:execute'
  | 'media:read'
  | 'workflow:execute'
  | 'admin';

export const ALL_SCOPES: TokenScope[] = [
  'projects:read',
  'projects:write',
  'story:read',
  'story:write',
  'characters:read',
  'characters:write',
  'locations:read',
  'locations:write',
  'production:read',
  'production:execute',
  'media:read',
  'workflow:execute',
  'admin',
];

export const DEFAULT_CONNECTOR_SCOPES: TokenScope[] = [
  'projects:read',
  'projects:write',
  'story:read',
  'story:write',
  'characters:read',
  'characters:write',
  'locations:read',
  'locations:write',
  'production:read',
  'production:execute',
  'media:read',
  'workflow:execute',
];

export interface StoredToken {
  id: string;
  name: string;
  kind: 'api_token' | 'oauth_access' | 'oauth_refresh' | 'admin_session';
  prefix: string;
  hash: string;
  scopes: TokenScope[];
  clientId?: string;
  createdAt: string;
  expiresAt?: string;
  lastUsedAt?: string;
  revokedAt?: string;
}

export interface OAuthClient {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  grantTypes: string[];
  responseTypes: string[];
  tokenEndpointAuthMethod: string;
  createdAt: string;
}

export interface OAuthAuthCode {
  codeHash: string;
  clientId: string;
  redirectUri: string;
  scopes: TokenScope[];
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  resource?: string;
  expiresAt: string;
  usedAt?: string;
}

export interface SeriesBible {
  title: string;
  logline: string;
  worldOverview: string;
  themes: string[];
  visualTone: string;
  continuityRules: string[];
  seasonArc: { episodeNumber: number; title: string; summary: string; keyLocation: string }[];
  characterArcs: { name: string; arc: string }[];
  generatedAt: string;
  model: string;
}

export interface ProductionPlanStep {
  id: string;
  stepNumber: number;
  type:
    | 'series_bible'
    | 'episode_script'
    | 'location_research'
    | 'storyboard'
    | 'scene_image_plan'
    | 'video_shot_plan'
    | 'dialogue_audio'
    | 'sound_design'
    | 'episode_render'
    | 'export_bundle';
  title: string;
  description: string;
  requiresApproval: boolean;
  available: boolean;
  availabilityNote?: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'unavailable';
  jobId?: string;
  resultSummary?: string;
  error?: string;
  updatedAt: string;
}

export interface EpisodeProductionPlan {
  id: string;
  projectId: string;
  episodeNumber: number;
  title: string;
  objective: string;
  status: 'planned' | 'in_progress' | 'completed' | 'partially_unavailable';
  steps: ProductionPlanStep[];
  createdAt: string;
  updatedAt: string;
}

export interface StoredProject extends Project {
  archived?: boolean;
  archivedAt?: string;
  seriesBible?: SeriesBible;
  productionPlans?: EpisodeProductionPlan[];
}

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'unavailable';

export interface ProductionJob {
  id: string;
  type:
    | 'series_bible'
    | 'episode_script'
    | 'storyboard'
    | 'location_research'
    | 'scene_image'
    | 'video_scene'
    | 'dialogue_audio'
    | 'sound_design'
    | 'episode_render'
    | 'production_plan'
    | 'workflow_step';
  projectId?: string;
  episodeNumber?: number;
  sceneNumber?: number;
  actor: string;
  status: JobStatus;
  progress: {
    completedSteps: number;
    totalSteps: number;
    label: string;
  };
  retryable: boolean;
  cancelRequested: boolean;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  result?: unknown;
  error?: {
    code: string;
    message: string;
    retryable: boolean;
  };
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  actorType: 'admin' | 'api_token' | 'oauth' | 'anonymous';
  action: string;
  resource?: string;
  projectId?: string;
  scopes?: string[];
  outcome: 'allowed' | 'denied' | 'error' | 'completed' | 'unavailable';
  detail?: string;
  ip?: string;
}

export interface UsageRecord {
  id: string;
  timestamp: string;
  projectId?: string;
  actor: string;
  operation: string;
  expensive: boolean;
  providerModel?: string;
  status: 'completed' | 'failed' | 'unavailable' | 'denied';
  durationMs?: number;
  note?: string;
}

export interface GenerationPermissions {
  allowReadOnlyWithoutApproval: boolean;
  requireApprovalForExpensive: boolean;
  maxDailyGenerations: number;
  allowedExpensiveOperations: {
    series_bible: boolean;
    episode_script: boolean;
    storyboard: boolean;
    location_research: boolean;
    scene_image: boolean;
    video_scene: boolean;
    dialogue_audio: boolean;
    sound_design: boolean;
    episode_render: boolean;
  };
  paidMediaNotice: string;
  updatedAt: string;
}

export interface AdminCredential {
  salt: string;
  hash: string;
  claimedAt: string;
}

export type GroundingResearchMode =
  | 'location_intelligence'
  | 'landmark_research'
  | 'architecture_environment'
  | 'historical_research'
  | 'cultural_context'
  | 'current_affairs'
  | 'script_fact_check'
  | 'documentary_research'
  | 'authenticity_check'
  | 'location_references';

export type GroundingFactClass =
  | 'verified_fact'
  | 'historical_info'
  | 'current_info'
  | 'creative_interpretation'
  | 'fictional_detail';

export interface GroundingSourceRef {
  title: string;
  url: string;
  publishedDate?: string;
  retrievedAt: string;
  excerpt?: string;
  verificationStatus: 'google_citation' | 'unverified';
  confidence: 'high' | 'medium' | 'unverified';
}

export interface GroundingCacheEntry {
  cacheKey: string;
  mode: GroundingResearchMode;
  researchQuestion: string;
  contextHash: string;
  model: string;
  retrievedAt: string;
  expiresAt: string;
  actualQueriesExecuted: number;
  queryCountSource: 'provider_metadata' | 'estimated_from_citations' | 'zero_blocked';
  factClassifications: GroundingFactClass[];
  sources: GroundingSourceRef[];
  payload: unknown;
  hitCount: number;
  lastHitAt?: string;
}

export interface GroundingUsageState {
  dailyPeriod: string; // YYYY-MM-DD (UTC)
  dailyQueriesUsed: number;
  dailyRequestsUsed: number;
  monthlyPeriod: string; // YYYY-MM (UTC)
  monthlyQueriesUsed: number;
  monthlyRequestsUsed: number;
  blockedAttemptsTotal: number;
  cacheHitsTotal: number;
  lastSuccessfulAt?: string;
  lastSuccessfulMode?: GroundingResearchMode;
  lastSuccessfulQuestion?: string;
  lastVerifiedAt?: string;
  lastVerificationStatus?: 'allowed' | 'blocked_fail_closed' | 'limit_reached';
  lastVerificationReason?: string;
}

export interface DriveFileVersionEntry {
  version: number;
  driveFileId: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  md5Checksum?: string;
  createdAt: string;
  reason: string;
}

export interface DriveFileRecord {
  id: string;
  projectId: string;
  category:
    | 'metadata'
    | 'series_bible'
    | 'script'
    | 'storyboard'
    | 'casting'
    | 'character_reference'
    | 'location'
    | 'audio'
    | 'video'
    | 'final_export'
    | 'asset'
    | 'backup'
    | 'archive';
  episodeNumber?: number;
  entityId?: string;
  logicalKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  md5Checksum?: string;
  driveFileId: string;
  driveParentFolderId: string;
  webViewLink?: string;
  protected: boolean;
  verified: boolean;
  uploadedAt: string;
  updatedAt: string;
  version: number;
  previousVersions: DriveFileVersionEntry[];
}

export interface DriveBackupRecord {
  id: string;
  projectId: string;
  projectTitle: string;
  fileName: string;
  driveFileId: string;
  sizeBytes: number;
  sha256: string;
  md5Checksum?: string;
  embeddedAssetsCount: number;
  canonicalCharactersCount: number;
  manifestEntriesCount: number;
  createdAt: string;
  verified: boolean;
  webViewLink?: string;
}

export interface DriveSyncQueueItem {
  id: string;
  projectId: string;
  label: string;
  category: DriveFileRecord['category'];
  status: 'pending' | 'failed' | 'completed';
  attempts: number;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DriveStorageMeta {
  rootFolderId?: string;
  projectsFolderId?: string;
  folderMap: Record<string, string>; // key: logical path e.g. "proj-1/Scripts" -> Drive folder ID
  connectedAccountEmail?: string;
  connectedAccountName?: string;
  connectedAccountPhotoUrl?: string;
  lastConnectedAt?: string;
  lastDisconnectedAt?: string;
  lastSyncAt?: string;
  lastSyncStatus?: 'ok' | 'partial' | 'failed' | 'quota_exhausted';
  lastSyncSummary?: string;
  lastMeasuredFolderBytes?: number;
  lastMeasuredFolderFiles?: number;
  lastMeasuredAt?: string;
  lastQuotaSnapshot?: {
    limitBytes: number | null;
    usageBytes: number;
    usageInDriveBytes: number;
    usageInTrashBytes: number;
    remainingBytes: number | null;
    unlimited: boolean;
    capturedAt: string;
  };
  preferences: {
    autoSyncEnabled: boolean;
    allowLargeVideos: boolean;
    warnLowQuotaPercent: number;
  };
  files: DriveFileRecord[];
  backups: DriveBackupRecord[];
  syncQueue: DriveSyncQueueItem[];
}

export interface GitHubBackupRecord {
  id: string;
  commitSha: string;
  shortSha: string;
  branch: string;
  message: string;
  commitUrl?: string;
  filesCount: number;
  uploadedBlobsCount: number;
  skippedUnchangedCount: number;
  excludedCount: number;
  totalBytes: number;
  triggeredBy: 'manual' | 'auto_conservative';
  status: 'succeeded' | 'failed' | 'blocked_secret' | 'blocked_budget';
  error?: string;
  createdAt: string;
}

export interface GitHubRepoMeta {
  connectedAccountLogin?: string;
  connectedAccountName?: string;
  connectedAccountAvatarUrl?: string;
  authMode?: 'oauth' | 'pat_env' | null;
  repoOwner?: string;
  repoName: string;
  repoUrl?: string;
  isPrivate: boolean;
  defaultBranch: string;
  activeBranch: string;
  latestCommitSha?: string;
  latestCommitMessage?: string;
  latestCommitUrl?: string;
  latestCommitAt?: string;
  lastBackupAt?: string;
  lastBackupStatus:
    | 'not_connected'
    | 'idle'
    | 'backing_up'
    | 'succeeded'
    | 'failed'
    | 'blocked_secret'
    | 'blocked_budget';
  lastError?: string;
  pushProtectionNote?: string;
  autoBackupEnabled: boolean;
  autoBackupCooldownMinutes: number;
  autoBackupDailyDate?: string;
  autoBackupDailyCount: number;
  lastDryRunAt?: string;
  lastDryRunIncludedCount?: number;
  lastDryRunExcludedCount?: number;
  lastDryRunSecretFindings?: number;
  backups: GitHubBackupRecord[];
}

export interface StudioStore {
  version: number;
  projects: StoredProject[];
  locations: LocationProfile[];
  jobs: ProductionJob[];
  auditLogs: AuditLogEntry[];
  usageRecords: UsageRecord[];
  tokens: StoredToken[];
  oauthClients: OAuthClient[];
  oauthCodes: OAuthAuthCode[];
  permissions: GenerationPermissions;
  adminCredential: AdminCredential | null;
  groundingState?: GroundingUsageState;
  groundingCache?: GroundingCacheEntry[];
  driveMeta?: DriveStorageMeta;
  gitHubMeta?: GitHubRepoMeta;
}

function defaultPermissions(): GenerationPermissions {
  return {
    allowReadOnlyWithoutApproval: true,
    requireApprovalForExpensive: true,
    maxDailyGenerations: 50,
    allowedExpensiveOperations: {
      series_bible: true,
      episode_script: true,
      storyboard: true,
      location_research: true,
      scene_image: true,
      video_scene: true,
      dialogue_audio: false,
      sound_design: false,
      episode_render: false,
    },
    paidMediaNotice:
      'Text planning, scripts, storyboards, and live web-grounded location research use Gemini. Direct raster image rendering, MP4 video rendering, neural TTS audio, and FFmpeg episode assembly require external paid media services that are not currently configured on this server.',
    updatedAt: new Date().toISOString(),
  };
}

function createSeedStore(): StudioStore {
  return {
    version: 1,
    projects: structuredClone(INITIAL_PROJECTS) as StoredProject[],
    locations: structuredClone(INITIAL_LOCATIONS),
    jobs: [],
    auditLogs: [],
    usageRecords: [],
    tokens: [],
    oauthClients: [],
    oauthCodes: [],
    permissions: defaultPermissions(),
    adminCredential: null,
    groundingState: {
      dailyPeriod: new Date().toISOString().slice(0, 10),
      dailyQueriesUsed: 0,
      dailyRequestsUsed: 0,
      monthlyPeriod: new Date().toISOString().slice(0, 7),
      monthlyQueriesUsed: 0,
      monthlyRequestsUsed: 0,
      blockedAttemptsTotal: 0,
      cacheHitsTotal: 0,
    },
    groundingCache: [],
    driveMeta: {
      folderMap: {},
      preferences: {
        autoSyncEnabled: true,
        allowLargeVideos: false,
        warnLowQuotaPercent: 85,
      },
      files: [],
      backups: [],
      syncQueue: [],
    },
    gitHubMeta: {
      repoName: 'cineforge-ai',
      isPrivate: true,
      defaultBranch: 'main',
      activeBranch: 'main',
      lastBackupStatus: 'not_connected',
      autoBackupEnabled: false,
      autoBackupCooldownMinutes: 15,
      autoBackupDailyCount: 0,
      backups: [],
    },
  };
}

let cachedStore: StudioStore | null = null;

function ensureDataDir(): void {
  const safeDir = assertSafeDataPath(DATA_DIR);
  if (!fs.existsSync(safeDir)) {
    fs.mkdirSync(safeDir, { recursive: true, mode: 0o700 });
  }
}

export function loadStore(): StudioStore {
  if (cachedStore) return cachedStore;
  ensureDataDir();
  const safeFile = assertSafeDataPath(STORE_FILE);
  if (!fs.existsSync(safeFile)) {
    const seed = createSeedStore();
    cachedStore = seed;
    saveStore(seed);
    return seed;
  }
  try {
    const raw = fs.readFileSync(safeFile, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StudioStore>;
    const seed = createSeedStore();
    cachedStore = {
      version: 1,
      projects: Array.isArray(parsed.projects) ? parsed.projects : seed.projects,
      locations: Array.isArray(parsed.locations) ? parsed.locations : seed.locations,
      jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
      auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      usageRecords: Array.isArray(parsed.usageRecords) ? parsed.usageRecords : [],
      tokens: Array.isArray(parsed.tokens) ? parsed.tokens : [],
      oauthClients: Array.isArray(parsed.oauthClients) ? parsed.oauthClients : [],
      oauthCodes: Array.isArray(parsed.oauthCodes) ? parsed.oauthCodes : [],
      permissions: parsed.permissions
        ? {
            ...seed.permissions,
            ...parsed.permissions,
            allowedExpensiveOperations: {
              ...seed.permissions.allowedExpensiveOperations,
              ...(parsed.permissions.allowedExpensiveOperations || {}),
            },
          }
        : seed.permissions,
      adminCredential: parsed.adminCredential || null,
      groundingState: parsed.groundingState
        ? {
            ...seed.groundingState!,
            ...parsed.groundingState,
          }
        : seed.groundingState,
      groundingCache: Array.isArray(parsed.groundingCache) ? parsed.groundingCache : [],
      driveMeta: parsed.driveMeta
        ? {
            ...seed.driveMeta!,
            ...parsed.driveMeta,
            folderMap: parsed.driveMeta.folderMap || {},
            preferences: {
              ...seed.driveMeta!.preferences,
              ...(parsed.driveMeta.preferences || {}),
            },
            files: Array.isArray(parsed.driveMeta.files) ? parsed.driveMeta.files : [],
            backups: Array.isArray(parsed.driveMeta.backups) ? parsed.driveMeta.backups : [],
            syncQueue: Array.isArray(parsed.driveMeta.syncQueue) ? parsed.driveMeta.syncQueue : [],
          }
        : seed.driveMeta,
      gitHubMeta: parsed.gitHubMeta
        ? {
            ...seed.gitHubMeta!,
            ...parsed.gitHubMeta,
            backups: Array.isArray(parsed.gitHubMeta.backups) ? parsed.gitHubMeta.backups : [],
          }
        : seed.gitHubMeta,
    };
    return cachedStore;
  } catch (err) {
    console.error('Failed to read store.json, starting fresh backup recovery:', err);
    const backupFile = assertSafeDataPath(path.resolve(DATA_DIR, `store.corrupt.${Date.now()}.json`));
    if (fs.existsSync(safeFile)) {
      fs.copyFileSync(safeFile, backupFile);
    }
    const seed = createSeedStore();
    cachedStore = seed;
    saveStore(seed);
    return seed;
  }
}

export function saveStore(store: StudioStore): void {
  ensureDataDir();
  // Trim bounded logs to keep file size predictable
  if (store.auditLogs.length > 500) {
    store.auditLogs = store.auditLogs.slice(-500);
  }
  if (store.usageRecords.length > 1000) {
    store.usageRecords = store.usageRecords.slice(-1000);
  }
  if (store.jobs.length > 200) {
    store.jobs = store.jobs.slice(-200);
  }
  if (Array.isArray(store.groundingCache) && store.groundingCache.length > 200) {
    store.groundingCache = store.groundingCache.slice(-200);
  }
  const safeFile = assertSafeDataPath(STORE_FILE);
  const tmpFile = assertSafeDataPath(path.resolve(DATA_DIR, `.store.${crypto.randomBytes(6).toString('hex')}.tmp`));
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpFile, safeFile);
  cachedStore = store;
}

export function mutateStore<T>(fn: (store: StudioStore) => T): T {
  const store = loadStore();
  const result = fn(store);
  saveStore(store);
  return result;
}

export function getPublicBaseUrl(req?: { protocol?: string; get?: (h: string) => string | undefined }): string {
  const configured = process.env.CINEFORGE_MCP_PUBLIC_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && !appUrl.includes('MY_APP_URL')) {
    return appUrl.replace(/\/+$/, '');
  }
  if (req && req.get) {
    const fwdProto = req.get('x-forwarded-proto')?.split(',')[0]?.trim();
    const fwdHost = req.get('x-forwarded-host')?.split(',')[0]?.trim();
    const host = fwdHost || req.get('host');
    const proto = fwdProto || req.protocol || 'http';
    if (host) {
      return `${proto}://${host}`.replace(/\/+$/, '');
    }
  }
  return `http://localhost:${process.env.PORT || 3000}`;
}

export function getStoreSummary(): {
  projectCount: number;
  activeProjectCount: number;
  locationCount: number;
  activeTokenCount: number;
  jobCount: number;
  auditLogCount: number;
} {
  const store = loadStore();
  const now = Date.now();
  return {
    projectCount: store.projects.length,
    activeProjectCount: store.projects.filter((p) => !p.archived).length,
    locationCount: store.locations.length,
    activeTokenCount: store.tokens.filter(
      (t) =>
        t.kind === 'api_token' &&
        !t.revokedAt &&
        (!t.expiresAt || new Date(t.expiresAt).getTime() > now)
    ).length,
    jobCount: store.jobs.length,
    auditLogCount: store.auditLogs.length,
  };
}
