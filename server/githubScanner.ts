import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const GITHUB_MAX_SINGLE_TEXT_BYTES = 1536 * 1024; // 1.5 MB per source/lock file
export const GITHUB_MAX_SINGLE_BINARY_BYTES = 512 * 1024; // 512 KB per binary asset
export const GITHUB_MAX_TOTAL_BACKUP_BYTES = 20 * 1024 * 1024; // 20 MB total snapshot cap (GitHub Free safe)

export interface BackupCandidateFile {
  repoPath: string; // POSIX relative path (e.g. "src/App.tsx")
  sizeBytes: number;
  gitBlobSha1: string;
  isBinary: boolean;
  buffer: Buffer;
}

export interface ExcludedPathEntry {
  repoPath: string;
  reason: 'ignored_directory' | 'secret_file' | 'large_media' | 'runtime_storage' | 'workflow_blocked' | 'symlink';
  detail: string;
}

export interface SecretScanFinding {
  repoPath: string;
  rule: string;
  line: number;
  snippetRedacted: string;
}

export interface ZeroBudgetViolation {
  repoPath: string;
  rule: string;
  detail: string;
}

export interface WorkspaceBackupScanResult {
  checkedAt: string;
  rootDir: string;
  blocked: boolean;
  blockedReason: 'secret_detected' | 'zero_budget_violation' | null;
  includedFiles: BackupCandidateFile[];
  totalIncludedBytes: number;
  excludedPaths: ExcludedPathEntry[];
  secretFindings: SecretScanFinding[];
  zeroBudgetViolations: ZeroBudgetViolation[];
  summary: {
    includedCount: number;
    excludedCount: number;
    secretFindingsCount: number;
    zeroBudgetViolationsCount: number;
    totalIncludedBytes: number;
    maxPermittedChargeUsd: 0;
  };
}

const EXCLUDED_TOP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.vite',
  '.cache',
  '.aistudio',
  'logs',
  'tmp',
  '.tmp',
  'uploads',
  'media',
  'actor-references',
  'private-references',
  'backups',
  'exports',
  'data',
]);

const EXCLUDED_SUBTREE_PREFIXES = [
  'server/data',
  'server/data/assets',
  'src/assets/images',
  '.github/workflows',
];

const BANNED_MEDIA_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.mkv',
  '.avi',
  '.webm',
  '.mp3',
  '.wav',
  '.flac',
  '.aac',
  '.ogg',
  '.m4a',
  '.zip',
  '.tar',
  '.gz',
  '.tgz',
  '.7z',
  '.rar',
  '.psd',
  '.ai',
  '.blend',
  '.sqlite',
  '.sqlite3',
  '.db',
  '.db-shm',
  '.db-wal',
  '.log',
  '.tsbuildinfo',
]);

const BANNED_SECRET_EXTENSIONS = new Set([
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.jks',
  '.crt',
]);

const KNOWN_TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.md',
  '.css',
  '.html',
  '.txt',
  '.yml',
  '.yaml',
  '.example',
  '.gitignore',
  '.lock',
  '.svg',
]);

// Constructed dynamically so this scanner source file never triggers itself on a self-scan.
const GH_CLASSIC_PREFIX = ['gh', 'p_'].join('');
const GH_OAUTH_PREFIX = ['gh', 'o_'].join('');
const GH_USER_PREFIX = ['gh', 'u_'].join('');
const GH_SERVER_PREFIX = ['gh', 's_'].join('');
const GH_FINE_PAT_PREFIX = ['github', '_pat_'].join('');
const GOOGLE_API_PREFIX = ['AI', 'za'].join('');
const OPENAI_PREFIX = ['sk', '-'].join('');
const AWS_KEY_PREFIX = ['AK', 'IA'].join('');
const PEM_BEGIN = ['-----BEGIN ', '(?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----'].join('');

