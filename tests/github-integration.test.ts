import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import express from 'express';

import {
  collectAndScanWorkspace,
  computeGitBlobSha1,
  redactSecretsInText,
} from '../server/githubScanner';
import { registerGitHubRoutes } from '../server/githubRoutes';
import {
  GitHubServiceError,
  backupWorkspaceToGitHub,
  consumeGitHubOAuthState,
  createGitHubOAuthState,
  deleteGitHubSession,
  disconnectAndRevokeGitHub,
  ensurePrivateRepository,
  getGitHubRedirectUri,
  getGitHubSession,
  normalizeProxySafeErrorStatus,
  saveGitHubSession,
  testGitHubConnection,
} from '../server/githubService';
import { buildProjectZipBuffer, restoreProjectFromZipBuffer } from '../server/assets';
import { evaluateCostEligibility } from '../server/costGuard';
import { getLocalDriveStatusSummary } from '../server/driveService';
import { evaluateGroundingGuard } from '../server/grounding';
import { loadStore, mutateStore } from '../server/store';
import { parseJsonOrClassifyHtmlError } from '../src/utils/githubClient';

function makeMockJsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

test('1. Repository authentication, OAuth CSRF state binding & token redaction', async () => {
  const { state, nonce } = createGitHubOAuthState();
  assert.equal(consumeGitHubOAuthState(state, 'wrong-nonce'), false);
  // Single-use state cannot be replayed after consumption
  assert.equal(consumeGitHubOAuthState(state, nonce), false);

  const fresh = createGitHubOAuthState();
  assert.equal(consumeGitHubOAuthState(fresh.state, fresh.nonce), true);
  assert.equal(consumeGitHubOAuthState(fresh.state, fresh.nonce), false);

  const secretTok = ['gh', 'o_', 'TestSecretToken1234567890abcdef'].join('');
  const sid = saveGitHubSession({
    accessToken: secretTok,
    login: 'jorsh-creator',
    name: 'Creator',
  });
  const sess = getGitHubSession(sid);
  assert.equal(sess?.login, 'jorsh-creator');

  const redacted = redactSecretsInText(`Bearer ${secretTok} failed at https://user:${secretTok}@github.com`, [secretTok]);
  assert.equal(redacted.includes(secretTok), false);

  const res = await disconnectAndRevokeGitHub({ token: secretTok, mode: 'oauth', sessionId: sid, login: 'jorsh-creator' });
  assert.equal(res.disconnected, true);
  assert.equal(getGitHubSession(sid), null);
  deleteGitHubSession(sid);
});

test('2. Private repository access enforcement & creation', async () => {
  const fakeToken = ['github', '_pat_', '11TESTTOKEN0000000000000000'].join('');
  const createdPayloads: any[] = [];

  // Case A: Repo missing -> creates strictly private repo
  const mockFetchCreate: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/user')) {
      return makeMockJsonResponse(200, { login: 'creator-studio', name: 'Creator Studio' });
    }
    if (url.endsWith('/repos/creator-studio/cineforge-ai') && (!init?.method || init.method === 'GET')) {
      return makeMockJsonResponse(404, { message: 'Not Found' });
    }
    if (url.endsWith('/user/repos') && init?.method === 'POST') {
      createdPayloads.push(JSON.parse(String(init.body)));
      return makeMockJsonResponse(201, {
        name: 'cineforge-ai',
        full_name: 'creator-studio/cineforge-ai',
        html_url: 'https://github.com/creator-studio/cineforge-ai',
        private: true,
        default_branch: 'main',
      });
    }
    return makeMockJsonResponse(404, { message: 'Unhandled' });
  };

  const created = await ensurePrivateRepository(
    { token: fakeToken, mode: 'pat_env', login: 'creator-studio' },
    { fetchImpl: mockFetchCreate }
  );
  assert.equal(created.created, true);
  assert.equal(created.private, true);
  assert.equal(createdPayloads[0]?.private, true);
  assert.equal(createdPayloads[0]?.name, 'cineforge-ai');

  // Case B: Existing repo is PUBLIC -> fail closed and refuse push
  const mockFetchPublic: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/user')) {
      return makeMockJsonResponse(200, { login: 'creator-studio', name: 'Creator Studio' });
    }
    return makeMockJsonResponse(200, {
      name: 'cineforge-ai',
      html_url: 'https://github.com/creator-studio/cineforge-ai',
      private: false,
      default_branch: 'main',
    });
  };

  await assert.rejects(
    () => ensurePrivateRepository({ token: fakeToken, mode: 'pat_env' }, { fetchImpl: mockFetchPublic }),
    (err: any) => err instanceof GitHubServiceError && err.code === 'REPO_NOT_PRIVATE' && err.status === 403
  );
});

