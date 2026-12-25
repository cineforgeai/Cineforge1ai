import crypto from 'node:crypto';
import type { Request } from 'express';
import {
  collectAndScanWorkspace,
  redactSecretsInText,
  type WorkspaceBackupScanResult,
} from './githubScanner';
import { recordAuditLog } from './security';
import {
  loadStore,
  mutateStore,
  type GitHubBackupRecord,
  type GitHubRepoMeta,
} from './store';

export const GITHUB_OAUTH_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
export const GITHUB_OAUTH_TOKEN_URL = 'https://github.com/login/oauth/access_token';
export const GITHUB_API_BASE = 'https://api.github.com';
export const GITHUB_STATE_COOKIE_NAME = 'cf_gh_oauth_nonce';
export const GITHUB_SESSION_COOKIE_NAME = 'cf_gh_session';

const DEFAULT_REPO_NAME = 'cineforge-ai';
const DEFAULT_BRANCH = 'main';
const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 500;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_SESSIONS = 500;
const MAX_AUTO_BACKUPS_PER_DAY = 6;
const DEFAULT_AUTO_COOLDOWN_MINUTES = 15;

export interface PendingGitHubOAuthState {
  nonceHash: string;
  expiresAt: number;
}

export interface GitHubOAuthSession {
  accessToken: string;
  login: string;
  name: string;
  avatarUrl?: string;
  scope?: string;
  createdAt: number;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __cineforgeGithubStates?: Map<string, PendingGitHubOAuthState>;
  __cineforgeGithubSessions?: Map<string, GitHubOAuthSession>;
  __cineforgeGithubEnvPatDisabled?: boolean;
};

const pendingStates = (globalStore.__cineforgeGithubStates ??= new Map());
const sessions = (globalStore.__cineforgeGithubSessions ??= new Map());

export function normalizeProxySafeErrorStatus(status: number): number {
  // Never emit 502, 503, or 504: reverse proxies (e.g. Cloud Run / AI Studio Nginx)
  // intercept those status codes with HTML error/warmup pages instead of JSON.
  if (status === 502 || status === 503 || status === 504) {
    return 500;
  }
  return status;
}

export class GitHubServiceError extends Error {
  status: number;
  code: string;
  reauthRequired: boolean;

  constructor(params: {
    message: string;
    status: number;
    code?: string;
    reauthRequired?: boolean;
  }) {
    super(redactSecretsInText(params.message));
    this.name = 'GitHubServiceError';
    this.status = normalizeProxySafeErrorStatus(params.status);
    this.code = params.code || 'GITHUB_API_ERROR';
    this.reauthRequired = Boolean(params.reauthRequired);
  }
}

export function getAppUrl(req?: Request): string {
  const envRaw = process.env['APP_URL']?.trim();
  if (envRaw && !envRaw.includes('MY_APP_URL')) {
    return envRaw.replace(/\/+$/, '');
  }
  if (req) {
    const forwardedHost = req.get('x-forwarded-host')?.split(',')[0]?.trim();
    const host = forwardedHost || req.get('host');
    const forwardedProto = req.get('x-forwarded-proto')?.split(',')[0]?.trim();
    const proto = forwardedProto || req.protocol || 'https';
    if (host) {
      return `${proto}://${host}`.replace(/\/+$/, '');
    }
  }
  return `http://localhost:${process.env['PORT'] || 3000}`;
}

export function getExpectedOrigin(req?: Request): string {
  return new URL(getAppUrl(req)).origin;
}