const SECRET_RULES: Array<{ name: string; regex: RegExp }> = [
  {
    name: 'GitHub Personal / OAuth Token',
    regex: new RegExp(`(?:${GH_CLASSIC_PREFIX}|${GH_OAUTH_PREFIX}|${GH_USER_PREFIX}|${GH_SERVER_PREFIX})[A-Za-z0-9_]{20,}`),
  },
  {
    name: 'GitHub Fine-Grained PAT',
    regex: new RegExp(`${GH_FINE_PAT_PREFIX}[A-Za-z0-9_]{22,}`),
  },
  {
    name: 'Google / Firebase API Key',
    regex: new RegExp(`${GOOGLE_API_PREFIX}[0-9A-Za-z_-]{30,}`),
  },
  {
    name: 'OpenAI / Provider Secret Key',
    regex: new RegExp(`\\b${OPENAI_PREFIX}(?:proj-)?[A-Za-z0-9_-]{24,}`),
  },
  {
    name: 'AWS Access Key ID',
    regex: new RegExp(`\\b${AWS_KEY_PREFIX}[0-9A-Z]{16}\\b`),
  },
  {
    name: 'Private Key Material',
    regex: new RegExp(PEM_BEGIN),
  },
  {
    name: 'CINEFORGE Bearer / Session Token',
    regex: /\b(?:cf|cfoa|cfor|cfsess)_[A-Za-z0-9_-]{20,}/,
  },
  {
    name: 'Hardcoded Env Secret Assignment',
    regex: /(?:GITHUB_TOKEN|GITHUB_CLIENT_SECRET|GEMINI_API_KEY|CINEFORGE_ADMIN_PASSCODE)\s*[:=]\s*["'](?!MY_|YOUR_|example|<)[A-Za-z0-9_./+-]{16,}["']/,
  },
];

export function redactSecretsInText(input: string, extraSecrets: Array<string | undefined | null> = []): string {
  let out = String(input || '');
  for (const raw of extraSecrets) {
    const trimmed = String(raw || '').trim();
    if (trimmed.length >= 6) {
      out = out.split(trimmed).join('[REDACTED]');
    }
  }
  out = out.replace(
    new RegExp(`(?:${GH_CLASSIC_PREFIX}|${GH_OAUTH_PREFIX}|${GH_USER_PREFIX}|${GH_SERVER_PREFIX}|${GH_FINE_PAT_PREFIX})[A-Za-z0-9_]{8,}`, 'g'),
    '[REDACTED_GITHUB_TOKEN]'
  );
  out = out.replace(new RegExp(`${GOOGLE_API_PREFIX}[0-9A-Za-z_-]{16,}`, 'g'), '[REDACTED_GOOGLE_KEY]');
  out = out.replace(/\b(?:cf|cfoa|cfor|cfsess)_[A-Za-z0-9_-]{12,}/g, '[REDACTED_CF_TOKEN]');
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi, 'Bearer [REDACTED]');
  out = out.replace(/https:\/\/[^/@\s]+@github\.com/gi, 'https://[REDACTED]@github.com');
  return out;
}

export function computeGitBlobSha1(buffer: Buffer): string {
  const header = Buffer.from(`blob ${buffer.length}\0`, 'utf8');
  return crypto.createHash('sha1').update(header).update(buffer).digest('hex');
}

export function isSensitiveFilename(repoPath: string): { sensitive: boolean; detail?: string } {
  const base = path.posix.basename(repoPath);
  const lower = base.toLowerCase();
  const ext = path.posix.extname(lower);

  if (lower === 'firebase-applet-config.json') {
    return { sensitive: true, detail: 'Live Firebase/Google OAuth client config (use firebase-applet-config.example.json instead).' };
  }
  if (lower === '.env' || (lower.startsWith('.env.') && lower !== '.env.example')) {
    return { sensitive: true, detail: 'Local .env secrets file (use .env.example placeholder template instead).' };
  }
  if (lower === '.npmrc') {
    return { sensitive: true, detail: 'npm registry authentication config excluded.' };
  }
  if (BANNED_SECRET_EXTENSIONS.has(ext)) {
    return { sensitive: true, detail: `Cryptographic key/certificate file (${ext}) excluded.` };
  }
  if ((lower.includes('credentials') || lower.includes('service-account')) && ext === '.json') {
    return { sensitive: true, detail: 'Credential/service-account JSON file excluded.' };
  }
  return { sensitive: false };
}