test('3. Source-code backup commits cleanly with SHA-1 deduplication & connection check', async () => {
  const fakeToken = ['gh', 'p_', 'BackupFlowMockToken1234567890'].join('');
  let blobCount = 0;
  let treeEntriesCount = 0;
  const readmeBuf = fs.readFileSync(path.resolve(process.cwd(), 'README.md'));
  const existingReadmeSha = computeGitBlobSha1(readmeBuf);

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method || 'GET';
    if (url.endsWith('/user')) {
      return makeMockJsonResponse(200, { login: 'creator-studio', name: 'Creator', plan: { name: 'free' } });
    }
    if (url.endsWith('/repos/creator-studio/cineforge-ai') && method === 'GET') {
      return makeMockJsonResponse(200, {
        name: 'cineforge-ai',
        full_name: 'creator-studio/cineforge-ai',
        html_url: 'https://github.com/creator-studio/cineforge-ai',
        private: true,
        default_branch: 'main',
      });
    }
    if (url.includes('/branches')) {
      return makeMockJsonResponse(200, [{ name: 'main', protected: false }]);
    }
    if (url.includes('/commits?')) {
      return makeMockJsonResponse(200, [
        { sha: '1111111111111111111111111111111111111111', html_url: 'https://github.com/creator-studio/cineforge-ai/commit/111', commit: { message: 'Init', author: { date: new Date().toISOString() } } },
      ]);
    }
    if (url.endsWith('/git/ref/heads/main') && method === 'GET') {
      return makeMockJsonResponse(200, { object: { sha: '1111111111111111111111111111111111111111' } });
    }
    if (url.endsWith('/git/commits/1111111111111111111111111111111111111111')) {
      return makeMockJsonResponse(200, { tree: { sha: '2222222222222222222222222222222222222222' } });
    }
    if (url.includes('/git/trees/2222222222222222222222222222222222222222')) {
      return makeMockJsonResponse(200, {
        tree: [{ path: 'README.md', type: 'blob', sha: existingReadmeSha }],
      });
    }
    if (url.endsWith('/git/blobs') && method === 'POST') {
      blobCount += 1;
      return makeMockJsonResponse(201, { sha: `blob_${blobCount}` });
    }
    if (url.endsWith('/git/trees') && method === 'POST') {
      const payload = JSON.parse(String(init?.body));
      treeEntriesCount = payload.tree.length;
      return makeMockJsonResponse(201, { sha: '3333333333333333333333333333333333333333' });
    }
    if (url.endsWith('/git/commits') && method === 'POST') {
      return makeMockJsonResponse(201, {
        sha: '4444444444444444444444444444444444444444',
        html_url: 'https://github.com/creator-studio/cineforge-ai/commit/4444444',
      });
    }
    if (url.endsWith('/git/refs/heads/main') && method === 'PATCH') {
      return makeMockJsonResponse(200, { ref: 'refs/heads/main' });
    }
    return makeMockJsonResponse(404, { message: `Unexpected ${method} ${url}` });
  };

  const conn = await testGitHubConnection({ token: fakeToken, mode: 'pat_env' }, mockFetch);
  assert.equal(conn.connected, true);
  assert.equal(conn.repository.private, true);
  assert.equal(conn.zeroBudgetCheck.maxPermittedChargeUsd, 0);

  const backup = await backupWorkspaceToGitHub({
    auth: { token: fakeToken, mode: 'pat_env', login: 'creator-studio' },
    commitMessage: 'Test milestone backup',
    branch: 'main',
    fetchImpl: mockFetch,
  });

  assert.equal(backup.record.status, 'succeeded');
  assert.equal(backup.record.commitSha, '4444444444444444444444444444444444444444');
  assert.equal(backup.record.skippedUnchangedCount, 1); // README.md matched existing SHA-1
  assert.ok(treeEntriesCount > 20);

  // Clean up test store status
  mutateStore((s) => {
    if (s.gitHubMeta) {
      s.gitHubMeta.lastBackupStatus = 'not_connected';
      s.gitHubMeta.backups = [];
    }
  });
});