export function isAllowedCookieOrigin(originHeader: string | undefined, req?: Request): boolean {
  if (!originHeader) return false;
  try {
    const parsedOrigin = new URL(originHeader).origin;
    if (parsedOrigin === getExpectedOrigin(req)) return true;
    // Allow local loopback origin only when the server request itself targets loopback
    if (req) {
      const host = (req.get('x-forwarded-host')?.split(',')[0]?.trim() || req.get('host') || '').toLowerCase();
      const isLoopbackHost = host.startsWith('localhost:') || host === 'localhost' || host.startsWith('127.0.0.1:') || host === '127.0.0.1';
      if (isLoopbackHost) {
        const parsed = new URL(parsedOrigin);
        if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
          return true;
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function getGitHubRedirectUri(req?: Request): string {
  return `${getAppUrl(req)}/auth/callback`;
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const rawVal = pair.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createGitHubOAuthState(): { state: string; nonce: string } {
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (v.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeGitHubOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): boolean {
  if (!incomingState || !cookieNonce) return false;
  const entry = pendingStates.get(incomingState);
  if (!entry) return false;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return false;

  const expected = Buffer.from(entry.nonceHash, 'utf8');
  const actual = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export function saveGitHubSession(entry: Omit<GitHubOAuthSession, 'createdAt' | 'expiresAt'>): string {
  const now = Date.now();
  for (const [k, v] of sessions.entries()) {
    if (v.expiresAt <= now) sessions.delete(k);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (!oldest) break;
    sessions.delete(oldest);
  }
  const sid = crypto.randomBytes(32).toString('hex');
  sessions.set(sid, {
    ...entry,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
  return sid;
}

export function getGitHubSession(sid: string | undefined): GitHubOAuthSession | null {
  if (!sid) return null;
  const entry = sessions.get(sid);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sid);
    return null;
  }
  return entry;
}

export function deleteGitHubSession(sid: string | undefined): void {
  if (sid) sessions.delete(sid);
}

export function renderGitHubOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: redactSecretsInText(errorMessage || 'GitHub authentication failed') };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'GitHub authentication successful. This window will close automatically.'
    : 'GitHub authentication failed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>GitHub OAuth Callback — CINEFORGE AI</title></head>
  <body style="background:#0a0a0a;color:#e5e5e5;font-family:system-ui,sans-serif;padding:24px;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

export function getConfiguredRepoName(): string {
  const raw = (process.env['GITHUB_REPO_NAME'] || DEFAULT_REPO_NAME).trim();
  const safe = raw.replace(/[^a-zA-Z0-9._-]/g, '');
  return safe || DEFAULT_REPO_NAME;
}

export function getConfiguredDefaultBranch(): string {
  const raw = (process.env['GITHUB_DEFAULT_BRANCH'] || DEFAULT_BRANCH).trim();
  const safe = raw.replace(/[^a-zA-Z0-9._/-]/g, '');
  return safe || DEFAULT_BRANCH;
}

export function ensureGitHubMeta(): GitHubRepoMeta {
  const store = loadStore();
  if (!store.gitHubMeta) {
    return mutateStore((s) => {
      s.gitHubMeta = {
        repoName: getConfiguredRepoName(),
        isPrivate: true,
        defaultBranch: getConfiguredDefaultBranch(),
        activeBranch: getConfiguredDefaultBranch(),
        lastBackupStatus: 'not_connected',
        autoBackupEnabled: process.env['GITHUB_AUTO_BACKUP_ENABLED'] === 'true',
        autoBackupCooldownMinutes: DEFAULT_AUTO_COOLDOWN_MINUTES,
        autoBackupDailyCount: 0,
        backups: [],
      };
      return structuredClone(s.gitHubMeta);
    });
  }
  return store.gitHubMeta;
}

export interface ResolvedGitHubAuth {
  token: string;
  mode: 'oauth' | 'pat_env';
  sessionId?: string;
  login?: string;
}

export function isGitHubOAuthConfigured(): boolean {
  return Boolean(
    process.env['GITHUB_CLIENT_ID']?.trim() &&
    process.env['GITHUB_CLIENT_SECRET']?.trim()
  );
}

export function isGitHubEnvPatConfigured(): boolean {
  return Boolean(process.env['GITHUB_TOKEN']?.trim());
}

export function setEnvPatDisconnected(disabled: boolean): void {
  globalStore.__cineforgeGithubEnvPatDisabled = disabled;
}

export function resolveGitHubAuth(req?: Request): ResolvedGitHubAuth | null {
  if (req) {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[GITHUB_SESSION_COOKIE_NAME];
    const sess = getGitHubSession(sid);
    if (sess) {
      return {
        token: sess.accessToken,
        mode: 'oauth',
        sessionId: sid,
        login: sess.login,
      };
    }
  }
  const envPat = process.env['GITHUB_TOKEN']?.trim();
  if (envPat && !globalStore.__cineforgeGithubEnvPatDisabled) {
    return {
      token: envPat,
      mode: 'pat_env',
    };
  }
  return null;
}

export function requiresCookieCsrfOriginCheck(req: Request): boolean {
  const cookies = parseCookies(req.headers.cookie);
  return Boolean(cookies[GITHUB_SESSION_COOKIE_NAME]);
}

export function sanitizeRepoBranchName(branch: string): string {
  const clean = String(branch || '')
    .trim()
    .replace(/[^a-zA-Z0-9._/-]/g, '')
    .replace(/\.{2,}/g, '.')
    .replace(/^\/+|\/+$/g, '');
  if (!clean || clean.length > 80) {
    throw new GitHubServiceError({
      message: 'Invalid branch name.',
      status: 400,
      code: 'INVALID_BRANCH_NAME',
    });
  }
  return clean;
}

export function sanitizeRepoSlug(name: string): string {
  const clean = String(name || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '');
  if (!clean || clean.length > 100) {
    throw new GitHubServiceError({
      message: 'Invalid GitHub repository name.',
      status: 400,
      code: 'INVALID_REPO_NAME',
    });
  }
  return clean;
}

export type FetchLike = typeof fetch;

async function githubFetch(
  token: string,
  apiPath: string,
  init: RequestInit = {},
  fetchImpl: FetchLike = fetch
): Promise<Response> {
  const url = apiPath.startsWith('https://') ? apiPath : `${GITHUB_API_BASE}${apiPath}`;
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  headers.set('Accept', 'application/vnd.github+json');
  headers.set('X-GitHub-Api-Version', '2022-11-28');
  headers.set('User-Agent', 'CINEFORGE-AI-Backup/1.0');

  let res: Response;
  try {
    res = await fetchImpl(url, { ...init, headers });
  } catch (err: any) {
    throw new GitHubServiceError({
      message: redactSecretsInText(`Network error contacting GitHub API: ${err?.message || 'request failed'}`, [token]),
      status: 500,
      code: 'GITHUB_NETWORK_ERROR',
    });
  }

  if (res.status === 401) {
    throw new GitHubServiceError({
      message: 'GitHub authentication rejected or expired. Reconnect GitHub or update GITHUB_TOKEN.',
      status: 401,
      code: 'GITHUB_UNAUTHORIZED',
      reauthRequired: true,
    });
  }

  return res;
}

async function parseGitHubErrorMessage(res: Response, fallback: string, token?: string): Promise<string> {
  const raw = await res.text().catch(() => '');
  let msg = fallback;
  try {
    const parsed = JSON.parse(raw) as { message?: string; errors?: Array<{ message?: string }> };
    if (parsed?.message) msg = parsed.message;
    if (Array.isArray(parsed?.errors) && parsed.errors[0]?.message) {
      msg = `${msg} (${parsed.errors[0].message})`;
    }
  } catch {
    if (raw) msg = `${fallback}: ${raw.slice(0, 180)}`;
  }
  return redactSecretsInText(msg, [token]);
}

export async function testGitHubConnection(
  auth: ResolvedGitHubAuth,
  fetchImpl: FetchLike = fetch
): Promise<{
  connected: boolean;
  account: { login: string; name: string; avatarUrl?: string; planName?: string };
  repository: {
    exists: boolean;
    owner: string;
    name: string;
    fullName: string;
    url: string;
    private: boolean;
    defaultBranch: string;
    permissions?: Record<string, boolean>;
  };
  latestCommit: { sha: string; shortSha: string; message: string; date?: string; url?: string } | null;
  branches: string[];
  zeroBudgetCheck: {
    githubFreePrivateSupported: boolean;
    gitLfsUsed: false;
    actionsWorkflowsPresent: false;
    maxPermittedChargeUsd: 0;
  };
}> {
  const meta = ensureGitHubMeta();
  const repoName = sanitizeRepoSlug(meta.repoName || getConfiguredRepoName());

  const userRes = await githubFetch(auth.token, '/user', {}, fetchImpl);
  if (!userRes.ok) {
    const errMsg = await parseGitHubErrorMessage(userRes, `GitHub user check failed (HTTP ${userRes.status})`, auth.token);
    throw new GitHubServiceError({
      message: errMsg,
      status: userRes.status === 403 ? 403 : 500,
      code: 'GITHUB_USER_CHECK_FAILED',
    });
  }
  const userData = (await userRes.json()) as {
    login: string;
    name?: string;
    avatar_url?: string;
    plan?: { name?: string };
  };

  const owner = userData.login;
  const repoRes = await githubFetch(auth.token, `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`, {}, fetchImpl);

  let repoExists = false;
  let isPrivate = true;
  let defaultBranch = meta.defaultBranch || getConfiguredDefaultBranch();
  let repoUrl = `https://github.com/${owner}/${repoName}`;
  let permissions: Record<string, boolean> | undefined;
  let branches: string[] = [];
  let latestCommit: { sha: string; shortSha: string; message: string; date?: string; url?: string } | null = null;

  if (repoRes.ok) {
    const repoData = (await repoRes.json()) as {
      name: string;
      full_name: string;
      html_url: string;
      private: boolean;
      default_branch?: string;
      permissions?: Record<string, boolean>;
    };
    repoExists = true;
    isPrivate = Boolean(repoData.private);
    defaultBranch = repoData.default_branch || defaultBranch;
    repoUrl = repoData.html_url || repoUrl;
    permissions = repoData.permissions;

    const brRes = await githubFetch(
      auth.token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/branches?per_page=20`,
      {},
      fetchImpl
    );
    if (brRes.ok) {
      const brJson = (await brRes.json()) as Array<{ name: string }>;
      branches = Array.isArray(brJson) ? brJson.map((b) => b.name) : [];
    }

    const activeBranch = branches.includes(meta.activeBranch) ? meta.activeBranch : defaultBranch;
    const cmRes = await githubFetch(
      auth.token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/commits?sha=${encodeURIComponent(activeBranch)}&per_page=1`,
      {},
      fetchImpl
    );
    if (cmRes.ok) {
      const cmJson = (await cmRes.json()) as Array<{
        sha: string;
        html_url?: string;
        commit?: { message?: string; author?: { date?: string } };
      }>;
      if (Array.isArray(cmJson) && cmJson[0]?.sha) {
        latestCommit = {
          sha: cmJson[0].sha,
          shortSha: cmJson[0].sha.slice(0, 7),
          message: cmJson[0].commit?.message || '',
          date: cmJson[0].commit?.author?.date,
          url: cmJson[0].html_url,
        };
      }
    }
  } else if (repoRes.status !== 404) {
    const errMsg = await parseGitHubErrorMessage(repoRes, `GitHub repo lookup failed (HTTP ${repoRes.status})`, auth.token);
    throw new GitHubServiceError({
      message: errMsg,
      status: repoRes.status,
      code: 'GITHUB_REPO_LOOKUP_FAILED',
    });
  }

  mutateStore((s) => {
    const gm = s.gitHubMeta!;
    gm.connectedAccountLogin = userData.login;
    gm.connectedAccountName = userData.name || userData.login;
    gm.connectedAccountAvatarUrl = userData.avatar_url;
    gm.authMode = auth.mode;
    gm.repoOwner = owner;
    gm.repoName = repoName;
    gm.repoUrl = repoExists ? repoUrl : undefined;
    gm.isPrivate = isPrivate;
    gm.defaultBranch = defaultBranch;
    if (!gm.activeBranch) gm.activeBranch = defaultBranch;
    if (latestCommit) {
      gm.latestCommitSha = latestCommit.sha;
      gm.latestCommitMessage = latestCommit.message;
      gm.latestCommitUrl = latestCommit.url;
      gm.latestCommitAt = latestCommit.date;
    }
    if (gm.lastBackupStatus === 'not_connected') {
      gm.lastBackupStatus = 'idle';
    }
    gm.pushProtectionNote =
      'CINEFORGE pre-push secret scanner + size guard enforces push protection locally before every commit ($0.00).';
  });

  return {
    connected: true,
    account: {
      login: userData.login,
      name: userData.name || userData.login,
      avatarUrl: userData.avatar_url,
      planName: userData.plan?.name || 'free',
    },
    repository: {
      exists: repoExists,
      owner,
      name: repoName,
      fullName: `${owner}/${repoName}`,
      url: repoUrl,
      private: isPrivate,
      defaultBranch,
      permissions,
    },
    latestCommit,
    branches,
    zeroBudgetCheck: {
      githubFreePrivateSupported: true,
      gitLfsUsed: false,
      actionsWorkflowsPresent: false,
      maxPermittedChargeUsd: 0,
    },
  };
}

export async function ensurePrivateRepository(
  auth: ResolvedGitHubAuth,
  params?: { repoName?: string; allowPublicOverride?: boolean; fetchImpl?: FetchLike }
): Promise<{
  owner: string;
  repoName: string;
  repoUrl: string;
  private: boolean;
  defaultBranch: string;
  created: boolean;
}> {
  const fetchImpl = params?.fetchImpl || fetch;
  const meta = ensureGitHubMeta();
  const repoName = sanitizeRepoSlug(params?.repoName || meta.repoName || getConfiguredRepoName());

  const userRes = await githubFetch(auth.token, '/user', {}, fetchImpl);
  if (!userRes.ok) {
    throw new GitHubServiceError({
      message: await parseGitHubErrorMessage(userRes, 'Failed to verify GitHub user', auth.token),
      status: userRes.status,
      code: 'GITHUB_USER_FAILED',
    });
  }
  const userData = (await userRes.json()) as { login: string; name?: string; avatar_url?: string };
  const owner = userData.login;

  const lookupRes = await githubFetch(
    auth.token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}`,
    {},
    fetchImpl
  );

  if (lookupRes.ok) {
    const repo = (await lookupRes.json()) as {
      html_url: string;
      private: boolean;
      default_branch?: string;
    };
    if (!repo.private && !params?.allowPublicOverride) {
      throw new GitHubServiceError({
        message: `Refusing to push to "${owner}/${repoName}" because it is PUBLIC. CINEFORGE requires a PRIVATE repository by default to protect studio code.`,
        status: 403,
        code: 'REPO_NOT_PRIVATE',
      });
    }
    const defaultBranch = repo.default_branch || meta.defaultBranch || DEFAULT_BRANCH;
    mutateStore((s) => {
      const gm = s.gitHubMeta!;
      gm.connectedAccountLogin = userData.login;
      gm.connectedAccountName = userData.name || userData.login;
      gm.connectedAccountAvatarUrl = userData.avatar_url;
      gm.authMode = auth.mode;
      gm.repoOwner = owner;
      gm.repoName = repoName;
      gm.repoUrl = repo.html_url;
      gm.isPrivate = Boolean(repo.private);
      gm.defaultBranch = defaultBranch;
    });
    return {
      owner,
      repoName,
      repoUrl: repo.html_url,
      private: Boolean(repo.private),
      defaultBranch,
      created: false,
    };
  }

  if (lookupRes.status !== 404) {
    throw new GitHubServiceError({
      message: await parseGitHubErrorMessage(lookupRes, 'Failed to inspect repository', auth.token),
      status: lookupRes.status,
      code: 'GITHUB_REPO_ERROR',
    });
  }

  // Create strictly private repository on GitHub Free
  const createRes = await githubFetch(
    auth.token,
    '/user/repos',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: repoName,
        private: true,
        description:
          'CINEFORGE AI private source-code repository (Zero-Budget GitHub Free; large production assets stored in Google Drive)',
        auto_init: true,
        has_issues: true,
        has_projects: false,
        has_wiki: false,
      }),
    },
    fetchImpl
  );

  if (!createRes.ok) {
    const errMsg = await parseGitHubErrorMessage(createRes, 'Failed to create private GitHub repository', auth.token);
    throw new GitHubServiceError({
      message: errMsg,
      status: createRes.status === 403 ? 403 : createRes.status === 422 ? 422 : 500,
      code: 'GITHUB_REPO_CREATE_FAILED',
    });
  }

  const createdRepo = (await createRes.json()) as {
    html_url: string;
    private: boolean;
    default_branch?: string;
  };
  const defaultBranch = createdRepo.default_branch || DEFAULT_BRANCH;

  mutateStore((s) => {
    const gm = s.gitHubMeta!;
    gm.connectedAccountLogin = userData.login;
    gm.connectedAccountName = userData.name || userData.login;
    gm.connectedAccountAvatarUrl = userData.avatar_url;
    gm.authMode = auth.mode;
    gm.repoOwner = owner;
    gm.repoName = repoName;
    gm.repoUrl = createdRepo.html_url;
    gm.isPrivate = Boolean(createdRepo.private);
    gm.defaultBranch = defaultBranch;
    gm.activeBranch = defaultBranch;
    if (gm.lastBackupStatus === 'not_connected') gm.lastBackupStatus = 'idle';
  });

  recordAuditLog({
    actor: `github:${owner}`,
    actorType: 'admin',
    action: 'github_repo_created',
    resource: `${owner}/${repoName}`,
    outcome: 'completed',
    detail: `Created private repository ${owner}/${repoName}`,
  });

  return {
    owner,
    repoName,
    repoUrl: createdRepo.html_url,
    private: Boolean(createdRepo.private),
    defaultBranch,
    created: true,
  };
}

export async function backupWorkspaceToGitHub(params: {
  auth: ResolvedGitHubAuth;
  commitMessage?: string;
  branch?: string;
  triggeredBy?: 'manual' | 'auto_conservative';
  rootDir?: string;
  extraInjectedPaths?: Array<{ repoPath: string; content: Buffer | string }>;
  fetchImpl?: FetchLike;
}): Promise<{
  record: GitHubBackupRecord;
  repository: { owner: string; repoName: string; repoUrl: string; private: boolean };
  scanSummary: WorkspaceBackupScanResult['summary'];
}> {
  const fetchImpl = params.fetchImpl || fetch;
  const triggeredBy = params.triggeredBy || 'manual';
  const meta = ensureGitHubMeta();
  const branch = sanitizeRepoBranchName(params.branch || meta.activeBranch || getConfiguredDefaultBranch());
  const todayUtc = new Date().toISOString().slice(0, 10);

  if (triggeredBy === 'auto_conservative') {
    if (!meta.autoBackupEnabled) {
      throw new GitHubServiceError({
        message: 'Conservative auto-backup is disabled. Enable it explicitly in Settings → GitHub Repository or run Backup Now.',
        status: 403,
        code: 'AUTO_BACKUP_DISABLED',
      });
    }
    const dailyCount = meta.autoBackupDailyDate === todayUtc ? meta.autoBackupDailyCount : 0;
    if (dailyCount >= MAX_AUTO_BACKUPS_PER_DAY) {
      throw new GitHubServiceError({
        message: `Auto-backup daily cap reached (${MAX_AUTO_BACKUPS_PER_DAY}/day under Zero-Budget conservative mode). Use manual Backup Now if needed.`,
        status: 429,
        code: 'AUTO_BACKUP_DAILY_CAP',
      });
    }
    if (meta.lastBackupAt) {
      const elapsedMin = (Date.now() - new Date(meta.lastBackupAt).getTime()) / 60_000;
      const cooldown = meta.autoBackupCooldownMinutes || DEFAULT_AUTO_COOLDOWN_MINUTES;
      if (elapsedMin < cooldown) {
        throw new GitHubServiceError({
          message: `Auto-backup cooldown active (${Math.ceil(cooldown - elapsedMin)} min remaining).`,
          status: 429,
          code: 'AUTO_BACKUP_COOLDOWN',
        });
      }
    }
  }

  // 1. MANDATORY PRE-PUSH SECRET & ZERO-BUDGET SCAN (FAIL CLOSED)
  const scan = collectAndScanWorkspace({
    rootDir: params.rootDir,
    extraInjectedPaths: params.extraInjectedPaths,
  });

  if (scan.blocked) {
    const blockedStatus = scan.blockedReason === 'secret_detected' ? 'blocked_secret' : 'blocked_budget';
    const detailMsg =
      scan.blockedReason === 'secret_detected'
        ? `Push BLOCKED by pre-push secret scanner: ${scan.secretFindings.length} secret finding(s) in ${scan.secretFindings.map((f) => `${f.repoPath}:${f.line}`).join(', ')}`
        : `Push BLOCKED by Zero-Budget guard: ${scan.zeroBudgetViolations.map((v) => `${v.repoPath} (${v.rule})`).join(', ')}`;

    const failRec: GitHubBackupRecord = {
      id: `ghb-${crypto.randomUUID().slice(0, 8)}`,
      commitSha: '',
      shortSha: '',
      branch,
      message: params.commitMessage || 'CINEFORGE AI source backup',
      filesCount: 0,
      uploadedBlobsCount: 0,
      skippedUnchangedCount: 0,
      excludedCount: scan.summary.excludedCount,
      totalBytes: scan.summary.totalIncludedBytes,
      triggeredBy,
      status: blockedStatus,
      error: detailMsg,
      createdAt: new Date().toISOString(),
    };

    mutateStore((s) => {
      const gm = s.gitHubMeta!;
      gm.lastBackupStatus = blockedStatus;
      gm.lastError = detailMsg;
      gm.backups.unshift(failRec);
      if (gm.backups.length > 30) gm.backups = gm.backups.slice(0, 30);
    });

    recordAuditLog({
      actor: params.auth.login || 'github_user',
      actorType: 'admin',
      action: 'github_backup_blocked',
      outcome: 'denied',
      detail: detailMsg,
    });

    throw new GitHubServiceError({
      message: detailMsg,
      status: 403,
      code: scan.blockedReason === 'secret_detected' ? 'SECRET_SCAN_BLOCKED' : 'ZERO_BUDGET_BLOCKED',
    });
  }

  mutateStore((s) => {
    s.gitHubMeta!.lastBackupStatus = 'backing_up';
    s.gitHubMeta!.lastError = undefined;
  });

  try {
    // 2. Ensure private repository exists
    const repo = await ensurePrivateRepository(params.auth, { fetchImpl });
    const { owner, repoName } = repo;

    // 3. Resolve target branch head ref (create from defaultBranch if missing, or bootstrap if repo is empty)
    let parentCommitSha: string | null = null;
    let baseTreeSha: string | null = null;
    let remoteBlobMap = new Map<string, string>(); // repoPath -> blobSha

    const refRes = await githubFetch(
      params.auth.token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/git/ref/heads/${encodeURIComponent(branch)}`,
      {},
      fetchImpl
    );

    if (refRes.ok) {
      const refData = (await refRes.json()) as { object?: { sha?: string } };
      parentCommitSha = refData.object?.sha || null;
    } else if (refRes.status === 404 || refRes.status === 409) {
      // Check if default branch exists to branch from
      const defRefRes = await githubFetch(
        params.auth.token,
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/git/ref/heads/${encodeURIComponent(repo.defaultBranch)}`,
        {},
        fetchImpl
      );
      if (defRefRes.ok) {
        const defRefData = (await defRefRes.json()) as { object?: { sha?: string } };
        parentCommitSha = defRefData.object?.sha || null;
        if (parentCommitSha && branch !== repo.defaultBranch) {
          await githubFetch(
            params.auth.token,
            `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/git/refs`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: parentCommitSha }),
            },
            fetchImpl
          );
        }
      } else {
        // Brand-new empty repository without initial commit — bootstrap cleanly via Contents API
        const seedContent = Buffer.from(
          '# CINEFORGE AI\n\nInitialized private CINEFORGE AI source repository.\n',
          'utf8'
        ).toString('base64');
        const initRes = await githubFetch(
          params.auth.token,
          `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/contents/README.md`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: 'Initialize private CINEFORGE AI repository',
              content: seedContent,
              branch,
            }),
          },
          fetchImpl
        );
        if (!initRes.ok) {
          throw new GitHubServiceError({
            message: await parseGitHubErrorMessage(initRes, 'Failed to initialize empty repository', params.auth.token),
            status: initRes.status,
            code: 'GITHUB_INIT_FAILED',
          });
        }
        const initData = (await initRes.json()) as { commit?: { sha?: string; tree?: { sha?: string } } };
        parentCommitSha = initData.commit?.sha || null;
        baseTreeSha = initData.commit?.tree?.sha || null;
      }
    } else {
      throw new GitHubServiceError({
        message: await parseGitHubErrorMessage(refRes, 'Failed to inspect target branch', params.auth.token),
        status: refRes.status,
        code: 'GITHUB_REF_FAILED',
      });
    }

    if (parentCommitSha && !baseTreeSha) {
      const commitRes = await githubFetch(
        params.auth.token,
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/git/commits/${encodeURIComponent(parentCommitSha)}`,
        {},
        fetchImpl
      );
      if (commitRes.ok) {
        const cJson = (await commitRes.json()) as { tree?: { sha?: string } };
        baseTreeSha = cJson.tree?.sha || null;
      }
    }

    if (baseTreeSha) {
      const treeRes = await githubFetch(
        params.auth.token,
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/git/trees/${encodeURIComponent(baseTreeSha)}?recursive=1`,
        {},
        fetchImpl
      );
      if (treeRes.ok) {
        const tJson = (await treeRes.json()) as {
          tree?: Array<{ path: string; type: string; sha: string }>;
        };
        for (const item of tJson.tree || []) {
          if (item.type === 'blob') {
            remoteBlobMap.set(item.path, item.sha);
          }
        }
      }
    }

    // 4. Upload only new/changed blobs using local Git SHA-1 deduplication
    const treeEntries: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string }> = [];
    let uploadedBlobsCount = 0;
    let skippedUnchangedCount = 0;

    for (const file of scan.includedFiles) {
      const existingSha = remoteBlobMap.get(file.repoPath);
      if (existingSha && existingSha === file.gitBlobSha1) {
        treeEntries.push({
          path: file.repoPath,
          mode: '100644',
          type: 'blob',
          sha: existingSha,
        });
        skippedUnchangedCount += 1;
        continue;
      }

      const blobRes = await githubFetch(
        params.auth.token,
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/git/blobs`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: file.buffer.toString('base64'),
            encoding: 'base64',
          }),
        },
        fetchImpl
      );

      if (!blobRes.ok) {
        throw new GitHubServiceError({
          message: await parseGitHubErrorMessage(blobRes, `Failed to upload blob for ${file.repoPath}`, params.auth.token),
          status: blobRes.status,
          code: 'GITHUB_BLOB_UPLOAD_FAILED',
        });
      }

      const blobData = (await blobRes.json()) as { sha: string };
      uploadedBlobsCount += 1;
      treeEntries.push({
        path: file.repoPath,
        mode: '100644',
        type: 'blob',
        sha: blobData.sha,
      });
    }

    // 5. Create full snapshot tree (omitting base_tree ensures excluded/deleted paths are not kept)
    const createTreeRes = await githubFetch(
      params.auth.token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/git/trees`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tree: treeEntries }),
      },
      fetchImpl
    );
    if (!createTreeRes.ok) {
      throw new GitHubServiceError({
        message: await parseGitHubErrorMessage(createTreeRes, 'Failed to create Git tree', params.auth.token),
        status: createTreeRes.status,
        code: 'GITHUB_TREE_CREATE_FAILED',
      });
    }
    const createdTree = (await createTreeRes.json()) as { sha: string };

    // 6. Create Git commit
    const nowIso = new Date().toISOString();
    const message =
      (params.commitMessage || '').trim() ||
      `CINEFORGE AI backup (${nowIso.slice(0, 19).replace('T', ' ')} UTC)`;

    const createCommitRes = await githubFetch(
      params.auth.token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/git/commits`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          tree: createdTree.sha,
          parents: parentCommitSha ? [parentCommitSha] : [],
        }),
      },
      fetchImpl
    );
    if (!createCommitRes.ok) {
      throw new GitHubServiceError({
        message: await parseGitHubErrorMessage(createCommitRes, 'Failed to create commit', params.auth.token),
        status: createCommitRes.status,
        code: 'GITHUB_COMMIT_CREATE_FAILED',
      });
    }
    const createdCommit = (await createCommitRes.json()) as { sha: string; html_url?: string };
    const commitUrl = createdCommit.html_url || `${repo.repoUrl}/commit/${createdCommit.sha}`;

    // 7. Update branch ref
    const updateRefRes = await githubFetch(
      params.auth.token,
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/git/refs/heads/${encodeURIComponent(branch)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sha: createdCommit.sha, force: false }),
      },
      fetchImpl
    );
    if (!updateRefRes.ok) {
      throw new GitHubServiceError({
        message: await parseGitHubErrorMessage(updateRefRes, 'Failed to update branch ref', params.auth.token),
        status: updateRefRes.status,
        code: 'GITHUB_REF_UPDATE_FAILED',
      });
    }

    const record: GitHubBackupRecord = {
      id: `ghb-${crypto.randomUUID().slice(0, 8)}`,
      commitSha: createdCommit.sha,
      shortSha: createdCommit.sha.slice(0, 7),
      branch,
      message,
      commitUrl,
      filesCount: scan.includedFiles.length,
      uploadedBlobsCount,
      skippedUnchangedCount,
      excludedCount: scan.summary.excludedCount,
      totalBytes: scan.totalIncludedBytes,
      triggeredBy,
      status: 'succeeded',
      createdAt: nowIso,
    };

    mutateStore((s) => {
      const gm = s.gitHubMeta!;
      gm.activeBranch = branch;
      gm.latestCommitSha = createdCommit.sha;
      gm.latestCommitMessage = message;
      gm.latestCommitUrl = commitUrl;
      gm.latestCommitAt = nowIso;
      gm.lastBackupAt = nowIso;
      gm.lastBackupStatus = 'succeeded';
      gm.lastError = undefined;
      gm.lastDryRunAt = nowIso;
      gm.lastDryRunIncludedCount = scan.summary.includedCount;
      gm.lastDryRunExcludedCount = scan.summary.excludedCount;
      gm.lastDryRunSecretFindings = 0;
      if (triggeredBy === 'auto_conservative') {
        gm.autoBackupDailyCount = gm.autoBackupDailyDate === todayUtc ? gm.autoBackupDailyCount + 1 : 1;
        gm.autoBackupDailyDate = todayUtc;
      }
      gm.backups.unshift(record);
      if (gm.backups.length > 30) gm.backups = gm.backups.slice(0, 30);
    });

    recordAuditLog({
      actor: `github:${owner}`,
      actorType: 'admin',
      action: 'github_source_backup',
      resource: `${owner}/${repoName}@${branch}`,
      outcome: 'completed',
      detail: `Committed ${createdCommit.sha.slice(0, 7)} (${scan.includedFiles.length} files, ${uploadedBlobsCount} uploaded, ${skippedUnchangedCount} unchanged)`,
    });

    return {
      record,
      repository: {
        owner: repo.owner,
        repoName: repo.repoName,
        repoUrl: repo.repoUrl,
        private: repo.private,
      },
      scanSummary: scan.summary,
    };
  } catch (err: any) {
    const safeError = redactSecretsInText(err?.message || 'GitHub backup failed', [params.auth.token]);
    const failRec: GitHubBackupRecord = {
      id: `ghb-${crypto.randomUUID().slice(0, 8)}`,
      commitSha: '',
      shortSha: '',
      branch,
      message: params.commitMessage || 'CINEFORGE AI source backup',
      filesCount: 0,
      uploadedBlobsCount: 0,
      skippedUnchangedCount: 0,
      excludedCount: scan.summary.excludedCount,
      totalBytes: scan.summary.totalIncludedBytes,
      triggeredBy,
      status: 'failed',
      error: safeError,
      createdAt: new Date().toISOString(),
    };
    mutateStore((s) => {
      const gm = s.gitHubMeta!;
      gm.lastBackupStatus = 'failed';
      gm.lastError = safeError;
      gm.backups.unshift(failRec);
      if (gm.backups.length > 30) gm.backups = gm.backups.slice(0, 30);
    });
    recordAuditLog({
      actor: params.auth.login || 'github_user',
      actorType: 'admin',
      action: 'github_source_backup',
      outcome: 'error',
      detail: safeError,
    });
    if (err instanceof GitHubServiceError) throw err;
    throw new GitHubServiceError({
      message: safeError,
      status: 500,
      code: 'GITHUB_BACKUP_FAILED',
    });
  }
}

