import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  DEFAULT_CONNECTOR_SCOPES,
  ALL_SCOPES,
  getPublicBaseUrl,
  loadStore,
  mutateStore,
  type TokenScope,
} from './store';
import {
  createRateLimiter,
  escapeHtml,
  hashSecret,
  isAdminConfigured,
  isValidRedirectUri,
  issueStoredToken,
  recordAuditLog,
  revokeStoredTokenByRaw,
  verifyAdminPasscode,
  verifyPkceS256,
} from './security';

// Short-lived CSRF tokens for the HTML consent form
const pendingCsrf = new Map<string, number>();

function issueCsrfToken(): string {
  const token = crypto.randomBytes(24).toString('base64url');
  pendingCsrf.set(token, Date.now() + 10 * 60 * 1000);
  // prune expired
  const now = Date.now();
  for (const [k, exp] of pendingCsrf.entries()) {
    if (exp < now) pendingCsrf.delete(k);
  }
  return token;
}

function consumeCsrfToken(token: string | undefined): boolean {
  if (!token) return false;
  const exp = pendingCsrf.get(token);
  pendingCsrf.delete(token);
  if (!exp || exp < Date.now()) return false;
  return true;
}

const oauthRateLimit = createRateLimiter({
  name: 'oauth',
  maxRequests: 30,
  windowMs: 60_000,
});

function parseScopes(raw: string | undefined): TokenScope[] {
  if (!raw || !raw.trim()) return [...DEFAULT_CONNECTOR_SCOPES];
  const requested = raw
    .split(/\s+/)
    .map((s) => s.trim())
    .filter((s): s is TokenScope => ALL_SCOPES.includes(s as TokenScope) && s !== 'admin');
  return requested.length > 0 ? requested : [...DEFAULT_CONNECTOR_SCOPES];
}

