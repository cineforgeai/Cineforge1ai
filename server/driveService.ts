import crypto from 'node:crypto';
import {
  buildAssetManifest,
  buildProjectZipBuffer,
  listLocalAssets,
  readLocalAsset,
  restoreProjectFromZipBuffer,
} from './assets';
import { recordAuditLog } from './security';
import {
  loadStore,
  mutateStore,
  type DriveBackupRecord,
  type DriveFileRecord,
  type DriveStorageMeta,
  type StoredProject,
} from './store';
import type { LocationProfile, Project } from '../src/types';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const DRIVE_ROOT_NAME = 'CINEFORGE AI';
export const DRIVE_PROJECTS_FOLDER_NAME = 'Projects';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const LARGE_VIDEO_CONSENT_BYTES = 10 * 1024 * 1024; // 10 MB
const RESUMABLE_THRESHOLD_BYTES = 4 * 1024 * 1024; // 4 MB
const QUOTA_SAFETY_BUFFER_BYTES = 1 * 1024 * 1024; // 1 MB buffer before refusing upload

export class DriveApiError extends Error {
  status: number;
  code: string;
  reauthRequired: boolean;
  quotaExceeded: boolean;

  constructor(params: {
    message: string;
    status: number;
    code?: string;
    reauthRequired?: boolean;
    quotaExceeded?: boolean;
  }) {
    super(params.message);
    this.name = 'DriveApiError';
    this.status = params.status;
    this.code = params.code || 'DRIVE_API_ERROR';
    this.reauthRequired = Boolean(params.reauthRequired);
    this.quotaExceeded = Boolean(params.quotaExceeded);
  }
}

export function extractBearerToken(authHeader?: string): string {
  const raw = String(authHeader || '').trim();
  if (!raw.toLowerCase().startsWith('bearer ')) {
    throw new DriveApiError({
      message: 'Google Drive access token missing. Please connect Google Drive first.',
      status: 401,
      code: 'DRIVE_TOKEN_MISSING',
      reauthRequired: true,
    });
  }
  const token = raw.slice(7).trim();
  if (!token || token.length < 16) {
    throw new DriveApiError({
      message: 'Invalid Google Drive access token format.',
      status: 401,
      code: 'DRIVE_TOKEN_INVALID',
      reauthRequired: true,
    });
  }
  return token;
}