export async function listGitHubBranchesAndCommits(
  auth: ResolvedGitHubAuth,
  branch?: string,
  fetchImpl: FetchLike = fetch
): Promise<{
  branches: Array<{ name: string; protected: boolean }>;
  commits: Array<{ sha: string; shortSha: string; message: string; authorName: string; date: string; url: string }>;
}> {
  const meta = ensureGitHubMeta();
  const owner = meta.repoOwner || auth.login;
  const repoName = sanitizeRepoSlug(meta.repoName || getConfiguredRepoName());
  if (!owner) {
    return { branches: [], commits: [] };
  }
  const targetBranch = sanitizeRepoBranchName(branch || meta.activeBranch || meta.defaultBranch || DEFAULT_BRANCH);

  const [brRes, cmRes] = await Promise.all([
    githubFetch(auth.token, `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/branches?per_page=30`, {}, fetchImpl),
    githubFetch(auth.token, `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/commits?sha=${encodeURIComponent(targetBranch)}&per_page=10`, {}, fetchImpl),
  ]);

  const branches = brRes.ok
    ? ((await brRes.json()) as Array<{ name: string; protected?: boolean }>).map((b) => ({
        name: b.name,
        protected: Boolean(b.protected),
      }))
    : [];

  const commits = cmRes.ok
    ? ((await cmRes.json()) as Array<{
        sha: string;
        html_url: string;
        commit?: { message?: string; author?: { name?: string; date?: string } };
      }>).map((c) => ({
        sha: c.sha,
        shortSha: c.sha.slice(0, 7),
        message: c.commit?.message || '',
        authorName: c.commit?.author?.name || owner,
        date: c.commit?.author?.date || '',
        url: c.html_url,
      }))
    : [];

  return { branches, commits };
}

