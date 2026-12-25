import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Link2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Square,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { LocationProfile, Project } from '../types';

interface IntegrationsViewProps {
  onSyncFromServer: (data: { projects: Project[]; locations: LocationProfile[] }) => void;
}

interface HealthData {
  status: string;
  version: string;
  endpoints: {
    mcp: string;
    openapi: string;
    oauthProtectedResource: string;
    oauthAuthorizationServer: string;
    restApiBase: string;
  };
  capabilities: Record<string, { available: boolean; model?: string; tool?: string; note: string }>;
  toolCount: number;
  summary: {
    projectCount: number;
    activeProjectCount: number;
    locationCount: number;
    activeTokenCount: number;
    jobCount: number;
    auditLogCount: number;
  };
}

interface TokenItem {
  id: string;
  name: string;
  kind: string;
  prefix: string;
  scopes: string[];
  createdAt: string;
  expiresAt?: string;
  lastUsedAt?: string;
  revokedAt?: string;
  active: boolean;
}

interface ToolCatalogItem {
  name: string;
  category: string;
  scope: string;
  readOnly: boolean;
  expensive: boolean;
  serviceStatus: 'live' | 'live_text_only' | 'unavailable_media';
  description: string;
}

interface PermissionsState {
  allowReadOnlyWithoutApproval: boolean;
  requireApprovalForExpensive: boolean;
  maxDailyGenerations: number;
  allowedExpensiveOperations: Record<string, boolean>;
  paidMediaNotice: string;
}

interface JobItem {
  id: string;
  type: string;
  projectId?: string;
  status: string;
  progress: { completedSteps: number; totalSteps: number; label: string };
  createdAt: string;
  retryable: boolean;
}

interface AuditLogItem {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  outcome: string;
  detail?: string;
}

