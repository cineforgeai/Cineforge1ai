import type { LocationProfile, Project } from '../types';

export interface ClientAssetManifestEntry {
  field: string;
  url: string;
  storageType: 'server_temp_local' | 'inline_data_url' | 'bundled_static' | 'external_url';
  ephemeralRisk: boolean;
}

export function buildClientAssetManifest(
  project: Project,
  locations: LocationProfile[] = []
): ClientAssetManifestEntry[] {
  const entries: ClientAssetManifestEntry[] = [];
  const push = (field: string, raw: unknown) => {
    if (typeof raw !== 'string' || !raw.trim()) return;
    const url = raw.trim();
    if (url.startsWith('/api/assets/')) {
      entries.push({ field, url, storageType: 'server_temp_local', ephemeralRisk: true });
    } else if (url.startsWith('data:image/')) {
      entries.push({
        field,
        url: url.slice(0, 48) + '...',
        storageType: 'inline_data_url',
        ephemeralRisk: false,
      });
    } else if (url.startsWith('/src/') || url.startsWith('/assets/')) {
      entries.push({ field, url, storageType: 'bundled_static', ephemeralRisk: false });
    } else {
      entries.push({ field, url, storageType: 'external_url', ephemeralRisk: false });
    }
  };

  push('coverImage', project.coverImage);
  push('posterUrl', (project as any).posterUrl);
  (project.characters || []).forEach((c, ci) => {
    push(`characters[${ci}].portraitUrl`, c.portraitUrl);
    push(`characters[${ci}].fullBodyUrl`, c.fullBodyUrl);
    (c.castingCandidates || []).forEach((cand, ki) => {
      push(`characters[${ci}].castingCandidates[${ki}].imageUrl`, cand.imageUrl);
    });
    (c.additionalViews || []).forEach((v, vi) => {
      push(`characters[${ci}].additionalViews[${vi}].imageUrl`, v.imageUrl);
    });
  });
  (project.storyboards || []).forEach((sb, si) => {
    push(`storyboards[${si}].imageUrl`, sb.imageUrl);
  });
  (project.videos || []).forEach((v, vi) => {
    push(`videos[${vi}].thumbnailUrl`, v.thumbnailUrl);
  });
  locations.forEach((loc, li) => {
    push(`locations[${li}].visualReferenceUrl`, loc.visualReferenceUrl);
    (loc.references || []).forEach((r, ri) => {
      push(`locations[${li}].references[${ri}].url`, r.url);
    });
  });
  return entries;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function safeSlug(text: string): string {
  return (
    String(text || 'cineforge-project')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'cineforge-project'
  );
}

export function downloadProjectJsonWithManifest(project: Project, locations: LocationProfile[] = []) {
  const manifest = buildClientAssetManifest(project, locations);
  const payload = {
    schemaVersion: '1.0',
    exportedAt: new Date().toISOString(),
    zeroBudgetMode: true,
    maxPermittedChargeUsd: 0,
    ephemeralStorageNotice:
      'Any /api/assets/* URLs reside on ephemeral Cloud Run disk. Use ZIP backup to bundle image binaries together with project JSON.',
    project,
    locations,
    assetManifest: manifest,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  triggerBlobDownload(blob, `${safeSlug(project.title)}-manifest-${new Date().toISOString().slice(0, 10)}.json`);
  return { count: manifest.length };
}

export async function downloadProjectZip(
  project: Project,
  locations: LocationProfile[] = []
): Promise<{ filename: string; embeddedAssetsCount: number }> {
  const res = await fetch('/api/export/project-zip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, locations }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `ZIP export failed (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match?.[1] || `${safeSlug(project.title)}-backup.zip`;
  const embeddedAssetsCount = Number(res.headers.get('X-Cineforge-Assets-Count') || '0');
  triggerBlobDownload(blob, filename);
  return { filename, embeddedAssetsCount };
}

export async function downloadAllServerAssetsZip(): Promise<{ filename: string }> {
  const res = await fetch('/api/assets-archive');
  if (!res.ok) {
    throw new Error(`Asset archive download failed (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match?.[1] || `cineforge-all-assets-${new Date().toISOString().slice(0, 10)}.zip`;
  triggerBlobDownload(blob, filename);
  return { filename };
}

export async function restoreProjectZipFile(
  file: File,
  persistToServerStore = false
): Promise<{
  project: Project;
  locations: LocationProfile[];
  restoredAssetsCount: number;
  warnings: string[];
}> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const zipBase64 = btoa(binary);

  const res = await fetch('/api/import/project-zip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ zipBase64, persistToServerStore }),
  });
  const json = await res.json();
  if (!res.ok || !json.success) {
    throw new Error(json.error || `ZIP restore failed (HTTP ${res.status})`);
  }
  return {
    project: json.project,
    locations: Array.isArray(json.locations) ? json.locations : [],
    restoredAssetsCount: Array.isArray(json.restoredAssets) ? json.restoredAssets.length : 0,
    warnings: Array.isArray(json.warnings) ? json.warnings : [],
  };
}