export async function createGitHubBranch(
  auth: ResolvedGitHubAuth,
  newBranch: string,
  fromBranch?: string,
  fetchImpl: FetchLike = fetch
): Promise<{ branch: string; sha: string }> {
  const meta = ensureGitHubMeta();
  const owner = meta.repoOwner || auth.login;
  const repoName = sanitizeRepoSlug(meta.repoName || getConfiguredRepoName());
  if (!owner) {
    throw new GitHubServiceError({
      message: 'Connect GitHub and test repository connection before creating a branch.',
      status: 400,
      code: 'GITHUB_OWNER_UNKNOWN',
    });
  }
  const cleanNew = sanitizeRepoBranchName(newBranch);
  const cleanFrom = sanitizeRepoBranchName(fromBranch || meta.activeBranch || meta.defaultBranch || DEFAULT_BRANCH);

  const srcRes = await githubFetch(
    auth.token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/git/ref/heads/${encodeURIComponent(cleanFrom)}`,
    {},
    fetchImpl
  );
  if (!srcRes.ok) {
    throw new GitHubServiceError({
      message: await parseGitHubErrorMessage(srcRes, `Source branch "${cleanFrom}" not found`, auth.token),
      status: srcRes.status,
      code: 'SOURCE_BRANCH_NOT_FOUND',
    });
  }
  const srcJson = (await srcRes.json()) as { object: { sha: string } };
  const createRes = await githubFetch(
    auth.token,
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/git/refs`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: `refs/heads/${cleanNew}`, sha: srcJson.object.sha }),
    },
    fetchImpl
  );
  if (!createRes.ok) {
    throw new GitHubServiceError({
      message: await parseGitHubErrorMessage(createRes, `Failed to create branch "${cleanNew}"`, auth.token),
      status: createRes.status,
      code: 'BRANCH_CREATE_FAILED',
    });
  }

  mutateStore((s) => {
    s.gitHubMeta!.activeBranch = cleanNew;
  });

  return { branch: cleanNew, sha: srcJson.object.sha };
}