test('4 & 5. Secret exclusion, pre-push secret scan blocking, and large media / CI blocking', async () => {
  const cleanScan = collectAndScanWorkspace();
  assert.equal(cleanScan.blocked, false);
  assert.equal(cleanScan.secretFindings.length, 0);
  assert.equal(cleanScan.zeroBudgetViolations.length, 0);

  const includedPaths = new Set(cleanScan.includedFiles.map((f) => f.repoPath));
  assert.equal(includedPaths.has('firebase-applet-config.json'), false);
  assert.equal(includedPaths.has('.env'), false);
  assert.equal(includedPaths.has('server/data/store.json'), false);
  assert.equal(includedPaths.has('firebase-applet-config.example.json'), true);
  assert.equal(includedPaths.has('.env.example'), true);
  assert.equal(includedPaths.has('docs/STORAGE_AND_RECOVERY.md'), true);
  assert.equal(includedPaths.has('docs/schemas/asset-manifest.schema.json'), true);

  // Large media & src/assets/images must stay excluded
  const hasAnyImageOrMedia = cleanScan.includedFiles.some(
    (f) => f.repoPath.startsWith('src/assets/images/') || f.repoPath.endsWith('.mp4') || f.repoPath.endsWith('.wav')
  );
  assert.equal(hasAnyImageOrMedia, false);

  // Injected inline secret in a source file must BLOCK backup fail-closed
  const leakedPat = ['gh', 'p_', 'LeakedInlineToken1234567890abcdef'].join('');
  const secretBlockedScan = collectAndScanWorkspace({
    extraInjectedPaths: [{ repoPath: 'src/leaked.ts', content: `export const tok = "${leakedPat}";\n` }],
  });
  assert.equal(secretBlockedScan.blocked, true);
  assert.equal(secretBlockedScan.blockedReason, 'secret_detected');
  assert.equal(secretBlockedScan.secretFindings.length, 1);

  // Injected GitHub Actions workflow must BLOCK backup under Zero-Budget policy
  const ciBlockedScan = collectAndScanWorkspace({
    extraInjectedPaths: [{ repoPath: '.github/workflows/deploy.yml', content: 'name: CI\non: push\n' }],
  });
  assert.equal(ciBlockedScan.blocked, true);
  assert.equal(ciBlockedScan.blockedReason, 'zero_budget_violation');

  // Verify backupWorkspaceToGitHub refuses to push when secrets exist
  await assert.rejects(
    () =>
      backupWorkspaceToGitHub({
        auth: { token: 'mock_tok', mode: 'pat_env', login: 'creator' },
        extraInjectedPaths: [{ repoPath: 'src/bad.ts', content: `const k = "${leakedPat}";` }],
      }),
    (err: any) => err instanceof GitHubServiceError && err.code === 'SECRET_SCAN_BLOCKED' && err.status === 403
  );
});

test('6. Backup failure handling redacts tokens & records failure cleanly', async () => {
  const sensitiveToken = ['github', '_pat_', '99SECRETFAILTEST000000000000'].join('');
  const failingFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.endsWith('/user')) {
      return makeMockJsonResponse(401, { message: `Bad credentials for ${sensitiveToken}` });
    }
    return makeMockJsonResponse(500, { message: 'Server error' });
  };

  await assert.rejects(
    () =>
      backupWorkspaceToGitHub({
        auth: { token: sensitiveToken, mode: 'pat_env', login: 'creator' },
        fetchImpl: failingFetch,
      }),
    (err: any) => {
      assert.equal(err instanceof GitHubServiceError, true);
      assert.equal(err.message.includes(sensitiveToken), false);
      return true;
    }
  );
  const store = loadStore();
  assert.equal(store.gitHubMeta?.lastBackupStatus, 'failed');
  assert.equal((store.gitHubMeta?.lastError || '').includes(sensitiveToken), false);

  mutateStore((s) => {
    s.gitHubMeta = {
      repoName: 'cineforge-ai',
      isPrivate: true,
      defaultBranch: 'main',
      activeBranch: 'main',
      lastBackupStatus: 'not_connected',
      lastError: undefined,
      autoBackupEnabled: false,
      autoBackupCooldownMinutes: 15,
      autoBackupDailyCount: 0,
      backups: [],
    };
  });
});