function escapeDriveQueryValue(val: string): string {
  return String(val || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function sanitizeDriveName(name: string): string {
  return String(name || 'Untitled')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 110) || 'Untitled';
}

export function computeSha256Hex(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function computeMd5Hex(buffer: Buffer): string {
  return crypto.createHash('md5').update(buffer).digest('hex');
}

export function ensureDriveMeta(): DriveStorageMeta {
  const store = loadStore();
  if (!store.driveMeta) {
    return mutateStore((s) => {
      s.driveMeta = {
        folderMap: {},
        preferences: {
          autoSyncEnabled: true,
          allowLargeVideos: false,
          warnLowQuotaPercent: 85,
        },
        files: [],
        backups: [],
        syncQueue: [],
      };
      return structuredClone(s.driveMeta);
    });
  }
  return store.driveMeta;
}

async function driveFetch(
  accessToken: string,
  url: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${accessToken}`);
  const res = await fetch(url, { ...init, headers });

  if (res.status === 401) {
    throw new DriveApiError({
      message: 'Your Google Drive session has expired. Please reconnect Google Drive (your pending uploads are preserved).',
      status: 401,
      code: 'DRIVE_TOKEN_EXPIRED',
      reauthRequired: true,
    });
  }

  if (!res.ok && res.status !== 308) {
    const errText = await res.text().catch(() => '');
    let errMsg = `Google Drive API error (HTTP ${res.status}).`;
    let quotaExceeded = false;
    try {
      const parsed = JSON.parse(errText);
      const reason = parsed?.error?.errors?.[0]?.reason || parsed?.error?.status || '';
      errMsg = parsed?.error?.message || errMsg;
      if (
        reason === 'storageQuotaExceeded' ||
        reason === 'userRateLimitExceeded' && errMsg.toLowerCase().includes('storage') ||
        errMsg.toLowerCase().includes('storage quota')
      ) {
        quotaExceeded = true;
      }
    } catch {
      if (errText) errMsg = `${errMsg} ${errText.slice(0, 180)}`;
    }
    throw new DriveApiError({
      message: errMsg,
      status: quotaExceeded ? 507 : res.status,
      code: quotaExceeded ? 'DRIVE_QUOTA_EXHAUSTED' : 'DRIVE_API_ERROR',
      quotaExceeded,
    });
  }

  return res;
}

export interface DriveAccountQuotaInfo {
  user: {
    displayName: string;
    emailAddress: string;
    photoLink?: string;
  };
  quota: {
    limitBytes: number | null;
    usageBytes: number;
    usageInDriveBytes: number;
    usageInTrashBytes: number;
    remainingBytes: number | null;
    unlimited: boolean;
    percentUsed: number | null;
    lowQuotaWarning: boolean;
  };
  cineforgeFolder: {
    rootFolderId: string | null;
    measuredBytes: number;
    measuredFileCount: number;
    note: string;
  };
}

export async function getDriveAccountAndQuota(
  accessToken: string,
  options?: { measureFolder?: boolean }
): Promise<DriveAccountQuotaInfo> {
  const res = await driveFetch(
    accessToken,
    `${DRIVE_API_BASE}/about?fields=user(displayName,emailAddress,photoLink),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)`
  );
  const data = (await res.json()) as any;
  const user = {
    displayName: data?.user?.displayName || 'Google Account',
    emailAddress: data?.user?.emailAddress || '',
    photoLink: data?.user?.photoLink,
  };
  const limitRaw = data?.storageQuota?.limit;
  const hasLimit = limitRaw !== undefined && limitRaw !== null && Number(limitRaw) > 0;
  const limitBytes = hasLimit ? Number(limitRaw) : null;
  const usageBytes = Number(data?.storageQuota?.usage || 0);
  const usageInDriveBytes = Number(data?.storageQuota?.usageInDrive || 0);
  const usageInTrashBytes = Number(data?.storageQuota?.usageInDriveTrash || 0);
  const remainingBytes = limitBytes !== null ? Math.max(0, limitBytes - usageBytes) : null;
  const percentUsed =
    limitBytes !== null && limitBytes > 0 ? Math.min(100, Math.round((usageBytes / limitBytes) * 1000) / 10) : null;

  const meta = ensureDriveMeta();
  const warnThreshold = meta.preferences.warnLowQuotaPercent || 85;
  const lowQuotaWarning = percentUsed !== null && percentUsed >= warnThreshold;

  let measuredBytes = meta.lastMeasuredFolderBytes || 0;
  let measuredFileCount = meta.lastMeasuredFolderFiles || 0;
  let rootFolderId = meta.rootFolderId || null;

  if (options?.measureFolder) {
    const existingRoot = await findFolder(accessToken, DRIVE_ROOT_NAME);
    if (existingRoot) {
      rootFolderId = existingRoot.id;
      const stats = await measureAppFilesUsage(accessToken);
      measuredBytes = stats.totalBytes;
      measuredFileCount = stats.fileCount;
    } else {
      rootFolderId = null;
      measuredBytes = 0;
      measuredFileCount = 0;
    }
  }

  mutateStore((s) => {
    const dm = s.driveMeta!;
    dm.connectedAccountEmail = user.emailAddress;
    dm.connectedAccountName = user.displayName;
    dm.connectedAccountPhotoUrl = user.photoLink;
    dm.lastConnectedAt = dm.lastConnectedAt || new Date().toISOString();
    if (rootFolderId) dm.rootFolderId = rootFolderId;
    dm.lastQuotaSnapshot = {
      limitBytes,
      usageBytes,
      usageInDriveBytes,
      usageInTrashBytes,
      remainingBytes,
      unlimited: !hasLimit,
      capturedAt: new Date().toISOString(),
    };
    if (options?.measureFolder) {
      dm.lastMeasuredFolderBytes = measuredBytes;
      dm.lastMeasuredFolderFiles = measuredFileCount;
      dm.lastMeasuredAt = new Date().toISOString();
    }
  });

  return {
    user,
    quota: {
      limitBytes,
      usageBytes,
      usageInDriveBytes,
      usageInTrashBytes,
      remainingBytes,
      unlimited: !hasLimit,
      percentUsed,
      lowQuotaWarning,
    },
    cineforgeFolder: {
      rootFolderId,
      measuredBytes,
      measuredFileCount,
      note: 'Measures files created/accessible by CINEFORGE AI under drive.file scope.',
    },
  };
}

async function measureAppFilesUsage(
  accessToken: string
): Promise<{ totalBytes: number; fileCount: number }> {
  let pageToken = '';
  let totalBytes = 0;
  let fileCount = 0;
  for (let page = 0; page < 10; page++) {
    const url = new URL(`${DRIVE_API_BASE}/files`);
    url.searchParams.set('q', `trashed = false and mimeType != '${FOLDER_MIME}'`);
    url.searchParams.set('fields', 'nextPageToken,files(id,size)');
    url.searchParams.set('pageSize', '200');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const res = await driveFetch(accessToken, url.toString());
    const data = (await res.json()) as any;
    const files = Array.isArray(data?.files) ? data.files : [];
    for (const f of files) {
      fileCount += 1;
      totalBytes += Number(f?.size || 0);
    }
    if (!data?.nextPageToken) break;
    pageToken = data.nextPageToken;
  }
  return { totalBytes, fileCount };
}

async function findFolder(
  accessToken: string,
  name: string,
  parentId?: string
): Promise<{ id: string; name: string } | null> {
  const safeName = escapeDriveQueryValue(sanitizeDriveName(name));
  const parts = [
    `mimeType = '${FOLDER_MIME}'`,
    `name = '${safeName}'`,
    `trashed = false`,
  ];
  if (parentId) {
    parts.push(`'${escapeDriveQueryValue(parentId)}' in parents`);
  }
  const url = new URL(`${DRIVE_API_BASE}/files`);
  url.searchParams.set('q', parts.join(' and '));
  url.searchParams.set('fields', 'files(id,name,createdTime)');
  url.searchParams.set('orderBy', 'createdTime asc');
  url.searchParams.set('pageSize', '5');
  const res = await driveFetch(accessToken, url.toString());
  const data = (await res.json()) as any;
  const first = Array.isArray(data?.files) ? data.files[0] : null;
  return first ? { id: first.id, name: first.name } : null;
}

export async function findOrCreateFolder(
  accessToken: string,
  name: string,
  parentId?: string,
  logicalCacheKey?: string
): Promise<{ id: string; name: string; created: boolean }> {
  const safeName = sanitizeDriveName(name);
  const meta = ensureDriveMeta();

  // Check cached folder ID first and confirm it still exists & is not trashed
  const cachedId = logicalCacheKey ? meta.folderMap[logicalCacheKey] : undefined;
  if (cachedId) {
    try {
      const checkRes = await driveFetch(
        accessToken,
        `${DRIVE_API_BASE}/files/${encodeURIComponent(cachedId)}?fields=id,name,trashed`
      );
      const checkData = (await checkRes.json()) as any;
      if (checkData?.id && !checkData.trashed) {
        return { id: checkData.id, name: checkData.name || safeName, created: false };
      }
    } catch (err: any) {
      if (err instanceof DriveApiError && err.reauthRequired) throw err;
      // Folder missing/deleted externally — proceed to find or recreate cleanly
    }
  }

  const existing = await findFolder(accessToken, safeName, parentId);
  if (existing) {
    if (logicalCacheKey) {
      mutateStore((s) => {
        s.driveMeta!.folderMap[logicalCacheKey] = existing.id;
      });
    }
    return { id: existing.id, name: existing.name, created: false };
  }

  const body: Record<string, unknown> = {
    name: safeName,
    mimeType: FOLDER_MIME,
    appProperties: {
      cineforgeApp: 'true',
      ...(logicalCacheKey ? { cineforgeFolderKey: logicalCacheKey.slice(0, 100) } : {}),
    },
  };
  if (parentId) body.parents = [parentId];

  const createRes = await driveFetch(accessToken, `${DRIVE_API_BASE}/files?fields=id,name`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const created = (await createRes.json()) as any;
  if (logicalCacheKey && created?.id) {
    mutateStore((s) => {
      s.driveMeta!.folderMap[logicalCacheKey] = created.id;
    });
  }
  return { id: created.id, name: created.name || safeName, created: true };
}

export async function ensureCineforgeRoot(accessToken: string): Promise<{
  rootFolderId: string;
  projectsFolderId: string;
  createdRoot: boolean;
  createdProjects: boolean;
}> {
  const root = await findOrCreateFolder(accessToken, DRIVE_ROOT_NAME, undefined, 'root');
  const projects = await findOrCreateFolder(
    accessToken,
    DRIVE_PROJECTS_FOLDER_NAME,
    root.id,
    'root/Projects'
  );
  mutateStore((s) => {
    s.driveMeta!.rootFolderId = root.id;
    s.driveMeta!.projectsFolderId = projects.id;
  });
  return {
    rootFolderId: root.id,
    projectsFolderId: projects.id,
    createdRoot: root.created,
    createdProjects: projects.created,
  };
}

export const PROJECT_SUBFOLDERS = [
  'Project Metadata',
  'Series Bible',
  'Scripts',
  'Episodes',
  'Character Library',
  'Location Library',
  'Production Assets',
  'Backups',
  'Archive',
] as const;

export const EPISODE_SUBFOLDERS = [
  'Script',
  'Storyboards',
  'Casting',
  'Character References',
  'Locations',
  'Audio',
  'Video',
  'Final Exports',
] as const;

export async function ensureProjectFolder(
  accessToken: string,
  projectId: string,
  projectTitle: string,
  neededSubfolders: ReadonlyArray<string> = [],
  episodeNumbers: number[] = []
): Promise<{
  rootFolderId: string;
  projectFolderId: string;
  subfolders: Record<string, string>;
  episodes: Record<string, Record<string, string>>;
}> {
  const { rootFolderId, projectsFolderId } = await ensureCineforgeRoot(accessToken);
  const projectFolderName = sanitizeDriveName(projectTitle);
  const projFolder = await findOrCreateFolder(
    accessToken,
    projectFolderName,
    projectsFolderId,
    `project:${projectId}`
  );

  const subfolders: Record<string, string> = {};
  for (const sub of neededSubfolders) {
    const f = await findOrCreateFolder(
      accessToken,
      sub,
      projFolder.id,
      `project:${projectId}/${sub}`
    );
    subfolders[sub] = f.id;
  }

  const episodes: Record<string, Record<string, string>> = {};
  if (episodeNumbers.length > 0) {
    const epsRoot = await findOrCreateFolder(
      accessToken,
      'Episodes',
      projFolder.id,
      `project:${projectId}/Episodes`
    );
    subfolders['Episodes'] = epsRoot.id;
    for (const epNum of [...new Set(episodeNumbers)].sort((a, b) => a - b)) {
      const epLabel = `Episode ${String(epNum).padStart(3, '0')}`;
      const epFolder = await findOrCreateFolder(
        accessToken,
        epLabel,
        epsRoot.id,
        `project:${projectId}/Episodes/${epLabel}`
      );
      episodes[epLabel] = { _root: epFolder.id };
      for (const epSub of EPISODE_SUBFOLDERS) {
        const subF = await findOrCreateFolder(
          accessToken,
          epSub,
          epFolder.id,
          `project:${projectId}/Episodes/${epLabel}/${epSub}`
        );
        episodes[epLabel][epSub] = subF.id;
      }
    }
  }

  return {
    rootFolderId,
    projectFolderId: projFolder.id,
    subfolders,
    episodes,
  };
}

function assertQuotaAvailable(bufferSize: number): void {
  const meta = ensureDriveMeta();
  const snap = meta.lastQuotaSnapshot;
  if (snap && !snap.unlimited && snap.remainingBytes !== null) {
    if (snap.remainingBytes < bufferSize + QUOTA_SAFETY_BUFFER_BYTES) {
      throw new DriveApiError({
        message: `Insufficient Google Drive storage remaining (${Math.round(snap.remainingBytes / 1024)} KB free, need ${Math.round((bufferSize + QUOTA_SAFETY_BUFFER_BYTES) / 1024)} KB including 1 MB safety margin). Free up space or export a local ZIP backup — no files were deleted.`,
        status: 507,
        code: 'DRIVE_QUOTA_EXHAUSTED',
        quotaExceeded: true,
      });
    }
  }
}

async function findExistingFileBySha256(
  accessToken: string,
  sha256: string,
  parentId?: string
): Promise<{ id: string; name: string; size: string; md5Checksum?: string; webViewLink?: string } | null> {
  const parts = [
    `appProperties has { key='cineforgeSha256' and value='${escapeDriveQueryValue(sha256)}' }`,
    `trashed = false`,
  ];
  if (parentId) {
    parts.push(`'${escapeDriveQueryValue(parentId)}' in parents`);
  }
  const url = new URL(`${DRIVE_API_BASE}/files`);
  url.searchParams.set('q', parts.join(' and '));
  url.searchParams.set('fields', 'files(id,name,size,md5Checksum,webViewLink)');
  url.searchParams.set('pageSize', '3');
  const res = await driveFetch(accessToken, url.toString());
  const data = (await res.json()) as any;
  return Array.isArray(data?.files) && data.files[0] ? data.files[0] : null;
}

async function copyFileAsVersionBackup(
  accessToken: string,
  driveFileId: string,
  originalName: string,
  version: number,
  parentFolderId: string
): Promise<{ id: string; name: string; size: number; md5Checksum?: string }> {
  const dotIdx = originalName.lastIndexOf('.');
  const versionName =
    dotIdx > 0
      ? `${originalName.slice(0, dotIdx)}.v${version}.${new Date().toISOString().slice(0, 10)}${originalName.slice(dotIdx)}`
      : `${originalName}.v${version}.${new Date().toISOString().slice(0, 10)}`;

  const res = await driveFetch(
    accessToken,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}/copy?fields=id,name,size,md5Checksum`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: versionName,
        parents: [parentFolderId],
        appProperties: { cineforgeVersionBackup: 'true' },
      }),
    }
  );
  const data = (await res.json()) as any;
  return {
    id: data.id,
    name: data.name || versionName,
    size: Number(data.size || 0),
    md5Checksum: data.md5Checksum,
  };
}

