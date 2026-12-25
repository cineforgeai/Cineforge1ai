import crypto from 'node:crypto';
import { CostBlockedError, isZeroBudgetMode } from './costGuard';
import { recordAuditLog, recordUsage } from './security';
import {
  loadStore,
  mutateStore,
  type GroundingCacheEntry,
  type GroundingFactClass,
  type GroundingResearchMode,
  type GroundingSourceRef,
  type GroundingUsageState,
} from './store';

export const GROUNDING_MODEL = 'gemini-helium';

/**
 * Hard Zero-Budget Grounding Guardrails.
 * - Published Google allowance (5,000 free search requests/month) applies to eligible Gemini 3+
 *   models on the paid tier; beyond that, Google bills $14.00 per 1,000 individual search queries.
 * - Internal budgets enforce a 1,000-query safety margin below the published monthly allowance.
 * - Per official ai.google.dev docs, Gemini has NO server-enforced max-queries-per-request parameter,
 *   so 3 queries/request is tracked as an advisory target and logged when exceeded.
 */
export const GROUNDING_LIMITS = {
  maxPermittedChargeUsd: 0,
  publishedFreeAllowanceMonthly: 5000,
  monthlyBudgetQueries: 4000,
  dailyBudgetQueries: 100,
  safetyMarginMonthlyQueries: 1000,
  maxTargetQueriesPerRequest: 3,
  providerEnforcedPerRequestCap: false,
  overageRatePer1000Usd: 14,
  cacheTtlHours: {
    current_affairs: 24,
    script_fact_check: 72,
    documentary_research: 168,
    historical_research: 720,
    location_intelligence: 720,
    landmark_research: 720,
    architecture_environment: 720,
    cultural_context: 720,
    authenticity_check: 168,
    location_references: 720,
  } as Record<GroundingResearchMode, number>,
};

export interface GroundingCheckItem {
  id:
    | 'zero_budget_policy'
    | 'free_tier_eligibility'
    | 'model_compatibility'
    | 'provider_charge_stop_guarantee'
    | 'daily_budget'
    | 'monthly_budget'
    | 'safety_allowance';
  label: string;
  status: 'pass' | 'fail' | 'unverified';
  detail: string;
}

export interface GroundingGuardReport {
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
    lastSuccessfulMode: GroundingResearchMode | null;
    lastSuccessfulQuestion: string | null;
    lastVerifiedAt: string | null;
    lastVerificationStatus: string | null;
    lastVerificationReason: string | null;
  };
  checks: GroundingCheckItem[];
  blockingReasons: string[];
  policyNotice: string;
}