test('7, 8, 9, 10. Recovery artifacts, Drive integration, ZIP export/restore & Zero-Budget checks', async () => {
  // 7. Recovery docs & sanitized schema exist
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'README.md')), true);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'docs/STORAGE_AND_RECOVERY.md')), true);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'docs/schemas/asset-manifest.schema.json')), true);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'firebase-applet-config.example.json')), true);

  // 8. Drive integration status untouched & healthy
  const driveSummary = getLocalDriveStatusSummary();
  assert.equal(driveSummary.scope, 'https://www.googleapis.com/auth/drive.file');
  assert.ok(driveSummary.zeroBudgetGuarantee.includes('$0.00'));

  // 9. ZIP export/restore round-trip works cleanly
  const store = loadStore();
  const sampleProject = store.projects[0];
  assert.ok(sampleProject, 'Initial sample project should exist');
  const exported = await buildProjectZipBuffer(sampleProject as any, store.locations);
  assert.ok(exported.buffer.length > 500);
  const restored = await restoreProjectFromZipBuffer(exported.buffer);
  assert.equal(restored.project.title, sampleProject.title);

  // 10. Zero-budget policy checks remain enforced ($0.00 max)
  const paidImg = evaluateCostEligibility({ provider: 'google_gemini', model: 'gemini-3.1-flash-lite-image' });
  assert.equal(paidImg.blocked, true);
  const grounding = evaluateGroundingGuard();
  assert.equal(grounding.allowed, false);
  assert.equal(grounding.maxPermittedChargeUsd, 0);
});

test('11. OAuth initiation, Dev/Published APP_URL isolation & proxy-safe status codes', async () => {
  const prevAppUrl = process.env['APP_URL'];
  const prevId = process.env['GITHUB_CLIENT_ID'];
  const prevSecret = process.env['GITHUB_CLIENT_SECRET'];

  try {
    assert.equal(normalizeProxySafeErrorStatus(502), 500);
    assert.equal(normalizeProxySafeErrorStatus(503), 500);
    assert.equal(normalizeProxySafeErrorStatus(504), 500);
    assert.equal(normalizeProxySafeErrorStatus(400), 400);

    process.env['APP_URL'] = 'https://ais-dev-example.europe-west2.run.app/';
    assert.equal(getGitHubRedirectUri(), 'https://ais-dev-example.europe-west2.run.app/auth/callback');

    process.env['APP_URL'] = 'https://ais-pre-example.europe-west2.run.app';
    assert.equal(getGitHubRedirectUri(), 'https://ais-pre-example.europe-west2.run.app/auth/callback');

    const app = express();
    app.set('trust proxy', 1);
    registerGitHubRoutes(app);

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;

      // Unconfigured OAuth must return 400 JSON (never 502/503/504 intercepted by Nginx)
      delete process.env['GITHUB_CLIENT_ID'];
      delete process.env['GITHUB_CLIENT_SECRET'];
      const unconfRes = await fetch(`${base}/api/github/oauth/url`);
      assert.equal(unconfRes.status, 400);
      const unconfJson = (await unconfRes.json()) as { code: string };
      assert.equal(unconfJson.code, 'GITHUB_OAUTH_NOT_CONFIGURED');

      // Configured OAuth returns valid authorize URL + Set-Cookie + no-store
      process.env['GITHUB_CLIENT_ID'] = 'Ov23TestClientId0001';
      process.env['GITHUB_CLIENT_SECRET'] = 'secret_test_value_0001';
      const urlRes = await fetch(`${base}/api/github/oauth/url`);
      assert.equal(urlRes.status, 200);
      assert.ok((urlRes.headers.get('cache-control') || '').includes('no-store'));
      const setCookie = urlRes.headers.get('set-cookie') || '';
      assert.ok(setCookie.includes('cf_gh_oauth_nonce='));
      assert.ok(setCookie.includes('Path=/auth/callback'));
      assert.ok(setCookie.includes('HttpOnly'));
      assert.ok(setCookie.includes('SameSite=None'));

      const urlJson = (await urlRes.json()) as { url: string };
      const parsedAuthUrl = new URL(urlJson.url);
      assert.equal(parsedAuthUrl.origin, 'https://github.com');
      assert.equal(parsedAuthUrl.pathname, '/login/oauth/authorize');
      assert.equal(parsedAuthUrl.searchParams.get('client_id'), 'Ov23TestClientId0001');
      assert.equal(
        parsedAuthUrl.searchParams.get('redirect_uri'),
        'https://ais-pre-example.europe-west2.run.app/auth/callback'
      );
      assert.ok(parsedAuthUrl.searchParams.get('state'));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    if (prevAppUrl === undefined) delete process.env['APP_URL'];
    else process.env['APP_URL'] = prevAppUrl;
    if (prevId === undefined) delete process.env['GITHUB_CLIENT_ID'];
    else process.env['GITHUB_CLIENT_ID'] = prevId;
    if (prevSecret === undefined) delete process.env['GITHUB_CLIENT_SECRET'];
    else process.env['GITHUB_CLIENT_SECRET'] = prevSecret;
  }
});