async function uploadMultipartBuffer(params: {
  accessToken: string;
  fileName: string;
  mimeType: string;
  parentId: string;
  buffer: Buffer;
  appProperties: Record<string, string>;
}): Promise<{ id: string; name: string; size: string; md5Checksum?: string; webViewLink?: string }> {
  const boundary = `cineforge_${crypto.randomBytes(8).toString('hex')}`;
  const metadata = {
    name: sanitizeDriveName(params.fileName),
    parents: [params.parentId],
    appProperties: params.appProperties,
  };
  const preamble = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${params.mimeType}\r\n\r\n`,
    'utf8'
  );
  const epilogue = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const body = Buffer.concat([preamble, params.buffer, epilogue]);

  const res = await driveFetch(
    params.accessToken,
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,size,md5Checksum,webViewLink`,
    {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: new Uint8Array(body),
    }
  );
  return (await res.json()) as any;
}

export async function initResumableUploadSession(params: {
  accessToken: string;
  fileName: string;
  mimeType: string;
  parentId: string;
  totalBytes: number;
  appProperties?: Record<string, string>;
  allowLargeVideo?: boolean;
}): Promise<{ sessionUri: string; totalBytes: number }> {
  if (params.mimeType.startsWith('video/') && params.totalBytes > LARGE_VIDEO_CONSENT_BYTES && !params.allowLargeVideo) {
    throw new DriveApiError({
      message: 'Large video auto-upload (>10 MB) requires explicit user consent in Settings → Storage & Google Drive to protect your free Drive storage quota.',
      status: 403,
      code: 'LARGE_VIDEO_CONSENT_REQUIRED',
    });
  }
  assertQuotaAvailable(params.totalBytes);

  const res = await driveFetch(
    params.accessToken,
    `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,size,md5Checksum,webViewLink`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': params.mimeType,
        'X-Upload-Content-Length': String(params.totalBytes),
      },
      body: JSON.stringify({
        name: sanitizeDriveName(params.fileName),
        parents: [params.parentId],
        appProperties: params.appProperties || { cineforgeApp: 'true' },
      }),
    }
  );
  const sessionUri = res.headers.get('location');
  if (!sessionUri) {
    throw new DriveApiError({
      message: 'Google Drive did not return a resumable upload session URL.',
      status: 502,
      code: 'RESUMABLE_SESSION_MISSING',
    });
  }
  return { sessionUri, totalBytes: params.totalBytes };
}

