import type { Express, NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { collectAndScanWorkspace, redactSecretsInText } from './githubScanner';
import {
  GITHUB_OAUTH_AUTHORIZE_URL,
  GITHUB_OAUTH_TOKEN_URL,
  GITHUB_SESSION_COOKIE_NAME,
  GITHUB_STATE_COOKIE_NAME,
  GitHubServiceError,
  backupWorkspaceToGitHub,
  consumeGitHubOAuthState,
  createGitHubBranch,
  createGitHubOAuthState,
  disconnectAndRevokeGitHub,
  ensureGitHubMeta,
  ensurePrivateRepository,
  getGitHubRedirectUri,
  getGitHubStatusSummary,
  isAllowedCookieOrigin,
  isGitHubEnvPatConfigured,
  isGitHubOAuthConfigured,
  listGitHubBranchesAndCommits,
  parseCookies,
  renderGitHubOAuthCallbackHtml,
  requiresCookieCsrfOriginCheck,
  resolveGitHubAuth,
  sanitizeRepoBranchName,
  saveGitHubSession,
  setEnvPatDisconnected,
  testGitHubConnection,
} from './githubService';
import { recordAuditLog } from './security';
import { mutateStore } from './store';

const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

function setNoStoreHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
}

function enforceCookieOrigin(req: Request, res: Response, next: NextFunction) {
  if (requiresCookieCsrfOriginCheck(req)) {
    if (!isAllowedCookieOrigin(req.headers.origin, req)) {
      return res.status(403).json({
        error: 'Forbidden origin for cookie-authenticated GitHub mutation.',
        code: 'CSRF_ORIGIN_MISMATCH',
      });
    }
  }
  next();
}

function handleGitHubErr(res: Response, err: unknown) {
  if (err instanceof GitHubServiceError) {
    const safeStatus =
      err.status === 502 || err.status === 503 || err.status === 504 ? 500 : err.status;
    return res.status(safeStatus).json({
      error: redactSecretsInText(err.message),
      code: err.code,
      reauthRequired: err.reauthRequired,
    });
  }
  const msg = err instanceof Error ? err.message : 'GitHub operation failed.';
  return res.status(500).json({
    error: redactSecretsInText(msg),
    code: 'GITHUB_INTERNAL_ERROR',
  });
}

function parseTokenExchangeBody(rawBody: string): {
  access_token?: string;
  scope?: string;
  error?: string;
  error_description?: string;
} {
  const trimmed = rawBody.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed) as {
        access_token?: string;
        scope?: string;
        error?: string;
        error_description?: string;
      };
    } catch {
      return { error: 'invalid_json', error_description: 'GitHub returned malformed JSON during token exchange.' };
    }
  }
  if (trimmed.startsWith('<')) {
    return {
      error: 'html_response',
      error_description: 'GitHub returned an HTML response instead of an OAuth token.',
    };
  }
  const form = new URLSearchParams(trimmed);
  return {
    access_token: form.get('access_token') || undefined,
    scope: form.get('scope') || undefined,
    error: form.get('error') || undefined,
    error_description: form.get('error_description') || undefined,
  };
}