function renderAuthorizePage(params: {
  baseUrl: string;
  clientName: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scopes: TokenScope[];
  resource: string;
  csrf: string;
  error?: string;
}): string {
  const scopeList = params.scopes
    .map(
      (s) =>
        `<label style="display:flex;align-items:center;gap:8px;padding:6px 0;font-size:13px;color:#e5e5e5;"><input type="checkbox" name="scopes" value="${escapeHtml(s)}" checked /> <code>${escapeHtml(s)}</code></label>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Authorize Connector — CINEFORGE AI</title>
</head>
<body style="margin:0;background:#0a0a0a;color:#f5f5f5;font-family:system-ui,-apple-system,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:20px;">
  <div style="width:100%;max-width:460px;background:#171717;border:1px solid #262626;border-radius:16px;padding:28px;box-shadow:0 20px 60px rgba(0,0,0,0.5);">
    <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#f59e0b;font-weight:700;margin-bottom:6px;">CINEFORGE AI · Private MCP Access</div>
    <h1 style="font-size:20px;margin:0 0 8px;">Authorize AI Assistant</h1>
    <p style="font-size:13px;color:#a3a3a3;margin:0 0 18px;line-height:1.5;">
      <strong style="color:#fff;">${escapeHtml(params.clientName)}</strong> requests access to your private CINEFORGE AI studio via remote MCP.
    </p>
    ${params.error ? `<div style="background:#450a0a;border:1px solid #991b1b;color:#fca5a5;border-radius:10px;padding:10px 12px;font-size:13px;margin-bottom:14px;">${escapeHtml(params.error)}</div>` : ''}
    ${!isAdminConfigured() ? `<div style="background:#451a03;border:1px solid #b45309;color:#fde68a;border-radius:10px;padding:10px 12px;font-size:13px;margin-bottom:14px;">Admin passcode is not set yet. Open CINEFORGE AI → Settings & Integrations to set your studio passcode first.</div>` : ''}
    <form method="POST" action="${escapeHtml(params.baseUrl)}/oauth/authorize">
      <input type="hidden" name="csrf" value="${escapeHtml(params.csrf)}" />
      <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.codeChallengeMethod)}" />
      <input type="hidden" name="resource" value="${escapeHtml(params.resource)}" />
      <div style="background:#0a0a0a;border:1px solid #262626;border-radius:12px;padding:12px 14px;margin-bottom:16px;max-height:180px;overflow:auto;">
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#a3a3a3;margin-bottom:6px;">Permissions requested</div>
        ${scopeList}
      </div>
      <label style="display:block;font-size:12px;color:#d4d4d4;margin-bottom:6px;font-weight:600;">Studio Admin Passcode</label>
      <input type="password" name="passcode" required autocomplete="current-password" style="width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid #404040;background:#0a0a0a;color:#fff;font-size:14px;margin-bottom:16px;" />
      <div style="display:flex;gap:10px;">
        <button type="submit" name="decision" value="deny" style="flex:1;padding:11px;border-radius:10px;border:1px solid #404040;background:#262626;color:#e5e5e5;font-weight:600;cursor:pointer;">Deny</button>
        <button type="submit" name="decision" value="approve" style="flex:1;padding:11px;border-radius:10px;border:0;background:#f59e0b;color:#0a0a0a;font-weight:700;cursor:pointer;">Approve Access</button>
      </div>
    </form>
  </div>
</body>
</html>`;
}

export function registerOAuthRoutes(app: Express): void {
  // RFC 9728 Protected Resource Metadata
  app.get('/.well-known/oauth-protected-resource', (req: Request, res: Response) => {
    const baseUrl = getPublicBaseUrl(req);
    res.json({
      resource: `${baseUrl}/mcp`,
      authorization_servers: [baseUrl],
      bearer_methods_supported: ['header'],
      scopes_supported: ALL_SCOPES.filter((s) => s !== 'admin'),
      resource_documentation: `${baseUrl}/api/openapi.json`,
    });
  });

  // RFC 8414 Authorization Server Metadata
  app.get('/.well-known/oauth-authorization-server', (req: Request, res: Response) => {
    const baseUrl = getPublicBaseUrl(req);
    res.json({
      issuer: baseUrl,
      authorization_endpoint: `${baseUrl}/oauth/authorize`,
      token_endpoint: `${baseUrl}/oauth/token`,
      registration_endpoint: `${baseUrl}/oauth/register`,
      revocation_endpoint: `${baseUrl}/oauth/revoke`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      scopes_supported: ALL_SCOPES.filter((s) => s !== 'admin'),
    });
  });

  // RFC 7591 Dynamic Client Registration (public PKCE clients like ChatGPT & Claude)
  app.post('/oauth/register', oauthRateLimit, (req: Request, res: Response) => {
    const { client_name, redirect_uris } = req.body || {};
    if (!Array.isArray(redirect_uris) || redirect_uris.length === 0) {
      return res.status(400).json({
        error: 'invalid_redirect_uri',
        error_description: 'At least one redirect_uri is required.',
      });
    }
    const cleanUris: string[] = [];
    for (const uri of redirect_uris) {
      if (typeof uri !== 'string' || !isValidRedirectUri(uri)) {
        return res.status(400).json({
          error: 'invalid_redirect_uri',
          error_description: `Redirect URI must be https:// (or loopback http://localhost): ${String(uri)}`,
        });
      }
      cleanUris.push(uri);
    }

    const clientId = `cf_client_${crypto.randomBytes(12).toString('base64url')}`;
    const record = {
      clientId,
      clientName: typeof client_name === 'string' && client_name.trim() ? client_name.trim().slice(0, 80) : 'MCP Assistant Client',
      redirectUris: cleanUris,
      grantTypes: ['authorization_code', 'refresh_token'],
      responseTypes: ['code'],
      tokenEndpointAuthMethod: 'none',
      createdAt: new Date().toISOString(),
    };

    mutateStore((store) => {
      store.oauthClients.push(record);
    });

    recordAuditLog({
      actor: `oauth:${clientId}`,
      actorType: 'oauth',
      action: 'oauth_client_registered',
      resource: record.clientName,
      outcome: 'completed',
      ip: req.ip,
    });

    return res.status(201).json({
      client_id: record.clientId,
      client_name: record.clientName,
      redirect_uris: record.redirectUris,
      grant_types: record.grantTypes,
      response_types: record.responseTypes,
      token_endpoint_auth_method: record.tokenEndpointAuthMethod,
    });
  });

  // Authorization Endpoint (GET shows consent form)
  app.get('/oauth/authorize', oauthRateLimit, (req: Request, res: Response) => {
    const baseUrl = getPublicBaseUrl(req);
    const clientId = String(req.query.client_id || '');
    const redirectUri = String(req.query.redirect_uri || '');
    const responseType = String(req.query.response_type || '');
    const codeChallenge = String(req.query.code_challenge || '');
    const codeChallengeMethod = String(req.query.code_challenge_method || 'S256');
    const state = String(req.query.state || '');
    const resource = String(req.query.resource || `${baseUrl}/mcp`);
    const scopes = parseScopes(typeof req.query.scope === 'string' ? req.query.scope : undefined);

    if (responseType !== 'code') {
      return res.status(400).send('Unsupported response_type. Only "code" is supported.');
    }
    if (!codeChallenge || codeChallengeMethod !== 'S256') {
      return res.status(400).send('PKCE with code_challenge_method=S256 is required.');
    }
    const store = loadStore();
    const client = store.oauthClients.find((c) => c.clientId === clientId);
    if (!client) {
      return res.status(400).send('Unknown client_id. Register via /oauth/register first.');
    }
    if (!client.redirectUris.includes(redirectUri)) {
      return res.status(400).send('redirect_uri does not match registered client redirect URIs.');
    }

    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none';");
    return res.send(
      renderAuthorizePage({
        baseUrl,
        clientName: client.clientName,
        clientId,
        redirectUri,
        state,
        codeChallenge,
        codeChallengeMethod,
        scopes,
        resource,
        csrf: issueCsrfToken(),
      })
    );
  });

  // Authorization Consent Submission
  app.post('/oauth/authorize', oauthRateLimit, (req: Request, res: Response) => {
    const baseUrl = getPublicBaseUrl(req);
    const body = req.body || {};
    const csrf = String(body.csrf || '');
    const clientId = String(body.client_id || '');
    const redirectUri = String(body.redirect_uri || '');
    const state = String(body.state || '');
    const codeChallenge = String(body.code_challenge || '');
    const codeChallengeMethod = String(body.code_challenge_method || 'S256');
    const resource = String(body.resource || `${baseUrl}/mcp`);
    const decision = String(body.decision || 'deny');
    const passcode = String(body.passcode || '');

    const rawScopes = Array.isArray(body.scopes)
      ? body.scopes.map(String)
      : body.scopes
      ? [String(body.scopes)]
      : [];
    const scopes = rawScopes.filter(
      (s: string): s is TokenScope => ALL_SCOPES.includes(s as TokenScope) && s !== 'admin'
    );

    const store = loadStore();
    const client = store.oauthClients.find((c) => c.clientId === clientId);
    if (!client || !client.redirectUris.includes(redirectUri)) {
      return res.status(400).send('Invalid client or redirect URI.');
    }

    if (!consumeCsrfToken(csrf)) {
      return res.status(403).send(
        renderAuthorizePage({
          baseUrl,
          clientName: client.clientName,
          clientId,
          redirectUri,
          state,
          codeChallenge,
          codeChallengeMethod,
          scopes: scopes.length ? scopes : [...DEFAULT_CONNECTOR_SCOPES],
          resource,
          csrf: issueCsrfToken(),
          error: 'Form session expired. Please try again.',
        })
      );
    }

    const redirectUrl = new URL(redirectUri);
    if (decision !== 'approve') {
      redirectUrl.searchParams.set('error', 'access_denied');
      if (state) redirectUrl.searchParams.set('state', state);
      recordAuditLog({
        actor: `oauth:${clientId}`,
        actorType: 'oauth',
        action: 'oauth_authorize',
        outcome: 'denied',
        detail: 'Creator denied consent.',
        ip: req.ip,
      });
      return res.redirect(302, redirectUrl.toString());
    }

    if (!verifyAdminPasscode(passcode)) {
      recordAuditLog({
        actor: `oauth:${clientId}`,
        actorType: 'oauth',
        action: 'oauth_authorize',
        outcome: 'denied',
        detail: 'Invalid studio admin passcode.',
        ip: req.ip,
      });
      return res.status(401).send(
        renderAuthorizePage({
          baseUrl,
          clientName: client.clientName,
          clientId,
          redirectUri,
          state,
          codeChallenge,
          codeChallengeMethod,
          scopes: scopes.length ? scopes : [...DEFAULT_CONNECTOR_SCOPES],
          resource,
          csrf: issueCsrfToken(),
          error: 'Invalid studio admin passcode.',
        })
      );
    }

    if (codeChallengeMethod !== 'S256' || !codeChallenge) {
      return res.status(400).send('Invalid PKCE code challenge.');
    }

    const rawCode = `cfcode_${crypto.randomBytes(24).toString('base64url')}`;
    const grantedScopes = scopes.length > 0 ? scopes : [...DEFAULT_CONNECTOR_SCOPES];

    mutateStore((s) => {
      s.oauthCodes.push({
        codeHash: hashSecret(rawCode),
        clientId,
        redirectUri,
        scopes: grantedScopes,
        codeChallenge,
        codeChallengeMethod: 'S256',
        resource,
        expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      });
    });

    recordAuditLog({
      actor: 'studio_admin',
      actorType: 'admin',
      action: 'oauth_authorize_approved',
      resource: client.clientName,
      scopes: grantedScopes,
      outcome: 'allowed',
      ip: req.ip,
    });

    redirectUrl.searchParams.set('code', rawCode);
    if (state) redirectUrl.searchParams.set('state', state);
    return res.redirect(302, redirectUrl.toString());
  });

  // Token Exchange Endpoint (supports PKCE authorization_code & refresh_token)
  app.post('/oauth/token', oauthRateLimit, (req: Request, res: Response) => {
    const { grant_type, code, redirect_uri, client_id, code_verifier, refresh_token } = req.body || {};

    if (grant_type === 'authorization_code') {
      if (!code || !redirect_uri || !client_id || !code_verifier) {
        return res.status(400).json({
          error: 'invalid_request',
          error_description: 'code, redirect_uri, client_id, and code_verifier are required.',
        });
      }
      const codeHash = hashSecret(String(code));
      const store = loadStore();
      const stored = store.oauthCodes.find((c) => c.codeHash === codeHash);
      if (!stored || stored.usedAt || new Date(stored.expiresAt).getTime() <= Date.now()) {
        return res.status(400).json({ error: 'invalid_grant', error_description: 'Authorization code is invalid or expired.' });
      }
      if (stored.clientId !== String(client_id) || stored.redirectUri !== String(redirect_uri)) {
        return res.status(400).json({ error: 'invalid_grant', error_description: 'client_id or redirect_uri mismatch.' });
      }
      if (!verifyPkceS256(String(code_verifier), stored.codeChallenge)) {
        return res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE verification failed.' });
      }

      mutateStore((s) => {
        const target = s.oauthCodes.find((c) => c.codeHash === codeHash);
        if (target) target.usedAt = new Date().toISOString();
      });

      const accessTtl = 3600; // 1 hour
      const refreshTtl = 30 * 24 * 3600; // 30 days
      const access = issueStoredToken({
        name: `OAuth ${stored.clientId}`,
        kind: 'oauth_access',
        prefix: 'cfoa',
        scopes: stored.scopes,
        clientId: stored.clientId,
        ttlSeconds: accessTtl,
      });
      const refresh = issueStoredToken({
        name: `OAuth Refresh ${stored.clientId}`,
        kind: 'oauth_refresh',
        prefix: 'cfor',
        scopes: stored.scopes,
        clientId: stored.clientId,
        ttlSeconds: refreshTtl,
      });

      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        access_token: access.rawToken,
        token_type: 'Bearer',
        expires_in: accessTtl,
        refresh_token: refresh.rawToken,
        scope: stored.scopes.join(' '),
      });
    }

    if (grant_type === 'refresh_token') {
      if (!refresh_token) {
        return res.status(400).json({ error: 'invalid_request', error_description: 'refresh_token is required.' });
      }
      const refreshHash = hashSecret(String(refresh_token));
      const store = loadStore();
      const matched = store.tokens.find(
        (t) =>
          t.kind === 'oauth_refresh' &&
          t.hash === refreshHash &&
          !t.revokedAt &&
          (!t.expiresAt || new Date(t.expiresAt).getTime() > Date.now())
      );
      if (!matched) {
        return res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid or expired refresh token.' });
      }
      // Rotate refresh token
      mutateStore((s) => {
        const old = s.tokens.find((t) => t.id === matched.id);
        if (old) old.revokedAt = new Date().toISOString();
      });

      const accessTtl = 3600;
      const access = issueStoredToken({
        name: `OAuth ${matched.clientId || 'client'}`,
        kind: 'oauth_access',
        prefix: 'cfoa',
        scopes: matched.scopes,
        clientId: matched.clientId,
        ttlSeconds: accessTtl,
      });
      const nextRefresh = issueStoredToken({
        name: `OAuth Refresh ${matched.clientId || 'client'}`,
        kind: 'oauth_refresh',
        prefix: 'cfor',
        scopes: matched.scopes,
        clientId: matched.clientId,
        ttlSeconds: 30 * 24 * 3600,
      });

      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        access_token: access.rawToken,
        token_type: 'Bearer',
        expires_in: accessTtl,
        refresh_token: nextRefresh.rawToken,
        scope: matched.scopes.join(' '),
      });
    }

    return res.status(400).json({
      error: 'unsupported_grant_type',
      error_description: 'Only authorization_code and refresh_token are supported.',
    });
  });

  // Token Revocation (RFC 7009)
  app.post('/oauth/revoke', oauthRateLimit, (req: Request, res: Response) => {
    const raw = req.body?.token;
    if (typeof raw === 'string' && raw.trim()) {
      revokeStoredTokenByRaw(raw.trim());
    }
    return res.status(200).json({ revoked: true });
  });
}