export async function uploadResumableChunk(params: {
  accessToken: string;
  sessionUri: string;
  chunk: Buffer;
  startByte: number;
  totalBytes: number;
}): Promise<{
  completed: boolean;
  nextByte: number;
  file?: { id: string; name: string; size: string; md5Checksum?: string; webViewLink?: string };
}> {
  if (!params.sessionUri.startsWith('https://www.googleapis.com/upload/drive/')) {
    throw new DriveApiError({
      message: 'Invalid resumable upload session URL host.',
      status: 400,
      code: 'INVALID_SESSION_URI',
    });
  }
  const endByte = params.startByte + params.chunk.length - 1;
  const res = await driveFetch(params.accessToken, params.sessionUri, {
    method: 'PUT',
    headers: {
      'Content-Length': String(params.chunk.length),
      'Content-Range': `bytes ${params.startByte}-${endByte}/${params.totalBytes}`,
    },
    body: new Uint8Array(params.chunk),
  });

  if (res.status === 308) {
    const range = res.headers.get('range');
    const match = range?.match(/bytes=0-(\d+)/);
    const nextByte = match ? Number(match[1]) + 1 : endByte + 1;
    return { completed: false, nextByte };
  }

  const file = (await res.json()) as any;
  return { completed: true, nextByte: params.totalBytes, file };
}

