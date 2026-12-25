import { evaluateCostEligibility } from './costGuard';
import { isGeminiConfigured } from './ai';

export interface ImageProviderDescriptor {
  id: string;
  name: string;
  model: string;
  availabilityStatus: 'available' | 'blocked_paid' | 'unavailable' | 'unconfigured';
  costClassification: 'free' | 'paid' | 'unknown';
  authStatus: 'ready' | 'missing_credentials' | 'not_required';
  usageLimits: string;
  generationCapability: 'text_to_image' | 'upload_attach' | 'prompt_only';
  referenceConditioning: boolean;
  error?: string;
  notes: string;
}

export interface ImageRenderRequest {
  prompt: string;
  aspectRatio?: string;
  referenceImageDataUrl?: string;
}

export interface ImageRenderResult {
  available: boolean;
  status: 'rendered' | 'blocked_paid' | 'unavailable';
  provider: string;
  model: string;
  costClassification: 'free' | 'paid' | 'unknown';
  expectedCostUsd: number;
  imageUrl?: string;
  reason?: string;
}

export interface RegisteredImageProvider {
  descriptor: () => ImageProviderDescriptor;
  render?: (req: ImageRenderRequest) => Promise<ImageRenderResult>;
}

const providerRegistry = new Map<string, RegisteredImageProvider>();

/**
 * Modular extension point for future verified-free image providers.
 * Providers are never auto-activated if costClassification is 'paid' or 'unknown'.
 */
export function registerImageProvider(id: string, provider: RegisteredImageProvider): void {
  providerRegistry.set(id, provider);
}

// 1. Google Gemini Image Provider (preferred once a genuinely free tier exists; blocked while paid-only)
registerImageProvider('gemini_image', {
  descriptor: () => {
    const model = process.env.CINEFORGE_IMAGE_MODEL?.trim() || 'gemini-3.1-flash-lite-image';
    const costCheck = evaluateCostEligibility({ provider: 'google_gemini', model });
    const hasKey = isGeminiConfigured();

    if (costCheck.blocked) {
      return {
        id: 'gemini_image',
        name: 'Google Gemini Image',
        model,
        availabilityStatus: 'blocked_paid',
        costClassification: 'paid',
        authStatus: hasKey ? 'ready' : 'missing_credentials',
        usageLimits: 'Paid billing required (no verified zero-cost tier)',
        generationCapability: 'text_to_image',
        referenceConditioning: true,
        error: costCheck.reason,
        notes:
          'Preferred provider architecture kept intact. Hard-blocked under Zero-Budget Mode because current Gemini image models require paid billing.',
      };
    }

    if (!hasKey) {
      return {
        id: 'gemini_image',
        name: 'Google Gemini Image',
        model,
        availabilityStatus: 'unconfigured',
        costClassification: 'paid',
        authStatus: 'missing_credentials',
        usageLimits: 'API key missing',
        generationCapability: 'text_to_image',
        referenceConditioning: true,
        notes: 'GEMINI_API_KEY is not configured.',
      };
    }

    return {
      id: 'gemini_image',
      name: 'Google Gemini Image',
      model,
      availabilityStatus: 'unavailable',
      costClassification: 'paid',
      authStatus: 'ready',
      usageLimits: 'Requires explicit paid flag and billing-enabled key',
      generationCapability: 'text_to_image',
      referenceConditioning: true,
      notes: 'CINEFORGE_ALLOW_PAID_BILLING is not enabled. Keeping strictly zero-cost.',
    };
  },
});

// 2. Creator Zero-Budget External Upload Workflow (active, genuinely $0)
registerImageProvider('external_free_upload', {
  descriptor: () => ({
    id: 'external_free_upload',
    name: 'Free External Render + Local Upload',
    model: 'User-selected free interface',
    availabilityStatus: 'available',
    costClassification: 'free',
    authStatus: 'not_required',
    usageLimits: 'Bounded only by local browser/disk storage (compressed max 4 MB per upload)',
    generationCapability: 'upload_attach',
    referenceConditioning: true,
    notes:
      'Generate photorealistic casting prompts via free-tier Gemini, render in any genuinely free external image tool, upload the image here, compress locally, and lock as canonical actor identity.',
  }),
});

// 3. Gemini Nano Banana 3 High-Res (tracked transparently as paid/blocked)
registerImageProvider('gemini_nano_banana_3', {
  descriptor: () => {
    const model = 'gemini-nano-banana-3';
    const costCheck = evaluateCostEligibility({ provider: 'google_gemini', model });
    return {
      id: 'gemini_nano_banana_3',
      name: 'Google Gemini Nano Banana 3',
      model,
      availabilityStatus: costCheck.blocked ? 'blocked_paid' : 'unavailable',
      costClassification: 'paid',
      authStatus: isGeminiConfigured() ? 'ready' : 'missing_credentials',
      usageLimits: 'Paid billing required (1K/2K/4K)',
      generationCapability: 'text_to_image',
      referenceConditioning: true,
      error: costCheck.blocked ? costCheck.reason : undefined,
      notes: 'Kept registered for future authorization once the studio generates revenue.',
    };
  },
});

export function listImageProviders(): ImageProviderDescriptor[] {
  return Array.from(providerRegistry.values()).map((p) => p.descriptor());
}

export function getActiveFreeImageProvider(): ImageProviderDescriptor | undefined {
  return listImageProviders().find(
    (p) => p.costClassification === 'free' && p.availabilityStatus === 'available'
  );
}
