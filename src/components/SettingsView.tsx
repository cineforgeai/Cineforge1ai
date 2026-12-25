import React, { useEffect, useRef, useState } from 'react';
import {
  Database,
  Key,
  Download,
  RefreshCw,
  Link2,
  ShieldCheck,
  Ban,
  CheckCircle2,
  Cpu,
  ShieldAlert,
  Archive,
  Upload,
  HardDrive,
  Search,
  AlertTriangle,
  Trash2,
} from 'lucide-react';
import type { LocationProfile, Project } from '../types';
import {
  downloadAllServerAssetsZip,
  downloadProjectJsonWithManifest,
  downloadProjectZip,
  restoreProjectZipFile,
} from '../utils/backupHelpers';
import {
  getBrowserStorageQuota,
  saveSnapshotToIndexedDb,
  type BrowserStorageQuota,
} from '../utils/idbStore';
import { StorageDrivePanel } from './StorageDrivePanel';
import { GitHubRepoPanel } from './GitHubRepoPanel';
import type { GitHubStatusPayload } from '../utils/githubClient';

interface SettingsViewProps {
  currentProject?: Project;
  projects?: Project[];
  locations?: LocationProfile[];
  onRestoreProject?: (proj: Project, locations: LocationProfile[]) => void;
  onOpenIntegrations?: () => void;
  onOpenGitHubWizard?: () => void;
  githubStatus?: GitHubStatusPayload | null;
  onGitHubStatusChanged?: (status: GitHubStatusPayload) => void;
  driveConnected?: boolean;
}

interface PolicyModelEntry {
  provider: string;
  model: string;
  capability: string;
  costTier: string;
  expectedCostUsd: number;
  freeTierVerified: boolean;
  notes: string;
  allowedNow: boolean;
  expectedCostLabel: string;
}

interface CostPolicyResponse {
  zeroBudgetMode: boolean;
  maxPermittedChargeUsd: number;
  policyStatement: string;
  searchGroundingBlocked?: boolean;
  geminiBillingVerifiableFromApp?: boolean;
  billingWarnings?: {
    cloudStorage: string;
    deploymentNote: string;
  };
  usageStats: {
    freeOperationsToday: number;
    blockedPaidAttemptsToday: number;
    totalRecordedOperations: number;
    totalBlockedAttempts: number;
    quotaErrorsObserved: number;
  };
  models: PolicyModelEntry[];
}

interface InfraStatusResponse {
  checkedAt: string;
  storage: {
    runtimeEnvironment: 'google_cloud_run' | 'local_node';
    kService: string | null;
    kRevision: string | null;
    containerStorageEphemeral: boolean;
    localAssetsDir: string;
    localAssetsCount: number;
    localAssetsTotalBytes: number;
    permanentStorageConfigured: boolean;
    warning: string;
  };
  gemini: {
    configured: boolean;
    modelId: string;
    verifiedModelRegistryName: string;
    alternateAlias: string;
    inputTokenLimit: number;
    outputTokenLimit: number;
    googleCloudProjectExposed: boolean;
    billingStatusVerifiableFromApp: boolean;
    freeTierNote: string;
    searchGroundingStatus: string;
    searchGroundingPricingNote: string;
    rateLimitNote: string;
  };
}

interface ImageProviderEntry {
  id: string;
  name: string;
  model: string;
  availabilityStatus: string;
  costClassification: string;
  authStatus: string;
  referenceConditioning: boolean;
  notes?: string;
}

