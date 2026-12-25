import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const ASSETS_MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const ASSETS_DIR = path.resolve(ASSETS_MODULE_DIR, 'data', 'assets');

export const SAFE_ASSET_NAME_RE = /^[a-f0-9-]{16,64}\.(png|jpg|jpeg|webp)$/i;
export const ALLOWED_IMAGE_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

export interface LocalAssetInfo {
  filename: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  modifiedAt: string;
  storageTier: 'ephemeral_local_disk';
}

export interface ProjectAssetManifestEntry {
  field: string;
  url: string;
  storageType: 'server_temp_local' | 'inline_data_url' | 'bundled_static' | 'external_url' | 'missing';
  filename?: string;
  mimeType?: string;
  sizeBytes?: number;
  sha256?: string;
  archivePath?: string;
  ephemeralWarning?: boolean;
}

export interface RuntimeStorageStatus {
  runtimeEnvironment: 'google_cloud_run' | 'local_node';
  kService: string | null;
  kRevision: string | null;
  containerStorageEphemeral: boolean;
  localAssetsDir: string;
  localAssetsCount: number;
  localAssetsTotalBytes: number;
  permanentStorageConfigured: boolean;
  warning: string;
}

export function ensureAssetsDir(): string {
  if (!fs.existsSync(ASSETS_DIR)) {
    fs.mkdirSync(ASSETS_DIR, { recursive: true, mode: 0o700 });
  }
  return ASSETS_DIR;
}

export function getMimeForFilename(filename: string): string {
  return EXT_TO_MIME[path.extname(filename).toLowerCase()] || 'application/octet-stream';
}

export function isCloudRunRuntime(): boolean {
  return Boolean(process.env.K_SERVICE || process.env.K_REVISION || process.env.K_CONFIGURATION);
}

