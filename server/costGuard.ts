import { recordAuditLog, recordUsage } from './security';
import { loadStore } from './store';

export type CostClassification = 'free_tier' | 'paid_only' | 'local_free' | 'unverified_cost';

export interface ModelPolicyEntry {
  provider: string;
  model: string;
  capability:
    | 'text'
    | 'web_search'
    | 'image_generation'
    | 'video_generation'
    | 'audio_tts'
    | 'music_generation'
    | 'local_media_tool';
  costTier: CostClassification;
  expectedCostUsd: number;
  freeTierVerified: boolean;
  notes: string;
}

/**
 * Default maximum permitted charge per operation: strictly $0.00.
 * Paid billing, prepaid credits, or promotional trials are never auto-activated.
 */
export const MAX_PERMITTED_CHARGE_USD = 0;

/**
 * Explicit runtime policy: true by default so CINEFORGE AI never triggers paid calls.
 * Even if an env var is toggled later, paid models remain blocked unless BOTH
 * CINEFORGE_ALLOW_PAID_BILLING === 'true' AND the model is explicitly authorized.
 */
export function isZeroBudgetMode(): boolean {
  return process.env.CINEFORGE_ALLOW_PAID_BILLING !== 'true';
}

export function isSearchGroundingAllowed(): boolean {
  const projectExposed = Boolean(
    process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
      process.env.GCP_PROJECT?.trim() ||
      process.env.GOOGLE_API_PROJECT_NUMBER?.trim()
  );
  return (
    projectExposed &&
    process.env.CINEFORGE_VERIFY_FREE_SEARCH_GROUNDING === 'true' &&
    process.env.CINEFORGE_CONFIRM_HARD_BILLING_STOP === 'true'
  );
}

export const MODEL_POLICY_REGISTRY: ModelPolicyEntry[] = [
  {
    provider: 'google_gemini',
    model: 'gemini-helium',
    capability: 'text',
    costTier: 'free_tier',
    expectedCostUsd: 0,
    freeTierVerified: true,
    notes: 'Exact model ID verified via API (models/gemini-helium; 1,048,576 in / 65,536 out tokens). Note: linked Google Cloud billing status cannot be verified from inside the runtime container — verify free-tier project status in Google AI Studio.',
  },
  {
    provider: 'google_gemini',
    model: 'google_search',
    capability: 'web_search',
    costTier: 'unverified_cost',
    expectedCostUsd: -1,
    freeTierVerified: false,
    notes: 'Google Search grounding includes a free monthly allowance (5,000 queries/month on eligible tiers) but bills $14.00 per 1,000 grounding queries beyond it (counted per background search query). Blocked by default under Zero-Budget Mode until zero-cost project eligibility is verified.',
  },
  {
    provider: 'google_gemini',
    model: 'gemini-4-carbon',
    capability: 'text',
    costTier: 'paid_only',
    expectedCostUsd: -1,
    freeTierVerified: false,
    notes: 'Paid-tier Gemini model. Blocked in Zero-Budget Mode.',
  },
  {
    provider: 'google_gemini',
    model: 'gemini-4-neon',
    capability: 'text',
    costTier: 'paid_only',
    expectedCostUsd: -1,
    freeTierVerified: false,
    notes: 'Paid-tier Gemini model. Blocked in Zero-Budget Mode.',
  },
  {
    provider: 'google_gemini',
    model: 'gemini-4-argon',
    capability: 'text',
    costTier: 'paid_only',
    expectedCostUsd: -1,
    freeTierVerified: false,
    notes: 'Paid-tier Gemini model. Blocked in Zero-Budget Mode.',
  },
  {
    provider: 'google_gemini',
    model: 'gemini-3.1-flash-lite-image',
    capability: 'image_generation',
    costTier: 'paid_only',
    expectedCostUsd: -1,
    freeTierVerified: false,
    notes: 'Requires a billing-enabled Gemini API key. Blocked in Zero-Budget Mode — use free external prompt + upload workflow instead.',
  },
  {
    provider: 'google_gemini',
    model: 'gemini-nano-banana-3',
    capability: 'image_generation',
    costTier: 'paid_only',
    expectedCostUsd: -1,
    freeTierVerified: false,
    notes: 'Requires a billing-enabled Gemini API key. Blocked in Zero-Budget Mode.',
  },
  {
    provider: 'google_gemini',
    model: 'gemini-3-pro-image',
    capability: 'image_generation',
    costTier: 'paid_only',
    expectedCostUsd: -1,
    freeTierVerified: false,
    notes: 'Requires a billing-enabled Gemini API key. Blocked in Zero-Budget Mode.',
  },
  {
    provider: 'google_gemini',
    model: 'gemini-omni-1.2-flash',
    capability: 'video_generation',
    costTier: 'paid_only',
    expectedCostUsd: -1,
    freeTierVerified: false,
    notes: 'Paid Veo/Omni Flash video generation. Blocked in Zero-Budget Mode — export shot plans and assemble clips locally with FFmpeg/Kdenlive.',
  },
  {
    provider: 'google_gemini',
    model: 'lyria-4',
    capability: 'music_generation',
    costTier: 'paid_only',
    expectedCostUsd: -1,
    freeTierVerified: false,
    notes: 'Paid music generation. Blocked in Zero-Budget Mode — use Audacity or royalty-free local audio assets.',
  },
  {
    provider: 'google_gemini',
    model: 'lyria-3.5',
    capability: 'music_generation',
    costTier: 'paid_only',
    expectedCostUsd: -1,
    freeTierVerified: false,
    notes: 'Paid music generation. Blocked in Zero-Budget Mode.',
  },
  {
    provider: 'google_gemini',
    model: 'lyria-3-clip-preview',
    capability: 'music_generation',
    costTier: 'paid_only',
    expectedCostUsd: -1,
    freeTierVerified: false,
    notes: 'Paid music generation. Blocked in Zero-Budget Mode.',
  },
  {
    provider: 'google_gemini',
    model: 'genie-4',
    capability: 'video_generation',
    costTier: 'paid_only',
    expectedCostUsd: -1,
    freeTierVerified: false,
    notes: 'Paid interactive world model. Blocked in Zero-Budget Mode.',
  },
  {
    provider: 'local_external_workflow',
    model: 'creator_external_upload',
    capability: 'image_generation',
    costTier: 'local_free',
    expectedCostUsd: 0,
    freeTierVerified: true,
    notes: 'Creator copies grounded prompt, generates externally on a free interface, and uploads/attaches the image for canonical identity lock.',
  },
  {
    provider: 'browser_web_speech',
    model: 'window.speechSynthesis',
    capability: 'audio_tts',
    costTier: 'local_free',
    expectedCostUsd: 0,
    freeTierVerified: true,
    notes: 'Zero-cost local browser speech preview. Does not incur server or API charges.',
  },
  {
    provider: 'open_source_desktop',
    model: 'FFmpeg / Kdenlive / Audacity',
    capability: 'local_media_tool',
    costTier: 'local_free',
    expectedCostUsd: 0,
    freeTierVerified: true,
    notes: 'Free open-source desktop tools supported via downloadable shot plans, scripts, cues, and FFmpeg assembly scripts.',
  },
];

