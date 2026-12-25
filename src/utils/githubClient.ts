export interface GitHubBackupRow {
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

export interface GitHubStatusPayload {
  connected: boolean;
  authMode: 'oauth' | 'pat_env' | null;
  oauthConfigured: boolean;
  missingOAuthVars?: string[];
  envPatConfigured: boolean;
  envPatDisconnected: boolean;
  callbackUrls: {
    homepageUrl?: string;
    currentOriginCallback: string;
  };
  account: {
    login: string | null;
    name: string | null;
    avatarUrl: string | null;
  } | null;
  repository: {
    owner: string | null;
    name: string;
    url: string | null;
    isPrivate: boolean;
    defaultBranch: string;
    activeBranch: string;
  };
  latestCommit: {
    sha: string;
    shortSha: string;
    message: string;
    url: string | null;
    date: string | null;
  } | null;
  lastBackupAt: string | null;
  lastBackupStatus:
    | 'not_connected'
    | 'idle'
    | 'backing_up'
    | 'succeeded'
    | 'failed'
    | 'blocked_secret'
    | 'blocked_budget';
  lastError: string | null;
  pushProtectionNote: string;
  autoBackup: {
    enabled: boolean;
    cooldownMinutes: number;
    dailyCount: number;
    maxDaily: number;
  };
  lastDryRun: {
    checkedAt: string;
    includedCount: number;
    excludedCount: number;
    secretFindings: number;
  } | null;
  backups: GitHubBackupRow[];
  zeroBudgetGuarantee: string;
}

export interface DryRunResult {
  checkedAt: string;
  blocked: boolean;
  blockedReason: string | null;
  summary: {
    includedCount: number;
    excludedCount: number;
    secretFindingsCount: number;
    zeroBudgetViolationsCount: number;
    totalIncludedBytes: number;
    maxPermittedChargeUsd: number;
  };
  sampleIncluded: Array<{ path: string; sizeBytes: number }>;
  excludedPaths: Array<{ repoPath: string; reason: string; detail: string }>;
  secretFindings: Array<{ repoPath: string; rule: string; line: number; snippetRedacted: string }>;
  zeroBudgetViolations: Array<{ repoPath: string; reason: string }>;
}

export interface BranchCommitList {
  branches: Array<{ name: string; protected: boolean }>;
  commits: Array<{ sha: string; shortSha: string; message: string; authorName: string; date: string; url: string }>;
}

export interface GitHubTestResult {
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
  };
  latestCommit: { sha: string; shortSha: string; message: string; date?: string; url?: string } | null;
  branches: string[];
  status?: GitHubStatusPayload;
}

export function fmtBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function parseJsonOrClassifyHtmlError<T = any>(params: {
  rawText: string;
  status: number;
  contentType?: string | null;
  redirected?: boolean;
  url?: string;
  fallbackMessage: string;
}): T {
  const trimmed = (params.rawText || '').trim();
  const contentType = (params.contentType || '').toLowerCase();
  const isHtml =
    trimmed.startsWith('<') ||
    (contentType.includes('text/html') && !trimmed.startsWith('{') && !trimmed.startsWith('['));

  if (isHtml) {
    const err: any = new Error(
      params.url?.includes('__cookie_check') ||
      trimmed.includes('__cookie_check') ||
      params.status === 302 ||
      params.redirected
        ? `Preview proxy session needs refresh (HTTP ${params.status}, received HTML instead of JSON). Reload CINEFORGE or open the direct *.run.app URL with cookies enabled, then try again.`
        : params.status >= 502 && params.status <= 504
        ? `CINEFORGE server is restarting or warming up (HTTP ${params.status}). Wait a few seconds and try again.`
        : `${params.fallbackMessage} (Server returned HTML HTTP ${params.status} instead of JSON. Reload the page and retry.)`
    );
    err.status = params.status;
    err.code =
      params.url?.includes('__cookie_check') || trimmed.includes('__cookie_check') || params.status === 302 || params.redirected
        ? 'PROXY_AUTH_HTML_REDIRECT'
        : params.status >= 502 && params.status <= 504
        ? 'PROXY_UPSTREAM_UNAVAILABLE'
        : 'UNEXPECTED_HTML_RESPONSE';
    throw err;
  }

  if (!trimmed) {
    if (params.status >= 400) {
      const err: any = new Error(`${params.fallbackMessage} (HTTP ${params.status})`);
      err.status = params.status;
      throw err;
    }
    return {} as T;
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const err: any = new Error(`${params.fallbackMessage} (Invalid JSON response, HTTP ${params.status})`);
    err.status = params.status;
    err.code = 'INVALID_JSON_RESPONSE';
    throw err;
  }
}