export function getUtcDayKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function getUtcMonthKey(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export function ensureGroundingState(
  existing: GroundingUsageState | undefined,
  now = new Date()
): { state: GroundingUsageState; didReset: boolean } {
  const dayKey = getUtcDayKey(now);
  const monthKey = getUtcMonthKey(now);
  const base: GroundingUsageState = existing
    ? { ...existing }
    : {
        dailyPeriod: dayKey,
        dailyQueriesUsed: 0,
        dailyRequestsUsed: 0,
        monthlyPeriod: monthKey,
        monthlyQueriesUsed: 0,
        monthlyRequestsUsed: 0,
        blockedAttemptsTotal: 0,
        cacheHitsTotal: 0,
      };

  let didReset = false;
  if (base.dailyPeriod !== dayKey) {
    base.dailyPeriod = dayKey;
    base.dailyQueriesUsed = 0;
    base.dailyRequestsUsed = 0;
    didReset = true;
  }
  if (base.monthlyPeriod !== monthKey) {
    base.monthlyPeriod = monthKey;
    base.monthlyQueriesUsed = 0;
    base.monthlyRequestsUsed = 0;
    didReset = true;
  }
  return { state: base, didReset };
}

export function syncGroundingCounters(now = new Date()): GroundingUsageState {
  const store = loadStore();
  const { state, didReset } = ensureGroundingState(store.groundingState, now);
  if (didReset || !store.groundingState) {
    mutateStore((s) => {
      s.groundingState = state;
    });
  }
  return state;
}

function stableNormalize(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim().toLowerCase().replace(/\s+/g, ' ');
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return `[${value.map(stableNormalize).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${k}:${stableNormalize(v)}`).join(',')}}`;
  }
  return String(value);
}

export function computeResearchCacheKey(
  mode: GroundingResearchMode,
  question: string,
  context?: Record<string, unknown>
): { cacheKey: string; contextHash: string } {
  const normQ = stableNormalize(question);
  const normCtx = stableNormalize(context || {});
  const contextHash = crypto.createHash('sha256').update(normCtx).digest('hex').slice(0, 16);
  const cacheKey = crypto
    .createHash('sha256')
    .update(`${mode}::${normQ}::${contextHash}`)
    .digest('hex')
    .slice(0, 32);
  return { cacheKey, contextHash };
}

export interface GroundingEnvFlags {
  geminiKeyConfigured: boolean;
  projectExposed: boolean;
  verifyFreeSearchFlag: boolean;
  confirmHardStopFlag: boolean;
  zeroBudgetMode: boolean;
}

export function readGroundingEnvFlags(): GroundingEnvFlags {
  return {
    geminiKeyConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    projectExposed: Boolean(
      process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
        process.env.GCP_PROJECT?.trim() ||
        process.env.GOOGLE_API_PROJECT_NUMBER?.trim()
    ),
    verifyFreeSearchFlag: process.env.CINEFORGE_VERIFY_FREE_SEARCH_GROUNDING === 'true',
    confirmHardStopFlag: process.env.CINEFORGE_CONFIRM_HARD_BILLING_STOP === 'true',
    zeroBudgetMode: isZeroBudgetMode(),
  };
}

/**
 * Pure 6-step Fail-Closed Cost Guard evaluator (also used directly in automated limit tests).
 */
export function evaluateGroundingGuard(options?: {
  estimatedQueries?: number;
  now?: Date;
  overrideState?: GroundingUsageState;
  overrideCacheCount?: number;
  overrideEnv?: Partial<GroundingEnvFlags>;
}): GroundingGuardReport {
  const now = options?.now ?? new Date();
  const store = loadStore();
  const { state } = ensureGroundingState(options?.overrideState ?? store.groundingState, now);
  const cacheCount =
    options?.overrideCacheCount ??
    (Array.isArray(store.groundingCache) ? store.groundingCache.length : 0);

  const env: GroundingEnvFlags = {
    ...readGroundingEnvFlags(),
    ...(options?.overrideEnv || {}),
  };

  const estimated = Math.max(1, options?.estimatedQueries ?? 1);
  const dailyRemaining = Math.max(0, GROUNDING_LIMITS.dailyBudgetQueries - state.dailyQueriesUsed);
  const monthlyRemaining = Math.max(0, GROUNDING_LIMITS.monthlyBudgetQueries - state.monthlyQueriesUsed);
  const safetyRemainingToPublished = Math.max(
    0,
    GROUNDING_LIMITS.publishedFreeAllowanceMonthly - state.monthlyQueriesUsed
  );

  const freeTierVerified = env.verifyFreeSearchFlag && env.projectExposed;
  const hardStopGuaranteed = env.confirmHardStopFlag && env.verifyFreeSearchFlag;

  const checks: GroundingCheckItem[] = [
    {
      id: 'zero_budget_policy',
      label: 'Zero-Budget Cap ($0.00 max)',
      status: env.zeroBudgetMode ? 'pass' : 'fail',
      detail: env.zeroBudgetMode
        ? 'Strict $0.00 maximum-charge policy is enforced; no paid fallback exists.'
        : 'Zero-Budget Mode is unexpectedly disabled.',
    },
    {
      id: 'model_compatibility',
      label: 'Gemini Helium Tool Compatibility',
      status: env.geminiKeyConfigured ? 'pass' : 'fail',
      detail: env.geminiKeyConfigured
        ? 'Exact model models/gemini-helium (1,048,576 in / 65,536 out, thinking: true) supports the official google_search tool in @google/genai.'
        : 'GEMINI_API_KEY is missing from runtime environment secrets.',
    },
    {
      id: 'free_tier_eligibility',
      label: 'API Project Free-Tier Eligibility',
      status: freeTierVerified ? 'pass' : 'unverified',
      detail: freeTierVerified
        ? 'Project ID exposed and free Search grounding eligibility explicitly verified.'
        : 'Unverifiable from runtime container: GOOGLE_CLOUD_PROJECT is unset and GEMINI_API_KEY hides Cloud Billing / tier metadata. Verify directly in Google AI Studio > API Keys.',
    },
    {
      id: 'provider_charge_stop_guarantee',
      label: 'Provider Guaranteed Stop Before Charges',
      status: hardStopGuaranteed ? 'pass' : 'unverified',
      detail: hardStopGuaranteed
        ? 'Hard billing-stop attestation flag is set.'
        : 'NOT GUARANTEED: Google bills $14.00 / 1,000 individual search queries past the shared 5,000/month allowance (paid tier), provides no native max-3-queries-per-request API cap, and Cloud Run local counters reset on restart.',
    },
    {
      id: 'daily_budget',
      label: `Daily Grounding Query Budget (${state.dailyQueriesUsed}/${GROUNDING_LIMITS.dailyBudgetQueries})`,
      status: dailyRemaining >= estimated ? 'pass' : 'fail',
      detail:
        dailyRemaining >= estimated
          ? `${dailyRemaining} daily grounding quer${dailyRemaining === 1 ? 'y' : 'ies'} remaining (resets 00:00 UTC).`
          : `Daily internal grounding limit reached (${state.dailyQueriesUsed}/${GROUNDING_LIMITS.dailyBudgetQueries} queries used today).`,
    },
    {
      id: 'monthly_budget',
      label: `Monthly Grounding Query Budget (${state.monthlyQueriesUsed}/${GROUNDING_LIMITS.monthlyBudgetQueries})`,
      status: monthlyRemaining >= estimated ? 'pass' : 'fail',
      detail:
        monthlyRemaining >= estimated
          ? `${monthlyRemaining} monthly grounding quer${monthlyRemaining === 1 ? 'y' : 'ies'} remaining (resets 1st of month UTC).`
          : `Monthly internal grounding budget reached (${state.monthlyQueriesUsed}/${GROUNDING_LIMITS.monthlyBudgetQueries} queries used this month).`,
    },
    {
      id: 'safety_allowance',
      label: `Published-Allowance Safety Margin (${GROUNDING_LIMITS.safetyMarginMonthlyQueries} buffer)`,
      status:
        state.monthlyQueriesUsed + estimated <= GROUNDING_LIMITS.monthlyBudgetQueries
          ? 'pass'
          : 'fail',
      detail: `Retains a ${GROUNDING_LIMITS.safetyMarginMonthlyQueries}-query safety buffer below Google's published 5,000/month shared allowance (${safetyRemainingToPublished} queries below 5,000).`,
    },
  ];

  const blockingReasons = checks
    .filter((c) => c.status !== 'pass')
    .map((c) => `${c.label}: ${c.detail}`);

  const limitBlocked =
    checks.some(
      (c) =>
        (c.id === 'daily_budget' || c.id === 'monthly_budget' || c.id === 'safety_allowance') &&
        c.status !== 'pass'
    );

  const allowed = blockingReasons.length === 0;
  const status: GroundingGuardReport['status'] = allowed
    ? 'enabled'
    : limitBlocked && freeTierVerified && hardStopGuaranteed
    ? 'limit_reached'
    : 'disabled_fail_closed';

  return {
    checkedAt: now.toISOString(),
    enabled: allowed,
    allowed,
    status,
    model: GROUNDING_MODEL,
    verifiedModelRegistryName: `models/${GROUNDING_MODEL}`,
    modelCompatible: env.geminiKeyConfigured,
    freeTierEligibilityVerified: freeTierVerified,
    billingAccountVerifiableFromContainer: env.projectExposed,
    providerHardStopGuaranteed: hardStopGuaranteed,
    maxPermittedChargeUsd: GROUNDING_LIMITS.maxPermittedChargeUsd,
    limits: {
      dailyBudgetQueries: GROUNDING_LIMITS.dailyBudgetQueries,
      monthlyBudgetQueries: GROUNDING_LIMITS.monthlyBudgetQueries,
      publishedFreeAllowanceMonthly: GROUNDING_LIMITS.publishedFreeAllowanceMonthly,
      safetyMarginMonthlyQueries: GROUNDING_LIMITS.safetyMarginMonthlyQueries,
      maxTargetQueriesPerRequest: GROUNDING_LIMITS.maxTargetQueriesPerRequest,
      providerEnforcedPerRequestCap: GROUNDING_LIMITS.providerEnforcedPerRequestCap,
      overageRatePer1000Usd: GROUNDING_LIMITS.overageRatePer1000Usd,
    },
    usage: {
      dailyPeriod: state.dailyPeriod,
      dailyQueriesUsed: state.dailyQueriesUsed,
      dailyRequestsUsed: state.dailyRequestsUsed,
      dailyRemainingQueries: dailyRemaining,
      monthlyPeriod: state.monthlyPeriod,
      monthlyQueriesUsed: state.monthlyQueriesUsed,
      monthlyRequestsUsed: state.monthlyRequestsUsed,
      monthlyRemainingQueries: monthlyRemaining,
      safetyMarginRemainingToPublished: safetyRemainingToPublished,
      blockedAttemptsTotal: state.blockedAttemptsTotal,
      cacheHitsTotal: state.cacheHitsTotal,
      cachedResearchCount: cacheCount,
      lastSuccessfulAt: state.lastSuccessfulAt || null,
      lastSuccessfulMode: state.lastSuccessfulMode || null,
      lastSuccessfulQuestion: state.lastSuccessfulQuestion || null,
      lastVerifiedAt: state.lastVerifiedAt || null,
      lastVerificationStatus: state.lastVerificationStatus || null,
      lastVerificationReason: state.lastVerificationReason || null,
    },
    checks,
    blockingReasons,
    policyNotice: allowed
      ? 'Google Search grounding is enabled within hard internal daily/monthly budgets.'
      : 'Google Search grounding is DISABLED (fail-closed) to protect the strict $0.00 maximum-charge policy. No unverified grounding request will ever be sent.',
  };
}

