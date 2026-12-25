import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  GitBranch,
  GitCommit,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Unlock,
  UploadCloud,
  Copy,
} from 'lucide-react';
import {
  disconnectGitHubApi,
  fetchGitHubCommitsApi,
  fetchGitHubStatus,
  fmtBytes,
  runGitHubBackupApi,
  testGitHubConnectionApi,
  updateGitHubBranchApi,
  updateGitHubPreferencesApi,
  type BranchCommitList,
  type GitHubStatusPayload,
} from '../utils/githubClient';

interface GitHubRepoPanelProps {
  onOpenWizard?: () => void;
  externalStatus?: GitHubStatusPayload | null;
  onStatusChanged?: (status: GitHubStatusPayload) => void;
}

export const GitHubRepoPanel: React.FC<GitHubRepoPanelProps> = ({
  onOpenWizard,
  externalStatus,
  onStatusChanged,
}) => {
  const [status, setStatus] = useState<GitHubStatusPayload | null>(externalStatus || null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState('');
  const [newBranchName, setNewBranchName] = useState('');
  const [showNewBranch, setShowNewBranch] = useState(false);
  const [showRestoreGuide, setShowRestoreGuide] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [remoteHistory, setRemoteHistory] = useState<BranchCommitList | null>(null);

  useEffect(() => {
    if (externalStatus) setStatus(externalStatus);
  }, [externalStatus]);

  const loadStatus = useCallback(async () => {
    const payload = await fetchGitHubStatus();
    if (payload) {
      setStatus(payload);
      onStatusChanged?.(payload);
    }
    return payload;
  }, [onStatusChanged]);

  const fetchCommits = useCallback(async () => {
    try {
      setRemoteHistory(await fetchGitHubCommitsApi());
    } catch {
      // Non-fatal while repo may not be initialized yet
    }
  }, []);

  useEffect(() => {
    void loadStatus().then((s) => {
      if (s?.connected) void fetchCommits();
    });
  }, [loadStatus, fetchCommits]);

  const handleTestConnection = async () => {
    setBusy('test');
    setErrorMsg(null);
    setNotice(null);
    try {
      const data = await testGitHubConnectionApi();
      if (data.status) {
        setStatus(data.status);
        onStatusChanged?.(data.status);
      }
      setNotice(
        data.repository?.exists
          ? `Verified @${data.account.login} · ${data.repository.private ? 'Private' : 'Public'} repo ${data.repository.fullName}.`
          : `Connected as @${data.account.login}. Use the Setup Wizard or Backup Now to create private repo "${data.repository.name}".`
      );
      if (data.repository?.exists) await fetchCommits();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Connection test failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleBackupNow = async () => {
    setBusy('backup');
    setErrorMsg(null);
    setNotice(null);
    try {
      const data = await runGitHubBackupApi({
        commitMessage,
        branch: status?.repository.activeBranch || 'main',
        triggeredBy: 'manual',
      });
      if (data.status) {
        setStatus(data.status);
        onStatusChanged?.(data.status);
      }
      setCommitMessage('');
      setNotice(
        `Committed ${data.record.shortSha} to ${data.repository.owner}/${data.repository.repoName}@${data.record.branch} (${data.record.filesCount} source files, ${data.record.excludedCount} excluded).`
      );
      await fetchCommits();
    } catch (err: any) {
      if (err?.statusPayload) {
        setStatus(err.statusPayload);
        onStatusChanged?.(err.statusPayload);
      }
      setErrorMsg(err?.message || 'GitHub backup failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleSwitchBranch = async (branch: string) => {
    setBusy('branch');
    setErrorMsg(null);
    try {
      const data = await updateGitHubBranchApi({ action: 'switch', branch });
      if (data.status) {
        setStatus(data.status);
        onStatusChanged?.(data.status);
      }
      await fetchCommits();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to switch branch.');
    } finally {
      setBusy(null);
    }
  };

  const handleCreateBranch = async () => {
    if (!newBranchName.trim()) return;
    setBusy('branch');
    setErrorMsg(null);
    try {
      const data = await updateGitHubBranchApi({
        action: 'create',
        branch: newBranchName.trim(),
        fromBranch: status?.repository.activeBranch || 'main',
      });
      if (data.status) {
        setStatus(data.status);
        onStatusChanged?.(data.status);
      }
      setNewBranchName('');
      setShowNewBranch(false);
      setNotice(`Created and switched to branch "${data.branch}".`);
      await fetchCommits();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to create branch.');
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnectConfirmed = async () => {
    setBusy('disconnect');
    setConfirmDisconnect(false);
    setErrorMsg(null);
    try {
      const data = await disconnectGitHubApi();
      if (data.status) {
        setStatus(data.status);
        onStatusChanged?.(data.status);
      }
      setRemoteHistory(null);
      setNotice('Disconnected from GitHub. Your private repository and commit history remain untouched.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to disconnect GitHub.');
    } finally {
      setBusy(null);
    }
  };

  const handleToggleAutoBackup = async (enabled: boolean) => {
    setErrorMsg(null);
    try {
      const data = await updateGitHubPreferencesApi({ autoBackupEnabled: enabled });
      if (data.status) {
        setStatus(data.status);
        onStatusChanged?.(data.status);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to update backup preference.');
    }
  };

  const repoSlug = status?.repository.owner
    ? `${status.repository.owner}/${status.repository.name}`
    : `<YOUR_USERNAME>/${status?.repository.name || 'cineforge-ai'}`;
  const cloneCommand = `git clone https://github.com/${repoSlug}.git && cd ${status?.repository.name || 'cineforge-ai'} && npm install`;

  const statusText = (() => {
    switch (status?.lastBackupStatus) {
      case 'succeeded':
        return { label: 'Backup Healthy', cls: 'text-emerald-300' };
      case 'backing_up':
        return { label: 'Backing Up', cls: 'text-sky-300' };
      case 'blocked_secret':
      case 'blocked_budget':
      case 'failed':
        return { label: 'Attention Needed', cls: 'text-rose-300' };
      case 'idle':
        return { label: 'Connected · Ready', cls: 'text-sky-300' };
      default:
        return { label: 'Not Connected', cls: 'text-amber-300' };
    }
  })();

  return (
    <div id="github-repository" className="bg-neutral-900 border border-neutral-800 rounded-2xl p-6 sm:p-8 space-y-6">
      {/* Provider Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-medium text-neutral-400 flex items-center gap-2">
            <span>GITHUB</span>
            <span aria-hidden="true">·</span>
            <span>Source Code &amp; Configuration</span>
            <span aria-hidden="true">·</span>
            <span className={statusText.cls}>{statusText.label}</span>
          </div>
          <h3 className="text-lg font-bold text-white flex items-center gap-2">
            <GitBranch size={18} className="text-violet-400" />
            Private Repository Source Backup
          </h3>
          <p className="text-xs text-neutral-300 leading-relaxed max-w-2xl">
            Backs up CINEFORGE AI source code, TypeScript types, schemas, MCP server, and recovery documentation to{' '}
            <span className="font-mono text-violet-300">{status?.repository.name || 'cineforge-ai'}</span> ($0.00 GitHub Free). Large media stays in Google Drive.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenWizard && (
            <button
              type="button"
              onClick={onOpenWizard}
              className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <ShieldCheck size={14} /> {status?.connected ? 'Open Setup Wizard' : 'Protect Project (Setup Wizard)'}
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs">
          {notice}
        </div>
      )}
      {(errorMsg || status?.lastError) && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs flex items-start gap-2">
          <AlertTriangle size={14} className="shrink-0 mt-0.5 text-rose-300" />
          <span>{errorMsg || status?.lastError}</span>
        </div>
      )}

      {/* Connection Summary */}
      {!status?.connected ? (
        <div className="p-4 rounded-xl bg-neutral-950 border border-neutral-800 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 max-w-xl">
            <div className="text-xs font-semibold text-white">
              GitHub account not connected yet
            </div>
            <p className="text-xs text-neutral-400">
              Use the guided Setup Wizard to authorize GitHub, locate or create your private{' '}
              <code className="font-mono text-violet-300">cineforge-ai</code> repository, review secret exclusions, and run your initial backup.
            </p>
          </div>
          {onOpenWizard && (
            <button
              type="button"
              onClick={onOpenWizard}
              className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs whitespace-nowrap"
            >
              Start Guided Setup
            </button>
          )}
        </div>
      ) : (
        <div className="p-4 rounded-xl bg-neutral-950 border border-neutral-800 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {status.account?.avatarUrl ? (
              <img
                src={status.account.avatarUrl}
                alt=""
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-full border border-neutral-700"
              />
            ) : (
              <div className="w-9 h-9 rounded-full bg-violet-500/20 text-violet-300 flex items-center justify-center font-bold text-xs">
                GH
              </div>
            )}
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs font-semibold text-white flex items-center gap-2 flex-wrap">
                <span>{status.account?.name || status.account?.login || 'GitHub Connected'}</span>
                {status.account?.login && (
                  <span className="font-mono text-violet-300">@{status.account.login}</span>
                )}
                <span className="text-neutral-400">
                  · {status.authMode === 'oauth' ? 'OAuth' : 'Server Secret'}
                </span>
              </div>
              <div className="text-xs text-neutral-400 flex items-center gap-1.5 truncate">
                {status.repository.isPrivate ? (
                  <Lock size={11} className="text-emerald-400 shrink-0" />
                ) : (
                  <Unlock size={11} className="text-rose-400 shrink-0" />
                )}
                {status.repository.url ? (
                  <a
                    href={status.repository.url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-sky-300 hover:underline inline-flex items-center gap-1 truncate"
                  >
                    {status.repository.owner}/{status.repository.name} <ExternalLink size={11} />
                  </a>
                ) : (
                  <span className="font-mono text-neutral-300">
                    {status.repository.owner ? `${status.repository.owner}/${status.repository.name}` : status.repository.name}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={handleTestConnection}
              className="px-3 py-1.5 rounded-lg bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-neutral-200 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw size={12} /> {busy === 'test' ? 'Checking...' : 'Verify Status'}
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => setConfirmDisconnect(true)}
              className="px-3 py-1.5 rounded-lg bg-rose-600/15 border border-rose-500/35 hover:bg-rose-600/25 text-rose-200 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
            >
              <LogOut size={12} /> Disconnect
            </button>
          </div>
        </div>
      )}

      {/* Confirm Disconnect Modal */}
      {confirmDisconnect && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/40 text-xs space-y-3">
          <div className="font-bold text-rose-200">Disconnect GitHub Backup Session?</div>
          <p className="text-neutral-200">
            Your private repository and commit history on GitHub will remain untouched.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDisconnectConfirmed}
              className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold whitespace-nowrap"
            >
              Confirm Disconnect
            </button>
            <button
              type="button"
              onClick={() => setConfirmDisconnect(false)}
              className="px-3.5 py-1.5 rounded-lg bg-neutral-800 text-neutral-200 whitespace-nowrap"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Key Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-3.5 rounded-xl bg-neutral-950 border border-neutral-800 space-y-1">
          <div className="text-neutral-400">Repository Status</div>
          <div className="font-mono font-bold text-white truncate">
            {status?.repository.name || 'cineforge-ai'} · {status?.repository.isPrivate !== false ? 'Private' : 'Public'}
          </div>
          <div className="text-neutral-500 truncate">
            Branch: <span className="font-mono text-violet-300">{status?.repository.activeBranch || 'main'}</span>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-neutral-950 border border-neutral-800 space-y-1">
          <div className="text-neutral-400">Latest Commit</div>
          <div className="font-mono font-bold text-emerald-300 truncate tabular-nums">
            {status?.latestCommit?.shortSha || 'None yet'}
          </div>
          <div className="text-neutral-500 truncate">
            {status?.latestCommit?.message || 'Run Backup Now to commit'}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-neutral-950 border border-neutral-800 space-y-1">
          <div className="text-neutral-400">Last Backup</div>
          <div className="font-semibold text-white truncate tabular-nums">
            {status?.lastBackupAt ? new Date(status.lastBackupAt).toLocaleString() : 'Never backed up'}
          </div>
          <div className="text-neutral-500 tabular-nums">
            {status?.backups.length ?? 0} backup run(s)
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-neutral-950 border border-neutral-800 space-y-1">
          <div className="text-neutral-400">Secret Guard</div>
          <div className="font-semibold text-emerald-300 tabular-nums">
            {status?.lastDryRun
              ? `${status.lastDryRun.secretFindings} leaks · ${status.lastDryRun.includedCount} files`
              : 'Fail-Closed Ready'}
          </div>
          <div className="text-neutral-500">Blocks secrets &amp; large media</div>
        </div>
      </div>

      {/* Backup Now + Branch Selector */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="text"
            value={commitMessage}
            onChange={(e) => setCommitMessage(e.target.value)}
            placeholder="Optional commit message (e.g. Milestone: Production backup)"
            className="flex-1 min-w-[220px] px-3.5 py-2 rounded-xl bg-neutral-950 border border-neutral-800 text-xs text-white placeholder:text-neutral-500 focus:outline-none focus:border-violet-500"
          />

          <button
            type="button"
            disabled={!status?.connected || Boolean(busy)}
            onClick={handleBackupNow}
            className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-40"
          >
            <UploadCloud size={14} /> {busy === 'backup' ? 'Backing Up...' : 'Backup Now'}
          </button>

          <button
            type="button"
            onClick={() => setShowRestoreGuide((v) => !v)}
            className="px-3.5 py-2 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-neutral-200 font-medium text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Terminal size={13} /> Recovery Guide
          </button>
        </div>

        {status?.connected && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-neutral-400">Active branch:</span>
            {remoteHistory && remoteHistory.branches.length > 0 ? (
              <select
                value={status.repository.activeBranch}
                onChange={(e) => void handleSwitchBranch(e.target.value)}
                disabled={Boolean(busy)}
                className="px-2.5 py-1 rounded-lg bg-neutral-950 border border-neutral-800 text-violet-300 font-mono text-xs"
              >
                {remoteHistory.branches.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="px-2.5 py-1 rounded-lg bg-neutral-950 border border-neutral-800 text-violet-300 font-mono">
                {status.repository.activeBranch}
              </span>
            )}

            {!showNewBranch ? (
              <button
                type="button"
                onClick={() => setShowNewBranch(true)}
                className="px-2.5 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 text-xs inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Plus size={11} /> New Branch
              </button>
            ) : (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newBranchName}
                  onChange={(e) => setNewBranchName(e.target.value)}
                  placeholder="backup/release-v1"
                  className="px-2.5 py-1 rounded-lg bg-neutral-950 border border-neutral-700 text-white font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={handleCreateBranch}
                  disabled={Boolean(busy)}
                  className="px-2.5 py-1 rounded-lg bg-violet-600 text-white font-semibold text-xs whitespace-nowrap"
                >
                  Create
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewBranch(false)}
                  className="px-2 py-1 rounded-lg bg-neutral-800 text-neutral-300 text-xs whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Conservative Auto-Backup Option */}
      {status && (
        <label className="p-3.5 rounded-xl bg-neutral-950 border border-neutral-800 flex items-start gap-2.5 cursor-pointer text-xs">
          <input
            type="checkbox"
            checked={status.autoBackup.enabled}
            onChange={(e) => void handleToggleAutoBackup(e.target.checked)}
            className="mt-0.5 accent-violet-500"
          />
          <div>
            <div className="font-semibold text-white">
              Enable Conservative Auto-Backup (Disabled by default · max {status.autoBackup.maxDaily}/day, {status.autoBackup.cooldownMinutes}m cooldown)
            </div>
            <div className="text-neutral-400">
              Runs the pre-push secret scan before every commit and never uses Git LFS or GitHub Actions.
            </div>
          </div>
        </label>
      )}

      {/* Recovery Instructions */}
      {showRestoreGuide && (
        <div className="p-4 rounded-xl bg-neutral-950 border border-neutral-800 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="font-semibold text-violet-200 flex items-center gap-1.5">
              <Terminal size={14} /> Source Clone &amp; Project Recovery
            </div>
            <button
              type="button"
              onClick={() => void navigator.clipboard?.writeText(cloneCommand)}
              className="px-2.5 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Copy size={11} /> Copy Command
            </button>
          </div>
          <pre className="p-3 rounded-lg bg-black/70 border border-neutral-800 font-mono text-[11px] text-emerald-300 overflow-x-auto">
{`git clone https://github.com/${repoSlug}.git
cd ${status?.repository.name || 'cineforge-ai'}
npm install && cp .env.example .env
# Then restore production media & canonical cast from Settings → Storage & Backups (Google Drive / ZIP)`}
          </pre>
        </div>
      )}

      {/* Backup & Commit History */}
      {((remoteHistory?.commits.length ?? 0) > 0 || (status?.backups.length ?? 0) > 0) && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-neutral-300">Backup History</div>
          <div className="space-y-1.5 max-h-48 overflow-y-auto custom-scrollbar">
            {(status?.backups || []).slice(0, 6).map((b) => (
              <div
                key={b.id}
                className="p-2.5 rounded-xl bg-neutral-950 border border-neutral-800 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0 flex items-center gap-2">
                  <GitCommit size={13} className="text-violet-400 shrink-0" />
                  <span className="font-mono text-emerald-300 shrink-0 tabular-nums">{b.shortSha || '—'}</span>
                  <span className="text-white truncate">{b.message}</span>
                  <span className="text-neutral-500 hidden sm:inline shrink-0 tabular-nums">
                    {fmtBytes(b.totalBytes)}
                  </span>
                </div>
                {b.commitUrl ? (
                  <a
                    href={b.commitUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sky-300 hover:underline shrink-0 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    View <ExternalLink size={10} />
                  </a>
                ) : (
                  <span className="text-neutral-400 shrink-0">{b.status}</span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Zero-Budget Footer */}
      <div className="pt-2 border-t border-neutral-800 text-xs text-neutral-400 flex items-center gap-2">
        <ShieldCheck size={14} className="text-emerald-400 shrink-0" />
        <span>
          {status?.zeroBudgetGuarantee || '$0.00 max charge — uses GitHub Free private repository REST API only.'}
        </span>
      </div>
    </div>
  );
};