export function scanBufferForSecrets(repoPath: string, buffer: Buffer): SecretScanFinding[] {
  const findings: SecretScanFinding[] = [];
  // Skip binary buffers for regex text scanning (large binaries are size/extension filtered)
  const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
  if (sample.includes(0)) return findings;

  const text = buffer.toString('utf8');
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    for (const rule of SECRET_RULES) {
      if (rule.regex.test(lineText)) {
        findings.push({
          repoPath,
          rule: rule.name,
          line: i + 1,
          snippetRedacted: redactSecretsInText(lineText.trim()).slice(0, 120),
        });
      }
    }
  }
  return findings;
}

function isBinaryBuffer(repoPath: string, buffer: Buffer): boolean {
  const ext = path.posix.extname(repoPath.toLowerCase());
  if (KNOWN_TEXT_EXTENSIONS.has(ext) || path.posix.basename(repoPath).startsWith('.env')) {
    return false;
  }
  const len = Math.min(buffer.length, 4096);
  for (let i = 0; i < len; i++) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

export function collectAndScanWorkspace(options?: {
  rootDir?: string;
  extraInjectedPaths?: Array<{ repoPath: string; content: Buffer | string }>;
}): WorkspaceBackupScanResult {
  const rootDir = path.resolve(options?.rootDir || process.cwd());
  const rootWithSep = rootDir.endsWith(path.sep) ? rootDir : rootDir + path.sep;

  const includedFiles: BackupCandidateFile[] = [];
  const excludedPaths: ExcludedPathEntry[] = [];
  const secretFindings: SecretScanFinding[] = [];
  const zeroBudgetViolations: ZeroBudgetViolation[] = [];
  let totalIncludedBytes = 0;

  const evaluateCandidate = (repoPath: string, buffer: Buffer) => {
    const normalized = repoPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const lower = normalized.toLowerCase();
    const ext = path.posix.extname(lower);

    if (lower.startsWith('.github/workflows/')) {
      excludedPaths.push({
        repoPath: normalized,
        reason: 'workflow_blocked',
        detail: 'GitHub Actions workflow blocked under Zero-Budget Policy.',
      });
      zeroBudgetViolations.push({
        repoPath: normalized,
        rule: 'No GitHub Actions Workflows',
        detail: 'Automated CI/CD workflow files are disabled to prevent any risk of exceeding GitHub Free runner minutes.',
      });
      return;
    }

    if (lower === '.gitattributes' && buffer.toString('utf8').includes('filter=lfs')) {
      zeroBudgetViolations.push({
        repoPath: normalized,
        rule: 'No Git LFS',
        detail: 'Git LFS tracking is blocked under Zero-Budget Policy.',
      });
      return;
    }

    const sens = isSensitiveFilename(normalized);
    if (sens.sensitive) {
      excludedPaths.push({
        repoPath: normalized,
        reason: 'secret_file',
        detail: sens.detail || 'Sensitive credential file excluded.',
      });
      return;
    }

    if (BANNED_MEDIA_EXTENSIONS.has(ext)) {
      excludedPaths.push({
        repoPath: normalized,
        reason: 'large_media',
        detail: `Media/archive/database/log extension (${ext}) belongs in Google Drive or local storage, not GitHub.`,
      });
      return;
    }

    if (
      normalized === 'bun.lock' ||
      normalized === 'package-lock.json' ||
      normalized === 'yarn.lock'
    ) {
      // Lockfiles are text source artifacts; allow up to 1.5 MB
    }

    const binary = isBinaryBuffer(normalized, buffer);
    const maxBytes = binary ? GITHUB_MAX_SINGLE_BINARY_BYTES : GITHUB_MAX_SINGLE_TEXT_BYTES;
    if (buffer.length > maxBytes) {
      excludedPaths.push({
        repoPath: normalized,
        reason: 'large_media',
        detail: `File size (${Math.round(buffer.length / 1024)} KB) exceeds GitHub backup limit (${Math.round(maxBytes / 1024)} KB). Store large assets in Google Drive.`,
      });
      return;
    }

    // Run content secret scan on every file eligible to enter the tree
    const findings = scanBufferForSecrets(normalized, buffer);
    if (findings.length > 0) {
      secretFindings.push(...findings);
      return;
    }

    totalIncludedBytes += buffer.length;
    includedFiles.push({
      repoPath: normalized,
      sizeBytes: buffer.length,
      gitBlobSha1: computeGitBlobSha1(buffer),
      isBinary: binary,
      buffer,
    });
  };

  const walk = (absDir: string, relPosix: string) => {
    const resolvedDir = path.resolve(absDir);
    if (resolvedDir !== rootDir && !resolvedDir.startsWith(rootWithSep)) {
      throw new Error('Refusing to traverse outside workspace root.');
    }

    const entries = fs.readdirSync(resolvedDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const childRel = relPosix ? `${relPosix}/${entry.name}` : entry.name;
      const childAbs = path.resolve(resolvedDir, entry.name);
      if (!childAbs.startsWith(rootWithSep)) continue;

      if (entry.isSymbolicLink()) {
        excludedPaths.push({
          repoPath: childRel,
          reason: 'symlink',
          detail: 'Symbolic links excluded for safety.',
        });
        continue;
      }

      if (entry.isDirectory()) {
        const lowerRel = childRel.toLowerCase();
        if (EXCLUDED_TOP_DIRS.has(entry.name.toLowerCase())) {
          excludedPaths.push({
            repoPath: `${childRel}/`,
            reason: entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'build'
              ? 'ignored_directory'
              : 'runtime_storage',
            detail: 'Directory excluded by .gitignore / Zero-Budget policy.',
          });
          continue;
        }
        if (EXCLUDED_SUBTREE_PREFIXES.some((p) => lowerRel === p || lowerRel.startsWith(`${p}/`))) {
          excludedPaths.push({
            repoPath: `${childRel}/`,
            reason: lowerRel.startsWith('.github/workflows') ? 'workflow_blocked' : 'large_media',
            detail: lowerRel.startsWith('.github/workflows')
              ? 'GitHub Actions workflows excluded under Zero-Budget policy.'
              : 'Runtime storage or production media directory excluded (stored in Google Drive).',
          });
          continue;
        }
        walk(childAbs, childRel);
        continue;
      }

      if (entry.isFile()) {
        const lowerBase = entry.name.toLowerCase();
        if (lowerBase === '.ds_store' || lowerBase === 'thumbs.db') {
          excludedPaths.push({
            repoPath: childRel,
            reason: 'ignored_directory',
            detail: 'OS metadata file excluded.',
          });
          continue;
        }
        const buf = fs.readFileSync(childAbs);
        evaluateCandidate(childRel, buf);
      }
    }
  };

  walk(rootDir, '');

  if (options?.extraInjectedPaths) {
    for (const extra of options.extraInjectedPaths) {
      const buf = Buffer.isBuffer(extra.content) ? extra.content : Buffer.from(extra.content, 'utf8');
      evaluateCandidate(extra.repoPath, buf);
    }
  }

  if (totalIncludedBytes > GITHUB_MAX_TOTAL_BACKUP_BYTES) {
    zeroBudgetViolations.push({
      repoPath: '(repository snapshot)',
      rule: 'Total Backup Size Limit Exceeded',
      detail: `Total snapshot size (${(totalIncludedBytes / (1024 * 1024)).toFixed(2)} MB) exceeds the 20 MB source-only cap.`,
    });
  }

  const blockedReason =
    secretFindings.length > 0
      ? 'secret_detected'
      : zeroBudgetViolations.length > 0
      ? 'zero_budget_violation'
      : null;

  return {
    checkedAt: new Date().toISOString(),
    rootDir,
    blocked: blockedReason !== null,
    blockedReason,
    includedFiles,
    totalIncludedBytes,
    excludedPaths,
    secretFindings,
    zeroBudgetViolations,
    summary: {
      includedCount: includedFiles.length,
      excludedCount: excludedPaths.length,
      secretFindingsCount: secretFindings.length,
      zeroBudgetViolationsCount: zeroBudgetViolations.length,
      totalIncludedBytes,
      maxPermittedChargeUsd: 0,
    },
  };
}