export async function uploadFileToDriveWithSafeguards(params: {
  accessToken: string;
  projectId: string;
  category: DriveFileRecord['category'];
  logicalKey: string;
  fileName: string;
  mimeType: string;
  parentFolderId: string;
  buffer: Buffer;
  episodeNumber?: number;
  entityId?: string;
  protected?: boolean;
  allowLargeVideo?: boolean;
}): Promise<{
  record: DriveFileRecord;
  deduplicated: boolean;
  versionPreserved: boolean;
  conflictDetected: boolean;
  integrityVerified: boolean;
}> {
  const meta = ensureDriveMeta();
  const allowLarge = params.allowLargeVideo ?? meta.preferences.allowLargeVideos;
  if (
    params.mimeType.startsWith('video/') &&
    params.buffer.length > LARGE_VIDEO_CONSENT_BYTES &&
    !allowLarge
  ) {
    throw new DriveApiError({
      message: `Skipped large video "${params.fileName}" (>10 MB). Enable "Allow Large Video Uploads" in Settings → Storage & Google Drive to consent to uploading large video files.`,
      status: 403,
      code: 'LARGE_VIDEO_CONSENT_REQUIRED',
    });
  }

  assertQuotaAvailable(params.buffer.length);

  const sha256 = computeSha256Hex(params.buffer);
  const expectedMd5 = computeMd5Hex(params.buffer);
  const existingRecord = meta.files.find(
    (f) => f.projectId === params.projectId && f.logicalKey === params.logicalKey
  );

  // Deduplicate if identical content already safely stored in this folder
  if (existingRecord && existingRecord.sha256 === sha256 && existingRecord.verified) {
    return {
      record: existingRecord,
      deduplicated: true,
      versionPreserved: false,
      conflictDetected: false,
      integrityVerified: true,
    };
  }

  // Conflict detection: check if remote Drive file changed externally since last sync
  let conflictDetected = false;
  if (existingRecord?.driveFileId) {
    try {
      const remoteMetaRes = await driveFetch(
        params.accessToken,
        `${DRIVE_API_BASE}/files/${encodeURIComponent(existingRecord.driveFileId)}?fields=id,md5Checksum,trashed`
      );
      const remoteMeta = (await remoteMetaRes.json()) as any;
      if (
        remoteMeta?.id &&
        !remoteMeta.trashed &&
        existingRecord.md5Checksum &&
        remoteMeta.md5Checksum &&
        remoteMeta.md5Checksum !== existingRecord.md5Checksum
      ) {
        conflictDetected = true;
      }
    } catch (err: any) {
      if (err instanceof DriveApiError && err.reauthRequired) throw err;
    }
  }

  // Also check Drive directly by SHA-256 appProperty to avoid uploading duplicate bytes
  const remoteDup = await findExistingFileBySha256(
    params.accessToken,
    sha256,
    params.parentFolderId
  );
  if (remoteDup && Number(remoteDup.size || 0) === params.buffer.length) {
    const now = new Date().toISOString();
    const record: DriveFileRecord = {
      id: existingRecord?.id || `drv-${crypto.randomUUID().slice(0, 8)}`,
      projectId: params.projectId,
      category: params.category,
      episodeNumber: params.episodeNumber,
      entityId: params.entityId,
      logicalKey: params.logicalKey,
      fileName: remoteDup.name || params.fileName,
      mimeType: params.mimeType,
      sizeBytes: params.buffer.length,
      sha256,
      md5Checksum: remoteDup.md5Checksum,
      driveFileId: remoteDup.id,
      driveParentFolderId: params.parentFolderId,
      webViewLink: remoteDup.webViewLink,
      protected: Boolean(params.protected),
      verified: true,
      uploadedAt: existingRecord?.uploadedAt || now,
      updatedAt: now,
      version: existingRecord?.version || 1,
      previousVersions: existingRecord?.previousVersions || [],
    };
    mutateStore((s) => {
      const idx = s.driveMeta!.files.findIndex(
        (f) => f.projectId === params.projectId && f.logicalKey === params.logicalKey
      );
      if (idx >= 0) s.driveMeta!.files[idx] = record;
      else s.driveMeta!.files.push(record);
    });
    return { record, deduplicated: true, versionPreserved: false, conflictDetected: false, integrityVerified: true };
  }

  // Preserve previous version before updating any protected reference OR whenever an external Drive conflict is detected
  let versionPreserved = false;
  const previousVersions = existingRecord ? [...existingRecord.previousVersions] : [];
  let nextVersion = existingRecord ? existingRecord.version + 1 : 1;

  if (existingRecord && (params.protected || conflictDetected)) {
    try {
      const backup = await copyFileAsVersionBackup(
        params.accessToken,
        existingRecord.driveFileId,
        existingRecord.fileName,
        existingRecord.version,
        params.parentFolderId
      );
      previousVersions.push({
        version: existingRecord.version,
        driveFileId: backup.id,
        fileName: backup.name,
        sizeBytes: backup.size,
        sha256: existingRecord.sha256,
        md5Checksum: backup.md5Checksum,
        createdAt: new Date().toISOString(),
        reason: 'Preserved prior protected version before update',
      });
      versionPreserved = true;
    } catch (err: any) {
      if (err instanceof DriveApiError && err.reauthRequired) throw err;
      // Record original fileId so history is never silently dropped
      previousVersions.push({
        version: existingRecord.version,
        driveFileId: existingRecord.driveFileId,
        fileName: existingRecord.fileName,
        sizeBytes: existingRecord.sizeBytes,
        sha256: existingRecord.sha256,
        md5Checksum: existingRecord.md5Checksum,
        createdAt: new Date().toISOString(),
        reason: 'Prior version reference preserved',
      });
      versionPreserved = true;
    }
  }

  const appProperties: Record<string, string> = {
    cineforgeApp: 'true',
    cineforgeProjectId: params.projectId.slice(0, 60),
    cineforgeCategory: params.category.slice(0, 40),
    cineforgeSha256: sha256.slice(0, 64),
    cineforgeProtected: params.protected ? 'true' : 'false',
  };

  let uploaded: { id: string; name: string; size: string; md5Checksum?: string; webViewLink?: string };

  if (params.buffer.length > RESUMABLE_THRESHOLD_BYTES) {
    const { sessionUri } = await initResumableUploadSession({
      accessToken: params.accessToken,
      fileName: params.fileName,
      mimeType: params.mimeType,
      parentId: params.parentFolderId,
      totalBytes: params.buffer.length,
      appProperties,
      allowLargeVideo: allowLarge,
    });
    const chunkSize = 2 * 1024 * 1024; // 2 MB (multiple of 256 KB)
    let offset = 0;
    let finalFile: typeof uploaded | undefined;
    while (offset < params.buffer.length) {
      const slice = params.buffer.subarray(offset, Math.min(offset + chunkSize, params.buffer.length));
      const res = await uploadResumableChunk({
        accessToken: params.accessToken,
        sessionUri,
        chunk: slice,
        startByte: offset,
        totalBytes: params.buffer.length,
      });
      offset = res.nextByte;
      if (res.completed && res.file) {
        finalFile = res.file;
        break;
      }
    }
    if (!finalFile?.id) {
      throw new DriveApiError({
        message: 'Resumable upload finished without a confirmed Google Drive file ID.',
        status: 502,
        code: 'UPLOAD_UNCONFIRMED',
      });
    }
    uploaded = finalFile;
  } else {
    uploaded = await uploadMultipartBuffer({
      accessToken: params.accessToken,
      fileName: params.fileName,
      mimeType: params.mimeType,
      parentId: params.parentFolderId,
      buffer: params.buffer,
      appProperties,
    });
  }

  // Integrity check: verify confirmed size + MD5 checksum when provided by Drive
  const remoteSize = Number(uploaded.size ?? -1);
  const sizeMatches = remoteSize === params.buffer.length;
  const md5Matches = !uploaded.md5Checksum || uploaded.md5Checksum === expectedMd5;
  if (!uploaded.id || !sizeMatches || !md5Matches) {
    throw new DriveApiError({
      message: `Upload integrity check failed for "${params.fileName}" (size match: ${sizeMatches}, md5 match: ${md5Matches}). File was NOT marked safely stored.`,
      status: 502,
      code: 'UPLOAD_INTEGRITY_MISMATCH',
    });
  }

  const now = new Date().toISOString();
  const record: DriveFileRecord = {
    id: existingRecord?.id || `drv-${crypto.randomUUID().slice(0, 8)}`,
    projectId: params.projectId,
    category: params.category,
    episodeNumber: params.episodeNumber,
    entityId: params.entityId,
    logicalKey: params.logicalKey,
    fileName: uploaded.name || params.fileName,
    mimeType: params.mimeType,
    sizeBytes: params.buffer.length,
    sha256,
    md5Checksum: uploaded.md5Checksum,
    driveFileId: uploaded.id,
    driveParentFolderId: params.parentFolderId,
    webViewLink: uploaded.webViewLink,
    protected: Boolean(params.protected),
    verified: true,
    uploadedAt: existingRecord?.uploadedAt || now,
    updatedAt: now,
    version: nextVersion,
    previousVersions,
  };

  mutateStore((s) => {
    const idx = s.driveMeta!.files.findIndex(
      (f) => f.projectId === params.projectId && f.logicalKey === params.logicalKey
    );
    if (idx >= 0) s.driveMeta!.files[idx] = record;
    else s.driveMeta!.files.push(record);
  });

  return { record, deduplicated: false, versionPreserved, conflictDetected, integrityVerified: true };
}