export function saveLocalAssetBuffer(buf: Buffer, ext: string): LocalAssetInfo {
  const cleanExt = ext.toLowerCase().replace(/^\./, '');
  if (!['png', 'jpg', 'jpeg', 'webp'].includes(cleanExt)) {
    throw new Error('Only PNG, JPEG, and WebP images are permitted.');
  }
  if (buf.length === 0 || buf.length > 4 * 1024 * 1024) {
    throw new Error('Asset must be between 1 byte and 4 MB.');
  }
  const dir = ensureAssetsDir();
  const normalizedExt = cleanExt === 'jpeg' ? 'jpg' : cleanExt;
  const filename = `${crypto.randomUUID()}.${normalizedExt}`;
  const fullPath = path.resolve(dir, filename);
  if (!fullPath.startsWith(dir + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  fs.writeFileSync(fullPath, buf, { mode: 0o600 });
  const stat = fs.statSync(fullPath);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return {
    filename,
    url: `/api/assets/${filename}`,
    mimeType: getMimeForFilename(filename),
    sizeBytes: buf.length,
    sha256,
    modifiedAt: stat.mtime.toISOString(),
    storageTier: 'ephemeral_local_disk',
  };
}

export function saveLocalAssetFromDataUrl(dataUrl: string): LocalAssetInfo {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new Error('Only PNG, JPEG, and WebP base64 images are allowed.');
  }
  const mime = match[1];
  const ext = ALLOWED_IMAGE_MIME[mime];
  const buf = Buffer.from(match[2], 'base64');
  return saveLocalAssetBuffer(buf, ext);
}

export function readLocalAsset(filename: string): { buffer: Buffer; fullPath: string; info: LocalAssetInfo } | null {
  if (!SAFE_ASSET_NAME_RE.test(filename)) return null;
  const dir = ensureAssetsDir();
  const fullPath = path.resolve(dir, filename);
  if (!fullPath.startsWith(dir + path.sep) || !fs.existsSync(fullPath)) return null;
  const buffer = fs.readFileSync(fullPath);
  const stat = fs.statSync(fullPath);
  return {
    buffer,
    fullPath,
    info: {
      filename,
      url: `/api/assets/${filename}`,
      mimeType: getMimeForFilename(filename),
      sizeBytes: buffer.length,
      sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
      modifiedAt: stat.mtime.toISOString(),
      storageTier: 'ephemeral_local_disk',
    },
  };
}

export function deleteLocalAsset(filename: string): boolean {
  if (!SAFE_ASSET_NAME_RE.test(filename)) return false;
  const dir = ensureAssetsDir();
  const fullPath = path.resolve(dir, filename);
  if (!fullPath.startsWith(dir + path.sep) || !fs.existsSync(fullPath)) return false;
  fs.unlinkSync(fullPath);
  return true;
}

export function listLocalAssets(): LocalAssetInfo[] {
  const dir = ensureAssetsDir();
  const entries = fs.readdirSync(dir);
  const out: LocalAssetInfo[] = [];
  for (const name of entries) {
    if (!SAFE_ASSET_NAME_RE.test(name)) continue;
    const item = readLocalAsset(name);
    if (item) out.push(item.info);
  }
  return out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

export function getRuntimeStorageStatus(): RuntimeStorageStatus {
  const cloudRun = isCloudRunRuntime();
  const assets = listLocalAssets();
  const totalBytes = assets.reduce((sum, a) => sum + a.sizeBytes, 0);
  return {
    runtimeEnvironment: cloudRun ? 'google_cloud_run' : 'local_node',
    kService: process.env.K_SERVICE || null,
    kRevision: process.env.K_REVISION || null,
    containerStorageEphemeral: cloudRun,
    localAssetsDir: 'server/data/assets/',
    localAssetsCount: assets.length,
    localAssetsTotalBytes: totalBytes,
    permanentStorageConfigured: false,
    warning: cloudRun
      ? 'Google Cloud Run detected: container disk (server/data/assets/) is EPHEMERAL and will be cleared on restart, redeploy, or scale-to-zero. Always download ZIP project backups for permanent zero-cost protection.'
      : 'Local server disk storage is used for temporary processing only. Download ZIP project backups for permanent protection.',
  };
}

function collectUrlSlots(project: any, locations: any[] = []): Array<{ field: string; url: string; get: () => string; set: (next: string) => void }> {
  const slots: Array<{ field: string; url: string; get: () => string; set: (next: string) => void }> = [];
  const push = (field: string, obj: any, key: string) => {
    const val = obj?.[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      slots.push({
        field,
        url: val.trim(),
        get: () => obj[key],
        set: (next: string) => {
          obj[key] = next;
        },
      });
    }
  };

  if (project) {
    push('coverImage', project, 'coverImage');
    push('posterUrl', project, 'posterUrl');
    if (Array.isArray(project.characters)) {
      project.characters.forEach((c: any, ci: number) => {
        push(`characters[${ci}].portraitUrl`, c, 'portraitUrl');
        push(`characters[${ci}].fullBodyUrl`, c, 'fullBodyUrl');
        if (Array.isArray(c.castingCandidates)) {
          c.castingCandidates.forEach((cand: any, ki: number) => {
            push(`characters[${ci}].castingCandidates[${ki}].imageUrl`, cand, 'imageUrl');
          });
        }
        if (Array.isArray(c.additionalViews)) {
          c.additionalViews.forEach((v: any, vi: number) => {
            push(`characters[${ci}].additionalViews[${vi}].imageUrl`, v, 'imageUrl');
          });
        }
      });
    }
    if (Array.isArray(project.storyboards)) {
      project.storyboards.forEach((sb: any, si: number) => {
        push(`storyboards[${si}].imageUrl`, sb, 'imageUrl');
      });
    }
    if (Array.isArray(project.videos)) {
      project.videos.forEach((v: any, vi: number) => {
        push(`videos[${vi}].thumbnailUrl`, v, 'thumbnailUrl');
      });
    }
  }

  if (Array.isArray(locations)) {
    locations.forEach((loc: any, li: number) => {
      push(`locations[${li}].visualReferenceUrl`, loc, 'visualReferenceUrl');
      if (Array.isArray(loc.references)) {
        loc.references.forEach((r: any, ri: number) => {
          push(`locations[${li}].references[${ri}].url`, r, 'url');
        });
      }
    });
  }

  return slots;
}

export function buildAssetManifest(project: any, locations: any[] = []): ProjectAssetManifestEntry[] {
  const slots = collectUrlSlots(project, locations);
  return slots.map((slot) => {
    const { url, field } = slot;
    if (url.startsWith('/api/assets/')) {
      const filename = url.slice('/api/assets/'.length);
      const local = readLocalAsset(filename);
      if (local) {
        return {
          field,
          url,
          storageType: 'server_temp_local',
          filename: local.info.filename,
          mimeType: local.info.mimeType,
          sizeBytes: local.info.sizeBytes,
          sha256: local.info.sha256,
          archivePath: `assets/${local.info.filename}`,
          ephemeralWarning: isCloudRunRuntime(),
        };
      }
      return {
        field,
        url,
        storageType: 'missing',
        filename,
        ephemeralWarning: true,
      };
    }
    if (url.startsWith('data:image/')) {
      const m = url.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
      const mimeType = m?.[1] || 'image/png';
      const bytes = m ? Buffer.from(m[2], 'base64') : null;
      return {
        field,
        url: url.slice(0, 48) + '...',
        storageType: 'inline_data_url',
        mimeType,
        sizeBytes: bytes?.length,
        sha256: bytes ? crypto.createHash('sha256').update(bytes).digest('hex') : undefined,
        ephemeralWarning: false,
      };
    }
    if (url.startsWith('/src/') || url.startsWith('/assets/')) {
      return {
        field,
        url,
        storageType: 'bundled_static',
        ephemeralWarning: false,
      };
    }
    return {
      field,
      url,
      storageType: 'external_url',
      ephemeralWarning: false,
    };
  });
}

function safeSlug(title: string): string {
  return String(title || 'cineforge-project')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'cineforge-project';
}

function buildMarkdownPrompts(project: any): string {
  const lines: string[] = [
    `# ${project.title || 'Untitled Project'} — Zero-Budget Production Pack`,
    '',
    `- **Genre:** ${project.genre || 'Drama'}`,
    `- **Location:** ${project.location || 'Unspecified'}`,
    `- **Zero-Budget Cap:** $0.00 max charge`,
    `- **Exported:** ${new Date().toISOString()}`,
    '',
    '## Premise',
    project.premise || '',
    '',
    '## Characters & Canonical Identity Locks',
  ];
  for (const c of project.characters || []) {
    lines.push(`### ${c.name} (${c.role}, Age ${c.age})`);
    lines.push(`- **Canonical Lock:** ${c.continuityLocked ? 'LOCKED' : 'Unlocked'}`);
    lines.push(`- **Portrait State:** ${c.portraitSource || (c.portraitUrl ? 'uploaded_reference' : 'awaiting_upload')}`);
    lines.push(`- **Facial Features:** ${c.facialFeatures || ''}`);
    lines.push(`- **Wardrobe:** ${c.wardrobe || ''}`);
    for (const cand of c.castingCandidates || []) {
      lines.push(`  - **${cand.label}** (${cand.imageSource || 'awaiting_upload'})`);
      lines.push('    ```text');
      lines.push(`    ${cand.portraitPrompt || ''}`);
      lines.push('    ```');
    }
    lines.push('');
  }
  return lines.join('\n');
}

export async function buildProjectZipBuffer(projectInput: any, locationsInput: any[] = []): Promise<{
  buffer: Buffer;
  filename: string;
  assetManifest: ProjectAssetManifestEntry[];
  embeddedAssetsCount: number;
}> {
  const project = structuredClone(projectInput);
  const locations = structuredClone(Array.isArray(locationsInput) ? locationsInput : []);
  const zip = new JSZip();
  const assetsFolder = zip.folder('assets')!;
  const addedFiles = new Set<string>();
  const urlToArchivePath = new Map<string, string>();
  const manifest: ProjectAssetManifestEntry[] = [];

  const slots = collectUrlSlots(project, locations);
  for (const slot of slots) {
    const rawUrl = slot.url;
    if (rawUrl.startsWith('/api/assets/')) {
      const filename = rawUrl.slice('/api/assets/'.length);
      const local = readLocalAsset(filename);
      if (local) {
        const archivePath = `assets/${local.info.filename}`;
        if (!addedFiles.has(local.info.filename)) {
          assetsFolder.file(local.info.filename, local.buffer);
          addedFiles.add(local.info.filename);
        }
        urlToArchivePath.set(rawUrl, archivePath);
        manifest.push({
          field: slot.field,
          url: rawUrl,
          storageType: 'server_temp_local',
          filename: local.info.filename,
          mimeType: local.info.mimeType,
          sizeBytes: local.info.sizeBytes,
          sha256: local.info.sha256,
          archivePath,
          ephemeralWarning: isCloudRunRuntime(),
        });
      } else {
        manifest.push({
          field: slot.field,
          url: rawUrl,
          storageType: 'missing',
          filename,
          ephemeralWarning: true,
        });
      }
    } else if (rawUrl.startsWith('data:image/')) {
      const match = rawUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (match) {
        const mimeType = match[1];
        const ext = ALLOWED_IMAGE_MIME[mimeType];
        const buf = Buffer.from(match[2], 'base64');
        const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
        const fname = `${sha256.slice(0, 32)}.${ext}`;
        const archivePath = `assets/${fname}`;
        if (!addedFiles.has(fname)) {
          assetsFolder.file(fname, buf);
          addedFiles.add(fname);
        }
        // Rewrite URL inside archived project.json so restore re-links cleanly!
        slot.set(`/api/assets/${fname}`);
        manifest.push({
          field: slot.field,
          url: `/api/assets/${fname}`,
          storageType: 'inline_data_url',
          filename: fname,
          mimeType,
          sizeBytes: buf.length,
          sha256,
          archivePath,
          ephemeralWarning: false,
        });
      }
    } else if (rawUrl.startsWith('/src/') || rawUrl.startsWith('/assets/')) {
      manifest.push({
        field: slot.field,
        url: rawUrl,
        storageType: 'bundled_static',
        ephemeralWarning: false,
      });
    } else {
      manifest.push({
        field: slot.field,
        url: rawUrl,
        storageType: 'external_url',
        ephemeralWarning: false,
      });
    }
  }

  const runtimeStatus = getRuntimeStorageStatus();
  const payload = {
    schemaVersion: '1.0',
    exportedAt: new Date().toISOString(),
    zeroBudgetMode: true,
    maxPermittedChargeUsd: 0,
    runtimeStorage: runtimeStatus,
    project,
    locations,
    assetManifest: manifest,
    localProductionTools: {
      ffmpegConcatCommand: 'ffmpeg -f concat -safe 0 -i clips.txt -c copy episode_master.mp4',
      kdenliveNote:
        'Import local clips, subtitles (.srt), and dialogue audio into Kdenlive (free & open-source).',
      audacityNote: 'Record or edit voice-over WAV files in Audacity (free & open-source).',
    },
  };

  zip.file('project.json', JSON.stringify(payload, null, 2));
  zip.file('asset-manifest.json', JSON.stringify({ exportedAt: payload.exportedAt, assets: manifest }, null, 2));
  zip.file('prompts.md', buildMarkdownPrompts(project));
  zip.file(
    'README_RESTORE.txt',
    [
      'CINEFORGE AI — Zero-Cost Project Backup Archive',
      '================================================',
      `Project: ${project.title || 'Untitled'}`,
      `Exported: ${payload.exportedAt}`,
      `Archived Image Assets: ${addedFiles.size}`,
      '',
      'To restore in CINEFORGE AI:',
      '1. Open Projects or Settings -> Cost Protection & Backups.',
      '2. Click "Restore Backup (.zip)" and select this archive.',
      '3. The project restores as a fresh project instance with all canonical character locks and images intact.',
      '',
      'Note: Cloud Run container disk is ephemeral. Keep this ZIP safely on your device or free cloud drive.',
    ].join('\n')
  );

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const filename = `${safeSlug(project.title)}-backup-${new Date().toISOString().slice(0, 10)}.zip`;
  return {
    buffer,
    filename,
    assetManifest: manifest,
    embeddedAssetsCount: addedFiles.size,
  };
}

export async function buildAllServerAssetsZipBuffer(): Promise<{ buffer: Buffer; filename: string; count: number }> {
  const zip = new JSZip();
  const folder = zip.folder('assets')!;
  const assets = listLocalAssets();
  for (const info of assets) {
    const item = readLocalAsset(info.filename);
    if (item) {
      folder.file(info.filename, item.buffer);
    }
  }
  zip.file(
    'asset-manifest.json',
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        runtimeStorage: getRuntimeStorageStatus(),
        assets,
      },
      null,
      2
    )
  );
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return {
    buffer,
    filename: `cineforge-all-assets-${new Date().toISOString().slice(0, 10)}.zip`,
    count: assets.length,
  };
}