export async function disconnectAndRevokeGitHub(
  auth: ResolvedGitHubAuth | null,
  fetchImpl: FetchLike = fetch
): Promise<{ disconnected: true; oauthRevoked: boolean }> {
  let oauthRevoked = false;
  if (auth?.mode === 'oauth') {
    deleteGitHubSession(auth.sessionId);
    const clientId = process.env['GITHUB_CLIENT_ID']?.trim();
    const clientSecret = process.env['GITHUB_CLIENT_SECRET']?.trim();
    if (clientId && clientSecret && auth.token) {
      try {
        const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');
        const revokeRes = await fetchImpl(
          `${GITHUB_API_BASE}/applications/${encodeURIComponent(clientId)}/token`,
          {
            method: 'DELETE',
            headers: {
              Authorization: `Basic ${basic}`,
              Accept: 'application/vnd.github+json',
              'Content-Type': 'application/json',
              'User-Agent': 'CINEFORGE-AI-Backup/1.0',
            },
            body: JSON.stringify({ access_token: auth.token }),
          }
        );
        oauthRevoked = revokeRes.ok || revokeRes.status === 204;
      } catch {
        oauthRevoked = false;
      }
    }
  } else if (auth?.mode === 'pat_env') {
    setEnvPatDisconnected(true);
  }

  mutateStore((s) => {
    const gm = s.gitHubMeta!;
    gm.connectedAccountLogin = undefined;
    gm.connectedAccountName = undefined;
    gm.connectedAccountAvatarUrl = undefined;
    gm.authMode = null;
    gm.lastBackupStatus = 'not_connected';
    gm.lastError = undefined;
  });

  recordAuditLog({
    actor: auth?.login || 'studio_admin',
    actorType: 'admin',
    action: 'github_disconnected',
    outcome: 'completed',
    detail: `Disconnected GitHub session (oauthRevoked=${oauthRevoked}). Remote repository and commits remain untouched.`,
  });

  return { disconnected: true, oauthRevoked };
}