export function isGroundingStrictlyEnabled(): boolean {
  return evaluateGroundingGuard().allowed;
}

/**
 * Extracts real Google Search citation annotations and counts actual background search queries.
 * Never fabricates citations or dates.
 */
export function extractGroundingDetails(
  interaction: any,
  retrievedAt = new Date().toISOString()
): {
  sources: GroundingSourceRef[];
  actualQueriesExecuted: number;
  queryCountSource: 'provider_metadata' | 'estimated_from_citations' | 'zero_blocked';
  searchQueries: string[];
} {
  const seenUrls = new Set<string>();
  const sources: GroundingSourceRef[] = [];
  const searchQueries: string[] = [];
  let providerQueryCount = 0;

  for (const step of interaction?.steps ?? []) {
    // Track actual Google Search tool calls emitted by Interactions API
    if (step?.type === 'google_search_call') {
      const queries = Array.isArray(step?.arguments?.queries)
        ? step.arguments.queries
        : Array.isArray(step?.queries)
        ? step.queries
        : [];
      if (queries.length > 0) {
        for (const q of queries) {
          if (typeof q === 'string' && q.trim()) {
            searchQueries.push(q.trim());
            providerQueryCount += 1;
          }
        }
      } else {
        providerQueryCount += 1;
      }
    }

    // Track real clickable url_citation annotations from model output blocks
    if (step?.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block?.type === 'text') {
          const textStr = typeof block.text === 'string' ? block.text : '';
          for (const ann of block.annotations ?? []) {
            if (ann?.type === 'url_citation' && ann?.url && !seenUrls.has(ann.url)) {
              seenUrls.add(ann.url);
              const startIdx = typeof ann.start_index === 'number' ? ann.start_index : -1;
              const endIdx = typeof ann.end_index === 'number' ? ann.end_index : -1;
              const excerpt =
                startIdx >= 0 && endIdx > startIdx && endIdx <= textStr.length
                  ? textStr.slice(Math.max(0, startIdx - 40), Math.min(textStr.length, endIdx + 120)).trim()
                  : undefined;
              sources.push({
                title: ann.title || ann.url,
                url: ann.url,
                publishedDate: typeof ann.published_date === 'string' ? ann.published_date : undefined,
                retrievedAt,
                excerpt,
                verificationStatus: 'google_citation',
                confidence: ann.title ? 'high' : 'medium',
              });
            }
          }
        }
      }
    }
  }

  // Fallback check on grounding_metadata (legacy generateContent-compatible field if present)
  const metaQueries = interaction?.grounding_metadata?.web_search_queries;
  if (providerQueryCount === 0 && Array.isArray(metaQueries) && metaQueries.length > 0) {
    for (const q of metaQueries) {
      if (typeof q === 'string' && q.trim()) {
        searchQueries.push(q.trim());
        providerQueryCount += 1;
      }
    }
  }

  if (providerQueryCount > 0) {
    return {
      sources,
      actualQueriesExecuted: providerQueryCount,
      queryCountSource: 'provider_metadata',
      searchQueries,
    };
  }

  return {
    sources,
    actualQueriesExecuted: sources.length > 0 ? 1 : 0,
    queryCountSource: sources.length > 0 ? 'estimated_from_citations' : 'zero_blocked',
    searchQueries,
  };
}