const MAX_ZIP_ENTRIES = 200;
const MAX_ZIP_UNCOMPRESSED_BYTES = 40 * 1024 * 1024;

function assertSafeZipEntryPath(entryName: string): void {
  if (!entryName || entryName.includes('..') || entryName.startsWith('/') || entryName.includes('\\')) {
    throw new Error(`Unsafe archive path rejected: ${entryName}`);
  }
}

export async function restoreProjectFromZipBuffer(zipBuffer: Buffer): Promise<{
  project: any;
  locations: any[];
  restoredAssets: Array<{ originalPath: string; restoredUrl: string; sizeBytes: number; sha256: string; mimeType: string }>;
  warnings: string[];
}> {
  const zip = await JSZip.loadAsync(zipBuffer);
  const entries = Object.values(zip.files);
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new Error(`Archive exceeds maximum allowed entry count (${MAX_ZIP_ENTRIES}).`);
  }

  let totalBytes = 0;
  for (const entry of entries) {
    assertSafeZipEntryPath(entry.name);
  }

  const projectEntry = zip.file('project.json');
  if (!projectEntry) {
    throw new Error('Archive is missing required project.json manifest.');
  }
  const projectJsonText = await projectEntry.async('string');
  totalBytes += Buffer.byteLength(projectJsonText, 'utf8');
  if (totalBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
    throw new Error('Archive exceeds maximum allowed uncompressed size.');
  }

  let parsed: any;
  try {
    parsed = JSON.parse(projectJsonText);
  } catch {
    throw new Error('project.json inside archive is not valid JSON.');
  }

  const sourceProject = parsed?.project || parsed;
  if (!sourceProject || typeof sourceProject !== 'object' || !sourceProject.title) {
    throw new Error('Archive project.json does not contain a valid project object.');
  }

  const restoredProject = structuredClone(sourceProject);
  const restoredLocations: any[] = Array.isArray(parsed?.locations) ? structuredClone(parsed.locations) : [];

  // Assign a fresh project ID so restoring creates an isolated fresh project instance without overwriting existing work.
  const originalId = String(restoredProject.id || 'proj');
  const freshId = `proj-restored-${crypto.randomUUID().slice(0, 8)}`;
  restoredProject.id = freshId;
  restoredProject.updatedAt = new Date().toISOString();
  restoredProject.restoredFromId = originalId;
  restoredProject.restoredAt = restoredProject.updatedAt;

  if (Array.isArray(restoredProject.characters)) {
    restoredProject.characters.forEach((c: any) => {
      c.projectId = freshId;
    });
  }

  const urlRewriteMap = new Map<string, string>();
  const restoredAssets: Array<{ originalPath: string; restoredUrl: string; sizeBytes: number; sha256: string; mimeType: string }> = [];
  const warnings: string[] = [];

  for (const entry of entries) {
    if (entry.dir) continue;
    if (!entry.name.startsWith('assets/')) continue;
    const base = path.posix.basename(entry.name);
    const ext = path.extname(base).toLowerCase().replace(/^\./, '');
    if (!['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
      warnings.push(`Skipped unsupported file in archive: ${entry.name}`);
      continue;
    }
    const buf = await entry.async('nodebuffer');
    totalBytes += buf.length;
    if (totalBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error('Archive exceeds maximum allowed uncompressed size (40 MB).');
    }
    const saved = saveLocalAssetBuffer(buf, ext);
    urlRewriteMap.set(`/api/assets/${base}`, saved.url);
    urlRewriteMap.set(`assets/${base}`, saved.url);
    restoredAssets.push({
      originalPath: entry.name,
      restoredUrl: saved.url,
      sizeBytes: saved.sizeBytes,
      sha256: saved.sha256,
      mimeType: saved.mimeType,
    });
  }

  // Rewrite every slot referencing an archived asset to the newly restored local asset URL.
  const slots = collectUrlSlots(restoredProject, restoredLocations);
  for (const slot of slots) {
    const replacement = urlRewriteMap.get(slot.url);
    if (replacement) {
      slot.set(replacement);
    } else if (slot.url.startsWith('/api/assets/')) {
      const fname = slot.url.slice('/api/assets/'.length);
      if (!readLocalAsset(fname)) {
        warnings.push(`Referenced asset not included in archive: ${slot.field} (${slot.url})`);
      }
    }
  }

  return {
    project: restoredProject,
    locations: restoredLocations,
    restoredAssets,
    warnings,
  };
}