const ALL_USER_SCOPES = [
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

export const IntegrationsView: React.FC<IntegrationsViewProps> = ({ onSyncFromServer }) => {
  // Admin session token stays strictly in React memory (never localStorage/sessionStorage).
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<{
    adminConfigured: boolean;
    claimAllowed: boolean;
    envPasscodeSet: boolean;
  } | null>(null);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [health, setHealth] = useState<HealthData | null>(null);
  const [tools, setTools] = useState<ToolCatalogItem[]>([]);
  const [tokens, setTokens] = useState<TokenItem[]>([]);
  const [oauthClients, setOauthClients] = useState<
    Array<{ clientId: string; clientName: string; redirectUris: string[]; createdAt: string }>
  >([]);
  const [permissions, setPermissions] = useState<PermissionsState | null>(null);
  const [usedToday, setUsedToday] = useState(0);
  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  const [newTokenName, setNewTokenName] = useState('ChatGPT / Claude Connector');
  const [newTokenDays, setNewTokenDays] = useState(90);
  const [selectedScopes, setSelectedScopes] = useState<string[]>([...ALL_USER_SCOPES]);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);

  const [activeSubTab, setActiveSubTab] = useState<
    'overview' | 'tokens' | 'permissions' | 'tools' | 'activity' | 'guides'
  >('overview');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const copyText = (key: string, value: string) => {
    navigator.clipboard.writeText(value).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const fetchPublicStatus = useCallback(async () => {
    try {
      const [hRes, aRes, tRes] = await Promise.all([
        fetch('/api/health'),
        fetch('/api/auth/status'),
        fetch('/api/mcp/tools'),
      ]);
      if (hRes.ok) setHealth(await hRes.json());
      if (aRes.ok) setAuthStatus(await aRes.json());
      if (tRes.ok) {
        const td = await tRes.json();
        setTools(td.tools || []);
      }
    } catch {
      setStatusMessage('Unable to reach backend health endpoint.');
    }
  }, []);

  const fetchAdminData = useCallback(async (token: string) => {
    const headers = { Authorization: `Bearer ${token}` };
    const [tokRes, permRes, jobRes, audRes, usageRes] = await Promise.all([
      fetch('/api/auth/tokens', { headers }),
      fetch('/api/settings/permissions', { headers }),
      fetch('/api/admin/jobs', { headers }),
      fetch('/api/audit-logs', { headers }),
      fetch('/api/usage', { headers }),
    ]);

    if (tokRes.status === 401) {
      setSessionToken(null);
      setAuthError('Session expired. Please sign in again.');
      return;
    }
    if (tokRes.ok) {
      const d = await tokRes.json();
      setTokens(d.tokens || []);
      setOauthClients(d.oauthClients || []);
    }
    if (permRes.ok) {
      const d = await permRes.json();
      setPermissions(d.permissions || null);
      setUsedToday(d.generationsUsedToday || 0);
    }
    if (jobRes.ok) {
      const d = await jobRes.json();
      setJobs(d.jobs || []);
    }
    if (audRes.ok) {
      const d = await audRes.json();
      setAuditLogs(d.logs || []);
    }
    if (usageRes.ok) {
      const d = await usageRes.json();
      setUsedToday(d.generationsUsedToday ?? 0);
    }
  }, []);

  useEffect(() => {
    fetchPublicStatus();
  }, [fetchPublicStatus]);

  useEffect(() => {
    if (sessionToken) {
      fetchAdminData(sessionToken);
    }
  }, [sessionToken, fetchAdminData]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setAuthBusy(true);
    try {
      const endpoint = authStatus?.claimAllowed ? '/api/auth/claim-admin' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data?.error?.message || 'Authentication failed.');
        return;
      }
      setPasscodeInput('');
      setSessionToken(data.sessionToken);
      await fetchPublicStatus();
      setStatusMessage(
        authStatus?.claimAllowed
          ? 'Studio passcode created and Integrations unlocked.'
          : 'Integrations unlocked.'
      );
    } catch {
      setAuthError('Network error contacting studio server.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    if (sessionToken) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${sessionToken}` },
      }).catch(() => {});
    }
    setSessionToken(null);
    setRevealedToken(null);
    setTokens([]);
    setAuditLogs([]);
    setJobs([]);
  };

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sessionToken) return;
    setStatusMessage(null);
    const res = await fetch('/api/auth/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        name: newTokenName,
        scopes: selectedScopes,
        expiresInDays: newTokenDays,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setStatusMessage(data?.error?.message || 'Failed to create token.');
      return;
    }
    setRevealedToken(data.rawToken);
    setStatusMessage('New scoped MCP token created. Copy it now — it will not be shown again.');
    await fetchAdminData(sessionToken);
    await fetchPublicStatus();
  };

  const handleRevokeToken = async (tokenId: string) => {
    if (!sessionToken) return;
    const res = await fetch(`/api/auth/tokens/${tokenId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    if (res.ok) {
      setStatusMessage('Token revoked immediately.');
      await fetchAdminData(sessionToken);
      await fetchPublicStatus();
    }
  };

  const handleSavePermissions = async () => {
    if (!sessionToken || !permissions) return;
    const res = await fetch('/api/settings/permissions', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        allowReadOnlyWithoutApproval: permissions.allowReadOnlyWithoutApproval,
        requireApprovalForExpensive: permissions.requireApprovalForExpensive,
        maxDailyGenerations: permissions.maxDailyGenerations,
        allowedExpensiveOperations: permissions.allowedExpensiveOperations,
      }),
    });
    if (res.ok) {
      setStatusMessage('Generation permissions saved.');
      await fetchAdminData(sessionToken);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    if (!sessionToken) return;
    const res = await fetch(`/api/admin/jobs/${jobId}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    if (res.ok) {
      setStatusMessage(`Cancel requested for ${jobId}.`);
      await fetchAdminData(sessionToken);
    }
  };

  const handleSyncProjects = async () => {
    if (!sessionToken) return;
    setSyncing(true);
    try {
      const headers = { Authorization: `Bearer ${sessionToken}` };
      const [pRes, lRes] = await Promise.all([
        fetch('/api/v1/projects?includeArchived=true', { headers }),
        fetch('/api/v1/locations', { headers }),
      ]);
      if (!pRes.ok || !lRes.ok) {
        setStatusMessage('Could not sync studio data from server.');
        return;
      }
      const pList = (await pRes.json()).projects || [];
      const fullProjects = await Promise.all(
        pList.map(async (item: { id: string }) => {
          const r = await fetch(`/api/v1/projects/${item.id}`, { headers });
          return r.ok ? r.json() : null;
        })
      );
      const locs = (await lRes.json()).locations || [];
      onSyncFromServer({
        projects: fullProjects.filter(Boolean),
        locations: locs,
      });
      setStatusMessage(
        `Synced ${fullProjects.filter(Boolean).length} project(s) and ${locs.length} location(s) from the backend store.`
      );
    } finally {
      setSyncing(false);
    }
  };

  const mcpUrl = health?.endpoints?.mcp || `${window.location.origin}/mcp`;

  return (
    <div className="max-w-6xl mx-auto space-y-6 animate-in fade-in duration-300 pb-14">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-semibold uppercase tracking-widest text-amber-400 flex items-center gap-1.5">
            <Link2 size={14} /> Remote Model Context Protocol
          </div>
          <h1 className="text-3xl font-extrabold text-white tracking-tight">
            ChatGPT & Claude Integrations
          </h1>
          <p className="text-neutral-400 text-sm max-w-2xl">
            Connect AI assistants directly to your private CINEFORGE AI backend using OAuth 2.0 or revocable scoped tokens.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              fetchPublicStatus();
              if (sessionToken) fetchAdminData(sessionToken);
            }}
            className="px-3.5 py-2 rounded-xl bg-neutral-900 border border-neutral-800 hover:border-neutral-700 text-xs font-semibold text-neutral-200 flex items-center gap-2 transition-colors"
          >
            <RefreshCw size={14} /> Check Health
          </button>
          {sessionToken && (
            <>
              <button
                onClick={handleSyncProjects}
                disabled={syncing}
                className="px-3.5 py-2 rounded-xl bg-amber-500/15 border border-amber-500/30 hover:bg-amber-500/25 text-xs font-semibold text-amber-300 flex items-center gap-2 transition-colors disabled:opacity-50"
              >
                <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} /> Sync Server Data
              </button>
              <button
                onClick={handleLogout}
                className="px-3.5 py-2 rounded-xl bg-neutral-900 border border-neutral-800 hover:border-rose-500/40 text-xs font-semibold text-neutral-300 hover:text-rose-300 flex items-center gap-1.5 transition-colors"
              >
                <LogOut size={14} /> Lock
              </button>
            </>
          )}
        </div>
      </div>

      {statusMessage && (
        <div className="p-3.5 rounded-2xl bg-neutral-900 border border-amber-500/30 text-amber-200 text-xs flex items-center justify-between gap-3">
          <span>{statusMessage}</span>
          <button onClick={() => setStatusMessage(null)} className="text-neutral-400 hover:text-white text-xs">
            Dismiss
          </button>
        </div>
      )}

      {/* Primary MCP Endpoint Card */}
      <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-neutral-300">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                health?.status === 'ok' ? 'bg-emerald-400' : 'bg-rose-400'
              }`}
            />
            Remote MCP Endpoint (Streamable HTTP)
          </div>
          <div className="flex items-center gap-2 bg-neutral-950 border border-neutral-800 rounded-xl p-3">
            <code className="text-xs text-amber-300 font-mono truncate flex-1">{mcpUrl}</code>
            <button
              onClick={() => copyText('mcp', mcpUrl)}
              className="px-2.5 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0"
            >
              {copiedKey === 'mcp' ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
              {copiedKey === 'mcp' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="flex flex-wrap gap-3 text-xs text-neutral-400">
            <a
              href="/api/health"
              target="_blank"
              rel="noreferrer"
              className="hover:text-white underline underline-offset-4"
            >
              Health Check (/api/health)
            </a>
            <a
              href="/api/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="hover:text-white underline underline-offset-4"
            >
              OpenAPI Spec (/api/openapi.json)
            </a>
            <a
              href="/.well-known/oauth-protected-resource"
              target="_blank"
              rel="noreferrer"
              className="hover:text-white underline underline-offset-4"
            >
              OAuth Metadata
            </a>
          </div>
        </div>

        <div className="bg-neutral-950 border border-neutral-800 rounded-2xl p-4 grid grid-cols-2 gap-3 text-xs">
          <div>
            <div className="text-neutral-400">MCP Tools</div>
            <div className="text-xl font-bold text-white mt-0.5">{health?.toolCount ?? tools.length}</div>
          </div>
          <div>
            <div className="text-neutral-400">Server Projects</div>
            <div className="text-xl font-bold text-white mt-0.5">{health?.summary?.activeProjectCount ?? '—'}</div>
          </div>
          <div>
            <div className="text-neutral-400">Active Tokens</div>
            <div className="text-xl font-bold text-emerald-400 mt-0.5">{health?.summary?.activeTokenCount ?? '—'}</div>
          </div>
          <div>
            <div className="text-neutral-400">Locations</div>
            <div className="text-xl font-bold text-white mt-0.5">{health?.summary?.locationCount ?? '—'}</div>
          </div>
        </div>
      </div>

      {/* Section Navigation */}
      <div className="flex flex-wrap gap-2 border-b border-neutral-800 pb-3">
        {[
          { id: 'overview', label: 'Capabilities', icon: <Activity size={14} /> },
          { id: 'tokens', label: 'Tokens & OAuth', icon: <KeyRound size={14} /> },
          { id: 'permissions', label: 'Permissions & Limits', icon: <Shield size={14} /> },
          { id: 'tools', label: `Tool Catalog (${tools.length})`, icon: <Wrench size={14} /> },
          { id: 'activity', label: 'Jobs & Audit Log', icon: <ShieldCheck size={14} /> },
          { id: 'guides', label: 'ChatGPT & Claude Setup', icon: <Link2 size={14} /> },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveSubTab(tab.id as any)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-colors ${
              activeSubTab === tab.id
                ? 'bg-amber-500 text-neutral-950'
                : 'bg-neutral-900 text-neutral-300 hover:bg-neutral-800 border border-neutral-800'
            }`}
          >
            {tab.icon} {tab.label}
          </button>
        ))}
      </div>

      {/* Public Tabs: Capabilities, Tools, Guides */}
      {activeSubTab === 'overview' && health && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Object.entries(health.capabilities).map(([key, cap]) => (
            <div key={key} className="bg-neutral-900 border border-neutral-800 rounded-2xl p-5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-white capitalize">
                  {key.replace(/([A-Z])/g, ' $1').trim()}
                </span>
                {cap.available ? (
                  <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 size={14} /> Active
                  </span>
                ) : (
                  <span className="text-xs font-semibold text-amber-400 flex items-center gap-1">
                    <AlertTriangle size={14} /> Unavailable
                  </span>
                )}
              </div>
              <p className="text-xs text-neutral-300 leading-relaxed">{cap.note}</p>
            </div>
          ))}
        </div>
      )}

      {activeSubTab === 'tools' && (
        <div className="bg-neutral-900 border border-neutral-800 rounded-3xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-neutral-950 text-neutral-400 border-b border-neutral-800">
                <tr>
                  <th className="px-4 py-3 font-semibold">Tool Name</th>
                  <th className="px-4 py-3 font-semibold">Category</th>
                  <th className="px-4 py-3 font-semibold">Scope</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800/70">
                {tools.map((t) => (
                  <tr key={t.name} className="hover:bg-neutral-800/30">
                    <td className="px-4 py-3 font-mono text-amber-300 whitespace-nowrap">{t.name}</td>
                    <td className="px-4 py-3 text-neutral-300 whitespace-nowrap">{t.category}</td>
                    <td className="px-4 py-3 font-mono text-neutral-400 whitespace-nowrap">{t.scope}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {t.serviceStatus === 'live' && (
                        <span className="text-emerald-400 font-semibold">Live</span>
                      )}
                      {t.serviceStatus === 'live_text_only' && (
                        <span className="text-sky-400 font-semibold">Plan / Prompt Only</span>
                      )}
                      {t.serviceStatus === 'unavailable_media' && (
                        <span className="text-amber-400 font-semibold">Renderer Not Configured</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-neutral-300 min-w-[260px]">{t.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeSubTab === 'guides' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-4">
            <h3 className="text-lg font-bold text-white">Connect ChatGPT</h3>
            <ol className="list-decimal list-inside space-y-2.5 text-xs text-neutral-300 leading-relaxed">
              <li>Make sure your CINEFORGE AI app is published on a public HTTPS URL and your Studio Admin Passcode is set in the Tokens tab.</li>
              <li>In ChatGPT, go to <strong>Settings → Connectors / Apps → Create custom MCP connector</strong>.</li>
              <li>Paste this exact MCP Server URL: <code className="text-amber-300 font-mono break-all">{mcpUrl}</code></li>
              <li>Select <strong>OAuth</strong> authentication (recommended). ChatGPT automatically discovers the OAuth metadata and opens CINEFORGE AI’s consent screen.</li>
              <li>Approve the requested scopes with your Studio Admin Passcode (or paste a scoped <code className="font-mono">cf_...</code> Bearer token).</li>
            </ol>
            <p className="text-xs text-neutral-400">
              Your backend MCP tools work natively with ChatGPT connectors and can later be extended with an OpenAI Apps SDK UI layer without rewriting any tool.
            </p>
          </div>

          <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-4">
            <h3 className="text-lg font-bold text-white">Connect Claude</h3>
            <ol className="list-decimal list-inside space-y-2.5 text-xs text-neutral-300 leading-relaxed">
              <li>Confirm your CINEFORGE AI app is accessible over HTTPS and your Studio Admin Passcode is configured.</li>
              <li>In Claude, open <strong>Settings → Connectors → Add custom connector</strong>.</li>
              <li>Name it <strong>CINEFORGE AI</strong> and set the Remote MCP Server URL to: <code className="text-amber-300 font-mono break-all">{mcpUrl}</code></li>
              <li>Complete the OAuth 2.0 consent prompt using your Studio Admin Passcode to grant only the scopes you want Claude to use.</li>
              <li>In a conversation, ask Claude to call <code className="font-mono">cineforge_get_capabilities</code> and <code className="font-mono">cineforge_list_projects</code> to confirm live access.</li>
            </ol>
            <p className="text-xs text-neutral-400">
              Note: Connecting to your ChatGPT or Claude account is done manually in those apps — nothing is installed automatically.
            </p>
          </div>
        </div>
      )}

      {/* Protected Admin Tabs: Require Passcode Unlock (in-memory only) */}
      {(activeSubTab === 'tokens' || activeSubTab === 'permissions' || activeSubTab === 'activity') &&
        !sessionToken && (
          <div className="max-w-md mx-auto bg-neutral-900 border border-neutral-800 rounded-3xl p-7 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
                <Lock size={18} />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">
                  {authStatus?.claimAllowed ? 'Create Studio Admin Passcode' : 'Unlock Integrations Security'}
                </h3>
                <p className="text-xs text-neutral-400">
                  {authStatus?.claimAllowed
                    ? 'Set your private passcode (min 8 chars) once to protect tokens and OAuth consent.'
                    : 'Enter your studio passcode to manage tokens, permissions, and audit logs.'}
                </p>
              </div>
            </div>

            {authError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                <XCircle size={14} /> {authError}
              </div>
            )}

            <form onSubmit={handleAuthSubmit} className="space-y-3">
              <input
                type="password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder={authStatus?.claimAllowed ? 'Choose a strong passcode (8+ chars)' : 'Studio passcode'}
                required
                minLength={authStatus?.claimAllowed ? 8 : 1}
                className="w-full px-3.5 py-2.5 rounded-xl bg-neutral-950 border border-neutral-700 text-white text-sm focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                disabled={authBusy}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 font-bold text-sm transition-colors disabled:opacity-50"
              >
                {authBusy
                  ? 'Verifying…'
                  : authStatus?.claimAllowed
                  ? 'Set Passcode & Unlock'
                  : 'Unlock'}
              </button>
            </form>
            <p className="text-[11px] text-neutral-400">
              Your unlocked session stays only in browser memory and clears when you refresh or lock. Passcodes are stored server-side as salted hashes.
            </p>
          </div>
        )}

      {activeSubTab === 'tokens' && sessionToken && (
        <div className="space-y-6">
          {revealedToken && (
            <div className="bg-emerald-950/50 border border-emerald-500/40 rounded-2xl p-5 space-y-2">
              <div className="text-xs font-bold text-emerald-300">
                Copy your new Bearer token now — it will never be shown again:
              </div>
              <div className="flex items-center gap-2 bg-neutral-950 border border-emerald-500/30 rounded-xl p-3">
                <code className="text-xs font-mono text-emerald-300 break-all flex-1">{revealedToken}</code>
                <button
                  onClick={() => copyText('newtok', revealedToken)}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 text-neutral-950 text-xs font-bold flex items-center gap-1 shrink-0"
                >
                  {copiedKey === 'newtok' ? <Check size={13} /> : <Copy size={13} />}
                  {copiedKey === 'newtok' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          )}

          <form
            onSubmit={handleCreateToken}
            className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-4"
          >
            <h3 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
              <Plus size={15} className="text-amber-400" /> Issue Scoped Bearer Token
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2">
                <label className="block text-xs text-neutral-400 mb-1">Token label</label>
                <input
                  value={newTokenName}
                  onChange={(e) => setNewTokenName(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-xl bg-neutral-950 border border-neutral-800 text-white text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-neutral-400 mb-1">Expires in (days)</label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={newTokenDays}
                  onChange={(e) => setNewTokenDays(Number(e.target.value) || 90)}
                  className="w-full px-3 py-2 rounded-xl bg-neutral-950 border border-neutral-800 text-white text-sm"
                />
              </div>
            </div>
            <div>
              <div className="text-xs text-neutral-400 mb-2">Allowed scopes</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                {ALL_USER_SCOPES.map((sc) => {
                  const checked = selectedScopes.includes(sc);
                  return (
                    <label
                      key={sc}
                      className="flex items-center gap-2 text-xs text-neutral-200 bg-neutral-950 border border-neutral-800 rounded-lg px-2.5 py-1.5 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedScopes((prev) =>
                            checked ? prev.filter((x) => x !== sc) : [...prev, sc]
                          )
                        }
                      />
                      <span className="font-mono text-[11px]">{sc}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <button
              type="submit"
              className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 font-bold text-xs"
            >
              Generate Token
            </button>
          </form>

          <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-4">
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">Issued Tokens</h3>
            {tokens.length === 0 ? (
              <p className="text-xs text-neutral-400">No MCP tokens or OAuth tokens issued yet.</p>
            ) : (
              <div className="space-y-2.5">
                {tokens.map((t) => (
                  <div
                    key={t.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-neutral-950 border border-neutral-800 rounded-xl p-3.5"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-white">{t.name}</span>
                        <span className="text-[11px] font-mono text-neutral-400">{t.prefix}</span>
                        <span className={`text-[11px] font-semibold ${t.active ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {t.active ? 'Active' : 'Revoked/Expired'}
                        </span>
                      </div>
                      <div className="text-[11px] text-neutral-400">
                        {t.kind} · {t.scopes.length} scope(s) · Created {new Date(t.createdAt).toLocaleString()}
                      </div>
                    </div>
                    {t.active && (
                      <button
                        onClick={() => handleRevokeToken(t.id)}
                        className="px-3 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-300 hover:bg-rose-500/25 text-xs font-semibold flex items-center gap-1 self-start sm:self-center"
                      >
                        <Trash2 size={13} /> Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {oauthClients.length > 0 && (
            <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-3">
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">Registered OAuth Clients</h3>
              {oauthClients.map((c) => (
                <div key={c.clientId} className="bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-xs space-y-1">
                  <div className="font-semibold text-white">{c.clientName}</div>
                  <div className="font-mono text-neutral-400">{c.clientId}</div>
                  <div className="text-neutral-400 truncate">Redirects: {c.redirectUris.join(', ')}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeSubTab === 'permissions' && sessionToken && permissions && (
        <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-white">Generation Permissions & Daily Limit</h3>
              <p className="text-xs text-neutral-400">
                Used today: <strong className="text-white">{usedToday}</strong> / {permissions.maxDailyGenerations} completed AI generations
              </p>
            </div>
            <button
              onClick={handleSavePermissions}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 font-bold text-xs"
            >
              Save Permissions
            </button>
          </div>

          <div className="space-y-3 text-xs">
            <label className="flex items-center justify-between bg-neutral-950 border border-neutral-800 rounded-xl p-3.5 cursor-pointer">
              <span className="text-neutral-200 font-medium">Allow read-only MCP calls without approval</span>
              <input
                type="checkbox"
                checked={permissions.allowReadOnlyWithoutApproval}
                onChange={(e) =>
                  setPermissions({ ...permissions, allowReadOnlyWithoutApproval: e.target.checked })
                }
              />
            </label>
            <label className="flex items-center justify-between bg-neutral-950 border border-neutral-800 rounded-xl p-3.5 cursor-pointer">
              <span className="text-neutral-200 font-medium">
                Require explicit creator approval (<code>approvedByUser: true</code>) for AI generation calls
              </span>
              <input
                type="checkbox"
                checked={permissions.requireApprovalForExpensive}
                onChange={(e) =>
                  setPermissions({ ...permissions, requireApprovalForExpensive: e.target.checked })
                }
              />
            </label>
            <div className="flex items-center justify-between bg-neutral-950 border border-neutral-800 rounded-xl p-3.5">
              <span className="text-neutral-200 font-medium">Max daily completed generations</span>
              <input
                type="number"
                min={1}
                max={1000}
                value={permissions.maxDailyGenerations}
                onChange={(e) =>
                  setPermissions({
                    ...permissions,
                    maxDailyGenerations: Math.max(1, Number(e.target.value) || 50),
                  })
                }
                className="w-24 px-2.5 py-1 rounded-lg bg-neutral-900 border border-neutral-700 text-white text-right"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-neutral-300 uppercase tracking-wider">
              Allowed Operations via External Connectors
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {Object.entries(permissions.allowedExpensiveOperations).map(([op, allowed]) => (
                <label
                  key={op}
                  className="flex items-center justify-between bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-xs cursor-pointer"
                >
                  <span className="font-mono text-neutral-200">{op}</span>
                  <input
                    type="checkbox"
                    checked={allowed}
                    onChange={(e) =>
                      setPermissions({
                        ...permissions,
                        allowedExpensiveOperations: {
                          ...permissions.allowedExpensiveOperations,
                          [op]: e.target.checked,
                        },
                      })
                    }
                  />
                </label>
              ))}
            </div>
          </div>
          <p className="text-xs text-neutral-400">{permissions.paidMediaNotice}</p>
        </div>
      )}

      {activeSubTab === 'activity' && sessionToken && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-3">
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">Recent Production Jobs</h3>
            {jobs.length === 0 ? (
              <p className="text-xs text-neutral-400">No production jobs recorded yet.</p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {jobs.map((j) => (
                  <div key={j.id} className="bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-white font-semibold">{j.type}</span>
                      <span className="capitalize text-amber-300 font-semibold">{j.status}</span>
                    </div>
                    <div className="text-neutral-400">
                      {j.progress.completedSteps}/{j.progress.totalSteps} — {j.progress.label}
                    </div>
                    {(j.status === 'queued' || j.status === 'running') && (
                      <button
                        onClick={() => handleCancelJob(j.id)}
                        className="mt-1 px-2.5 py-1 rounded-lg bg-rose-500/20 text-rose-300 text-[11px] font-semibold inline-flex items-center gap-1"
                      >
                        <Square size={11} /> Cancel Job
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-3">
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">Security Audit Log</h3>
            {auditLogs.length === 0 ? (
              <p className="text-xs text-neutral-400">No audit entries yet.</p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {auditLogs.map((l) => (
                  <div key={l.id} className="bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-xs space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">{l.action}</span>
                      <span
                        className={`text-[11px] font-semibold ${
                          l.outcome === 'denied' || l.outcome === 'error'
                            ? 'text-rose-400'
                            : l.outcome === 'unavailable'
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                        }`}
                      >
                        {l.outcome}
                      </span>
                    </div>
                    <div className="text-neutral-400">
                      {l.actor} · {new Date(l.timestamp).toLocaleString()}
                    </div>
                    {l.detail && <div className="text-neutral-300">{l.detail}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