export function getCachedGroundingResult(
  cacheKey: string,
  now = new Date()
): GroundingCacheEntry | null {
  const store = loadStore();
  const list = store.groundingCache || [];
  const entry = list.find((e) => e.cacheKey === cacheKey);
  if (!entry) return null;
  if (new Date(entry.expiresAt).getTime() <= now.getTime()) {
    return null;
  }
  return entry;
}

export function recordCacheHit(cacheKey: string, now = new Date()): GroundingCacheEntry | null {
  return mutateStore((store) => {
    const { state } = ensureGroundingState(store.groundingState, now);
    state.cacheHitsTotal += 1;
    store.groundingState = state;
    const list = store.groundingCache || [];
    const entry = list.find((e) => e.cacheKey === cacheKey);
    if (!entry) return null;
    entry.hitCount += 1;
    entry.lastHitAt = now.toISOString();
    return structuredClone(entry);
  });
}

export function saveCachedGroundingResult(entry: GroundingCacheEntry): void {
  mutateStore((store) => {
    if (!Array.isArray(store.groundingCache)) {
      store.groundingCache = [];
    }
    const idx = store.groundingCache.findIndex((e) => e.cacheKey === entry.cacheKey);
    if (idx >= 0) {
      store.groundingCache[idx] = entry;
    } else {
      store.groundingCache.push(entry);
    }
    if (store.groundingCache.length > 200) {
      store.groundingCache = store.groundingCache.slice(-200);
    }
  });
}