test('12. OAuth callback route handles /auth/callback, trailing slash, HTML token exchange error & session creation', async () => {
  const prevAppUrl = process.env['APP_URL'];
  const prevId = process.env['GITHUB_CLIENT_ID'];
  const prevSecret = process.env['GITHUB_CLIENT_SECRET'];
  const prevPat = process.env['GITHUB_TOKEN'];
  const origFetch = globalThis.fetch;

  try {
    delete process.env['GITHUB_TOKEN'];
    process.env['APP_URL'] = 'https://ais-dev-test.europe-west2.run.app';
    process.env['GITHUB_CLIENT_ID'] = 'Ov23CallbackTestClient';
    process.env['GITHUB_CLIENT_SECRET'] = 'super_secret_oauth_value_999';

    const app = express();
    app.set('trust proxy', 1);
    registerGitHubRoutes(app);

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;

      // A. Missing state/cookie -> 400 HTML callback error (on trailing slash route too)
      const badCb = await origFetch(`${base}/auth/callback/?code=abc&state=bad`);
      assert.equal(badCb.status, 400);
      assert.ok((badCb.headers.get('content-type') || '').includes('text/html'));
      const badHtml = await badCb.text();
      assert.ok(badHtml.includes('OAUTH_AUTH_ERROR'));

      // B. Valid initiation + GitHub returning HTML during token exchange -> safe 500 HTML (no secret leak, no 502/503/504)
      const start1 = await origFetch(`${base}/api/github/oauth/url`);
      const nonceCookie1 = (start1.headers.get('set-cookie') || '').split(';')[0];
      const state1 = new URL(((await start1.json()) as { url: string }).url).searchParams.get('state')!;

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = String(input);
        if (u.startsWith('https://github.com/login/oauth/access_token')) {
          return new Response('<html><head><title>502</title></head></html>', {
            status: 502,
            headers: { 'Content-Type': 'text/html' },
          });
        }
        return origFetch(input, init);
      }) as typeof fetch;

      const htmlErrCb = await origFetch(`${base}/auth/callback?code=code_123&state=${encodeURIComponent(state1)}`, {
        headers: { Cookie: nonceCookie1 },
      });
      assert.equal(htmlErrCb.status, 500);
      const htmlErrBody = await htmlErrCb.text();
      assert.ok(htmlErrBody.includes('OAUTH_AUTH_ERROR'));
      assert.equal(htmlErrBody.includes('super_secret_oauth_value_999'), false);

      // C. Valid initiation + valid GitHub token & user exchange -> creates session cookie & connects status
      const start2 = await origFetch(`${base}/api/github/oauth/url`);
      const nonceCookie2 = (start2.headers.get('set-cookie') || '').split(';')[0];
      const state2 = new URL(((await start2.json()) as { url: string }).url).searchParams.get('state')!;
      const issuedTok = ['gh', 'o_', 'MockOAuthSessionToken123456'].join('');

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const u = String(input);
        if (u.startsWith('https://github.com/login/oauth/access_token')) {
          return makeMockJsonResponse(200, {
            access_token: issuedTok,
            scope: 'repo read:user',
          });
        }
        if (u === 'https://api.github.com/user') {
          return makeMockJsonResponse(200, {
            login: 'oauth-filmmaker',
            name: 'OAuth Filmmaker',
            avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4',
          });
        }
        return origFetch(input, init);
      }) as typeof fetch;

      const okCb = await origFetch(`${base}/auth/callback?code=code_ok&state=${encodeURIComponent(state2)}`, {
        headers: { Cookie: nonceCookie2 },
      });
      assert.equal(okCb.status, 200);
      const sessionCookie = (okCb.headers.get('set-cookie') || '')
        .split(/,(?=\s*[a-zA-Z0-9_]+=)/)
        .find((c) => c.trim().startsWith('cf_gh_session='))
        ?.split(';')[0]
        ?.trim();
      assert.ok(sessionCookie, 'Expected cf_gh_session cookie on successful OAuth callback');
      const okHtml = await okCb.text();
      assert.ok(okHtml.includes('OAUTH_AUTH_SUCCESS'));

      // Check authenticated status with session cookie
      const statusRes = await origFetch(`${base}/api/github/status`, {
        headers: { Cookie: sessionCookie! },
      });
      const statusJson = (await statusRes.json()) as {
        connected: boolean;
        authMode: string;
        account: { login: string };
      };
      assert.equal(statusJson.connected, true);
      assert.equal(statusJson.authMode, 'oauth');
      assert.equal(statusJson.account.login, 'oauth-filmmaker');

      // Clean up session cookie & store metadata
      const sid = sessionCookie!.split('=')[1];
      deleteGitHubSession(sid);
      mutateStore((s) => {
        if (s.gitHubMeta) {
          s.gitHubMeta.connectedAccountLogin = undefined;
          s.gitHubMeta.connectedAccountName = undefined;
          s.gitHubMeta.connectedAccountAvatarUrl = undefined;
          s.gitHubMeta.authMode = null;
          s.gitHubMeta.lastBackupStatus = 'not_connected';
        }
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    globalThis.fetch = origFetch;
    if (prevAppUrl === undefined) delete process.env['APP_URL'];
    else process.env['APP_URL'] = prevAppUrl;
    if (prevId === undefined) delete process.env['GITHUB_CLIENT_ID'];
    else process.env['GITHUB_CLIENT_ID'] = prevId;
    if (prevSecret === undefined) delete process.env['GITHUB_CLIENT_SECRET'];
    else process.env['GITHUB_CLIENT_SECRET'] = prevSecret;
    if (prevPat !== undefined) process.env['GITHUB_TOKEN'] = prevPat;
  }
});

test('13. Frontend client HTML error classifier handles Nginx 302/__cookie_check & 502 HTML cleanly', () => {
  assert.throws(
    () =>
      parseJsonOrClassifyHtmlError({
        rawText: '<html>\r\n<head><title>302 Found</title></head><body>nginx</body></html>',
        status: 200,
        contentType: 'text/html',
        redirected: true,
        url: 'https://ais-dev.example.run.app/__cookie_check.html?redirect_uri=%2Fapi%2Fgithub%2Foauth%2Furl',
        fallbackMessage: 'Unable to start GitHub authorization',
      }),
    (err: any) =>
      err?.code === 'PROXY_AUTH_HTML_REDIRECT' &&
      !String(err?.message).includes("Unexpected token '<'") &&
      String(err?.message).includes('Preview proxy session needs refresh')
  );

  assert.throws(
    () =>
      parseJsonOrClassifyHtmlError({
        rawText: '<html><head><title>503 Service Unavailable</title></head></html>',
        status: 503,
        contentType: 'text/html',
        fallbackMessage: 'Unable to start GitHub authorization',
      }),
    (err: any) =>
      err?.code === 'PROXY_UPSTREAM_UNAVAILABLE' &&
      String(err?.message).includes('HTTP 503')
  );
});
