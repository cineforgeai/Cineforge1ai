import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  GitBranch,
  GitCommit,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  UploadCloud,
  X,
  AlertTriangle,
} from 'lucide-react';
import {
  ensurePrivateRepoApi,
  fetchGitHubOAuthUrlApi,
  fetchGitHubStatus,
  fmtBytes,
  reconnectGitHubPatApi,
  runGitHubBackupApi,
  runGitHubDryRunApi,
  testGitHubConnectionApi,
  type DryRunResult,
  type GitHubBackupRow,
  type GitHubStatusPayload,
} from '../utils/githubClient';

interface GitHubSetupWizardProps {
  open: boolean;
  onClose: () => void;
  onOpenStorageAndBackups?: () => void;
  onStatusChanged?: (status: GitHubStatusPayload) => void;
}

type WizardStage = 1 | 2 | 3 | 4;

export const GitHubSetupWizard: React.FC<GitHubSetupWizardProps> = ({
  open,
  onClose,
  onOpenStorageAndBackups,
  onStatusChanged,
}) => {
  const [status, setStatus] = useState<GitHubStatusPayload | null>(null);
  const [stage, setStage] = useState<WizardStage>(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [repoVerified, setRepoVerified] = useState<{
    exists: boolean;
    created?: boolean;
    owner: string;
    name: string;
    url: string;
    private: boolean;
  } | null>(null);
  const [permissionUpgradeNeeded, setPermissionUpgradeNeeded] = useState(false);

  const [dryRun, setDryRun] = useState<DryRunResult | null>(null);
  const [scanConfirmed, setScanConfirmed] = useState(false);
  const [commitMessage, setCommitMessage] = useState('CINEFORGE AI initial private source backup');
  const [completedBackup, setCompletedBackup] = useState<{
    record: GitHubBackupRow;
    repoUrl: string;
    owner: string;
    repoName: string;
  } | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const syncStatus = useCallback(async () => {
    const latest = await fetchGitHubStatus();
    if (latest) {
      setStatus(latest);
      onStatusChanged?.(latest);
    }
    return latest;
  }, [onStatusChanged]);

  const loadDryRun = useCallback(async () => {
    setBusy('scan');
    setErrorMsg(null);
    try {
      const scan = await runGitHubDryRunApi();
      setDryRun(scan);
      setScanConfirmed(false);
      await syncStatus();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Security scan failed.');
    } finally {
      setBusy(null);
    }
  }, [syncStatus]);

  const verifyRepoAndAdvance = useCallback(async () => {
    setBusy('verify');
    setErrorMsg(null);
    setPermissionUpgradeNeeded(false);
    try {
      const test = await testGitHubConnectionApi();
      if (test.status) {
        setStatus(test.status);
        onStatusChanged?.(test.status);
      }
      setRepoVerified({
        exists: test.repository.exists,
        owner: test.repository.owner,
        name: test.repository.name,
        url: test.repository.url,
        private: test.repository.private,
      });
      if (test.repository.exists && !test.repository.private) {
        setStage(2);
        setErrorMsg(
          `Existing repository "${test.repository.fullName}" is PUBLIC. CINEFORGE refuses to back up source code to a public repository.`
        );
        return;
      }
      if (test.repository.exists && test.repository.private) {
        setNotice(
          `Verified @${test.account.login} and existing private repository ${test.repository.fullName}.`
        );
        setStage(3);
        void loadDryRun();
      } else {
        setStage(2);
      }
    } catch (err: any) {
      if (err?.status === 403) setPermissionUpgradeNeeded(true);
      setErrorMsg(err?.message || 'Failed to verify GitHub account.');
      setStage(2);
    } finally {
      setBusy(null);
    }
  }, [loadDryRun, onStatusChanged]);

  // Initialize wizard state whenever opened
  useEffect(() => {
    if (!open) {
      stopPolling();
      return;
    }
    setErrorMsg(null);
    setNotice(null);
    setCompletedBackup(null);
    void syncStatus().then((latest) => {
      if (!latest?.connected) {
        setStage(1);
        setRepoVerified(null);
        return;
      }
      if (latest.lastBackupStatus === 'succeeded' && latest.latestCommit && latest.repository.url) {
        setRepoVerified({
          exists: true,
          owner: latest.repository.owner || latest.account?.login || '',
          name: latest.repository.name,
          url: latest.repository.url,
          private: latest.repository.isPrivate,
        });
        setStage(3);
        void loadDryRun();
      } else {
        void verifyRepoAndAdvance();
      }
    });
  }, [open, syncStatus, verifyRepoAndAdvance, loadDryRun]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  // OAuth popup postMessage listener
  useEffect(() => {
    if (!open) return;
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setBusy(null);
        setErrorMsg(null);
        setNotice('GitHub authorized. Verifying account and private repository...');
        void verifyRepoAndAdvance();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setBusy(null);
        setErrorMsg(event.data?.error || 'GitHub authorization was cancelled or denied.');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [open, verifyRepoAndAdvance]);

  if (!open) return null;

  const copyValue = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopiedField(key);
    window.setTimeout(() => setCopiedField((prev) => (prev === key ? null : prev)), 1800);
  };

  const handleConnectGitHub = async () => {
    setBusy('oauth');
    setErrorMsg(null);
    setNotice(null);
    setPermissionUpgradeNeeded(false);
    try {
      const data = await fetchGitHubOAuthUrlApi();

      const popup = window.open(data.url, 'cineforge_github_oauth', 'width=640,height=740');
      if (!popup) {
        setBusy(null);
        setErrorMsg('Please allow popups in your browser to authorize with GitHub.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setBusy(null);
        const latest = await syncStatus();
        if (latest?.connected) {
          void verifyRepoAndAdvance();
        } else {
          setNotice(
            'GitHub sign-in window closed before connecting. If you approved authorization, verify third-party cookies are enabled or open the direct *.run.app URL, then try again.'
          );
        }
      }, 500);
    } catch (err: any) {
      setBusy(null);
      setErrorMsg(err?.message || 'Unable to start GitHub authorization.');
    }
  };

  const handleReconnectPat = async () => {
    setBusy('reconnect');
    setErrorMsg(null);
    try {
      const data = await reconnectGitHubPatApi();
      if (data.status) {
        setStatus(data.status);
        onStatusChanged?.(data.status);
      }
      await verifyRepoAndAdvance();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Reconnect failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleCreateOrVerifyPrivateRepo = async () => {
    setBusy('repo');
    setErrorMsg(null);
    setPermissionUpgradeNeeded(false);
    try {
      const res = await ensurePrivateRepoApi();
      if (res.status) {
        setStatus(res.status);
        onStatusChanged?.(res.status);
      }
      setRepoVerified({
        exists: true,
        created: res.repository.created,
        owner: res.repository.owner,
        name: res.repository.repoName,
        url: res.repository.repoUrl,
        private: res.repository.private,
      });
      setNotice(
        res.repository.created
          ? `Created private repository ${res.repository.owner}/${res.repository.repoName} on GitHub Free ($0.00).`
          : `Located private repository ${res.repository.owner}/${res.repository.repoName}.`
      );
      setStage(3);
      await loadDryRun();
    } catch (err: any) {
      if (err?.status === 403 || String(err?.message || '').toLowerCase().includes('permission')) {
        setPermissionUpgradeNeeded(true);
      }
      setErrorMsg(err?.message || 'Could not locate or create private repository.');
    } finally {
      setBusy(null);
    }
  };

  const handleExecuteBackup = async () => {
    if (!scanConfirmed || dryRun?.blocked) return;
    setBusy('backup');
    setErrorMsg(null);
    setNotice(null);
    try {
      const result = await runGitHubBackupApi({
        commitMessage,
        branch: status?.repository.activeBranch || 'main',
        triggeredBy: 'manual',
      });
      if (result.status) {
        setStatus(result.status);
        onStatusChanged?.(result.status);
      }
      setCompletedBackup({
        record: result.record,
        repoUrl: result.repository.repoUrl,
        owner: result.repository.owner,
        repoName: result.repository.repoName,
      });
      setStage(4);
    } catch (err: any) {
      if (err?.statusPayload) {
        setStatus(err.statusPayload);
        onStatusChanged?.(err.statusPayload);
      }
      if (err?.status === 403) setPermissionUpgradeNeeded(true);
      setErrorMsg(err?.message || 'GitHub backup failed.');
    } finally {
      setBusy(null);
    }
  };

  const originUrl =
    status?.callbackUrls?.homepageUrl ||
    (typeof window !== 'undefined' ? window.location.origin : '');
  const callbackUrl =
    status?.callbackUrls?.currentOriginCallback ||
    `${originUrl.replace(/\/+$/, '')}/auth/callback`;
  const browserOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const originMismatch = Boolean(
    status?.callbackUrls?.homepageUrl &&
      browserOrigin &&
      browserOrigin !== status.callbackUrls.homepageUrl
  );
  const missingVars = status?.missingOAuthVars?.length
    ? status.missingOAuthVars
    : ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'];

  const steps: Array<{ id: WizardStage; label: string }> = [
    { id: 1, label: '01. Connect GitHub' },
    { id: 2, label: '02. Private Repository' },
    { id: 3, label: '03. Security Scan & Confirm' },
    { id: 4, label: '04. Verified Backup' },
  ];

  const repoStatusText = !status?.connected
    ? 'Waiting for sign-in'
    : repoVerified?.exists
    ? `${repoVerified.owner}/${repoVerified.name} · ${repoVerified.private ? 'Private' : 'Public Blocked'}`
    : `${status.repository.name} · Ready to create`;

  const readinessText = dryRun
    ? dryRun.blocked
      ? `Blocked (${dryRun.summary.secretFindingsCount} secret issue)`
      : `Clean (${dryRun.summary.includedCount} files ready)`
    : status?.lastDryRun
    ? `${status.lastDryRun.secretFindings} secrets · ${status.lastDryRun.includedCount} files`
    : 'Scan runs before push';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="github-wizard-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl bg-neutral-950 border border-neutral-800 rounded-2xl shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="px-6 py-5 border-b border-neutral-800 flex items-center justify-between gap-4 bg-neutral-900/70">
          <div className="min-w-0 space-y-1">
            <h2
              id="github-wizard-title"
              className="text-lg font-bold text-white tracking-tight flex items-center gap-2.5"
            >
              <ShieldCheck size={20} className="text-emerald-400 shrink-0" />
              Protect Your CINEFORGE Project
            </h2>
            <p className="text-xs text-neutral-400">
              Guided private GitHub source backup · $0.00 GitHub Free · Secrets &amp; large media excluded
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close setup wizard"
            className="p-2 rounded-lg bg-neutral-900 border border-neutral-800 text-neutral-400 hover:text-white transition-colors shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        {/* Live Status Overview Grid */}
        <div className="px-6 py-4 bg-neutral-900/40 border-b border-neutral-800 grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div className="space-y-0.5">
            <div className="text-[11px] text-neutral-400">GitHub Connection</div>
            <div className={`font-semibold ${status?.connected ? 'text-emerald-300' : 'text-amber-300'}`}>
              {status?.connected ? 'Connected' : 'Not Connected'}
            </div>
          </div>
          <div className="space-y-0.5">
            <div className="text-[11px] text-neutral-400">Authentication</div>
            <div className="font-semibold text-white truncate">
              {status?.connected
                ? status.account?.login
                  ? `@${status.account.login}`
                  : status.authMode === 'oauth'
                  ? 'OAuth Verified'
                  : 'Server PAT'
                : status?.oauthConfigured
                ? 'OAuth Ready'
                : 'Setup Required'}
            </div>
          </div>
          <div className="space-y-0.5">
            <div className="text-[11px] text-neutral-400">Repository</div>
            <div className="font-semibold text-white truncate">{repoStatusText}</div>
          </div>
          <div className="space-y-0.5">
            <div className="text-[11px] text-neutral-400">Backup Readiness</div>
            <div className={`font-semibold tabular-nums ${dryRun?.blocked ? 'text-rose-300' : 'text-neutral-200'}`}>
              {readinessText}
            </div>
          </div>
          <div className="space-y-0.5">
            <div className="text-[11px] text-neutral-400">Last Backup</div>
            <div className="font-semibold text-neutral-200 tabular-nums truncate">
              {status?.lastBackupAt && status.latestCommit
                ? `${status.latestCommit.shortSha} · ${new Date(status.lastBackupAt).toLocaleDateString()}`
                : 'None yet'}
            </div>
          </div>
        </div>

        {/* Stage Progress Strip */}
        <div className="px-6 py-3 border-b border-neutral-800 grid grid-cols-2 sm:grid-cols-4 gap-2 bg-neutral-950">
          {steps.map((s) => {
            const done = stage > s.id || (stage === 4 && s.id === 4);
            const active = stage === s.id;
            const clickable =
              s.id === 1 ||
              (s.id === 2 && Boolean(status?.connected)) ||
              (s.id === 3 && Boolean(status?.connected && repoVerified?.exists && repoVerified.private)) ||
              (s.id === 4 && Boolean(completedBackup));
            return (
              <button
                key={s.id}
                type="button"
                disabled={!clickable}
                onClick={() => clickable && setStage(s.id)}
                className={`px-3 py-2 rounded-lg text-left text-xs font-medium transition-colors flex items-center gap-2 border ${
                  active
                    ? 'bg-neutral-900 border-violet-500/60 text-white'
                    : done
                    ? 'bg-neutral-900/50 border-emerald-500/35 text-emerald-300'
                    : 'bg-neutral-950 border-neutral-800/80 text-neutral-500'
                } disabled:cursor-default`}
              >
                <span className="shrink-0">
                  {done ? (
                    <CheckCircle2 size={14} className="text-emerald-400" />
                  ) : (
                    <span className="font-mono text-[11px] text-neutral-400">{s.id}</span>
                  )}
                </span>
                <span className="truncate whitespace-nowrap">{s.label.replace(/^0\d\.\s/, '')}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 max-h-[65vh] overflow-y-auto custom-scrollbar">
          {notice && (
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs flex items-start gap-2.5">
              <CheckCircle2 size={15} className="shrink-0 mt-0.5 text-emerald-400" />
              <span>{notice}</span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs flex items-start gap-2.5">
              <AlertTriangle size={15} className="shrink-0 mt-0.5 text-rose-300" />
              <div className="space-y-2 flex-1">
                <p>{errorMsg}</p>
                {permissionUpgradeNeeded && status?.oauthConfigured && (
                  <button
                    type="button"
                    onClick={handleConnectGitHub}
                    disabled={Boolean(busy)}
                    className="px-3.5 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <GitBranch size={13} /> Re-authorize GitHub Permissions
                  </button>
                )}
              </div>
            </div>
          )}

          {/* STAGE 1: CONNECT GITHUB */}
          {stage === 1 && (
            <div className="space-y-5">
              {status?.oauthConfigured ? (
                <div className="p-5 rounded-xl bg-neutral-900 border border-neutral-800 space-y-4">
                  <div className="space-y-1.5">
                    <h3 className="text-base font-bold text-white">Connect Your GitHub Account</h3>
                    <p className="text-xs text-neutral-300 leading-relaxed max-w-2xl">
                      Sign in cleanly with GitHub OAuth. CINEFORGE requests access only to create and update your private{' '}
                      <code className="font-mono text-violet-300">cineforge-ai</code> repository and display your username—no manual token required.
                    </p>
                  </div>
                  {originMismatch && (
                    <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        OAuth callbacks return to <span className="font-mono">{originUrl}</span>, which differs from this window origin (<span className="font-mono">{browserOrigin}</span>). Open CINEFORGE directly on its app URL before connecting.
                      </span>
                      <a
                        href={originUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-100 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        Open App URL <ExternalLink size={12} />
                      </a>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={handleConnectGitHub}
                      className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
                    >
                      <GitBranch size={16} />
                      {busy === 'oauth' ? 'Waiting for GitHub...' : 'Connect GitHub'}
                    </button>
                    <span className="text-xs text-neutral-400">
                      GitHub Free · $0.00 max charge
                    </span>
                  </div>
                </div>
              ) : (
                <div className="p-5 rounded-xl bg-neutral-900 border border-amber-500/35 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 max-w-2xl">
                      <h3 className="text-base font-bold text-white">
                        One-Time GitHub OAuth App Setup Required
                      </h3>
                      <p className="text-xs text-neutral-300 leading-relaxed">
                        Because GitHub credentials cannot be generated without your account authorization, CINEFORGE needs a one-time OAuth App in your GitHub Developer Settings. Once added to <strong>AI Studio → Settings → Secrets</strong>, you never need a manual <code className="font-mono">GITHUB_TOKEN</code>.
                      </p>
                    </div>
                    <a
                      href="https://github.com/settings/applications/new"
                      target="_blank"
                      rel="noreferrer"
                      className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      Create GitHub OAuth App <ExternalLink size={13} />
                    </a>
                  </div>

                  <div className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-xl p-3">
                    Missing server Secrets: <span className="font-mono font-semibold">{missingVars.join(' , ')}</span>
                  </div>

                  {/* Copyable GitHub OAuth App fields */}
                  <div className="space-y-2.5 text-xs">
                    <div className="font-semibold text-neutral-200">
                      1. Populate these exact fields on GitHub:
                    </div>
                    <div className="grid grid-cols-1 gap-2">
                      {[
                        { id: 'appName', label: 'Application name', value: 'CINEFORGE AI' },
                        { id: 'homepage', label: 'Homepage URL', value: originUrl },
                        { id: 'callback', label: 'Authorization callback URL', value: callbackUrl },
                      ].map((field) => (
                        <div
                          key={field.id}
                          className="p-3 rounded-xl bg-neutral-950 border border-neutral-800 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] text-neutral-400">{field.label}</div>
                            <div className="font-mono text-violet-300 truncate">{field.value}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyValue(field.id, field.value)}
                            className="px-3 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                          >
                            {copiedField === field.id ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                            {copiedField === field.id ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2 text-xs">
                    <div className="font-semibold text-neutral-200">
                      2. Add the Client ID and Client Secret in Google AI Studio → Settings → Secrets:
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'].map((secretName) => (
                        <div
                          key={secretName}
                          className="p-3 rounded-xl bg-neutral-950 border border-neutral-800 flex items-center justify-between gap-2"
                        >
                          <span className="font-mono text-emerald-300">{secretName}</span>
                          <button
                            type="button"
                            onClick={() => copyValue(secretName, secretName)}
                            className="px-2.5 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            {copiedField === secretName ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                            {copiedField === secretName ? 'Copied' : 'Copy Name'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() => void syncStatus()}
                      className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
                    >
                      <RefreshCw size={14} /> Check Connection Status
                    </button>
                    {status?.envPatConfigured && status?.envPatDisconnected && (
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={handleReconnectPat}
                        className="px-4 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-emerald-300 font-semibold text-xs inline-flex items-center gap-2 whitespace-nowrap"
                      >
                        Reconnect Server PAT
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STAGE 2: AUTOMATIC PRIVATE REPOSITORY CREATION */}
          {stage === 2 && (
            <div className="p-5 rounded-xl bg-neutral-900 border border-neutral-800 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    {repoVerified?.exists && !repoVerified.private ? (
                      <Unlock size={18} className="text-rose-400" />
                    ) : (
                      <Lock size={18} className="text-emerald-400" />
                    )}
                    Private Repository: <span className="font-mono text-violet-300">cineforge-ai</span>
                  </h3>
                  <p className="text-xs text-neutral-300 leading-relaxed max-w-2xl">
                    {repoVerified?.exists
                      ? repoVerified.private
                        ? `Found private repository ${repoVerified.owner}/${repoVerified.name} under your account.`
                        : `Repository ${repoVerified.owner}/${repoVerified.name} is currently public. Make it private on GitHub before continuing.`
                      : `Signed in as @${status?.account?.login || 'you'}. CINEFORGE will check your account and create a private "cineforge-ai" repository automatically on GitHub Free ($0.00).`}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={handleCreateOrVerifyPrivateRepo}
                  className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
                >
                  <Lock size={15} />
                  {busy === 'repo'
                    ? 'Verifying & Creating...'
                    : repoVerified?.exists && repoVerified.private
                    ? 'Continue to Security Scan'
                    : 'Create Private cineforge-ai Repository'}
                </button>
              </div>
            </div>
          )}

          {/* STAGE 3: PRE-BACKUP SECURITY SCAN & CONFIRMATION */}
          {stage === 3 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <ShieldAlert size={18} className="text-amber-400" />
                    Security Scan &amp; File Review
                  </h3>
                  <p className="text-xs text-neutral-400">
                    Review what will be committed to{' '}
                    <span className="font-mono text-violet-300">
                      {repoVerified?.owner || status?.repository.owner || 'your-account'}/cineforge-ai
                    </span>{' '}
                    (Private) and confirm before uploading.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void loadDryRun()}
                  className="px-3.5 py-2 rounded-lg bg-neutral-900 border border-neutral-700 hover:bg-neutral-800 text-neutral-200 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RefreshCw size={13} /> {busy === 'scan' ? 'Scanning...' : 'Re-run Scan'}
                </button>
              </div>

              {dryRun ? (
                <>
                  {/* Counts summary */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-neutral-900 border border-neutral-800">
                      <div className="text-neutral-400">Files to Back Up</div>
                      <div className="font-mono font-bold text-white text-sm tabular-nums">
                        {dryRun.summary.includedCount} ({fmtBytes(dryRun.summary.totalIncludedBytes)})
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-neutral-900 border border-neutral-800">
                      <div className="text-neutral-400">Excluded Files</div>
                      <div className="font-mono font-bold text-amber-300 text-sm tabular-nums">
                        {dryRun.summary.excludedCount} paths/folders
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-neutral-900 border border-neutral-800">
                      <div className="text-neutral-400">Secrets Detected</div>
                      <div
                        className={`font-mono font-bold text-sm tabular-nums ${
                          dryRun.summary.secretFindingsCount > 0 ? 'text-rose-400' : 'text-emerald-300'
                        }`}
                      >
                        {dryRun.summary.secretFindingsCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-neutral-900 border border-neutral-800">
                      <div className="text-neutral-400">Estimated Cost</div>
                      <div className="font-mono font-bold text-emerald-300 text-sm tabular-nums">$0.00</div>
                    </div>
                  </div>

                  {/* Secret Findings Blocker */}
                  {dryRun.blocked && (
                    <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/40 text-xs text-rose-200 space-y-2">
                      <div className="font-bold">
                        Backup Blocked — Remove Sensitive Data Before Pushing ({dryRun.blockedReason})
                      </div>
                      {dryRun.secretFindings.map((f, i) => (
                        <div key={`${f.repoPath}-${i}`} className="font-mono text-[11px]">
                          {f.repoPath}:{f.line} — {f.rule} ({f.snippetRedacted})
                        </div>
                      ))}
                      {dryRun.zeroBudgetViolations.map((v, i) => (
                        <div key={`${v.repoPath}-${i}`} className="font-mono text-[11px]">
                          {v.repoPath} — {v.reason}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Included vs Excluded Preview */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="p-4 rounded-xl bg-neutral-900 border border-neutral-800 space-y-2">
                      <div className="font-semibold text-emerald-300">
                        Included Source Files ({dryRun.summary.includedCount})
                      </div>
                      <div className="max-h-44 overflow-y-auto custom-scrollbar divide-y divide-neutral-800/70">
                        {dryRun.sampleIncluded.map((f) => (
                          <div key={f.path} className="py-1.5 flex items-center justify-between gap-2">
                            <span className="font-mono text-neutral-200 truncate">{f.path}</span>
                            <span className="font-mono text-neutral-500 tabular-nums shrink-0">
                              {fmtBytes(f.sizeBytes)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="p-4 rounded-xl bg-neutral-900 border border-neutral-800 space-y-2">
                      <div className="font-semibold text-amber-300">
                        Excluded Sensitive &amp; Large Media ({dryRun.excludedPaths.length})
                      </div>
                      <div className="max-h-44 overflow-y-auto custom-scrollbar divide-y divide-neutral-800/70">
                        {dryRun.excludedPaths.map((ex) => (
                          <div key={ex.repoPath} className="py-1.5 flex items-center justify-between gap-2">
                            <span className="font-mono text-neutral-300 truncate">{ex.repoPath}</span>
                            <span className="text-amber-300/90 shrink-0 text-right">{ex.reason}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Commit message + explicit confirmation */}
                  <div className="p-4 rounded-xl bg-neutral-900 border border-neutral-800 space-y-3">
                    <input
                      type="text"
                      value={commitMessage}
                      onChange={(e) => setCommitMessage(e.target.value)}
                      placeholder="Commit message"
                      className="w-full px-3.5 py-2 rounded-lg bg-neutral-950 border border-neutral-800 text-xs text-white focus:outline-none focus:border-violet-500"
                    />

                    <label className="flex items-start gap-2.5 text-xs text-neutral-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={scanConfirmed}
                        disabled={dryRun.blocked}
                        onChange={(e) => setScanConfirmed(e.target.checked)}
                        className="mt-0.5 accent-violet-500"
                      />
                      <span>
                        I confirm these source files will be committed to my private{' '}
                        <code className="font-mono text-violet-300">cineforge-ai</code> repository ($0.00 GitHub Free), and understand secrets and large production media stay excluded.
                      </span>
                    </label>

                    <button
                      type="button"
                      disabled={!scanConfirmed || dryRun.blocked || Boolean(busy)}
                      onClick={handleExecuteBackup}
                      className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-40"
                    >
                      <UploadCloud size={16} />
                      {busy === 'backup' ? 'Creating Initial Backup...' : 'Confirm & Backup Now'}
                    </button>
                  </div>
                </>
              ) : (
                <div className="p-6 rounded-xl bg-neutral-900 border border-neutral-800 text-xs text-neutral-400">
                  Scanning workspace source files and security exclusions...
                </div>
              )}
            </div>
          )}

          {/* STAGE 4: BACKUP VERIFIED */}
          {stage === 4 && completedBackup && (
            <div className="p-6 rounded-xl bg-neutral-900 border border-emerald-500/40 space-y-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 size={22} className="text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-white">
                    Initial Private Backup Verified on GitHub
                  </h3>
                  <p className="text-xs text-neutral-300">
                    Your source code, schemas, MCP implementation, and recovery guides are safely stored in your private repository at $0.00 cost.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-neutral-950 border border-neutral-800 space-y-1">
                  <div className="text-neutral-400">Private Repository</div>
                  <a
                    href={completedBackup.repoUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono font-semibold text-sky-300 hover:underline inline-flex items-center gap-1 break-all"
                  >
                    {completedBackup.owner}/{completedBackup.repoName} <ExternalLink size={12} />
                  </a>
                </div>
                <div className="p-3 rounded-xl bg-neutral-950 border border-neutral-800 space-y-1">
                  <div className="text-neutral-400">Commit ID</div>
                  {completedBackup.record.commitUrl ? (
                    <a
                      href={completedBackup.record.commitUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono font-semibold text-emerald-300 hover:underline inline-flex items-center gap-1"
                    >
                      <GitCommit size={13} /> {completedBackup.record.shortSha} <ExternalLink size={11} />
                    </a>
                  ) : (
                    <div className="font-mono font-semibold text-emerald-300">
                      {completedBackup.record.shortSha}
                    </div>
                  )}
                </div>
                <div className="p-3 rounded-xl bg-neutral-950 border border-neutral-800 space-y-1">
                  <div className="text-neutral-400">Backed Up</div>
                  <div className="font-mono font-semibold text-white tabular-nums">
                    {completedBackup.record.filesCount} source files · {completedBackup.record.excludedCount} excluded
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                {onOpenStorageAndBackups && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenStorageAndBackups();
                    }}
                    className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs whitespace-nowrap"
                  >
                    Open Storage &amp; Backups
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-semibold text-xs whitespace-nowrap"
                >
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