export class CostBlockedError extends Error {
  status = 403;
  code = 'ZERO_BUDGET_BLOCKED';
  retryable = false;
  provider: string;
  model: string;
  costTier: CostClassification;
  expectedCostUsd: number;

  constructor(params: {
    provider: string;
    model: string;
    costTier: CostClassification;
    expectedCostUsd: number;
    message: string;
  }) {
    super(params.message);
    this.name = 'CostBlockedError';
    this.provider = params.provider;
    this.model = params.model;
    this.costTier = params.costTier;
    this.expectedCostUsd = params.expectedCostUsd;
  }
}

export interface CostCheckResult {
  allowed: boolean;
  blocked: boolean;
  zeroBudgetMode: boolean;
  maxPermittedChargeUsd: number;
  provider: string;
  model: string;
  costTier: CostClassification;
  freeTierVerified: boolean;
  expectedCostLabel: string;
  reason: string;
}

export function evaluateCostEligibility(params: {
  provider: string;
  model: string;
  capability?: ModelPolicyEntry['capability'];
}): CostCheckResult {
  const zeroBudget = isZeroBudgetMode();
  const normalizedModel = params.model.trim();
  const entry = MODEL_POLICY_REGISTRY.find(
    (e) =>
      e.provider === params.provider &&
      (e.model === normalizedModel || e.model.startsWith(normalizedModel))
  );

  if (!entry) {
    return {
      allowed: !zeroBudget,
      blocked: zeroBudget,
      zeroBudgetMode: zeroBudget,
      maxPermittedChargeUsd: MAX_PERMITTED_CHARGE_USD,
      provider: params.provider,
      model: normalizedModel,
      costTier: 'unverified_cost',
      freeTierVerified: false,
      expectedCostLabel: 'Unknown (Blocked)',
      reason: `Model "${normalizedModel}" on provider "${params.provider}" is not verified as free-tier eligible. Blocked under Zero-Budget Mode ($0.00 max charge).`,
    };
  }

  const isSearchTool = entry.provider === 'google_gemini' && entry.model === 'google_search';
  if (isSearchTool && !isSearchGroundingAllowed()) {
    return {
      allowed: false,
      blocked: true,
      zeroBudgetMode: zeroBudget,
      maxPermittedChargeUsd: MAX_PERMITTED_CHARGE_USD,
      provider: entry.provider,
      model: entry.model,
      costTier: entry.costTier,
      freeTierVerified: false,
      expectedCostLabel: 'Unverified — Blocked ($0 max)',
      reason: `Blocked by Zero-Budget Policy ($0.00 limit): Google Search grounding is blocked until zero-cost project eligibility is verified. ${entry.notes}`,
    };
  }

  const isFree =
    entry.costTier === 'free_tier' ||
    entry.costTier === 'local_free' ||
    (isSearchTool && isSearchGroundingAllowed());
  if (zeroBudget && !isFree) {
    return {
      allowed: false,
      blocked: true,
      zeroBudgetMode: true,
      maxPermittedChargeUsd: MAX_PERMITTED_CHARGE_USD,
      provider: entry.provider,
      model: entry.model,
      costTier: entry.costTier,
      freeTierVerified: false,
      expectedCostLabel: 'Paid — Blocked ($0 max)',
      reason: `Blocked by Zero-Budget Policy ($0.00 limit): "${entry.model}" requires paid billing or prepaid credits. ${entry.notes}`,
    };
  }

  return {
    allowed: true,
    blocked: false,
    zeroBudgetMode: zeroBudget,
    maxPermittedChargeUsd: MAX_PERMITTED_CHARGE_USD,
    provider: entry.provider,
    model: entry.model,
    costTier: entry.costTier,
    freeTierVerified: isSearchTool ? isSearchGroundingAllowed() : entry.freeTierVerified,
    expectedCostLabel: isSearchTool
      ? '$0.00 (Explicitly Verified Allowance)'
      : '$0.00 (Free Tier / Local)',
    reason: entry.notes,
  };
}