export async function testDriveReadWrite(accessToken: string): Promise<{
  ok: boolean;
  rootFolderId: string;
  testFileName: string;
  createdAndVerified: boolean;
  deletedTempFile: boolean;
  sha256Verified: boolean;
  checkedAt: string;
}> {
  const { rootFolderId } = await ensureCineforgeRoot(accessToken);
  const testFileName = `cineforge-rw-check-${Date.now()}.json`;
  const payload = JSON.stringify({
    check: 'CINEFORGE AI Drive read/write verification',
    timestamp: new Date().toISOString(),
  });
  const buf = Buffer.from(payload, 'utf8');
  const expectedSha = computeSha256Hex(buf);

  const created = await uploadMultipartBuffer({
    accessToken,
    fileName: testFileName,
    mimeType: 'application/json',
    parentId: rootFolderId,
    buffer: buf,
    appProperties: { cineforgeTempCheck: 'true' },
  });

  // Read back from Drive & verify SHA-256
  const readRes = await driveFetch(
    accessToken,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(created.id)}?alt=media`
  );
  const readBuf = Buffer.from(await readRes.arrayBuffer());
  const actualSha = computeSha256Hex(readBuf);
  const sha256Verified = actualSha === expectedSha;

  // Clean up temp diagnostic file
  await driveFetch(accessToken, `${DRIVE_API_BASE}/files/${encodeURIComponent(created.id)}`, {
    method: 'DELETE',
  });

  recordAuditLog({
    actor: 'studio_admin',
    actorType: 'admin',
    action: 'drive_rw_test',
    outcome: sha256Verified ? 'completed' : 'error',
    detail: `Drive R/W test ${sha256Verified ? 'passed' : 'checksum mismatch'} inside CINEFORGE AI folder.`,
  });

  return {
    ok: sha256Verified,
    rootFolderId,
    testFileName,
    createdAndVerified: Boolean(created.id),
    deletedTempFile: true,
    sha256Verified,
    checkedAt: new Date().toISOString(),
  };
}

export async function syncProjectToDrive(params: {
  accessToken: string;
  project: Project | StoredProject;
  locations: LocationProfile[];
  includeEphemeralAssets?: boolean;
}): Promise<{
  projectFolderId: string;
  uploadedCount: number;
  deduplicatedCount: number;
  versionsPreserved: number;
  skippedCount: number;
  failed: Array<{ label: string; error: string }>;
  syncedAt: string;
}> {
  const { project, locations, accessToken } = params;
  const episodeNums = Array.from(
    new Set(
      (project.screenplay || [])
        .map((s: any) => Number(s?.episodeNumber || 1))
        .filter((n) => Number.isFinite(n) && n > 0)
    )
  );
  const neededSubfolders = ['Project Metadata', 'Scripts', 'Character Library', 'Location Library', 'Production Assets'];
  if ((project as StoredProject).seriesBible) neededSubfolders.push('Series Bible');

  const tree = await ensureProjectFolder(
    accessToken,
    project.id,
    project.title,
    neededSubfolders,
    episodeNums
  );

  let uploadedCount = 0;
  let deduplicatedCount = 0;
  let versionsPreserved = 0;
  let skippedCount = 0;
  const failed: Array<{ label: string; error: string }> = [];

  const runUpload = async (
    label: string,
    opts: Omit<Parameters<typeof uploadFileToDriveWithSafeguards>[0], 'accessToken' | 'projectId'>
  ) => {
    try {
      const res = await uploadFileToDriveWithSafeguards({
        accessToken,
        projectId: project.id,
        ...opts,
      });
      if (res.deduplicated) deduplicatedCount += 1;
      else uploadedCount += 1;
      if (res.versionPreserved) versionsPreserved += 1;
    } catch (err: any) {
      if (err instanceof DriveApiError && err.reauthRequired) throw err;
      if (err instanceof DriveApiError && err.quotaExceeded) throw err;
      failed.push({ label, error: err?.message || 'Upload failed' });
      mutateStore((s) => {
        s.driveMeta!.syncQueue.push({
          id: `sq-${crypto.randomUUID().slice(0, 8)}`,
          projectId: project.id,
          label,
          category: opts.category,
          status: 'failed',
          attempts: 1,
          lastError: err?.message || 'Upload failed',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      });
    }
  };

  // 1. Project Metadata & Asset Manifest
  const manifest = buildAssetManifest(project as any, locations);
  await runUpload('project.json', {
    category: 'metadata',
    logicalKey: 'metadata:project.json',
    fileName: 'project.json',
    mimeType: 'application/json',
    parentFolderId: tree.subfolders['Project Metadata'],
    buffer: Buffer.from(JSON.stringify(project, null, 2), 'utf8'),
  });
  await runUpload('asset-manifest.json', {
    category: 'metadata',
    logicalKey: 'metadata:asset-manifest.json',
    fileName: 'asset-manifest.json',
    mimeType: 'application/json',
    parentFolderId: tree.subfolders['Project Metadata'],
    buffer: Buffer.from(JSON.stringify({ projectId: project.id, manifest }, null, 2), 'utf8'),
  });

  // 2. Series Bible (if present)
  if ((project as StoredProject).seriesBible && tree.subfolders['Series Bible']) {
    await runUpload('series-bible.json', {
      category: 'series_bible',
      logicalKey: 'series_bible:series-bible.json',
      fileName: 'series-bible.json',
      mimeType: 'application/json',
      parentFolderId: tree.subfolders['Series Bible'],
      buffer: Buffer.from(JSON.stringify((project as StoredProject).seriesBible, null, 2), 'utf8'),
      protected: true,
    });
  }

  // 3. Full Screenplay / Scripts (protected with version preservation)
  if (Array.isArray(project.screenplay) && project.screenplay.length > 0) {
    await runUpload('screenplay.json', {
      category: 'script',
      logicalKey: 'scripts:screenplay.json',
      fileName: 'screenplay.json',
      mimeType: 'application/json',
      parentFolderId: tree.subfolders['Scripts'],
      buffer: Buffer.from(JSON.stringify(project.screenplay, null, 2), 'utf8'),
      protected: true,
    });

    for (const epNum of episodeNums) {
      const epLabel = `Episode ${String(epNum).padStart(3, '0')}`;
      const epScenes = project.screenplay.filter((s: any) => Number(s?.episodeNumber || 1) === epNum);
      if (epScenes.length > 0 && tree.episodes[epLabel]?.Script) {
        await runUpload(`${epLabel} Script`, {
          category: 'script',
          episodeNumber: epNum,
          logicalKey: `episode:${epNum}:script`,
          fileName: `${epLabel}-script.json`,
          mimeType: 'application/json',
          parentFolderId: tree.episodes[epLabel].Script,
          buffer: Buffer.from(JSON.stringify(epScenes, null, 2), 'utf8'),
          protected: true,
        });
      }
      const epBoards = (project.storyboards || []).filter(
        (b: any) => Number(b?.episodeNumber || 1) === epNum
      );
      if (epBoards.length > 0 && tree.episodes[epLabel]?.Storyboards) {
        await runUpload(`${epLabel} Storyboards`, {
          category: 'storyboard',
          episodeNumber: epNum,
          logicalKey: `episode:${epNum}:storyboards`,
          fileName: `${epLabel}-storyboards.json`,
          mimeType: 'application/json',
          parentFolderId: tree.episodes[epLabel].Storyboards,
          buffer: Buffer.from(JSON.stringify(epBoards, null, 2), 'utf8'),
        });
      }
    }
  }

  // 4. Character Library & Canonical Reference Protection
  if (Array.isArray(project.characters) && project.characters.length > 0) {
    await runUpload('characters.json', {
      category: 'character_reference',
      logicalKey: 'characters:dossier-bundle',
      fileName: 'characters-and-canonical-locks.json',
      mimeType: 'application/json',
      parentFolderId: tree.subfolders['Character Library'],
      buffer: Buffer.from(JSON.stringify(project.characters, null, 2), 'utf8'),
      protected: true,
    });
  }

  // 5. Location Library
  if (locations.length > 0) {
    await runUpload('locations.json', {
      category: 'location',
      logicalKey: 'locations:profiles',
      fileName: 'location-profiles.json',
      mimeType: 'application/json',
      parentFolderId: tree.subfolders['Location Library'],
      buffer: Buffer.from(JSON.stringify(locations, null, 2), 'utf8'),
    });
  }

  // 6. Optional: Migrate any ephemeral server/data/assets/* referenced by this project
  if (params.includeEphemeralAssets !== false) {
    const localAssets = listLocalAssets();
    for (const asset of localAssets) {
      const refItem = readLocalAsset(asset.filename);
      if (!refItem) {
        skippedCount += 1;
        continue;
      }
      const isCanonical = (project.characters || []).some(
        (c) => (c.portraitUrl || '').includes(asset.filename) && c.continuityLocked
      );
      await runUpload(asset.filename, {
        category: isCanonical ? 'character_reference' : 'asset',
        logicalKey: `asset:${asset.filename}`,
        fileName: asset.filename,
        mimeType: asset.mimeType,
        parentFolderId: isCanonical
          ? tree.subfolders['Character Library']
          : tree.subfolders['Production Assets'],
        buffer: refItem.buffer,
        protected: isCanonical,
      });
    }
  }

  const syncedAt = new Date().toISOString();
  mutateStore((s) => {
    const dm = s.driveMeta!;
    dm.lastSyncAt = syncedAt;
    dm.lastSyncStatus = failed.length === 0 ? 'ok' : 'partial';
    dm.lastSyncSummary = `Synced "${project.title}": ${uploadedCount} uploaded, ${deduplicatedCount} deduplicated, ${versionsPreserved} version(s) preserved${failed.length ? `, ${failed.length} failed` : ''}.`;
    if (failed.length === 0) {
      dm.syncQueue = dm.syncQueue.filter((q) => !(q.projectId === project.id && q.status === 'failed'));
    }
  });

  recordAuditLog({
    actor: 'studio_admin',
    actorType: 'admin',
    action: 'drive_project_sync',
    projectId: project.id,
    outcome: failed.length === 0 ? 'completed' : 'error',
    detail: `Uploaded ${uploadedCount}, deduplicated ${deduplicatedCount}, versions preserved ${versionsPreserved}, failed ${failed.length}.`,
  });

  return {
    projectFolderId: tree.projectFolderId,
    uploadedCount,
    deduplicatedCount,
    versionsPreserved,
    skippedCount,
    failed,
    syncedAt,
  };
}

export async function backupProjectZipToDrive(params: {
  accessToken: string;
  project: Project | StoredProject;
  locations: LocationProfile[];
}): Promise<DriveBackupRecord> {
  const { project, locations, accessToken } = params;
  const tree = await ensureProjectFolder(accessToken, project.id, project.title, ['Backups']);
  const { buffer, filename, embeddedAssetsCount } = await buildProjectZipBuffer(project as any, locations);
  const manifest = buildAssetManifest(project as any, locations);
  const canonicalCount = (project.characters || []).filter((c) => c.continuityLocked).length;

  const res = await uploadFileToDriveWithSafeguards({
    accessToken,
    projectId: project.id,
    category: 'backup',
    logicalKey: `backup:${filename}`,
    fileName: filename,
    mimeType: 'application/zip',
    parentFolderId: tree.subfolders['Backups'],
    buffer,
    protected: true,
  });

  const backupRecord: DriveBackupRecord = {
    id: `bkp-${crypto.randomUUID().slice(0, 8)}`,
    projectId: project.id,
    projectTitle: project.title,
    fileName: res.record.fileName,
    driveFileId: res.record.driveFileId,
    sizeBytes: buffer.length,
    sha256: res.record.sha256,
    md5Checksum: res.record.md5Checksum,
    embeddedAssetsCount,
    canonicalCharactersCount: canonicalCount,
    manifestEntriesCount: manifest.length,
    createdAt: new Date().toISOString(),
    verified: res.integrityVerified,
    webViewLink: res.record.webViewLink,
  };

  mutateStore((s) => {
    s.driveMeta!.backups.unshift(backupRecord);
    if (s.driveMeta!.backups.length > 50) {
      s.driveMeta!.backups = s.driveMeta!.backups.slice(0, 50);
    }
    s.driveMeta!.lastSyncAt = backupRecord.createdAt;
    s.driveMeta!.lastSyncStatus = 'ok';
    s.driveMeta!.lastSyncSummary = `Verified ZIP backup "${backupRecord.fileName}" saved to Google Drive (${embeddedAssetsCount} asset(s)).`;
  });

  return backupRecord;
}

export async function downloadDriveFileBuffer(
  accessToken: string,
  driveFileId: string
): Promise<{ buffer: Buffer; mimeType: string; name: string }> {
  const metaRes = await driveFetch(
    accessToken,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}?fields=id,name,mimeType,size`
  );
  const meta = (await metaRes.json()) as any;
  const mediaRes = await driveFetch(
    accessToken,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(driveFileId)}?alt=media`
  );
  const buffer = Buffer.from(await mediaRes.arrayBuffer());
  return {
    buffer,
    mimeType: meta.mimeType || 'application/octet-stream',
    name: meta.name || driveFileId,
  };
}

export async function restoreBackupFromDrive(params: {
  accessToken: string;
  driveFileId: string;
  previewOnly: boolean;
  persistToServerStore?: boolean;
}) {
  const downloaded = await downloadDriveFileBuffer(params.accessToken, params.driveFileId);
  const sha256 = computeSha256Hex(downloaded.buffer);
  const restored = await restoreProjectFromZipBuffer(downloaded.buffer);
  const canonicalCharacters = (restored.project.characters || []).filter((c: any) => c.continuityLocked);

  if (params.previewOnly) {
    return {
      previewOnly: true,
      fileName: downloaded.name,
      sizeBytes: downloaded.buffer.length,
      sha256,
      projectTitle: restored.project.title,
      charactersCount: (restored.project.characters || []).length,
      canonicalLockedCount: canonicalCharacters.length,
      scenesCount: (restored.project.screenplay || []).length,
      assetsInArchiveCount: restored.restoredAssets.length,
      warnings: restored.warnings,
    };
  }

  if (params.persistToServerStore) {
    mutateStore((store) => {
      store.projects.unshift(restored.project);
      for (const loc of restored.locations) {
        if (loc?.id && !store.locations.some((l) => l.id === loc.id)) {
          store.locations.push(loc);
        }
      }
    });
  }

  return {
    previewOnly: false,
    sha256,
    ...restored,
  };
}

export async function revokeDriveAccess(accessToken: string): Promise<{ revoked: boolean; filesDeleted: false }> {
  let revoked = false;
  try {
    const res = await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(accessToken)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    revoked = res.ok;
  } catch {
    revoked = false;
  }
  mutateStore((s) => {
    const dm = s.driveMeta!;
    dm.lastDisconnectedAt = new Date().toISOString();
    dm.connectedAccountEmail = undefined;
    dm.connectedAccountName = undefined;
    dm.connectedAccountPhotoUrl = undefined;
  });
  recordAuditLog({
    actor: 'studio_admin',
    actorType: 'admin',
    action: 'drive_access_revoked',
    outcome: 'completed',
    detail: 'Revoked Drive token without deleting any user Drive files.',
  });
  return { revoked, filesDeleted: false };
}

export function getLocalDriveStatusSummary() {
  const store = loadStore();
  const meta = ensureDriveMeta();
  const pendingUploads = meta.syncQueue.filter((q) => q.status === 'pending').length;
  const failedUploads = meta.syncQueue.filter((q) => q.status === 'failed').length;
  const localAssets = listLocalAssets();
  return {
    scope: DRIVE_SCOPE,
    scopeDescription: 'drive.file — CINEFORGE AI can only access folders and files it creates inside your My Drive.',
    zeroBudgetGuarantee: '$0.00 max charge — uses your existing Google Drive quota only. No Cloud Storage buckets or paid upgrades.',
    rootFolderId: meta.rootFolderId || null,
    connectedAccountEmail: meta.connectedAccountEmail || null,
    connectedAccountName: meta.connectedAccountName || null,
    connectedAccountPhotoUrl: meta.connectedAccountPhotoUrl || null,
    storedProjectsCount: new Set(meta.files.map((f) => f.projectId)).size,
    totalLocalProjectsCount: store.projects.length,
    uploadedAssetsCount: meta.files.filter((f) => f.verified).length,
    ephemeralLocalAssetsCount: localAssets.length,
    pendingUploadsCount: pendingUploads,
    failedUploadsCount: failedUploads,
    lastSyncAt: meta.lastSyncAt || null,
    lastSyncStatus: meta.lastSyncStatus || null,
    lastSyncSummary: meta.lastSyncSummary || null,
    lastQuotaSnapshot: meta.lastQuotaSnapshot || null,
    lastMeasuredFolderBytes: meta.lastMeasuredFolderBytes ?? null,
    lastMeasuredFolderFiles: meta.lastMeasuredFolderFiles ?? null,
    lastMeasuredAt: meta.lastMeasuredAt || null,
    preferences: meta.preferences,
    backups: meta.backups.slice(0, 20),
    failedQueueItems: meta.syncQueue.filter((q) => q.status === 'failed').slice(0, 20),
  };
}

export async function retryFailedDriveQueue(params: {
  accessToken: string;
  projects: Array<Project | StoredProject>;
  locations: LocationProfile[];
}): Promise<{
  retriedProjects: number;
  uploadedCount: number;
  remainingFailedCount: number;
}> {
  const meta = ensureDriveMeta();
  const failedProjectIds = Array.from(
    new Set(meta.syncQueue.filter((q) => q.status === 'failed').map((q) => q.projectId))
  );
  let uploadedCount = 0;
  let retriedProjects = 0;

  for (const pid of failedProjectIds) {
    const proj = params.projects.find((p) => p.id === pid);
    if (!proj) continue;
    retriedProjects += 1;
    const res = await syncProjectToDrive({
      accessToken: params.accessToken,
      project: proj,
      locations: params.locations,
      includeEphemeralAssets: true,
    });
    uploadedCount += res.uploadedCount;
  }

  const remainingFailedCount = ensureDriveMeta().syncQueue.filter((q) => q.status === 'failed').length;
  return { retriedProjects, uploadedCount, remainingFailedCount };
}