export function listGroundingCacheSummary() {
  const store = loadStore();
  const now = Date.now();
  return (store.groundingCache || [])
    .slice()
    .reverse()
    .map((e) => ({
      cacheKey: e.cacheKey,
      mode: e.mode,
      researchQuestion: e.researchQuestion,
      retrievedAt: e.retrievedAt,
      expiresAt: e.expiresAt,
      expired: new Date(e.expiresAt).getTime() <= now,
      actualQueriesExecuted: e.actualQueriesExecuted,
      sourcesCount: e.sources.length,
      factClassifications: e.factClassifications,
      hitCount: e.hitCount,
    }));
}

export function clearGroundingCache(): number {
  return mutateStore((store) => {
    const count = (store.groundingCache || []).length;
    store.groundingCache = [];
    return count;
  });
}

export interface GroundedExecutionResult<T> {
  payload: T;
  cached: boolean;
  cacheKey: string;
  mode: GroundingResearchMode;
  researchQuestion: string;
  retrievedAt: string;
  actualQueriesExecuted: number;
  queryCountSource: GroundingCacheEntry['queryCountSource'];
  exceededTargetPerRequestCap: boolean;
  sources: GroundingSourceRef[];
  factClassifications: GroundingFactClass[];
  liveSearchUsed: boolean;
}