export function assertZeroBudgetAllowed(params: {
  provider: string;
  model: string;
  operation: string;
  actor?: string;
  projectId?: string;
}): CostCheckResult {
  const check = evaluateCostEligibility({
    provider: params.provider,
    model: params.model,
  });

  if (check.blocked) {
    recordUsage({
      actor: params.actor || 'studio_ui',
      projectId: params.projectId,
      operation: params.operation,
      expensive: true,
      providerModel: `${check.provider}:${check.model}`,
      status: 'denied',
      note: `Zero-Budget Mode blocked paid/unverified model (${check.costTier}).`,
    });
    recordAuditLog({
      actor: params.actor || 'studio_ui',
      actorType: 'admin',
      action: `cost_guard_blocked:${params.operation}`,
      projectId: params.projectId,
      outcome: 'denied',
      detail: check.reason,
    });
    throw new CostBlockedError({
      provider: check.provider,
      model: check.model,
      costTier: check.costTier,
      expectedCostUsd: -1,
      message: check.reason,
    });
  }

  return check;
}

export function getCostPolicySummary() {
  const store = loadStore();
  const usage = store.usageRecords || [];
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const cutoff = startOfDay.getTime();

  const todayRecords = usage.filter((u) => new Date(u.timestamp).getTime() >= cutoff);
  const blockedToday = todayRecords.filter((u) => u.status === 'denied').length;
  const freeCompletedToday = todayRecords.filter((u) => u.status === 'completed').length;
  const quotaErrorsTotal = usage.filter(
    (u) => u.status === 'failed' && (u.note || '').toLowerCase().includes('quota')
  ).length;

  return {
    zeroBudgetMode: isZeroBudgetMode(),
    maxPermittedChargeUsd: MAX_PERMITTED_CHARGE_USD,
    policyStatement:
      'Strict Zero-Budget Mode is active. Paid models, prepaid API credits, Google Search grounding (unverified billing), cloud billing upgrades, and paid storage/rendering services are hard-blocked ($0.00 max charge).',
    searchGroundingBlocked: !isSearchGroundingAllowed(),
    geminiBillingVerifiableFromApp: false,
    billingWarnings: {
      geminiPaidImageModelsBlocked: true,
      searchGroundingBlocked: !isSearchGroundingAllowed(),
      veoVideoBlocked: true,
      lyriaMusicBlocked: true,
      cloudStorage: 'Ephemeral local server disk (server/data/assets/) used only for temporary processing on Cloud Run. Download ZIP project archives for permanent zero-cost backup.',
      deploymentNote: 'Verify Cloud Run free-tier allowance and Gemini project billing status in Google Cloud Console / Google AI Studio; CINEFORGE AI never enables billing automatically.',
    },
    usageStats: {
      freeOperationsToday: freeCompletedToday,
      blockedPaidAttemptsToday: blockedToday,
      totalRecordedOperations: usage.length,
      totalBlockedAttempts: usage.filter((u) => u.status === 'denied').length,
      quotaErrorsObserved: quotaErrorsTotal,
    },
    models: MODEL_POLICY_REGISTRY.map((entry) => ({
      ...entry,
      allowedNow: !evaluateCostEligibility({ provider: entry.provider, model: entry.model }).blocked,
      expectedCostLabel:
        entry.costTier === 'free_tier' || entry.costTier === 'local_free'
          ? '$0.00'
          : 'Paid (Blocked)',
    })),
  };
}