export function getGitHubStatusSummary(req?: Request) {
  const meta = ensureGitHubMeta();
  const activeAuth = resolveGitHubAuth(req);
  const hasClientId = Boolean(process.env['GITHUB_CLIENT_ID']?.trim());
  const hasClientSecret = Boolean(process.env['GITHUB_CLIENT_SECRET']?.trim());
  const oauthConfigured = hasClientId && hasClientSecret;
  const missingOAuthVars: string[] = [];
  if (!hasClientId) missingOAuthVars.push('GITHUB_CLIENT_ID');
  if (!hasClientSecret) missingOAuthVars.push('GITHUB_CLIENT_SECRET');
  const envPatConfigured = isGitHubEnvPatConfigured();

  return {
    connected: Boolean(activeAuth),
    authMode: activeAuth?.mode || null,
    oauthConfigured,
    missingOAuthVars,
    envPatConfigured,
    envPatDisconnected: Boolean(globalStore.__cineforgeGithubEnvPatDisabled),
    callbackUrls: {
      homepageUrl: getAppUrl(req),
      currentOriginCallback: getGitHubRedirectUri(req),
    },
    account: activeAuth
      ? {
          login: activeAuth.login || meta.connectedAccountLogin || null,
          name: meta.connectedAccountName || null,
          avatarUrl: meta.connectedAccountAvatarUrl || null,
        }
      : null,
    repository: {
      owner: meta.repoOwner || null,
      name: meta.repoName || getConfiguredRepoName(),
      url: meta.repoUrl || null,
      isPrivate: meta.isPrivate,
      defaultBranch: meta.defaultBranch || getConfiguredDefaultBranch(),
      activeBranch: meta.activeBranch || getConfiguredDefaultBranch(),
    },
    latestCommit: meta.latestCommitSha
      ? {
          sha: meta.latestCommitSha,
          shortSha: meta.latestCommitSha.slice(0, 7),
          message: meta.latestCommitMessage || '',
          url: meta.latestCommitUrl || null,
          date: meta.latestCommitAt || null,
        }
      : null,
    lastBackupAt: meta.lastBackupAt || null,
    lastBackupStatus: activeAuth ? meta.lastBackupStatus : 'not_connected',
    lastError: meta.lastError || null,
    pushProtectionNote:
      meta.pushProtectionNote ||
      'Pre-push secret scanner & size/media filter runs locally before every commit ($0.00 max charge).',
    autoBackup: {
      enabled: meta.autoBackupEnabled,
      cooldownMinutes: meta.autoBackupCooldownMinutes,
      dailyCount: meta.autoBackupDailyCount,
      maxDaily: MAX_AUTO_BACKUPS_PER_DAY,
    },
    lastDryRun: meta.lastDryRunAt
      ? {
          checkedAt: meta.lastDryRunAt,
          includedCount: meta.lastDryRunIncludedCount ?? 0,
          excludedCount: meta.lastDryRunExcludedCount ?? 0,
          secretFindings: meta.lastDryRunSecretFindings ?? 0,
        }
      : null,
    backups: meta.backups.slice(0, 20),
    zeroBudgetGuarantee:
      '$0.00 max charge — uses GitHub Free private repository REST API only. No Git LFS, no GitHub Actions workflows, no Codespaces, no paid storage.',
  };
}