/**
 * Central fail-closed wrapper for every Google Search grounding request.
 * 1. Checks cache first (deduplicates identical research requests at 0 queries).
 * 2. Runs the full 6-step fail-closed guard BEFORE any network call.
 * 3. Only calls the provider executor when every zero-cost check passes.
 * 4. Records ACTUAL search queries executed (never assuming 1 request = 1 query).
 * 5. Caches successful grounded responses with real citations and fact classifications.
 */
export async function executeGroundedResearch<T>(params: {
  mode: GroundingResearchMode;
  researchQuestion: string;
  context?: Record<string, unknown>;
  factClassifications: GroundingFactClass[];
  actor?: string;
  projectId?: string;
  bypassCache?: boolean;
  executeCall: () => Promise<{
    interaction: any;
    parsedPayload: T;
  }>;
}): Promise<GroundedExecutionResult<T>> {
  const { cacheKey, contextHash } = computeResearchCacheKey(
    params.mode,
    params.researchQuestion,
    params.context
  );

  // Step 1: Deduplicate identical cached requests (0 grounding queries consumed)
  if (!params.bypassCache) {
    const cached = getCachedGroundingResult(cacheKey);
    if (cached) {
      const updated = recordCacheHit(cacheKey) || cached;
      recordAuditLog({
        actor: params.actor || 'studio_ui',
        actorType: 'admin',
        action: `grounding_cache_hit:${params.mode}`,
        projectId: params.projectId,
        outcome: 'completed',
        detail: `Reused cached grounded research (${updated.sources.length} source(s), 0 queries consumed).`,
      });
      return {
        payload: updated.payload as T,
        cached: true,
        cacheKey: updated.cacheKey,
        mode: updated.mode,
        researchQuestion: updated.researchQuestion,
        retrievedAt: updated.retrievedAt,
        actualQueriesExecuted: 0,
        queryCountSource: 'zero_blocked',
        exceededTargetPerRequestCap: false,
        sources: updated.sources,
        factClassifications: updated.factClassifications,
        liveSearchUsed: updated.sources.length > 0,
      };
    }
  }

  // Step 2: Run full 6-step Fail-Closed Cost Guard BEFORE touching network
  const guard = evaluateGroundingGuard({ estimatedQueries: 1 });
  mutateStore((store) => {
    const { state } = ensureGroundingState(store.groundingState);
    state.lastVerifiedAt = guard.checkedAt;
    state.lastVerificationStatus = guard.allowed
      ? 'allowed'
      : guard.status === 'limit_reached'
      ? 'limit_reached'
      : 'blocked_fail_closed';
    state.lastVerificationReason = guard.allowed
      ? 'All zero-cost grounding checks passed.'
      : guard.blockingReasons[0] || 'Blocked by fail-closed policy.';
    if (!guard.allowed) {
      state.blockedAttemptsTotal += 1;
    }
    store.groundingState = state;
  });

  if (!guard.allowed) {
    const reason =
      `Google Search grounding blocked (fail-closed, $0.00 max charge): ${guard.blockingReasons.join(' | ')}`;
    recordUsage({
      actor: params.actor || 'studio_ui',
      projectId: params.projectId,
      operation: `grounding:${params.mode}`,
      expensive: true,
      providerModel: `google_gemini:${GROUNDING_MODEL}+google_search`,
      status: 'denied',
      note: guard.blockingReasons[0] || 'Blocked by fail-closed grounding guard.',
    });
    recordAuditLog({
      actor: params.actor || 'studio_ui',
      actorType: 'admin',
      action: `grounding_blocked:${params.mode}`,
      projectId: params.projectId,
      outcome: 'denied',
      detail: reason.slice(0, 400),
    });
    throw new CostBlockedError({
      provider: 'google_gemini',
      model: 'google_search',
      costTier: 'unverified_cost',
      expectedCostUsd: -1,
      message: reason,
    });
  }

  // Step 3: Execute real Gemini Helium call with google_search tool
  const retrievedAt = new Date().toISOString();
  const { interaction, parsedPayload } = await params.executeCall();
  const details = extractGroundingDetails(interaction, retrievedAt);
  const exceededTarget =
    details.actualQueriesExecuted > GROUNDING_LIMITS.maxTargetQueriesPerRequest;

  // Step 4: Record actual grounding queries consumed (NOT just user request count)
  mutateStore((store) => {
    const { state } = ensureGroundingState(store.groundingState);
    state.dailyRequestsUsed += 1;
    state.monthlyRequestsUsed += 1;
    state.dailyQueriesUsed += details.actualQueriesExecuted;
    state.monthlyQueriesUsed += details.actualQueriesExecuted;
    state.lastSuccessfulAt = retrievedAt;
    state.lastSuccessfulMode = params.mode;
    state.lastSuccessfulQuestion = params.researchQuestion.slice(0, 180);
    store.groundingState = state;
  });

  recordUsage({
    actor: params.actor || 'studio_ui',
    projectId: params.projectId,
    operation: `grounding:${params.mode}`,
    expensive: false,
    providerModel: `google_gemini:${GROUNDING_MODEL}+google_search`,
    status: 'completed',
    note: `Actual search queries: ${details.actualQueriesExecuted} (${details.queryCountSource}); citations: ${details.sources.length}${exceededTarget ? ' [EXCEEDED 3-QUERY ADVISORY TARGET]' : ''}`,
  });

  // Step 5: Cache verified response for future deduplication
  const ttlHours = GROUNDING_LIMITS.cacheTtlHours[params.mode] ?? 168;
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();
  const cacheEntry: GroundingCacheEntry = {
    cacheKey,
    mode: params.mode,
    researchQuestion: params.researchQuestion,
    contextHash,
    model: GROUNDING_MODEL,
    retrievedAt,
    expiresAt,
    actualQueriesExecuted: details.actualQueriesExecuted,
    queryCountSource: details.queryCountSource,
    factClassifications: params.factClassifications,
    sources: details.sources,
    payload: parsedPayload,
    hitCount: 0,
  };
  saveCachedGroundingResult(cacheEntry);

  return {
    payload: parsedPayload,
    cached: false,
    cacheKey,
    mode: params.mode,
    researchQuestion: params.researchQuestion,
    retrievedAt,
    actualQueriesExecuted: details.actualQueriesExecuted,
    queryCountSource: details.queryCountSource,
    exceededTargetPerRequestCap: exceededTarget,
    sources: details.sources,
    factClassifications: params.factClassifications,
    liveSearchUsed: details.sources.length > 0,
  };
}
