import React, { useEffect, useState } from 'react';
import {
  Cloud,
  CloudOff,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Archive,
  FolderSync,
  LogOut,
  RotateCcw,
  HardDrive,
  Upload,
} from 'lucide-react';
import type { LocationProfile, Project } from '../types';
import {
  disconnectGoogleDriveLocally,
  driveApiFetch,
  revokeAndDisconnectGoogleDrive,
  signInWithGoogleDrive,
  subscribeDriveAuth,
  type DriveAuthState,
} from '../utils/driveAuth';

interface StorageDrivePanelProps {
  currentProject?: Project;
  locations: LocationProfile[];
  onRestoreProject?: (proj: Project, locations: LocationProfile[]) => void;
}

interface DriveBackupRow {
  id: string;
  projectId: string;
  projectTitle: string;
  fileName: string;
  driveFileId: string;
  sizeBytes: number;
  sha256: string;
  embeddedAssetsCount: number;
  canonicalCharactersCount: number;
  createdAt: string;
  verified: boolean;
}

interface LocalDriveSummary {
  scope: string;
  scopeDescription: string;
  zeroBudgetGuarantee: string;
  rootFolderId: string | null;
  connectedAccountEmail: string | null;
  connectedAccountName: string | null;
  storedProjectsCount: number;
  totalLocalProjectsCount: number;
  uploadedAssetsCount: number;
  ephemeralLocalAssetsCount: number;
  pendingUploadsCount: number;
  failedUploadsCount: number;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  lastSyncSummary: string | null;
  lastQuotaSnapshot: {
    limitBytes: number | null;
    usageBytes: number;
    usageInDriveBytes: number;
    usageInTrashBytes: number;
    remainingBytes: number | null;
    unlimited: boolean;
    capturedAt: string;
  } | null;
  lastMeasuredFolderBytes: number | null;
  lastMeasuredFolderFiles: number | null;
  preferences: {
    autoSyncEnabled: boolean;
    allowLargeVideos: boolean;
    warnLowQuotaPercent: number;
  };
  backups: DriveBackupRow[];
  failedQueueItems: Array<{ id: string; label: string; lastError?: string; updatedAt: string }>;
}

interface RestorePreview {
  fileName: string;
  sizeBytes: number;
  sha256: string;
  projectTitle: string;
  charactersCount: number;
  canonicalLockedCount: number;
  scenesCount: number;
  assetsInArchiveCount: number;
  warnings: string[];
  driveFileId: string;
}

function fmtBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return 'Unavailable';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export const StorageDrivePanel: React.FC<StorageDrivePanelProps> = ({
  currentProject,
  locations,
  onRestoreProject,
}) => {
  const [authState, setAuthState] = useState<DriveAuthState>({
    connected: false,
    reauthRequired: false,
    user: null,
  });
  const [summary, setSummary] = useState<LocalDriveSummary | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [rwResult, setRwResult] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [restorePreview, setRestorePreview] = useState<RestorePreview | null>(null);
  const [syncProgress, setSyncProgress] = useState<{ label: string; percent: number } | null>(null);

  const loadLocalSummary = async () => {
    const res = await fetch('/api/drive/status');
    if (res.ok) setSummary(await res.json());
  };

  useEffect(() => {
    const unsub = subscribeDriveAuth(setAuthState);
    void loadLocalSummary();
    return unsub;
  }, []);

  const refreshLiveAccount = async (measureFolder = true) => {
    const res = await driveApiFetch('/api/drive/account', {
      method: 'POST',
      body: JSON.stringify({ measureFolder }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to read Google Drive quota.');
    if (data.summary) setSummary(data.summary);
  };

  const handleConnect = async () => {
    setBusy('connect');
    setErrorMsg(null);
    setNotice(null);
    try {
      await signInWithGoogleDrive();
      await refreshLiveAccount(true);
      setNotice('Connected to Google Drive using your existing free storage quota (drive.file scope).');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Google Drive sign-in was cancelled or failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = async () => {
    setBusy('disconnect');
    await disconnectGoogleDriveLocally();
    setNotice('Disconnected from Google Drive locally. None of your Drive files were deleted.');
    setBusy(null);
    void loadLocalSummary();
  };

  const handleRevokeConfirmed = async () => {
    setBusy('revoke');
    setConfirmRevoke(false);
    const res = await revokeAndDisconnectGoogleDrive();
    setNotice(
      res.revoked
        ? 'Google Drive access revoked cleanly. All existing files inside your CINEFORGE AI folder remain untouched.'
        : 'Disconnected locally. To revoke permissions completely, you can also remove CINEFORGE AI under Google Account → Third-party access. No Drive files were deleted.'
    );
    setBusy(null);
    void loadLocalSummary();
  };

  const handleTestRw = async () => {
    setBusy('rw');
    setErrorMsg(null);
    setRwResult(null);
    setSyncProgress({ label: 'Running Drive read/write verification...', percent: 35 });
    try {
      const res = await driveApiFetch('/api/drive/test-rw', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Read/Write test failed.');
      setSyncProgress({ label: 'Refreshing Drive quota...', percent: 85 });
      setRwResult(
        `Read/Write PASSED: Created & verified "${data.testFileName}" (SHA-256 match: ${data.sha256Verified}) inside CINEFORGE AI and deleted the temp check file.`
      );
      await refreshLiveAccount(true);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Drive Read/Write test failed.');
    } finally {
      setSyncProgress(null);
      setBusy(null);
    }
  };

  const handleSyncNow = async () => {
    if (!currentProject) return;
    setBusy('sync');
    setErrorMsg(null);
    setNotice(null);
    setSyncProgress({ label: `Syncing "${currentProject.title}" to Google Drive...`, percent: 30 });
    try {
      const res = await driveApiFetch('/api/drive/sync-project', {
        method: 'POST',
        body: JSON.stringify({
          project: currentProject,
          locations,
          includeEphemeralAssets: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sync failed.');
      setSyncProgress({ label: 'Verifying checksums & updating folder quota...', percent: 85 });
      if (data.summary) setSummary(data.summary);
      setNotice(
        `Synced "${currentProject.title}" to Google Drive: ${data.uploadedCount} uploaded, ${data.deduplicatedCount} deduplicated, ${data.versionsPreserved} previous version(s) preserved${data.failed?.length ? `, ${data.failed.length} failed` : ''}.`
      );
      await refreshLiveAccount(true);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Sync to Google Drive failed.');
    } finally {
      setSyncProgress(null);
      setBusy(null);
    }
  };

  const handleRetryFailedQueue = async () => {
    setBusy('retry');
    setErrorMsg(null);
    setNotice(null);
    setSyncProgress({ label: 'Retrying failed Google Drive upload queue...', percent: 35 });
    try {
      const res = await driveApiFetch('/api/drive/retry-queue', {
        method: 'POST',
        body: JSON.stringify({
          projects: currentProject ? [currentProject] : undefined,
          locations,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Retry failed.');
      setSyncProgress({ label: 'Updating Drive sync status...', percent: 85 });
      if (data.summary) setSummary(data.summary);
      setNotice(
        `Retried ${data.retriedProjects} project(s): ${data.uploadedCount} file(s) uploaded, ${data.remainingFailedCount} failed item(s) remaining.`
      );
      await refreshLiveAccount(true);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to retry Drive upload queue.');
    } finally {
      setSyncProgress(null);
      setBusy(null);
    }
  };

  const handleBackupZip = async () => {
    if (!currentProject) return;
    setBusy('backup');
    setErrorMsg(null);
    setNotice(null);
    setSyncProgress({ label: `Building & uploading "${currentProject.title}" ZIP backup...`, percent: 35 });
    try {
      const res = await driveApiFetch('/api/drive/backup-zip', {
        method: 'POST',
        body: JSON.stringify({ project: currentProject, locations }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Backup upload failed.');
      setSyncProgress({ label: 'Verifying Drive backup integrity...', percent: 85 });
      if (data.summary) setSummary(data.summary);
      setNotice(
        `Verified full ZIP backup "${data.backup.fileName}" stored in Google Drive (${fmtBytes(data.backup.sizeBytes)}, ${data.backup.canonicalCharactersCount} canonical character lock(s) preserved).`
      );
      await refreshLiveAccount(true);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Drive ZIP backup failed.');
    } finally {
      setSyncProgress(null);
      setBusy(null);
    }
  };

  const handlePreviewRestore = async (driveFileId: string) => {
    setBusy('preview');
    setErrorMsg(null);
    try {
      const res = await driveApiFetch('/api/drive/restore-preview', {
        method: 'POST',
        body: JSON.stringify({ driveFileId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not preview Drive backup.');
      setRestorePreview({ ...data.preview, driveFileId });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load restore preview.');
    } finally {
      setBusy(null);
    }
  };

  const handleConfirmRestore = async () => {
    if (!restorePreview) return;
    setBusy('restore');
    setErrorMsg(null);
    setSyncProgress({ label: `Downloading & restoring "${restorePreview.projectTitle}" from Drive...`, percent: 45 });
    try {
      const res = await driveApiFetch('/api/drive/restore-confirm', {
        method: 'POST',
        body: JSON.stringify({
          driveFileId: restorePreview.driveFileId,
          persistToServerStore: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Restore failed.');
      setSyncProgress({ label: 'Finalizing restored project state...', percent: 90 });
      onRestoreProject?.(data.project, data.locations || []);
      setNotice(
        `Restored "${data.project.title}" into a fresh project instance from Google Drive (${data.restoredAssets?.length || 0} asset(s), SHA-256 verified).`
      );
      setRestorePreview(null);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Drive restore failed.');
    } finally {
      setSyncProgress(null);
      setBusy(null);
    }
  };

  const handleTogglePref = async (key: 'autoSyncEnabled' | 'allowLargeVideos', value: boolean) => {
    const res = await fetch('/api/drive/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [key]: value }),
    });
    if (res.ok) setSummary(await res.json());
  };

  const quota = summary?.lastQuotaSnapshot;
  const pctUsed =
    quota && !quota.unlimited && quota.limitBytes && quota.limitBytes > 0
      ? Math.min(100, Math.round((quota.usageBytes / quota.limitBytes) * 1000) / 10)
      : null;
  const lowQuota = pctUsed !== null && pctUsed >= (summary?.preferences.warnLowQuotaPercent || 85);

  return (
    <div className="bg-neutral-900 border border-sky-500/35 rounded-3xl p-8 space-y-6 shadow-xl">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-medium text-neutral-400 flex items-center gap-2">
            <span>GOOGLE DRIVE</span>
            <span aria-hidden="true">·</span>
            <span>Production Assets, Video &amp; Audio, Full ZIP Backups</span>
            <span aria-hidden="true">·</span>
            <span
              className={
                authState.connected
                  ? 'text-emerald-300'
                  : authState.reauthRequired
                  ? 'text-amber-300'
                  : 'text-neutral-300'
              }
            >
              {authState.connected
                ? 'Connected'
                : authState.reauthRequired
                ? 'Reconnect Required'
                : 'Local Only'}
            </span>
          </div>
          <h3 className="text-lg font-bold text-white flex items-center gap-2">
            {authState.connected ? (
              <Cloud size={18} className="text-emerald-400" />
            ) : (
              <CloudOff size={18} className="text-amber-400" />
            )}
            Google Drive Persistent Asset Storage
          </h3>
          <p className="text-xs text-neutral-300 leading-relaxed max-w-2xl">
            Stores project files, scripts, canonical actor references, video/audio media, and verified ZIP backups in your personal{' '}
            <code className="font-mono text-sky-300">CINEFORGE AI/</code> Drive folder using your existing free Google Drive quota ($0.00 max charge). Narrow{' '}
            <code className="font-mono text-sky-300">drive.file</code> access only touches files created by this app.
          </p>
        </div>

        <span
          className={`px-3 py-1.5 rounded-xl border text-[11px] font-bold shrink-0 ${
            authState.connected
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : authState.reauthRequired
              ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
              : 'bg-amber-500/10 border-amber-500/35 text-amber-300'
          }`}
        >
          {authState.connected
            ? 'DRIVE CONNECTED'
            : authState.reauthRequired
            ? 'RECONNECT REQUIRED'
            : 'LOCAL / NOT BACKED UP'}
        </span>
      </div>

      {notice && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs">
          {notice}
        </div>
      )}
      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs">
          {errorMsg}
        </div>
      )}
      {rwResult && (
        <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-200 text-xs">
          {rwResult}
        </div>
      )}

      {lowQuota && (
        <div className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-100 text-xs flex items-start gap-2.5">
          <AlertTriangle size={15} className="text-rose-300 shrink-0 mt-0.5" />
          <span>
            Google Drive storage is at <strong>{pctUsed}%</strong>. Uploads will halt automatically before exhaustion so no files are lost. No paid storage will ever be purchased.
          </span>
        </div>
      )}

      {/* Connect / Account Bar */}
      {!authState.connected ? (
        <div className="p-5 rounded-2xl bg-neutral-950 border border-neutral-800 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 max-w-xl">
            <div className="text-xs font-bold text-white">
              {authState.reauthRequired
                ? 'Your Drive session expired — reconnect to resume syncing'
                : 'Connect Google Drive for persistent zero-cost storage'}
            </div>
            <p className="text-[11px] text-neutral-400">
              Permissions requested: <code className="font-mono text-sky-300">drive.file</code> (create and manage only CINEFORGE AI files — cannot read your other private Drive files). Tokens stay strictly in memory and are never saved to browser storage, logs, or exported bundles.
            </p>
          </div>

          <button
            type="button"
            onClick={handleConnect}
            disabled={busy === 'connect'}
            className="inline-flex items-center gap-2.5 px-4 py-2.5 rounded-full bg-white hover:bg-neutral-100 text-[#1f1f1f] border border-[#747775]/40 text-xs font-semibold shadow-sm transition-colors disabled:opacity-60"
          >
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            {busy === 'connect'
              ? 'Connecting...'
              : authState.reauthRequired
              ? 'Reconnect Google Drive'
              : 'Sign in with Google'}
          </button>
        </div>
      ) : (
        <div className="p-4 rounded-2xl bg-neutral-950 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {authState.user?.photoURL ? (
              <img
                src={authState.user.photoURL}
                alt=""
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-full border border-neutral-700"
              />
            ) : (
              <div className="w-9 h-9 rounded-full bg-emerald-500/20 text-emerald-300 flex items-center justify-center font-bold text-xs">
                GD
              </div>
            )}
            <div className="min-w-0">
              <div className="text-xs font-bold text-white truncate">
                {authState.user?.displayName || summary?.connectedAccountName || 'Google Account'}
              </div>
              <div className="text-[11px] text-neutral-400 truncate">
                {authState.user?.email || summary?.connectedAccountEmail}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={handleTestRw}
              className="px-3 py-1.5 rounded-lg bg-neutral-800 border border-sky-500/40 hover:bg-neutral-700 text-sky-200 text-xs font-semibold"
            >
              {busy === 'rw' ? 'Testing...' : 'Test Read/Write'}
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={handleDisconnect}
              className="px-3 py-1.5 rounded-lg bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-neutral-200 text-xs font-semibold inline-flex items-center gap-1"
            >
              <LogOut size={12} /> Disconnect
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => setConfirmRevoke(true)}
              className="px-3 py-1.5 rounded-lg bg-rose-600/15 border border-rose-500/35 hover:bg-rose-600/25 text-rose-200 text-xs font-semibold"
            >
              Revoke Access
            </button>
          </div>
        </div>
      )}

      {/* Revoke Confirmation Modal (never deletes Drive files) */}
      {confirmRevoke && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/40 text-xs space-y-3">
          <div className="font-bold text-rose-200">
            Revoke CINEFORGE AI&apos;s Google Drive permission?
          </div>
          <p className="text-neutral-200">
            This revokes the active Drive token and disconnects your account. <strong>None of your existing files or backups in Google Drive will be deleted.</strong>
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRevokeConfirmed}
              className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold"
            >
              Confirm Revoke
            </button>
            <button
              type="button"
              onClick={() => setConfirmRevoke(false)}
              className="px-3 py-1.5 rounded-lg bg-neutral-800 text-neutral-200"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Storage Quota & Metrics Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-3.5 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1">
          <div className="text-[10px] uppercase font-semibold text-neutral-400">Drive Quota</div>
          <div className="font-bold text-white">
            {quota ? (quota.unlimited ? 'Unlimited / Shared' : fmtBytes(quota.limitBytes)) : 'Not fetched'}
          </div>
          <div className="text-[10px] text-neutral-500">
            {quota ? `Used: ${fmtBytes(quota.usageBytes)}` : 'Connect Drive to check'}
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1">
          <div className="text-[10px] uppercase font-semibold text-neutral-400">Remaining Space</div>
          <div className={`font-bold ${lowQuota ? 'text-rose-300' : 'text-emerald-300'}`}>
            {quota ? (quota.unlimited ? 'N/A' : fmtBytes(quota.remainingBytes)) : 'Unavailable'}
          </div>
          {pctUsed !== null && (
            <div className="w-full h-1.5 rounded-full bg-neutral-800 overflow-hidden mt-1">
              <div
                className={`h-full ${lowQuota ? 'bg-rose-500' : 'bg-emerald-500'}`}
                style={{ width: `${Math.max(2, pctUsed)}%` }}
              />
            </div>
          )}
        </div>

        <div className="p-3.5 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1">
          <div className="text-[10px] uppercase font-semibold text-neutral-400">CINEFORGE Folder</div>
          <div className="font-bold text-sky-300">
            {summary?.lastMeasuredFolderBytes !== null && summary?.lastMeasuredFolderBytes !== undefined
              ? fmtBytes(summary.lastMeasuredFolderBytes)
              : 'Not measured'}
          </div>
          <div className="text-[10px] text-neutral-500">
            {summary?.uploadedAssetsCount ?? 0} verified file(s) tracked
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-1">
          <div className="text-[10px] uppercase font-semibold text-neutral-400">Projects / Queue</div>
          <div className="font-bold text-white">
            {summary?.storedProjectsCount ?? 0} / {summary?.totalLocalProjectsCount ?? 0} synced
          </div>
          <div className="text-[10px] text-neutral-500">
            {summary?.pendingUploadsCount ?? 0} pending • {summary?.failedUploadsCount ?? 0} failed
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!authState.connected || !currentProject || Boolean(busy)}
          onClick={handleSyncNow}
          className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs inline-flex items-center gap-2 disabled:opacity-40"
        >
          <FolderSync size={14} /> {busy === 'sync' ? 'Syncing...' : 'Sync Project Now'}
        </button>
        <button
          type="button"
          disabled={!authState.connected || !currentProject || Boolean(busy)}
          onClick={handleBackupZip}
          className="px-4 py-2 rounded-xl bg-neutral-800 border border-emerald-500/40 hover:bg-neutral-700 text-emerald-200 font-semibold text-xs inline-flex items-center gap-2 disabled:opacity-40"
        >
          <Archive size={14} /> {busy === 'backup' ? 'Backing up...' : 'Backup Full Project (.zip) to Drive'}
        </button>
        <button
          type="button"
          disabled={!authState.connected || Boolean(busy)}
          onClick={() => void refreshLiveAccount(true).catch((e) => setErrorMsg(e.message))}
          className="px-3.5 py-2 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-neutral-200 font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-40"
        >
          <RefreshCw size={13} /> Refresh Quota
        </button>
        {(summary?.ephemeralLocalAssetsCount ?? 0) > 0 && authState.connected && (
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={handleSyncNow}
            className="px-3.5 py-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-40"
          >
            <Upload size={13} /> Migrate {summary?.ephemeralLocalAssetsCount} Temp Asset(s)
          </button>
        )}
        {(summary?.failedUploadsCount ?? 0) > 0 && (
          <button
            type="button"
            disabled={!authState.connected || Boolean(busy)}
            onClick={handleRetryFailedQueue}
            className="px-3.5 py-2 rounded-xl bg-rose-500/15 border border-rose-500/40 hover:bg-rose-500/25 text-rose-200 font-semibold text-xs inline-flex items-center gap-1.5 disabled:opacity-40"
          >
            <RotateCcw size={13} />
            {busy === 'retry'
              ? 'Retrying Queue...'
              : `Retry Failed Uploads (${summary?.failedUploadsCount ?? 0})`}
          </button>
        )}
      </div>

      {/* Upload / Sync Progress Indicator */}
      {syncProgress && (
        <div className="p-3.5 rounded-xl bg-neutral-950 border border-sky-500/40 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2 text-sky-200 font-medium">
            <span>{syncProgress.label}</span>
            <span className="font-mono text-[11px]">{syncProgress.percent}%</span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-neutral-800 overflow-hidden">
            <div
              className="h-full bg-sky-500 transition-all duration-300"
              style={{ width: `${syncProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      {/* Failed Upload Queue Details */}
      {(summary?.failedQueueItems?.length ?? 0) > 0 && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/35 space-y-2 text-xs">
          <div className="font-bold text-rose-200 flex items-center gap-1.5">
            <AlertTriangle size={14} className="shrink-0" />
            Failed Upload Queue ({summary!.failedQueueItems.length})
          </div>
          <div className="space-y-1">
            {summary!.failedQueueItems.map((item) => (
              <div key={item.id} className="text-[11px] text-rose-100/90 flex items-center justify-between gap-2">
                <span className="font-mono truncate">{item.label}</span>
                <span className="text-rose-300 truncate">{item.lastError || 'Upload failed'}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sync Preferences */}
      {summary && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <label className="p-3.5 rounded-xl bg-neutral-950 border border-neutral-800 flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={summary.preferences.autoSyncEnabled}
              onChange={(e) => handleTogglePref('autoSyncEnabled', e.target.checked)}
              className="mt-0.5 accent-sky-500"
            />
            <div>
              <div className="font-semibold text-white">Auto-Sync Changes to Drive</div>
              <div className="text-[11px] text-neutral-400">
                Debounced background sync while connected. Preserves previous versions of scripts &amp; canonical actor references.
              </div>
            </div>
          </label>
          <label className="p-3.5 rounded-xl bg-neutral-950 border border-neutral-800 flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={summary.preferences.allowLargeVideos}
              onChange={(e) => handleTogglePref('allowLargeVideos', e.target.checked)}
              className="mt-0.5 accent-amber-500"
            />
            <div>
              <div className="font-semibold text-white">Allow Large Video Uploads (&gt;10 MB)</div>
              <div className="text-[11px] text-neutral-400">
                Disabled by default so your free Drive storage isn&apos;t silently filled by large video renders.
              </div>
            </div>
          </label>
        </div>
      )}

      {/* Last Sync Summary */}
      <div className="p-3.5 rounded-xl bg-neutral-950 border border-neutral-800 text-xs flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-neutral-300">
          {summary?.lastSyncAt ? (
            <CheckCircle2 size={14} className="text-emerald-400 shrink-0" />
          ) : (
            <HardDrive size={14} className="text-amber-400 shrink-0" />
          )}
          <span>
            {summary?.lastSyncSummary ||
              'No Google Drive synchronization recorded yet. Changes are stored locally and NOT backed up to Drive.'}
          </span>
        </div>
        {summary?.lastSyncAt && (
          <span className="text-[10px] font-mono text-neutral-500">
            Last sync: {new Date(summary.lastSyncAt).toLocaleString()}
          </span>
        )}
      </div>

      {/* Backup History & Restore Preview */}
      <div className="space-y-2.5">
        <div className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
          Drive Backup History ({summary?.backups.length ?? 0})
        </div>
        {(summary?.backups.length ?? 0) === 0 ? (
          <p className="text-xs text-neutral-500">
            No Google Drive ZIP backups created yet. Connect Drive and click &quot;Backup Full Project (.zip) to Drive&quot;.
          </p>
        ) : (
          <div className="space-y-2">
            {summary!.backups.map((b) => (
              <div
                key={b.id}
                className="p-3 rounded-xl bg-neutral-950 border border-neutral-800 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-semibold text-white truncate">{b.fileName}</div>
                  <div className="text-[10px] text-neutral-400">
                    {new Date(b.createdAt).toLocaleString()} • {fmtBytes(b.sizeBytes)} •{' '}
                    {b.embeddedAssetsCount} asset(s) • {b.canonicalCharactersCount} canonical lock(s)
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!authState.connected || Boolean(busy)}
                  onClick={() => handlePreviewRestore(b.driveFileId)}
                  className="px-3 py-1.5 rounded-lg bg-neutral-800 border border-sky-500/40 hover:bg-neutral-700 text-sky-200 font-semibold text-xs inline-flex items-center gap-1 disabled:opacity-40"
                >
                  <RotateCcw size={12} /> Preview Restore
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Restore Preview Confirmation Modal */}
      {restorePreview && (
        <div className="p-4 rounded-2xl bg-sky-500/10 border border-sky-500/40 text-xs space-y-3">
          <div className="font-bold text-sky-200">
            Confirm Restore from Google Drive: &quot;{restorePreview.projectTitle}&quot;
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-neutral-200">
            <div>Archive: <span className="font-mono">{fmtBytes(restorePreview.sizeBytes)}</span></div>
            <div>Characters: <strong>{restorePreview.charactersCount}</strong></div>
            <div>Identity Locks: <strong>{restorePreview.canonicalLockedCount}</strong></div>
            <div>Assets: <strong>{restorePreview.assetsInArchiveCount}</strong></div>
          </div>
          <p className="text-[11px] text-neutral-300">
            SHA-256: <code className="font-mono text-sky-300">{restorePreview.sha256.slice(0, 20)}...</code> — restores into a fresh project instance without overwriting existing projects.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy === 'restore'}
              onClick={handleConfirmRestore}
              className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold"
            >
              {busy === 'restore' ? 'Restoring...' : 'Confirm Restore'}
            </button>
            <button
              type="button"
              onClick={() => setRestorePreview(null)}
              className="px-3.5 py-1.5 rounded-lg bg-neutral-800 text-neutral-200"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Zero-Budget & Architecture Safeguards Note */}
      <div className="p-3.5 rounded-xl bg-neutral-950/70 border border-neutral-800 text-[11px] text-neutral-400 flex items-start gap-2.5 leading-relaxed">
        <ShieldCheck size={14} className="text-emerald-400 shrink-0 mt-0.5" />
        <span>
          <strong className="text-neutral-200">Zero-Budget Guarantees:</strong> Uses your personal Google Drive storage quota ($0.00 max charge). Never creates paid Cloud Storage buckets, never enables billing, never uploads duplicate SHA-256 bytes, preserves prior versions of canonical references/scripts, and keeps existing ZIP export/restore independent. Project records remain in the app database (<code className="font-mono">store.json</code> / IndexedDB) with stable Drive file IDs.
        </span>
      </div>
    </div>
  );
};