interface GroundingStatusResponse {
  checkedAt: string;
  enabled: boolean;
  allowed: boolean;
  status: 'enabled' | 'disabled_fail_closed' | 'limit_reached';
  model: string;
  verifiedModelRegistryName: string;
  modelCompatible: boolean;
  freeTierEligibilityVerified: boolean;
  billingAccountVerifiableFromContainer: boolean;
  providerHardStopGuaranteed: boolean;
  maxPermittedChargeUsd: number;
  limits: {
    dailyBudgetQueries: number;
    monthlyBudgetQueries: number;
    publishedFreeAllowanceMonthly: number;
    safetyMarginMonthlyQueries: number;
    maxTargetQueriesPerRequest: number;
    providerEnforcedPerRequestCap: boolean;
    overageRatePer1000Usd: number;
  };
  usage: {
    dailyPeriod: string;
    dailyQueriesUsed: number;
    dailyRequestsUsed: number;
    dailyRemainingQueries: number;
    monthlyPeriod: string;
    monthlyQueriesUsed: number;
    monthlyRequestsUsed: number;
    monthlyRemainingQueries: number;
    safetyMarginRemainingToPublished: number;
    blockedAttemptsTotal: number;
    cacheHitsTotal: number;
    cachedResearchCount: number;
    lastSuccessfulAt: string | null;
    lastSuccessfulMode: string | null;
    lastSuccessfulQuestion: string | null;
    lastVerifiedAt: string | null;
    lastVerificationStatus: string | null;
    lastVerificationReason: string | null;
  };
  checks: Array<{
    id: string;
    label: string;
    status: 'pass' | 'fail' | 'unverified';
    detail: string;
  }>;
  blockingReasons: string[];
  policyNotice: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  currentProject,
  projects = [],
  locations = [],
  onRestoreProject,
  onOpenIntegrations,
  onOpenGitHubWizard,
  githubStatus,
  onGitHubStatusChanged,
  driveConnected = false,
}) => {
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [policy, setPolicy] = useState<CostPolicyResponse | null>(null);
  const [infra, setInfra] = useState<InfraStatusResponse | null>(null);
  const [grounding, setGrounding] = useState<GroundingStatusResponse | null>(null);
  const [groundingTestOutput, setGroundingTestOutput] = useState<{
    status: 'blocked' | 'completed' | 'error';
    message: string;
  } | null>(null);
  const [testingGrounding, setTestingGrounding] = useState(false);
  const [providers, setProviders] = useState<ImageProviderEntry[]>([]);
  const [quota, setQuota] = useState<BrowserStorageQuota | null>(null);
  const [guardCheckResult, setGuardCheckResult] = useState<string>('');
  const [searchGuardResult, setSearchGuardResult] = useState<string>('');
  const [checkingGuard, setCheckingGuard] = useState(false);
  const [busyBackup, setBusyBackup] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement>(null);

  const refreshGroundingStatus = () => {
    fetch('/api/grounding/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => data && setGrounding(data))
      .catch(() => {});
  };

  useEffect(() => {
    fetch('/api/cost-policy')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => data && setPolicy(data))
      .catch(() => {});

    fetch('/api/infrastructure-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => data && setInfra(data))
      .catch(() => {});

    refreshGroundingStatus();

    fetch('/api/image-providers')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => Array.isArray(data?.providers) && setProviders(data.providers))
      .catch(() => {});

    void getBrowserStorageQuota().then(setQuota);
  }, []);

  const handleTestGrounding = async () => {
    setTestingGrounding(true);
    setGroundingTestOutput(null);
    try {
      const res = await fetch('/api/grounding/test', { method: 'POST' });
      const data = await res.json();
      if (data.guard) setGrounding(data.guard);
      if (res.status === 403 || data.status === 'blocked_fail_closed') {
        setGroundingTestOutput({
          status: 'blocked',
          message: `Blocked safely before any Google Search call (HTTP ${res.status}): ${data.message}`,
        });
      } else if (res.ok && data.executed) {
        setGroundingTestOutput({
          status: 'completed',
          message: `Controlled test completed: ${data.result?.sources?.length ?? 0} citation(s), ${data.result?.actualQueriesExecuted ?? 0} search quer(ies).`,
        });
      } else {
        setGroundingTestOutput({
          status: 'error',
          message: data.message || `Grounding test failed (HTTP ${res.status}).`,
        });
      }
    } catch (err: any) {
      setGroundingTestOutput({
        status: 'error',
        message: err?.message || 'Unable to reach /api/grounding/test.',
      });
    } finally {
      setTestingGrounding(false);
    }
  };

  const handleClearGroundingCache = async () => {
    try {
      const res = await fetch('/api/grounding/cache', { method: 'DELETE' });
      const data = await res.json();
      setNotice(`Cleared ${data.cleared ?? 0} cached grounded research item(s).`);
      refreshGroundingStatus();
    } catch {
      setErrorMsg('Failed to clear grounding research cache.');
    }
  };

  const handleTestGuard = async (model: string, target: 'paid' | 'search') => {
    setCheckingGuard(true);
    try {
      const res = await fetch('/api/cost-policy/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'google_gemini', model }),
      });
      const data = await res.json();
      const msg = !res.ok
        ? `Check error: ${data?.error?.message || `HTTP ${res.status}`}`
        : data.allowed
        ? `Allowed (${data.model})`
        : `BLOCKED as expected — ${data.model}: ${data.reason}`;
      if (target === 'paid') setGuardCheckResult(msg);
      else setSearchGuardResult(msg);
    } catch (err: any) {
      const msg = err?.message || 'Unable to reach cost-policy endpoint.';
      if (target === 'paid') setGuardCheckResult(msg);
      else setSearchGuardResult(msg);
    } finally {
      setCheckingGuard(false);
    }
  };

  const handleExportManifestJson = () => {
    if (currentProject) {
      const { count } = downloadProjectJsonWithManifest(currentProject, locations);
      setNotice(`Exported "${currentProject.title}" JSON with ${count} asset manifest entries.`);
      return;
    }
    const payload = {
      exportedAt: new Date().toISOString(),
      projects: JSON.parse(localStorage.getItem('cineforge_projects') || '[]'),
      locations: JSON.parse(localStorage.getItem('cineforge_locations') || '[]'),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cineforge-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice('Studio backup downloaded as JSON.');
  };

  const handleExportProjectZip = async () => {
    if (!currentProject) return;
    setBusyBackup(true);
    setErrorMsg(null);
    try {
      const res = await downloadProjectZip(currentProject, locations);
      setNotice(
        `Exported ZIP archive "${res.filename}" (${res.embeddedAssetsCount} archived image(s) + canonical identity locks).`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'ZIP export failed.');
    } finally {
      setBusyBackup(false);
    }
  };

  const handleDownloadAllAssets = async () => {
    setBusyBackup(true);
    setErrorMsg(null);
    try {
      const res = await downloadAllServerAssetsZip();
      setNotice(`Downloaded all temporary server assets as "${res.filename}".`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Asset archive download failed.');
    } finally {
      setBusyBackup(false);
    }
  };

  const handleRestoreZip = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusyBackup(true);
    setErrorMsg(null);
    try {
      const res = await restoreProjectZipFile(file, false);
      onRestoreProject?.(res.project, res.locations);
      setNotice(
        `Restored "${res.project.title}" into a fresh project instance (${res.restoredAssetsCount} image asset(s)).${
          res.warnings.length ? ` Warnings: ${res.warnings.join(' | ')}` : ''
        }`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'ZIP restore failed.');
    } finally {
      setBusyBackup(false);
    }
  };

  const handleSaveIndexedDb = async () => {
    const res = await saveSnapshotToIndexedDb(projects, locations);
    if (res.saved) {
      setNotice(`Saved client-side snapshot to IndexedDB at ${new Date(res.savedAt!).toLocaleTimeString()}.`);
    } else {
      setErrorMsg(res.error || 'IndexedDB snapshot failed.');
    }
    setQuota(await getBrowserStorageQuota());
  };

  const handleReset = () => {
    localStorage.removeItem('cineforge_projects');
    localStorage.removeItem('cineforge_locations');
    window.location.reload();
  };

  const allowedModels = (policy?.models || []).filter((m) => m.allowedNow);
  const blockedModels = (policy?.models || []).filter((m) => !m.allowedNow);

  return (
    <div className="max-w-5xl mx-auto space-y-8 animate-in fade-in duration-300 pb-12">
      <input
        ref={restoreInputRef}
        type="file"
        accept=".zip,application/zip"
        onChange={handleRestoreZip}
        className="hidden"
      />

      <div className="space-y-1">
        <h1 className="text-3xl font-extrabold text-white tracking-tight">Studio Settings & Infrastructure Audit</h1>
        <p className="text-neutral-400 text-sm">
          Cloud Run ephemeral storage protection, exact Gemini zero-cost verification, ZIP backup/restore, IndexedDB cache status, and MCP integrations.
        </p>
      </div>

      {notice && (
        <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="text-neutral-400 hover:text-white shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button onClick={() => setErrorMsg(null)} className="text-neutral-400 hover:text-white shrink-0">
            Dismiss
          </button>
        </div>
      )}

      <div className="space-y-6">
        {/* Unified Storage & Backups Dashboard */}
        <section id="storage-and-backups" className="space-y-5">
          <div className="bg-neutral-900 border border-neutral-800 rounded-2xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs text-neutral-400 flex flex-wrap items-center gap-2">
                <span>Settings</span>
                <span aria-hidden="true">/</span>
                <span className="text-white font-medium">Storage &amp; Backups</span>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-300 font-medium">$0.00 Max Charge</span>
              </div>
              <h2 className="text-xl font-bold text-white tracking-tight">
                Storage &amp; Backups
              </h2>
              <p className="text-xs text-neutral-300 leading-relaxed max-w-2xl">
                Hybrid zero-budget protection: GitHub backs up source code privately while Google Drive stores production media, scripts, and full ZIP archives.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              {(() => {
                const ghHealthy = githubStatus?.lastBackupStatus === 'succeeded';
                const bothProtected = ghHealthy && driveConnected;
                const partial = ghHealthy || driveConnected || Boolean(githubStatus?.connected);
                return (
                  <div className="px-4 py-2 rounded-xl bg-neutral-950 border border-neutral-800 text-xs space-y-0.5">
                    <div className="text-neutral-400">Unified Backup Health</div>
                    <div
                      className={`font-semibold ${
                        bothProtected
                          ? 'text-emerald-300'
                          : partial
                          ? 'text-sky-300'
                          : 'text-amber-300'
                      }`}
                    >
                      {bothProtected
                        ? 'Healthy · GitHub + Drive Protected'
                        : partial
                        ? 'Partial · Complete Remaining Provider'
                        : 'Action Needed · No Cloud Backup'}
                    </div>
                  </div>
                );
              })()}

              {onOpenGitHubWizard && (
                <button
                  type="button"
                  onClick={onOpenGitHubWizard}
                  className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <ShieldCheck size={14} /> GitHub Setup Wizard
                </button>
              )}
            </div>
          </div>

          {/* Provider 1: GITHUB (Source Code) */}
          <GitHubRepoPanel
            onOpenWizard={onOpenGitHubWizard}
            externalStatus={githubStatus}
            onStatusChanged={onGitHubStatusChanged}
          />

          {/* Provider 2: GOOGLE DRIVE (Production Assets & Full ZIP Backups) */}
          <StorageDrivePanel
            currentProject={currentProject}
            locations={locations}
            onRestoreProject={onRestoreProject}
          />
        </section>

        {/* Ephemeral Storage & Infrastructure Safety Audit */}
        <div className="bg-neutral-900 border border-amber-500/40 rounded-3xl p-8 space-y-5 shadow-xl">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-amber-300 uppercase tracking-wider flex items-center gap-2">
                <ShieldAlert size={16} /> Infrastructure Safety Audit — Ephemeral Storage Protection
              </h3>
              <p className="text-xs text-neutral-200 leading-relaxed max-w-2xl">
                {infra?.storage.warning ||
                  'Checking runtime environment. Treat local container storage (server/data/assets/) as temporary and keep downloaded ZIP backups.'}
              </p>
            </div>
            <span className="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-[11px] font-bold">
              {infra?.storage.containerStorageEphemeral ? 'Cloud Run (Ephemeral Disk)' : 'Temporary Local Disk'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div className="p-4 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1">
              <div className="text-[10px] text-neutral-400 uppercase font-semibold">Runtime</div>
              <div className="font-bold text-white">
                {infra?.storage.runtimeEnvironment === 'google_cloud_run'
                  ? 'Google Cloud Run'
                  : 'Local Node'}
              </div>
              <div className="text-[10px] text-neutral-500 truncate">
                {infra?.storage.kService || 'Container runtime'}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1">
              <div className="text-[10px] text-neutral-400 uppercase font-semibold">Temporary Uploads</div>
              <div className="font-bold text-white">
                {infra?.storage.localAssetsCount ?? 0} file(s) •{' '}
                {formatBytes(infra?.storage.localAssetsTotalBytes ?? 0)}
              </div>
              <div className="text-[10px] text-amber-400">server/data/assets/ (Non-Permanent)</div>
            </div>
            <div className="p-4 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1">
              <div className="text-[10px] text-neutral-400 uppercase font-semibold">Gemini Billing Audit</div>
              <div className="font-bold text-amber-300">Unverifiable from Container</div>
              <div className="text-[10px] text-neutral-400">
                Verify tier in Google AI Studio; Search grounding blocked.
              </div>
            </div>
          </div>

          {/* One-Click Backup & Restore */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {currentProject && (
              <button
                type="button"
                disabled={busyBackup}
                onClick={handleExportProjectZip}
                className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 text-white font-bold text-xs inline-flex items-center gap-2 disabled:opacity-50"
              >
                <Archive size={14} /> Export Active Project (.zip)
              </button>
            )}
            <button
              type="button"
              disabled={busyBackup}
              onClick={handleDownloadAllAssets}
              className="px-4 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-emerald-300 font-semibold text-xs inline-flex items-center gap-2 disabled:opacity-50"
            >
              <Download size={14} /> Download All Assets (.zip)
            </button>
            <button
              type="button"
              disabled={busyBackup}
              onClick={() => restoreInputRef.current?.click()}
              className="px-4 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-sky-300 font-semibold text-xs inline-flex items-center gap-2 disabled:opacity-50"
            >
              <Upload size={14} /> Restore Project (.zip)
            </button>
            <button
              type="button"
              onClick={handleExportManifestJson}
              className="px-4 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-white font-semibold text-xs inline-flex items-center gap-2"
            >
              <Download size={14} /> JSON + Asset Manifest
            </button>
          </div>
        </div>

        {/* Zero-Budget Operating Policy & Provider Registry */}
        <div className="bg-neutral-900 border border-emerald-500/30 rounded-3xl p-8 space-y-6 shadow-xl">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-emerald-300 uppercase tracking-wider flex items-center gap-2">
                <ShieldCheck size={16} /> Zero-Budget Operating Policy & Cost Guard
              </h3>
              <p className="text-xs text-neutral-300 leading-relaxed max-w-2xl">
                {policy?.policyStatement ||
                  'Every AI endpoint passes server-side cost policy enforcement before any model call. Paid image, video, audio, search grounding, and premium text models are hard-blocked at the default $0.00 cap.'}
              </p>
            </div>
            <div className="px-4 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-xs font-bold shrink-0">
              Max Charge: ${policy ? policy.maxPermittedChargeUsd.toFixed(2) : '0.00'}
            </div>
          </div>

          {infra && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1.5">
                <div className="text-[10px] text-neutral-400 uppercase font-semibold">Exact Verified Model ID</div>
                <div className="text-sm font-mono font-bold text-white">{infra.gemini.verifiedModelRegistryName}</div>
                <div className="text-[11px] text-neutral-400">
                  Limits: {infra.gemini.inputTokenLimit.toLocaleString()} in /{' '}
                  {infra.gemini.outputTokenLimit.toLocaleString()} out tokens • Alias: {infra.gemini.alternateAlias}
                </div>
                <p className="text-[11px] text-amber-200/90 leading-relaxed">{infra.gemini.freeTierNote}</p>
              </div>
              <div className="p-4 rounded-2xl bg-neutral-950 border border-rose-500/30 space-y-1.5">
                <div className="text-[10px] text-rose-300 uppercase font-semibold">Google Search Grounding</div>
                <div className="text-sm font-bold text-rose-300">
                  {infra.gemini.searchGroundingStatus === 'explicitly_enabled'
                    ? 'Explicitly Enabled'
                    : 'BLOCKED (Unverified Billing)'}
                </div>
                <p className="text-[11px] text-neutral-300 leading-relaxed">
                  {infra.gemini.searchGroundingPricingNote}
                </p>
              </div>
            </div>
          )}

          {policy && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-2.5">
                <div className="font-bold text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 size={14} /> Allowed Free Capabilities ({allowedModels.length})
                </div>
                <ul className="space-y-1.5 text-neutral-300">
                  {allowedModels.map((m) => (
                    <li
                      key={`${m.provider}:${m.model}`}
                      className="flex items-start justify-between gap-2 border-b border-neutral-900 pb-1.5 last:border-0 last:pb-0"
                    >
                      <span className="font-mono text-[11px] text-white">{m.model}</span>
                      <span className="text-[10px] text-emerald-400 shrink-0">
                        {m.capability} • {m.expectedCostLabel}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="p-4 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-2.5">
                <div className="font-bold text-rose-300 flex items-center gap-1.5">
                  <Ban size={14} /> Hard-Blocked Paid / Unverified ({blockedModels.length})
                </div>
                <ul className="space-y-1.5 text-neutral-300 max-h-48 overflow-y-auto custom-scrollbar pr-1">
                  {blockedModels.map((m) => (
                    <li
                      key={`${m.provider}:${m.model}`}
                      className="flex items-start justify-between gap-2 border-b border-neutral-900 pb-1.5 last:border-0 last:pb-0"
                    >
                      <span className="font-mono text-[11px] text-neutral-200">{m.model}</span>
                      <span className="text-[10px] text-rose-400 shrink-0 uppercase">
                        {m.capability} • Blocked
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {/* Modular Image Provider Registry */}
          <div className="space-y-2.5">
            <h4 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
              <Cpu size={14} className="text-amber-400" /> Image Provider Registry
            </h4>
            <div className="overflow-x-auto rounded-2xl border border-neutral-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-950 text-neutral-400 text-[10px] uppercase">
                  <tr>
                    <th className="px-4 py-2.5">Provider</th>
                    <th className="px-4 py-2.5">Model</th>
                    <th className="px-4 py-2.5">Tier</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Ref Lock</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-800 bg-neutral-950/60">
                  {providers.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-2.5 text-white font-semibold">{p.name}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-neutral-300">{p.model}</td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            p.costClassification === 'free'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {p.costClassification}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-neutral-300">{p.availabilityStatus}</td>
                      <td className="px-4 py-2.5 text-neutral-300">
                        {p.referenceConditioning ? 'Yes' : 'No'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => handleTestGuard('gemini-3.1-flash-lite-image', 'paid')}
                disabled={checkingGuard}
                className="px-4 py-2 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-amber-300 font-semibold text-xs"
              >
                Test Paid Image Block
              </button>
              <button
                type="button"
                onClick={() => handleTestGuard('google_search', 'search')}
                disabled={checkingGuard}
                className="px-4 py-2 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-rose-300 font-semibold text-xs"
              >
                Test Search-Grounding Block
              </button>
            </div>
            {guardCheckResult && <p className="text-xs text-emerald-300">{guardCheckResult}</p>}
            {searchGuardResult && <p className="text-xs text-emerald-300">{searchGuardResult}</p>}
          </div>
        </div>

        {/* Google Search Grounding Status Panel (Fail-Closed Zero-Budget Control) */}
        <div className="bg-neutral-900 border border-rose-500/35 rounded-3xl p-8 space-y-5 shadow-xl">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
                <Search size={16} className={grounding?.enabled ? 'text-emerald-400' : 'text-rose-400'} />
                Google Search Grounding Status (Gemini Helium)
              </h3>
              <p className="text-xs text-neutral-300 leading-relaxed max-w-2xl">
                {grounding?.policyNotice ||
                  'Fail-closed cost guard validates free-tier eligibility, hard billing-stop guarantees, and daily/monthly query budgets before allowing any Search grounding request.'}
              </p>
            </div>
            <span
              className={`px-3 py-1.5 rounded-xl border text-[11px] font-bold shrink-0 ${
                grounding?.enabled
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
              }`}
            >
              {grounding?.enabled ? 'ENABLED (Capped)' : 'DISABLED — Fail-Closed'}
            </span>
          </div>

          {grounding && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="p-3.5 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1">
                  <div className="text-[10px] uppercase font-semibold text-neutral-400">Free-Tier Eligibility</div>
                  <div className={`font-bold ${grounding.freeTierEligibilityVerified ? 'text-emerald-300' : 'text-amber-300'}`}>
                    {grounding.freeTierEligibilityVerified ? 'Verified' : 'Unverified'}
                  </div>
                  <div className="text-[10px] text-neutral-500">
                    {grounding.billingAccountVerifiableFromContainer
                      ? 'Project ID exposed'
                      : 'Check AI Studio > API Keys'}
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1">
                  <div className="text-[10px] uppercase font-semibold text-neutral-400">Model Compatibility</div>
                  <div className="font-mono font-bold text-emerald-300 truncate">
                    {grounding.verifiedModelRegistryName}
                  </div>
                  <div className="text-[10px] text-neutral-500">
                    {grounding.modelCompatible ? 'Compatible • No native 3-q cap' : 'API key missing'}
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1">
                  <div className="text-[10px] uppercase font-semibold text-neutral-400">Today&apos;s Grounding Queries</div>
                  <div className="font-mono font-bold text-white">
                    {grounding.usage.dailyQueriesUsed} / {grounding.limits.dailyBudgetQueries}
                  </div>
                  <div className="text-[10px] text-neutral-500">
                    {grounding.usage.dailyRemainingQueries} remaining • resets 00:00 UTC
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1">
                  <div className="text-[10px] uppercase font-semibold text-neutral-400">Monthly Grounding Queries</div>
                  <div className="font-mono font-bold text-white">
                    {grounding.usage.monthlyQueriesUsed} / {grounding.limits.monthlyBudgetQueries}
                  </div>
                  <div className="text-[10px] text-neutral-500">
                    {grounding.usage.monthlyRemainingQueries} internal left ({grounding.limits.safetyMarginMonthlyQueries} buffer &lt; 5,000)
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1">
                  <div className="text-[10px] uppercase font-semibold text-neutral-400">Cached Research</div>
                  <div className="font-mono font-bold text-sky-300">
                    {grounding.usage.cachedResearchCount} item(s)
                  </div>
                  <div className="text-[10px] text-neutral-500">
                    {grounding.usage.cacheHitsTotal} cache hit(s) (0 queries used)
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1">
                  <div className="text-[10px] uppercase font-semibold text-neutral-400">Blocked Attempts</div>
                  <div className="font-mono font-bold text-rose-300">
                    {grounding.usage.blockedAttemptsTotal}
                  </div>
                  <div className="text-[10px] text-neutral-500">
                    Overage rate: ${grounding.limits.overageRatePer1000Usd}/1,000 q
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1">
                  <div className="text-[10px] uppercase font-semibold text-neutral-400">Last Successful Research</div>
                  <div className="font-semibold text-white truncate">
                    {grounding.usage.lastSuccessfulAt
                      ? new Date(grounding.usage.lastSuccessfulAt).toLocaleString()
                      : 'None yet'}
                  </div>
                  <div className="text-[10px] text-neutral-500 truncate">
                    {grounding.usage.lastSuccessfulMode || 'Grounding stays fail-closed'}
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1">
                  <div className="text-[10px] uppercase font-semibold text-neutral-400">Last Cost Verification</div>
                  <div className="font-semibold text-white truncate">
                    {grounding.usage.lastVerifiedAt
                      ? new Date(grounding.usage.lastVerifiedAt).toLocaleString()
                      : new Date(grounding.checkedAt).toLocaleTimeString()}
                  </div>
                  <div className="text-[10px] text-neutral-500 truncate">
                    {grounding.usage.lastVerificationStatus || grounding.status}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
                  Fail-Closed Pre-Flight Verification Checklist
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                  {grounding.checks.map((chk) => (
                    <div
                      key={chk.id}
                      className={`p-3 rounded-xl border flex items-start gap-2.5 ${
                        chk.status === 'pass'
                          ? 'bg-emerald-500/5 border-emerald-500/25'
                          : chk.status === 'unverified'
                          ? 'bg-amber-500/5 border-amber-500/30'
                          : 'bg-rose-500/5 border-rose-500/30'
                      }`}
                    >
                      {chk.status === 'pass' ? (
                        <CheckCircle2 size={14} className="text-emerald-400 mt-0.5 shrink-0" />
                      ) : chk.status === 'unverified' ? (
                        <AlertTriangle size={14} className="text-amber-400 mt-0.5 shrink-0" />
                      ) : (
                        <Ban size={14} className="text-rose-400 mt-0.5 shrink-0" />
                      )}
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-semibold text-white flex items-center gap-1.5 flex-wrap">
                          <span>{chk.label}</span>
                          <span
                            className={`text-[9px] uppercase font-bold ${
                              chk.status === 'pass'
                                ? 'text-emerald-300'
                                : chk.status === 'unverified'
                                ? 'text-amber-300'
                                : 'text-rose-300'
                            }`}
                          >
                            [{chk.status}]
                          </span>
                        </div>
                        <p className="text-[11px] text-neutral-400 leading-snug">{chk.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleTestGrounding}
                  disabled={testingGrounding}
                  className="px-4 py-2 rounded-xl bg-neutral-800 border border-rose-500/40 hover:bg-neutral-700 text-rose-200 font-semibold text-xs inline-flex items-center gap-2 disabled:opacity-50"
                >
                  <Search size={14} /> {testingGrounding ? 'Checking Guard...' : 'Test Grounding'}
                </button>
                <button
                  type="button"
                  onClick={refreshGroundingStatus}
                  className="px-3.5 py-2 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-neutral-200 font-semibold text-xs inline-flex items-center gap-1.5"
                >
                  <RefreshCw size={13} /> Refresh Status
                </button>
                <button
                  type="button"
                  onClick={handleClearGroundingCache}
                  className="px-3.5 py-2 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-neutral-300 font-semibold text-xs inline-flex items-center gap-1.5"
                >
                  <Trash2 size={13} /> Clear Cache ({grounding.usage.cachedResearchCount})
                </button>
              </div>

              {groundingTestOutput && (
                <div
                  className={`p-3 rounded-xl border text-xs leading-relaxed ${
                    groundingTestOutput.status === 'completed'
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                      : groundingTestOutput.status === 'blocked'
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                  }`}
                >
                  {groundingTestOutput.message}
                </div>
              )}
            </>
          )}
        </div>

        {/* Optional Client-Side IndexedDB Persistence */}
        <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-8 space-y-4 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
              <HardDrive size={16} className="text-sky-400" /> Optional Browser IndexedDB Cache
            </h3>
            <button
              type="button"
              onClick={handleSaveIndexedDb}
              className="px-3.5 py-1.5 rounded-lg bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-sky-300 text-xs font-semibold"
            >
              Snapshot Now
            </button>
          </div>
          {quota && (
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between text-neutral-300">
                <span>
                  IndexedDB: {quota.indexedDbAvailable ? 'Available' : 'Unavailable'}
                </span>
                {quota.supported && (
                  <span className="font-mono text-sky-300">
                    {formatBytes(quota.usageBytes)} / {formatBytes(quota.quotaBytes)} ({quota.percentUsed}%)
                  </span>
                )}
              </div>
              {quota.supported && (
                <div className="w-full h-2 rounded-full bg-neutral-950 overflow-hidden">
                  <div
                    className={`h-full ${quota.percentUsed >= 80 ? 'bg-amber-500' : 'bg-sky-500'}`}
                    style={{ width: `${Math.max(2, quota.percentUsed)}%` }}
                  />
                </div>
              )}
              <p className="text-[11px] text-amber-200/90 leading-relaxed">{quota.warning}</p>
            </div>
          )}
        </div>

        {/* Remote MCP Integrations */}
        <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-8 space-y-4 shadow-xl">
          <h3 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <Link2 size={16} className="text-amber-400" /> ChatGPT & Claude Remote MCP
          </h3>
          <p className="text-xs text-neutral-300 leading-relaxed">
            Configure OAuth 2.0 connectors, scoped Bearer tokens, generation approval rules, audit logs, and view live capability status for the remote MCP server at <code className="font-mono text-amber-300">/mcp</code>.
          </p>
          {onOpenIntegrations && (
            <button
              onClick={onOpenIntegrations}
              className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 font-bold text-xs transition-colors inline-flex items-center gap-2"
            >
              <Link2 size={14} /> Open Integrations & MCP
            </button>
          )}
        </div>

        {/* Gemini AI Status */}
        <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-8 space-y-4 shadow-xl">
          <h3 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <Key size={16} className="text-amber-400" /> Gemini AI Integration Status
          </h3>
          <p className="text-xs text-neutral-300 leading-relaxed">
            CINEFORGE AI communicates with Google Gemini strictly via server-side API routes using your runtime environment secret (<code className="font-mono">GEMINI_API_KEY</code>). Review free-tier quota limits and confirm no billing account is linked in Google AI Studio.
          </p>
        </div>

        {/* Local Cache Reset */}
        <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-8 space-y-4 shadow-xl">
          <h3 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <Database size={16} className="text-violet-400" /> Local Browser Cache
          </h3>
          <div className="flex flex-wrap items-center gap-4 pt-1">
            {!confirmReset ? (
              <button
                onClick={() => setConfirmReset(true)}
                className="px-4 py-2.5 rounded-xl bg-rose-600/20 border border-rose-500/30 hover:bg-rose-600/30 text-rose-300 font-semibold text-xs transition-colors flex items-center gap-2"
              >
                <RefreshCw size={14} /> Reset Sample Data
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-xs text-rose-300">Reset local browser cache? Download a ZIP backup first.</span>
                <button
                  onClick={handleReset}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold text-xs"
                >
                  Confirm
                </button>
                <button
                  onClick={() => setConfirmReset(false)}
                  className="px-3 py-1.5 rounded-lg bg-neutral-800 text-neutral-200 text-xs"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