export async function parseGitHubApiResponse<T = any>(
  res: Response,
  fallbackMessage: string
): Promise<T> {
  const rawText = await res.text().catch(() => '');
  const data = parseJsonOrClassifyHtmlError<T & {
    error?: string;
    code?: string;
    reauthRequired?: boolean;
    status?: GitHubStatusPayload;
  }>({
    rawText,
    status: res.status,
    contentType: res.headers.get('content-type'),
    redirected: res.redirected,
    url: res.url,
    fallbackMessage,
  });

  if (!res.ok) {
    const err: any = new Error(data?.error || `${fallbackMessage} (HTTP ${res.status}).`);
    err.code = data?.code;
    err.status = res.status;
    err.reauthRequired = data?.reauthRequired;
    err.statusPayload = data?.status;
    throw err;
  }

  return data;
}

export async function fetchGitHubStatus(): Promise<GitHubStatusPayload | null> {
  try {
    const res = await fetch('/api/github/status', {
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const rawText = await res.text().catch(() => '');
    return parseJsonOrClassifyHtmlError<GitHubStatusPayload>({
      rawText,
      status: res.status,
      contentType: res.headers.get('content-type'),
      redirected: res.redirected,
      url: res.url,
      fallbackMessage: 'Failed to load GitHub status',
    });
  } catch {
    return null;
  }
}

export async function fetchGitHubOAuthUrlApi(): Promise<{ url: string }> {
  const res = await fetch('/api/github/oauth/url', {
    credentials: 'include',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  const data = await parseGitHubApiResponse<{ url?: string }>(
    res,
    'Unable to start GitHub authorization'
  );
  if (!data.url || !data.url.startsWith('https://github.com/login/oauth/authorize')) {
    throw new Error('Server did not return a valid GitHub OAuth authorization URL.');
  }
  return { url: data.url };
}

export async function reconnectGitHubPatApi(): Promise<{
  reconnected: boolean;
  status?: GitHubStatusPayload;
}> {
  const res = await fetch('/api/github/reconnect-env', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  return parseGitHubApiResponse(res, 'Reconnect failed');
}

export async function testGitHubConnectionApi(): Promise<GitHubTestResult> {
  const res = await fetch('/api/github/test', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  return parseGitHubApiResponse<GitHubTestResult>(res, 'GitHub connection test failed');
}

export async function ensurePrivateRepoApi(): Promise<{
  success: boolean;
  repository: {
    owner: string;
    repoName: string;
    repoUrl: string;
    private: boolean;
    defaultBranch: string;
    created: boolean;
  };
  status?: GitHubStatusPayload;
}> {
  const res = await fetch('/api/github/ensure-repo', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  return parseGitHubApiResponse(res, 'Private repository check failed');
}

export async function runGitHubDryRunApi(): Promise<DryRunResult> {
  const res = await fetch('/api/github/scan-dry-run', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  return parseGitHubApiResponse<DryRunResult>(res, 'Pre-push security scan failed');
}

export async function runGitHubBackupApi(params: {
  commitMessage?: string;
  branch?: string;
  triggeredBy?: 'manual' | 'auto_conservative';
}): Promise<{
  success: boolean;
  repository: { owner: string; repoName: string; repoUrl: string; private: boolean; created: boolean };
  record: GitHubBackupRow;
  status?: GitHubStatusPayload;
}> {
  const res = await fetch('/api/github/backup', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      commitMessage: params.commitMessage?.trim() || undefined,
      branch: params.branch || 'main',
      triggeredBy: params.triggeredBy || 'manual',
    }),
  });
  return parseGitHubApiResponse(res, 'GitHub backup failed');
}

export async function fetchGitHubCommitsApi(): Promise<BranchCommitList> {
  const res = await fetch('/api/github/commits', {
    credentials: 'include',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  return parseGitHubApiResponse<BranchCommitList>(res, 'Failed to load GitHub commit history');
}

export async function updateGitHubBranchApi(payload: {
  action: 'switch' | 'create';
  branch: string;
  fromBranch?: string;
}): Promise<{ success: boolean; branch?: string; status?: GitHubStatusPayload }> {
  const res = await fetch('/api/github/branches', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseGitHubApiResponse(res, `Failed to ${payload.action} branch`);
}

export async function disconnectGitHubApi(): Promise<{
  disconnected: boolean;
  oauthRevoked: boolean;
  repoUntouched: boolean;
  status?: GitHubStatusPayload;
}> {
  const res = await fetch('/api/github/disconnect', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  return parseGitHubApiResponse(res, 'Failed to disconnect GitHub');
}

export async function updateGitHubPreferencesApi(payload: {
  autoBackupEnabled?: boolean;
  autoBackupCooldownMinutes?: number;
}): Promise<{ success: boolean; status?: GitHubStatusPayload }> {
  const res = await fetch('/api/github/preferences', {
    method: 'PUT',
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseGitHubApiResponse(res, 'Failed to update GitHub backup preferences');
}