export function registerGitHubRoutes(app: Express): void {
  // 1. OAuth Popup Start (returns GitHub authorize URL directly; never opens container route in popup)
  app.get('/api/github/oauth/url', (req: Request, res: Response) => {
    setNoStoreHeaders(res);
    if (!isGitHubOAuthConfigured()) {
      // Never emit 502/503/504 (Nginx intercepts those with HTML instead of JSON)
      return res.status(400).json({
        error:
          'GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are not configured in Settings → Secrets. Configure a GitHub OAuth App or set a least-privilege GITHUB_TOKEN secret.',
        code: 'GITHUB_OAUTH_NOT_CONFIGURED',
      });
    }

    const clientId = process.env['GITHUB_CLIENT_ID']!.trim();
    const { state, nonce } = createGitHubOAuthState();

    res.cookie(GITHUB_STATE_COOKIE_NAME, nonce, {
      ...STATE_COOKIE_OPTIONS,
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getGitHubRedirectUri(req),
      scope: 'repo read:user',
      state,
    });

    return res.json({ url: `${GITHUB_OAUTH_AUTHORIZE_URL}?${params.toString()}` });
  });

  // 2. OAuth Callback (register BOTH /auth/callback and /auth/callback/)
  app.get(['/auth/callback', '/auth/callback/'], async (req: Request, res: Response) => {
    setNoStoreHeaders(res);
    const errorParam = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const errorDescription =
      typeof req.query['error_description'] === 'string' ? req.query['error_description'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const cookies = parseCookies(req.headers.cookie);
    const stateNonce = cookies[GITHUB_STATE_COOKIE_NAME];

    res.clearCookie(GITHUB_STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

    if (errorParam || !code) {
      return res
        .status(400)
        .type('html')
        .send(
          renderGitHubOAuthCallbackHtml(
            false,
            errorDescription || errorParam || 'Missing authorization code from GitHub'
          )
        );
    }

    if (!consumeGitHubOAuthState(state, stateNonce)) {
      return res
        .status(400)
        .type('html')
        .send(
          renderGitHubOAuthCallbackHtml(
            false,
            stateNonce
              ? 'Invalid or expired OAuth state. Please try clicking Connect GitHub again.'
              : 'Missing OAuth verification cookie. Ensure third-party cookies are enabled or open the app directly on its *.run.app URL and try again.'
          )
        );
    }

    if (!isGitHubOAuthConfigured()) {
      return res
        .status(400)
        .type('html')
        .send(
          renderGitHubOAuthCallbackHtml(
            false,
            'GitHub OAuth credentials are not configured on the server.'
          )
        );
    }

    try {
      const clientId = process.env['GITHUB_CLIENT_ID']!.trim();
      const clientSecret = process.env['GITHUB_CLIENT_SECRET']!.trim();
      const tokenResp = await fetch(GITHUB_OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'CINEFORGE-AI-Backup/1.0',
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: getGitHubRedirectUri(req),
          grant_type: 'authorization_code',
        }),
      });

      const rawTokenText = await tokenResp.text().catch(() => '');
      const tokenData = parseTokenExchangeBody(rawTokenText);

      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(
          tokenData.error_description ||
            tokenData.error ||
            `GitHub token exchange failed (HTTP ${tokenResp.status})`
        );
      }

      const userResp = await fetch('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'CINEFORGE-AI-Backup/1.0',
        },
      });
      const rawUserText = await userResp.text().catch(() => '');
      if (!userResp.ok) {
        throw new Error(`Failed to load GitHub profile after token exchange (HTTP ${userResp.status})`);
      }
      let userJson: { login?: string; name?: string; avatar_url?: string } = {};
      try {
        userJson = JSON.parse(rawUserText);
      } catch {
        throw new Error('GitHub user profile endpoint returned non-JSON data');
      }
      if (!userJson.login) {
        throw new Error('GitHub user profile did not contain a valid username');
      }

      const sessionId = saveGitHubSession({
        accessToken: tokenData.access_token,
        login: userJson.login,
        name: userJson.name || userJson.login,
        avatarUrl: userJson.avatar_url,
        scope: tokenData.scope,
      });

      mutateStore((s) => {
        ensureGitHubMeta();
        s.gitHubMeta!.connectedAccountLogin = userJson.login;
        s.gitHubMeta!.connectedAccountName = userJson.name || userJson.login;
        s.gitHubMeta!.connectedAccountAvatarUrl = userJson.avatar_url;
        s.gitHubMeta!.authMode = 'oauth';
        if (s.gitHubMeta!.lastBackupStatus === 'not_connected') {
          s.gitHubMeta!.lastBackupStatus = 'idle';
        }
      });

      recordAuditLog({
        actor: `github:${userJson.login}`,
        actorType: 'oauth',
        action: 'github_oauth_connected',
        outcome: 'completed',
        detail: `Connected GitHub account ${userJson.login} via OAuth popup`,
      });

      res.cookie(GITHUB_SESSION_COOKIE_NAME, sessionId, {
        ...SESSION_COOKIE_OPTIONS,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
      return res.type('html').send(renderGitHubOAuthCallbackHtml(true));
    } catch (err: any) {
      const safeMsg = redactSecretsInText(err?.message || 'GitHub token exchange failed', [
        process.env['GITHUB_CLIENT_SECRET'] || '',
      ]);
      console.error('GitHub OAuth callback error:', safeMsg);
      // Never return 502/503/504 from /auth/callback (Nginx intercepts those with warmup.html)
      return res
        .status(500)
        .type('html')
        .send(renderGitHubOAuthCallbackHtml(false, safeMsg || 'GitHub token exchange failed'));
    }
  });

  // 3. Status & Pre-Push Dry-Run Secret/Exclusion Scanner (Zero-Cost Local Verification)
  app.get('/api/github/status', (req: Request, res: Response) => {
    setNoStoreHeaders(res);
    return res.json(getGitHubStatusSummary(req));
  });

  app.post('/api/github/scan-dry-run', (_req: Request, res: Response) => {
    try {
      const scan = collectAndScanWorkspace();
      const checkedAt = scan.checkedAt;
      mutateStore((s) => {
        ensureGitHubMeta();
        s.gitHubMeta!.lastDryRunAt = checkedAt;
        s.gitHubMeta!.lastDryRunIncludedCount = scan.summary.includedCount;
        s.gitHubMeta!.lastDryRunExcludedCount = scan.summary.excludedCount;
        s.gitHubMeta!.lastDryRunSecretFindings = scan.summary.secretFindingsCount;
      });
      return res.json({
        checkedAt,
        blocked: scan.blocked,
        blockedReason: scan.blockedReason,
        summary: scan.summary,
        sampleIncluded: scan.includedFiles.slice(0, 200).map((f) => ({
          path: f.repoPath,
          sizeBytes: f.sizeBytes,
        })),
        excludedPaths: scan.excludedPaths.slice(0, 200),
        secretFindings: scan.secretFindings,
        zeroBudgetViolations: scan.zeroBudgetViolations,
      });
    } catch (err) {
      return handleGitHubErr(res, err);
    }
  });

  // 4. Test Connection, Ensure Private Repo & Branch/Commit Management
  app.post('/api/github/reconnect-env', (req: Request, res: Response) => {
    setNoStoreHeaders(res);
    if (!isGitHubEnvPatConfigured()) {
      return res.status(400).json({
        error: 'GITHUB_TOKEN secret is not configured in server environment.',
        code: 'GITHUB_TOKEN_NOT_CONFIGURED',
      });
    }
    setEnvPatDisconnected(false);
    mutateStore((s) => {
      ensureGitHubMeta();
      if (s.gitHubMeta!.lastBackupStatus === 'not_connected') {
        s.gitHubMeta!.lastBackupStatus = 'idle';
      }
    });
    return res.json({ reconnected: true, status: getGitHubStatusSummary(req) });
  });

  app.post('/api/github/test', enforceCookieOrigin, async (req: Request, res: Response) => {
    const auth = resolveGitHubAuth(req);
    if (!auth) {
      return res.status(401).json({
        error: 'GitHub is not connected. Connect via GitHub OAuth or configure GITHUB_TOKEN in Settings → Secrets.',
        code: 'GITHUB_NOT_CONNECTED',
      });
    }
    try {
      const result = await testGitHubConnection(auth);
      return res.json({ ...result, status: getGitHubStatusSummary(req) });
    } catch (err) {
      return handleGitHubErr(res, err);
    }
  });

  app.post('/api/github/ensure-repo', enforceCookieOrigin, async (req: Request, res: Response) => {
    const auth = resolveGitHubAuth(req);
    if (!auth) {
      return res.status(401).json({
        error: 'GitHub is not connected.',
        code: 'GITHUB_NOT_CONNECTED',
      });
    }
    try {
      const repo = await ensurePrivateRepository(auth);
      return res.json({ success: true, repository: repo, status: getGitHubStatusSummary(req) });
    } catch (err) {
      return handleGitHubErr(res, err);
    }
  });

  app.get('/api/github/commits', async (req: Request, res: Response) => {
    const auth = resolveGitHubAuth(req);
    if (!auth) {
      return res.status(401).json({ error: 'GitHub is not connected.', code: 'GITHUB_NOT_CONNECTED' });
    }
    try {
      const branch = typeof req.query['branch'] === 'string' ? req.query['branch'] : undefined;
      const data = await listGitHubBranchesAndCommits(auth, branch);
      return res.json(data);
    } catch (err) {
      return handleGitHubErr(res, err);
    }
  });

  app.post('/api/github/branches', enforceCookieOrigin, async (req: Request, res: Response) => {
    const auth = resolveGitHubAuth(req);
    if (!auth) {
      return res.status(401).json({ error: 'GitHub is not connected.', code: 'GITHUB_NOT_CONNECTED' });
    }
    const schema = z.object({
      action: z.enum(['switch', 'create']).default('switch'),
      branch: z.string().min(1).max(80),
      fromBranch: z.string().max(80).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid branch request.' });
    }
    try {
      const cleanBranch = sanitizeRepoBranchName(parsed.data.branch);
      if (parsed.data.action === 'create') {
        const created = await createGitHubBranch(auth, cleanBranch, parsed.data.fromBranch);
        return res.status(201).json({ success: true, ...created, status: getGitHubStatusSummary(req) });
      }
      mutateStore((s) => {
        ensureGitHubMeta();
        s.gitHubMeta!.activeBranch = cleanBranch;
      });
      return res.json({ success: true, branch: cleanBranch, status: getGitHubStatusSummary(req) });
    } catch (err) {
      return handleGitHubErr(res, err);
    }
  });

  // 5. Manual & Conservative Auto Source Backup
  app.post('/api/github/backup', enforceCookieOrigin, async (req: Request, res: Response) => {
    const auth = resolveGitHubAuth(req);
    if (!auth) {
      return res.status(401).json({
        error: 'GitHub is not connected. Authenticate before backing up source code.',
        code: 'GITHUB_NOT_CONNECTED',
      });
    }
    const schema = z.object({
      commitMessage: z.string().max(240).optional(),
      branch: z.string().max(80).optional(),
      triggeredBy: z.enum(['manual', 'auto_conservative']).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid backup request parameters.' });
    }
    try {
      const result = await backupWorkspaceToGitHub({
        auth,
        commitMessage: parsed.data.commitMessage,
        branch: parsed.data.branch,
        triggeredBy: parsed.data.triggeredBy || 'manual',
      });
      return res.status(201).json({
        success: true,
        ...result,
        status: getGitHubStatusSummary(req),
      });
    } catch (err) {
      return handleGitHubErr(res, err);
    }
  });

  // 6. Conservative Automation Preferences & Guarded Security Actions
  app.put('/api/github/preferences', enforceCookieOrigin, (req: Request, res: Response) => {
    const schema = z.object({
      autoBackupEnabled: z.boolean().optional(),
      autoBackupCooldownMinutes: z.number().int().min(15).max(1440).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid GitHub automation preferences (minimum cooldown is 15 minutes).' });
    }
    mutateStore((s) => {
      ensureGitHubMeta();
      if (parsed.data.autoBackupEnabled !== undefined) {
        s.gitHubMeta!.autoBackupEnabled = parsed.data.autoBackupEnabled;
      }
      if (parsed.data.autoBackupCooldownMinutes !== undefined) {
        s.gitHubMeta!.autoBackupCooldownMinutes = parsed.data.autoBackupCooldownMinutes;
      }
    });
    return res.json({ success: true, status: getGitHubStatusSummary(req) });
  });

  // Explicit confirmation guard against accidental visibility exposure or deletion
  app.post('/api/github/security-action', enforceCookieOrigin, (req: Request, res: Response) => {
    const schema = z.object({
      action: z.enum(['make_public', 'delete_repo']),
      confirmationPhrase: z.string(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid security action payload.' });
    }
    const expected =
      parsed.data.action === 'make_public' ? 'CONFIRM_PUBLIC_VISIBILITY' : 'DELETE cineforge-ai';
    if (parsed.data.confirmationPhrase !== expected) {
      return res.status(403).json({
        error: `Blocked: explicit confirmation phrase "${expected}" is required before changing repository visibility or deleting the repository.`,
        code: 'EXPLICIT_CONFIRMATION_REQUIRED',
      });
    }
    return res.status(403).json({
      error:
        'Repository visibility downgrade and remote deletion remain locked in CINEFORGE Zero-Budget Safe Mode. Manage destructive repository settings directly inside GitHub Repository Settings.',
      code: 'DESTRUCTIVE_ACTION_LOCKED',
    });
  });

  // 7. Disconnect & Revoke Credentials Safely (Never deletes remote GitHub repository)
  app.post('/api/github/disconnect', enforceCookieOrigin, async (req: Request, res: Response) => {
    const auth = resolveGitHubAuth(req);
    const result = await disconnectAndRevokeGitHub(auth);
    res.clearCookie(GITHUB_SESSION_COOKIE_NAME, SESSION_COOKIE_OPTIONS);
    return res.json({
      ...result,
      repoUntouched: true,
      status: getGitHubStatusSummary(),
    });
  });
}
