import { GoogleGenAI } from '@google/genai';
import { CostBlockedError, assertZeroBudgetAllowed } from './costGuard';
import { executeGroundedResearch } from './grounding';
import { PROMPT_INJECTION_GUARD, wrapUntrustedData } from './security';
import type { GroundingFactClass, GroundingResearchMode } from './store';

export const DEFAULT_MODEL = 'gemini-helium';

function getApiKey(): string {
  return process.env.GEMINI_API_KEY?.trim() || '';
}

export function isGeminiConfigured(): boolean {
  return getApiKey().length > 0;
}

export function getAiClient(): GoogleGenAI {
  const apiKey = getApiKey();
  if (!apiKey) {
    const err = new Error('GEMINI_API_KEY is not configured in environment secrets.') as Error & {
      status?: number;
      code?: string;
    };
    err.status = 503;
    err.code = 'GEMINI_KEY_MISSING';
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export function parseJsonSafe(rawText: string) {
  const trimmed = (rawText || '{}').trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      return JSON.parse(fenced[1].trim());
    }
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    const firstBracket = trimmed.indexOf('[');
    const lastBracket = trimmed.lastIndexOf(']');
    if (firstBracket !== -1 && (firstBrace === -1 || firstBracket < firstBrace) && lastBracket > firstBracket) {
      return JSON.parse(trimmed.slice(firstBracket, lastBracket + 1));
    }
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Model response was not valid JSON.');
  }
}

export function extractUrlCitations(interaction: any): Array<{ title: string; url: string }> {
  const seen = new Set<string>();
  const out: Array<{ title: string; url: string }> = [];
  for (const step of interaction?.steps ?? []) {
    if (step?.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block?.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann?.type === 'url_citation' && ann?.url && !seen.has(ann.url)) {
              seen.add(ann.url);
              out.push({ title: ann.title || ann.url, url: ann.url });
            }
          }
        }
      }
    }
  }
  return out;
}

export function buildLocationGroundingBlock(loc: any): string {
  if (!loc) return 'No structured Location Profile assigned.';
  return [
    `LOCATION PROFILE: ${loc.name || 'Unnamed'}`,
    `Mode: ${loc.isFictional ? 'Fictional World-Building' : loc.locationFidelity || 'geographically authentic'}`,
    `Type: ${loc.locationType === 'custom' && loc.customLocationType ? loc.customLocationType : loc.locationType || 'urban'}`,
    `Geography: ${[
      loc.country,
      loc.stateOrProvince,
      loc.city,
      loc.neighbourhood,
      loc.landmark ? `Public landmark: ${loc.landmark}` : '',
    ]
      .filter(Boolean)
      .join(' -> ')}`,
    loc.isFictional && loc.worldBuildingSummary ? `World-Building: ${loc.worldBuildingSummary}` : '',
    loc.architecturalStyle ? `Architecture: ${loc.architecturalStyle}` : '',
    loc.buildingMaterials ? `Materials: ${loc.buildingMaterials}` : '',
    loc.climateAndSeason ? `Climate & Season: ${loc.climateAndSeason}` : '',
    loc.terrainAndVegetation ? `Terrain & Vegetation: ${loc.terrainAndVegetation}` : '',
    loc.roadAndTransport ? `Roads & Transport: ${loc.roadAndTransport}` : '',
    loc.culturalAndSocialContext ? `Cultural Context: ${loc.culturalAndSocialContext}` : '',
    loc.localClothingAndDetails ? `Local Clothing & Details: ${loc.localClothingAndDetails}` : '',
    loc.languageAndAccent ? `Language & Accent: ${loc.languageAndAccent}` : '',
    loc.timeOfDayAndLighting ? `Time of Day & Lighting: ${loc.timeOfDayAndLighting}` : '',
    loc.continuityNotes ? `Continuity Lock: ${loc.continuityNotes}` : '',
    loc.avoidContradictions ? `STRICTLY AVOID CONTRADICTIONS: ${loc.avoidContradictions}` : '',
    loc.safety
      ? `Safety Rules: ${[
          loc.safety.fictionalCompositeHomes ? 'Fictional composite homes only (no exact private residences).' : '',
          loc.safety.noPrivateAddresses ? 'Never show real private residential addresses.' : '',
          loc.safety.publicLandmarksOnly ? 'Public landmarks only.' : '',
          loc.safety.noFictionalCrimesAtRealPrivateLocations
            ? 'Do not depict fictional crimes at real identifiable private addresses.'
            : '',
          loc.safety.fictionDisclaimer ? 'Clearly fictional storytelling, not documentary depiction.' : '',
          loc.safety.customRestrictions || '',
        ]
          .filter(Boolean)
          .join(' ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function classifyAiError(error: any): {
  status: number;
  code: string;
  message: string;
  retryable: boolean;
} {
  const status = error?.status || error?.statusCode || 500;
  const msg = String(error?.message || 'AI generation failed.');
  if (error instanceof CostBlockedError || error?.code === 'ZERO_BUDGET_BLOCKED') {
    return {
      status: 403,
      code: 'ZERO_BUDGET_BLOCKED',
      message: msg,
      retryable: false,
    };
  }
  if (error?.code === 'GEMINI_KEY_MISSING' || msg.includes('GEMINI_API_KEY')) {
    return {
      status: 503,
      code: 'GEMINI_UNAVAILABLE',
      message: 'GEMINI_API_KEY is not configured on the server.',
      retryable: false,
    };
  }
  if (status === 403 || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
    return {
      status: status === 403 ? 403 : 400,
      code: 'AI_AUTH_ERROR',
      message: 'Gemini API key error. Please verify GEMINI_API_KEY in Settings > Secrets.',
      retryable: false,
    };
  }
  if (status === 429 || msg.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      code: 'FREE_QUOTA_EXHAUSTED',
      message:
        'Free-tier Gemini quota reached. No paid model was called and no charge was incurred. All local authoring, prompt copying, uploads, and exports remain available—retry after the quota window resets.',
      retryable: true,
    };
  }
  if (error?.name === 'AbortError') {
    return {
      status: 499,
      code: 'CANCELLED',
      message: 'Generation was cancelled.',
      retryable: true,
    };
  }
  return {
    status: 500,
    code: 'AI_ERROR',
    message: msg,
    retryable: status >= 500,
  };
}

export async function generateStoryPackage(params: {
  title: string;
  genre: string;
  premise: string;
  location?: string;
  locationProfile?: any;
  secondaryLocations?: any[];
  currentAffairsBriefing?: any;
  duration?: string;
  language?: string;
  tone?: string;
  narrativeStyle?: string;
  targetAudience?: string;
  characterCount?: number;
  sceneCount?: number;
  episodeType?: string;
  action?: string;
  signal?: AbortSignal;
}) {
  const ai = getAiClient();
  assertZeroBudgetAllowed({
    provider: 'google_gemini',
    model: DEFAULT_MODEL,
    operation: 'generate_story',
  });
  const primaryLocText = buildLocationGroundingBlock(params.locationProfile);
  const secondaryText =
    Array.isArray(params.secondaryLocations) && params.secondaryLocations.length > 0
      ? params.secondaryLocations
          .map((l: any, idx: number) => `Secondary Location ${idx + 1}:\n${buildLocationGroundingBlock(l)}`)
          .join('\n\n')
      : '';

  const affairsText = params.currentAffairsBriefing?.enabled
    ? `CURRENT AFFAIRS CONTEXT (${params.currentAffairsBriefing.settingType}, ${params.currentAffairsBriefing.targetDate}):\n${wrapUntrustedData('current_affairs', params.currentAffairsBriefing.briefingSummary)}\nIntegration Note: ${params.currentAffairsBriefing.suggestedIntegration}\nSensitivities: ${params.currentAffairsBriefing.sensitivities}`
    : 'Current affairs integration: OFF (pure fictional context).';

  const prompt = `${PROMPT_INJECTION_GUARD}

You are a master cinematic film director and screenwriter creating a geographically authentic production package for a ${params.genre} ${params.episodeType || 'Standalone'} project titled ${JSON.stringify(params.title)}.

Premise:
${wrapUntrustedData('project_premise', params.premise)}
Fallback Location Text: ${params.location || 'See Location Profile'}
Target Audience: ${params.targetAudience || 'Global streaming audiences'}
Language/Cultural Context: ${params.language || params.locationProfile?.languageAndAccent || 'English'}
Duration: ${params.duration || '18 minutes'}
Tone: ${params.tone || 'Cinematic realism'}
Narrative Style: ${params.narrativeStyle || 'Naturalistic'}
Requested Main Characters: ${params.characterCount || 3}
Requested Key Scenes: ${params.sceneCount || 4}
Action Mode: ${params.action || 'generate'}

${primaryLocText}

${secondaryText}

${affairsText}

CRITICAL RULES:
- Every scene heading, action description, clothing detail, road, architecture, climate, vegetation, and dialogue cadence MUST authentically match its assigned location profile and strictly obey AVOID CONTRADICTIONS.
- Follow all safety rules (fictional composite private homes, no real private addresses).
- Return strictly valid JSON (no markdown fences) with this structure:
{
  "logline": "Punchy 1-2 sentence cinematic logline.",
  "synopsis": "Compelling 2-3 paragraph synopsis grounded in the exact location.",
  "detailedPlot": "Act I, Act II, Act III plot arc respecting location continuity.",
  "characters": [
    {
      "name": "Character Name",
      "role": "Protagonist / Antagonist / Supporting",
      "age": "32",
      "gender": "Female",
      "ethnicity": "Regionally authentic background",
      "facialFeatures": "Specific realistic facial features",
      "skinTone": "Natural skin tone",
      "hairstyle": "Authentic hairstyle",
      "eyeColor": "Dark brown",
      "wardrobe": "Locally plausible wardrobe matching climate and culture",
      "personality": "Personality summary",
      "backstory": "Brief history connected to the location",
      "voiceDescription": "Accent, cadence, pitch matching location language preferences"
    }
  ],
  "screenplay": [
    {
      "sceneNumber": 1,
      "episodeNumber": 1,
      "timeOfDay": "Late Afternoon / Midnight / etc.",
      "locationName": "Name of assigned location profile",
      "heading": "INT./EXT. AUTHENTIC FICTIONAL COMPOSITE LOCATION - TIME",
      "action": "Vivid sensory scene action grounded in the location architecture, weather, and props.",
      "continuityNotes": "Key visual details to preserve in subsequent scenes.",
      "dialogue": [
        { "character": "NAME", "line": "Authentic dialogue respecting local cadence." }
      ]
    }
  ],
  "sceneBreakdown": [
    {
      "scene": 1,
      "episodeNumber": 1,
      "title": "Scene title",
      "visualDirection": "Lens, framing, location textures, lighting, and what contradictions to avoid.",
      "audioNotes": "Locally plausible ambient soundscape and score.",
      "emotionalProgression": "Emotional shift"
    }
  ]
}`;

  const interaction = await ai.interactions.create({
    model: DEFAULT_MODEL,
    input: prompt,
    store: false,
    response_format: { type: 'text', mime_type: 'application/json' },
  });

  if (params.signal?.aborted) {
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  return parseJsonSafe(interaction.output_text || '{}');
}

export async function generateSeriesBibleAI(params: {
  title: string;
  genre: string;
  premise: string;
  episodeCount: number;
  locationProfiles: any[];
  characters: any[];
  tone?: string;
  language?: string;
  signal?: AbortSignal;
}) {
  const ai = getAiClient();
  assertZeroBudgetAllowed({
    provider: 'google_gemini',
    model: DEFAULT_MODEL,
    operation: 'generate_series_bible',
  });
  const locationsText =
    params.locationProfiles.length > 0
      ? params.locationProfiles.map((l) => buildLocationGroundingBlock(l)).join('\n\n')
      : 'No structured location profile assigned yet.';
  const charsText =
    params.characters.length > 0
      ? params.characters.map((c) => `- ${c.name} (${c.role}): ${c.backstory || c.personality}`).join('\n')
      : 'Create arcs aligned with the premise.';

  const prompt = `${PROMPT_INJECTION_GUARD}

Create a production-ready Series Bible for "${params.title}" (${params.genre}), planned for ${params.episodeCount} episodes.
Tone: ${params.tone || 'Grounded cinematic realism'}
Language / Accent: ${params.language || 'English'}
Premise:
${wrapUntrustedData('project_premise', params.premise)}

LOCATIONS:
${locationsText}

EXISTING CHARACTERS:
${wrapUntrustedData('characters', charsText)}

Return strictly valid JSON:
{
  "title": "${params.title}",
  "logline": "Compelling 1-2 sentence series logline",
  "worldOverview": "2 paragraphs describing the authentic geographical, cultural, and visual world",
  "themes": ["Theme 1", "Theme 2", "Theme 3"],
  "visualTone": "Camera, lens, color palette, weather, and architectural realism guidance",
  "continuityRules": ["Specific location, wardrobe, and realism anchor rules"],
  "seasonArc": [
    { "episodeNumber": 1, "title": "Episode title", "summary": "Plot progression", "keyLocation": "Assigned location name" }
  ],
  "characterArcs": [
    { "name": "Character name", "arc": "Multi-episode transformation" }
  ]
}`;

  const interaction = await ai.interactions.create({
    model: DEFAULT_MODEL,
    input: prompt,
    store: false,
    response_format: { type: 'text', mime_type: 'application/json' },
  });

  if (params.signal?.aborted) {
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const data = parseJsonSafe(interaction.output_text || '{}');
  return {
    ...data,
    generatedAt: new Date().toISOString(),
    model: DEFAULT_MODEL,
  };
}

export async function generateCharacterDossierAI(params: {
  name: string;
  role: string;
  background: string;
  genre: string;
  locationProfile?: any;
}) {
  const ai = getAiClient();
  assertZeroBudgetAllowed({
    provider: 'google_gemini',
    model: DEFAULT_MODEL,
    operation: 'generate_character_dossier',
  });
  const prompt = `${PROMPT_INJECTION_GUARD}

Create detailed visual portrait and cinematic profile descriptions for a fictional film character named ${JSON.stringify(params.name)}, role ${JSON.stringify(params.role)}, in a ${params.genre} film.
Background:
${wrapUntrustedData('character_background', params.background)}

${buildLocationGroundingBlock(params.locationProfile)}

Ensure wardrobe, local styling, cultural context, and voice accent match the assigned home location profile authentically. Return strictly valid JSON:
{
  "visualPrompt": "Photorealistic cinematic portrait description reflecting location lighting, climate, and authentic attire",
  "wardrobe": "Detailed costume design matching local culture and season",
  "facialFeatures": "Precise realistic facial structure description",
  "personalitySummary": "Key personality traits",
  "voiceProfile": "Voice pitch, cadence, language/accent matching the location",
  "ethnicity": "Culturally appropriate background if applicable"
}`;

  const interaction = await ai.interactions.create({
    model: DEFAULT_MODEL,
    input: prompt,
    store: false,
    response_format: { type: 'text', mime_type: 'application/json' },
  });
  return parseJsonSafe(interaction.output_text || '{}');
}

export async function generateStoryboardAI(params: {
  sceneNumber: number;
  episodeNumber: number;
  sceneTitle: string;
  sceneDescription: string;
  style?: string;
  locationProfile?: any;
  characters?: any[];
  lightingWeather?: string;
  cameraSpec?: string;
  continuityRequirements?: string;
  shotCount?: number;
  signal?: AbortSignal;
}) {
  const ai = getAiClient();
  assertZeroBudgetAllowed({
    provider: 'google_gemini',
    model: DEFAULT_MODEL,
    operation: 'generate_storyboard',
  });
  const charText =
    Array.isArray(params.characters) && params.characters.length > 0
      ? params.characters
          .map((c: any) => `- ${c.name} (${c.role}): ${c.facialFeatures}, wearing ${c.wardrobe}`)
          .join('\n')
      : 'No specific characters selected.';

  const count = Math.min(Math.max(params.shotCount || 4, 1), 8);
  const prompt = `${PROMPT_INJECTION_GUARD}

Create a ${count}-shot photorealistic storyboard breakdown for Episode ${params.episodeNumber || 1}, Scene ${params.sceneNumber || 1}: ${JSON.stringify(params.sceneTitle)}.
Scene Description:
${wrapUntrustedData('scene_description', params.sceneDescription)}
Cinematography Style: ${params.style || 'Cinematic realism'}
Camera Instructions: ${params.cameraSpec || 'Anamorphic lens, natural motivated framing'}
Lighting & Weather Override: ${params.lightingWeather || params.locationProfile?.timeOfDayAndLighting || 'Match location profile'}
Continuity Requirements: ${params.continuityRequirements || params.locationProfile?.continuityNotes || 'Maintain consistent architecture, roads, weather, and light'}

${buildLocationGroundingBlock(params.locationProfile)}

CHARACTER REFERENCES:
${wrapUntrustedData('character_references', charText)}

Every shot's "aiPrompt" MUST explicitly embed the exact architectural style, building materials, road surfaces, vegetation, climate/season, lighting, character wardrobe/appearance, and explicit "Avoid:" guardrails from the Location Profile.

Return strictly valid JSON array:
[
  {
    "shotNumber": 1,
    "angle": "Wide Establishing Shot (WS)",
    "movement": "Slow forward dolly",
    "lighting": "Specific grounded lighting and weather",
    "cameraSpec": "35mm anamorphic, deep focus",
    "description": "Detailed shot action matching location reality",
    "continuitySummary": "What visual anchors remain locked from shot to shot",
    "aiPrompt": "Full grounded image-generation prompt ready for production"
  }
]`;

  const interaction = await ai.interactions.create({
    model: DEFAULT_MODEL,
    input: prompt,
    store: false,
    response_format: { type: 'text', mime_type: 'application/json' },
  });

  if (params.signal?.aborted) {
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const data = parseJsonSafe(interaction.output_text || '[]');
  return Array.isArray(data) ? data : data.shots || [];
}

export async function generateVideoShotPlanAI(params: {
  title?: string;
  sceneDescription: string;
  duration?: number;
  aspectRatio?: string;
  motion?: string;
  cameraSpec?: string;
  lightingWeather?: string;
  continuityRequirements?: string;
  episodeNumber?: number;
  sceneNumber?: number;
  locationProfile?: any;
  characters?: any[];
  signal?: AbortSignal;
}) {
  const ai = getAiClient();
  assertZeroBudgetAllowed({
    provider: 'google_gemini',
    model: DEFAULT_MODEL,
    operation: 'generate_video_shot_plan',
  });
  const charText =
    Array.isArray(params.characters) && params.characters.length > 0
      ? params.characters
          .map(
            (c: any) =>
              `- ${c.name} (${c.role}): ${c.facialFeatures}; wardrobe: ${c.wardrobe}; voice: ${c.voiceDescription}`
          )
          .join('\n')
      : 'None assigned.';

  const prompt = `${PROMPT_INJECTION_GUARD}

You are a Director of Photography preparing a grounded AI video generation shot package for:
Title: ${params.title || 'Untitled Shot'}
Episode ${params.episodeNumber || 1}, Scene ${params.sceneNumber || 1}
Duration: ${params.duration || 6}s | Aspect Ratio: ${params.aspectRatio || '16:9'}
Camera Motion: ${params.motion || 'Slow forward dolly'}
Camera Spec: ${params.cameraSpec || 'Anamorphic cinema lens, 24fps, physically plausible shadows'}
Lighting / Weather: ${params.lightingWeather || params.locationProfile?.timeOfDayAndLighting || 'Use location default'}
Continuity Lock: ${params.continuityRequirements || params.locationProfile?.continuityNotes || 'Maintain building, road, weather, and wardrobe continuity.'}

Scene Action:
${wrapUntrustedData('scene_action', params.sceneDescription)}

${buildLocationGroundingBlock(params.locationProfile)}

CHARACTER REFERENCES:
${wrapUntrustedData('character_references', charText)}

Return strictly valid JSON:
{
  "groundedPrompt": "Single comprehensive photorealistic video-generation prompt combining location profile, architecture, materials, road surface, climate/vegetation, character references, lighting, camera motion, and aspect ratio.",
  "negativeConstraints": ["List of visual contradictions to explicitly exclude"],
  "directorNotes": "Concise camera blocking, pacing, ambient sound, and realism notes.",
  "continuityChecklist": ["Specific building, street, prop, lighting, and costume continuity anchors to verify across cuts"],
  "safetyNotes": "Confirmation of public landmark / fictional composite residential rules."
}`;

  const interaction = await ai.interactions.create({
    model: DEFAULT_MODEL,
    input: prompt,
    store: false,
    response_format: { type: 'text', mime_type: 'application/json' },
  });

  if (params.signal?.aborted) {
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  return parseJsonSafe(interaction.output_text || '{}');
}

export async function generatePosterConceptAI(params: {
  title: string;
  genre: string;
  logline: string;
  locationProfile?: any;
}) {
  const ai = getAiClient();
  assertZeroBudgetAllowed({
    provider: 'google_gemini',
    model: DEFAULT_MODEL,
    operation: 'generate_poster_concept',
  });
  const prompt = `${PROMPT_INJECTION_GUARD}

Design a theatrical movie poster concept for ${JSON.stringify(params.title)} (${params.genre}).
Logline:
${wrapUntrustedData('logline', params.logline)}
${buildLocationGroundingBlock(params.locationProfile)}

Return strictly valid JSON:
{
  "headline": "Compelling tagline",
  "artDirection": "Detailed art direction grounded in the film's exact geographical palette, architecture, and climate.",
  "billingBlock": "CINEFORGE AI PRESENTS • ${params.title.toUpperCase()} • COMING SOON",
  "imagePrompt": "Full grounded theatrical movie poster prompt reflecting the real location profile"
}`;

  const interaction = await ai.interactions.create({
    model: DEFAULT_MODEL,
    input: prompt,
    store: false,
    response_format: { type: 'text', mime_type: 'application/json' },
  });
  return parseJsonSafe(interaction.output_text || '{}');
}

export async function researchLocationAI(params: {
  name?: string;
  country?: string;
  stateOrProvince?: string;
  city?: string;
  neighbourhood?: string;
  landmark?: string;
  locationType?: string;
  locationFidelity?: string;
  isFictional?: boolean;
  worldBuildingSummary?: string;
  signal?: AbortSignal;
}) {
  const ai = getAiClient();
  assertZeroBudgetAllowed({
    provider: 'google_gemini',
    model: DEFAULT_MODEL,
    operation: 'research_location',
  });

  if (params.isFictional) {
    const fictionalPrompt = `${PROMPT_INJECTION_GUARD}

You are a film production designer creating a consistent world-building Location Profile for a fictional setting:
Name: ${params.name}
Environment Type: ${params.locationType}
Creator Premise:
${wrapUntrustedData('world_building', params.worldBuildingSummary || params.neighbourhood || params.city)}

Return strictly valid JSON describing consistent visual world-building rules:
{
  "architecturalStyle": "Cohesive architectural design language",
  "buildingMaterials": "Materials, surfaces, and weathering",
  "climateAndSeason": "Weather, air quality, and seasonal atmosphere",
  "terrainAndVegetation": "Landforms, water, and flora",
  "roadAndTransport": "Pathways, vehicles, or transit systems",
  "culturalAndSocialContext": "Social rhythms and lived-in atmosphere",
  "localClothingAndDetails": "Typical attire, props, and signage style",
  "languageAndAccent": "Spoken cadence or linguistic tone",
  "timeOfDayAndLighting": "Signature lighting palette",
  "avoidContradictions": "Comma-separated list of visual tropes to avoid",
  "continuityNotes": "Key visual anchors to lock across episodes",
  "publicLandmarks": [],
  "researchNotes": "Fictional world-building profile created without real-world claims."
}`;

    const interaction = await ai.interactions.create({
      model: DEFAULT_MODEL,
      input: fictionalPrompt,
      store: false,
      response_format: { type: 'text', mime_type: 'application/json' },
    });

    return {
      data: parseJsonSafe(interaction.output_text || '{}'),
      researchStatus: 'fictional_worldbuilding' as const,
      liveSearchUsed: false,
      researchSources: [] as Array<{ title: string; url: string }>,
      notice: 'Fictional setting configured using creative world-building (no real-world factual claims made).',
    };
  }

  const realPrompt = `Use Google Search to research the authentic, real-world geographical, architectural, climate, transport, and cultural characteristics of:
Location Name: ${params.name || [params.neighbourhood, params.city, params.country].filter(Boolean).join(', ')}
Country: ${params.country}
State / Province / Region: ${params.stateOrProvince}
City / Town / Village: ${params.city}
Specific Neighbourhood / Environment: ${params.neighbourhood}
Requested Public Landmark Focus: ${params.landmark || 'None specified'}
Environment Type: ${params.locationType}
Fidelity Mode: ${params.locationFidelity}

STRICT ACCURACY & SAFETY RULES:
- Distinguish clearly between verified public facts found via web search ("verified_web") and reasonable film production assumptions ("creative_assumption").
- Do NOT invent specific real-world landmarks or real private residential addresses.
- Only include public landmarks in "publicLandmarks" that you genuinely verified via search. If none are verified, leave it empty or mark clearly as creative_assumption.
- Be geographically specific (for example, differentiate northern Nigerian Sahel-savanna cities like Sokoto from coastal tropical Lagos; differentiate London from New York).
- Return strictly valid JSON (no markdown fences) with these exact keys:
{
  "architecturalStyle": "Regional architectural characteristics verified for this specific place",
  "buildingMaterials": "Typical building materials, roofs, walls, and textures",
  "climateAndSeason": "Accurate climate, dry/rainy seasons, haze/humidity, sunlight quality",
  "terrainAndVegetation": "Terrain, soil color, and locally accurate trees/plants",
  "roadAndTransport": "Typical road surfaces, width, markings, and local transport",
  "culturalAndSocialContext": "Authentic cultural and social atmosphere",
  "localClothingAndDetails": "Plausible everyday local clothing, signage, and street props",
  "languageAndAccent": "Local languages and natural accent cadence",
  "timeOfDayAndLighting": "Authentic golden hour / daylight / dusk lighting characteristics",
  "avoidContradictions": "Comma-separated list of specific regional mistakes to avoid",
  "continuityNotes": "Visual continuity guidance for multi-scene filmmaking",
  "publicLandmarks": [
    {
      "name": "Verified public landmark name",
      "description": "Short verified visual description",
      "verification": "verified_web"
    }
  ],
  "researchNotes": "Brief note clarifying which details come from web sources vs creative film production assumptions."
}`;

  const locationQuestion = [
    params.name,
    params.neighbourhood,
    params.city,
    params.stateOrProvince,
    params.country,
    params.landmark ? `Landmark: ${params.landmark}` : '',
    params.locationType ? `Type: ${params.locationType}` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  const grounded = await executeGroundedResearch<Record<string, any>>({
    mode: 'location_intelligence',
    researchQuestion: locationQuestion,
    context: {
      country: params.country,
      stateOrProvince: params.stateOrProvince,
      city: params.city,
      neighbourhood: params.neighbourhood,
      landmark: params.landmark,
      locationType: params.locationType,
      locationFidelity: params.locationFidelity,
    },
    factClassifications: ['verified_fact', 'historical_info', 'creative_interpretation'],
    executeCall: async () => {
      const interaction = await ai.interactions.create({
        model: DEFAULT_MODEL,
        input: realPrompt,
        tools: [{ type: 'google_search' }],
        store: false,
        response_format: { type: 'text', mime_type: 'application/json' },
      });

      if (params.signal?.aborted) {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      return {
        interaction,
        parsedPayload: parseJsonSafe(interaction.output_text || '{}'),
      };
    },
  });

  const researchSources = grounded.sources.map((s) => ({
    title: s.title,
    url: s.url,
    publishedDate: s.publishedDate,
    retrievedAt: s.retrievedAt,
    excerpt: s.excerpt,
    verificationStatus: s.verificationStatus,
    confidence: s.confidence,
  }));
  const liveSearchUsed = grounded.liveSearchUsed;
  const rawData = grounded.payload || {};
  const normalizedLandmarks = Array.isArray(rawData.publicLandmarks)
    ? rawData.publicLandmarks.map((lm: any) => ({
        name: lm?.name || 'Public landmark',
        description: lm?.description || '',
        verification:
          liveSearchUsed && lm?.verification === 'verified_web'
            ? 'verified_web'
            : 'creative_assumption',
      }))
    : [];

  return {
    data: { ...rawData, publicLandmarks: normalizedLandmarks },
    researchStatus: liveSearchUsed ? ('verified_live' as const) : ('unverified_model' as const),
    liveSearchUsed,
    researchSources,
    cached: grounded.cached,
    retrievedAt: grounded.retrievedAt,
    actualQueriesExecuted: grounded.actualQueriesExecuted,
    factClassifications: grounded.factClassifications,
    notice: grounded.cached
      ? `Reused cached grounded research (${researchSources.length} source(s), 0 new grounding queries used).`
      : liveSearchUsed
      ? `Live web search grounded with ${researchSources.length} source${researchSources.length === 1 ? '' : 's'} (${grounded.actualQueriesExecuted} search quer${grounded.actualQueriesExecuted === 1 ? 'y' : 'ies'}). Review and override any detail before locking.`
      : 'Web search tool returned no verifiable citations. Results are treated as unverified model guidance—review carefully before production.',
  };
}

export async function researchCurrentAffairsAI(params: {
  country: string;
  city: string;
  settingType: string;
  targetDate: string;
  scope: string;
}) {
  const ai = getAiClient();
  assertZeroBudgetAllowed({
    provider: 'google_gemini',
    model: DEFAULT_MODEL,
    operation: 'research_current_affairs',
  });
  const prompt = `Use Google Search to research verified contemporary developments for cinematic storytelling context:
Country: ${params.country}
City: ${params.city}
Setting Type: ${params.settingType}
Target Date / Period: ${params.targetDate}
Scope: ${params.scope}

STRICT RULES:
- Do NOT fabricate news, statistics, statements, URLs, or quotes.
- Clearly distinguish historical facts, current developments, and creative fictional storyline ideas.
- Return strictly valid JSON (no markdown fences):
{
  "briefingSummary": "Concise summary of verified economic, policy, transportation, climate, and cultural realities.",
  "historicalContext": "Verified historical context relevant to understanding the present.",
  "suggestedIntegration": "Responsible ways fictional characters can live inside this contemporary backdrop without falsely implicating real people or companies.",
  "sensitivities": "Factual and cultural sensitivities to respect.",
  "sources": [
    { "title": "Real publication/page title", "url": "Exact verified URL from search results", "date": "Publication or period date if found" }
  ]
}`;

  const question = `Current affairs: ${params.city}, ${params.country} | ${params.targetDate} | ${params.scope}`;
  const grounded = await executeGroundedResearch<Record<string, any>>({
    mode: 'current_affairs',
    researchQuestion: question,
    context: {
      country: params.country,
      city: params.city,
      settingType: params.settingType,
      targetDate: params.targetDate,
      scope: params.scope,
    },
    factClassifications: ['current_info', 'historical_info', 'creative_interpretation'],
    executeCall: async () => {
      const interaction = await ai.interactions.create({
        model: DEFAULT_MODEL,
        input: prompt,
        tools: [{ type: 'google_search' }],
        store: false,
        response_format: { type: 'text', mime_type: 'application/json' },
      });
      return {
        interaction,
        parsedPayload: parseJsonSafe(interaction.output_text || '{}'),
      };
    },
  });

  const data = grounded.payload || {};
  const verifiedSources = grounded.sources.map((c) => ({
    title: c.title,
    url: c.url,
    date: c.publishedDate || params.targetDate || 'Retrieved Web Citation',
    retrievedAt: c.retrievedAt,
    excerpt: c.excerpt,
    verificationStatus: c.verificationStatus,
    confidence: c.confidence,
  }));

  return {
    briefingSummary: data.briefingSummary || '',
    historicalContext: data.historicalContext || '',
    suggestedIntegration: data.suggestedIntegration || '',
    sensitivities: data.sensitivities || '',
    sources: verifiedSources,
    liveSearchUsed: grounded.liveSearchUsed,
    factChecked: grounded.liveSearchUsed,
    cached: grounded.cached,
    retrievedAt: grounded.retrievedAt,
    actualQueriesExecuted: grounded.actualQueriesExecuted,
    factClassifications: grounded.factClassifications,
    researchNotice: grounded.cached
      ? `Served from cache (${verifiedSources.length} citation(s), 0 new grounding queries).`
      : grounded.liveSearchUsed
      ? `Grounded with ${verifiedSources.length} live web citation${verifiedSources.length === 1 ? '' : 's'} (${grounded.actualQueriesExecuted} search quer${grounded.actualQueriesExecuted === 1 ? 'y' : 'ies'}).`
      : 'Live search did not return clickable citations. Treat this briefing as unverified context and verify facts before depicting real events.',
  };
}

export async function discoverLocationReferencesAI(params: {
  country: string;
  city: string;
  neighbourhood?: string;
  landmark?: string;
}) {
  const ai = getAiClient();
  assertZeroBudgetAllowed({
    provider: 'google_gemini',
    model: DEFAULT_MODEL,
    operation: 'discover_location_references',
  });
  const queryLabel = [params.landmark, params.neighbourhood, params.city, params.country]
    .filter(Boolean)
    .join(', ');
  const prompt = `Search for reliable public reference pages (e.g., Wikimedia Commons, Wikipedia, official tourism or architectural archives) documenting the real-world appearance, architecture, and public landmarks of: ${queryLabel}.
Return strictly valid JSON:
{
  "summary": "Brief note on what public visual/architectural reference sources exist and a reminder to verify commercial usage rights before copying any photo.",
  "suggestions": [
    { "title": "Page or collection title", "note": "What visual detail this public source helps verify" }
  ]
}`;

  const grounded = await executeGroundedResearch<Record<string, any>>({
    mode: 'location_references',
    researchQuestion: `Public visual references: ${queryLabel}`,
    context: { country: params.country, city: params.city, neighbourhood: params.neighbourhood, landmark: params.landmark },
    factClassifications: ['verified_fact'],
    executeCall: async () => {
      const interaction = await ai.interactions.create({
        model: DEFAULT_MODEL,
        input: prompt,
        tools: [{ type: 'google_search' }],
        store: false,
        response_format: { type: 'text', mime_type: 'application/json' },
      });
      return {
        interaction,
        parsedPayload: parseJsonSafe(interaction.output_text || '{}'),
      };
    },
  });

  const data = grounded.payload || {};
  return {
    summary: data.summary || '',
    suggestions: Array.isArray(data.suggestions) ? data.suggestions : [],
    citations: grounded.sources.map((s) => ({
      title: s.title,
      url: s.url,
      publishedDate: s.publishedDate,
      retrievedAt: s.retrievedAt,
      excerpt: s.excerpt,
    })),
    liveSearchUsed: grounded.liveSearchUsed,
    cached: grounded.cached,
    retrievedAt: grounded.retrievedAt,
    actualQueriesExecuted: grounded.actualQueriesExecuted,
  };
}

export async function researchGroundedTopicAI(params: {
  mode: Exclude<GroundingResearchMode, 'location_intelligence' | 'current_affairs' | 'location_references'>;
  question: string;
  locationContext?: string;
  scriptExcerpt?: string;
  timeframe?: string;
  projectId?: string;
}) {
  const ai = getAiClient();
  assertZeroBudgetAllowed({
    provider: 'google_gemini',
    model: DEFAULT_MODEL,
    operation: `grounded_topic:${params.mode}`,
  });

  const modeInstructions: Record<typeof params.mode, { label: string; classes: GroundingFactClass[]; guidance: string }> = {
    landmark_research: {
      label: 'Public Landmark Research',
      classes: ['verified_fact', 'historical_info'],
      guidance: 'Verify only real, publicly accessible landmarks, architectural details, and visitor rules. Do not invent landmarks.',
    },
    architecture_environment: {
      label: 'Architectural & Environmental Research',
      classes: ['verified_fact', 'creative_interpretation'],
      guidance: 'Research regional building materials, rooflines, streetscapes, climate, vegetation, and soil/terrain characteristics.',
    },
    historical_research: {
      label: 'Historical Research',
      classes: ['historical_info', 'verified_fact'],
      guidance: 'Verify historical dates, events, architecture, dress, and social context. Mark uncertain details clearly.',
    },
    cultural_context: {
      label: 'Cultural & Contextual Research',
      classes: ['verified_fact', 'creative_interpretation'],
      guidance: 'Describe authentic, respectful cultural rhythms, dress norms, greetings, and everyday social details without stereotypes.',
    },
    script_fact_check: {
      label: 'Script Fact-Checking',
      classes: ['verified_fact', 'historical_info', 'current_info', 'fictional_detail'],
      guidance: 'Audit each factual claim in the script excerpt against real-world evidence. Flag accurate facts, inaccuracies, and creative liberties separately.',
    },
    documentary_research: {
      label: 'Documentary Research',
      classes: ['verified_fact', 'historical_info', 'current_info'],
      guidance: 'Summarize verifiable primary/publicly reported facts with dates and avoid unverified claims or speculation.',
    },
    authenticity_check: {
      label: 'Cinematic Environment Authenticity Check',
      classes: ['verified_fact', 'creative_interpretation'],
      guidance: 'Identify anachronisms, geographical mismatches, climate errors, or architectural contradictions in the proposed scene setting.',
    },
  };

  const cfg = modeInstructions[params.mode];
  const prompt = `${PROMPT_INJECTION_GUARD}

Use Google Search to perform ${cfg.label} for CINEFORGE AI film production.
Research Question:
${wrapUntrustedData('research_question', params.question)}
${params.locationContext ? `Location Context: ${wrapUntrustedData('location_context', params.locationContext)}` : ''}
${params.timeframe ? `Timeframe / Period: ${params.timeframe}` : ''}
${params.scriptExcerpt ? `Script / Scene Excerpt:\n${wrapUntrustedData('script_excerpt', params.scriptExcerpt)}` : ''}

INSTRUCTIONS:
- ${cfg.guidance}
- Never invent citations, dates, people, statistics, or URLs.
- Classify EVERY key finding using one of: "verified_fact", "historical_info", "current_info", "creative_interpretation", "fictional_detail".
- Return strictly valid JSON (no markdown fences):
{
  "summary": "Concise synthesis of grounded findings.",
  "findings": [
    {
      "statement": "Clear factual or analytical statement",
      "classification": "verified_fact | historical_info | current_info | creative_interpretation | fictional_detail",
      "confidence": "high | medium | low",
      "note": "Optional caveat, timeframe, or creative adaptation note"
    }
  ],
  "warnings": ["Any discrepancies, anachronisms, or unverified claims to double-check"],
  "productionGuidance": "Practical guidance for applying these findings safely and authentically to the film."
}`;

  const grounded = await executeGroundedResearch<Record<string, any>>({
    mode: params.mode,
    researchQuestion: params.question,
    context: {
      locationContext: params.locationContext,
      timeframe: params.timeframe,
      scriptExcerpt: params.scriptExcerpt?.slice(0, 500),
    },
    factClassifications: cfg.classes,
    projectId: params.projectId,
    executeCall: async () => {
      const interaction = await ai.interactions.create({
        model: DEFAULT_MODEL,
        input: prompt,
        tools: [{ type: 'google_search' }],
        store: false,
        response_format: { type: 'text', mime_type: 'application/json' },
      });
      return {
        interaction,
        parsedPayload: parseJsonSafe(interaction.output_text || '{}'),
      };
    },
  });

  return {
    mode: params.mode,
    modeLabel: cfg.label,
    researchQuestion: params.question,
    summary: grounded.payload?.summary || '',
    findings: Array.isArray(grounded.payload?.findings) ? grounded.payload.findings : [],
    warnings: Array.isArray(grounded.payload?.warnings) ? grounded.payload.warnings : [],
    productionGuidance: grounded.payload?.productionGuidance || '',
    sources: grounded.sources,
    factClassifications: grounded.factClassifications,
    cached: grounded.cached,
    retrievedAt: grounded.retrievedAt,
    actualQueriesExecuted: grounded.actualQueriesExecuted,
    queryCountSource: grounded.queryCountSource,
    exceededTargetPerRequestCap: grounded.exceededTargetPerRequestCap,
    liveSearchUsed: grounded.liveSearchUsed,
  };
}

export async function generateCastingCandidatesAI(params: {
  name: string;
  role: string;
  age?: string;
  gender?: string;
  ethnicity?: string;
  background?: string;
  genre?: string;
  lightingPreset?: string;
  lensFocalLength?: string;
  shotFraming?: string;
  environmentStyle?: string;
  locationProfile?: any;
  candidateCount?: number;
  excludeDescriptions?: string[];
  defectFeedback?: string;
  signal?: AbortSignal;
}) {
  const ai = getAiClient();
  assertZeroBudgetAllowed({
    provider: 'google_gemini',
    model: DEFAULT_MODEL,
    operation: 'generate_casting_candidates',
  });
  const count = Math.min(Math.max(params.candidateCount || 4, 1), 6);
  const lighting = params.lightingPreset || 'Natural Daylight';
  const lens = params.lensFocalLength || '85mm Portrait';
  const framing = params.shotFraming || 'Medium Portrait';
  const environment = params.environmentStyle || 'Authentic on-location background';

  const avoidBlock =
    Array.isArray(params.excludeDescriptions) && params.excludeDescriptions.length > 0
      ? `DO NOT REPEAT THESE EXISTING CANDIDATE IDENTITIES (create completely distinct faces, bone structure, ages/builds, hairlines, and features):\n${params.excludeDescriptions
          .map((d, i) => `- Existing ${i + 1}: ${d}`)
          .join('\n')}`
      : '';

  const defectBlock = params.defectFeedback
    ? `CREATOR DEFECT FEEDBACK TO CORRECT:\n${wrapUntrustedData('defect_feedback', params.defectFeedback)}`
    : '';

  const prompt = `${PROMPT_INJECTION_GUARD}

You are a veteran film Casting Director and Portrait Cinematographer creating ${count} genuinely distinct, photorealistic human casting candidate${count === 1 ? '' : 's'} for a fictional role.

CHARACTER BRIEF:
Name: ${JSON.stringify(params.name)}
Role: ${JSON.stringify(params.role)}
Genre: ${JSON.stringify(params.genre || 'Drama')}
Target Age: ${JSON.stringify(params.age || '28-38')}
Gender: ${JSON.stringify(params.gender || 'Any')}
Cultural / Regional Background: ${JSON.stringify(params.ethnicity || 'Match assigned location profile authentically')}
Background / Personality:
${wrapUntrustedData('character_background', params.background || 'Grounded dramatic role.')}

${buildLocationGroundingBlock(params.locationProfile)}

PHOTOGRAPHIC SETTINGS:
- Lighting: ${lighting}
- Lens Focal Length: ${lens}
- Shot Framing: ${framing}
- Environment: ${environment}

${avoidBlock}
${defectBlock}

HUMAN PHOTOREALISM MANDATE (CRITICAL):
- Every candidate MUST look like a distinctly different real human actor photographed on a cinema camera — NEVER twins, siblings, or variations of one generic AI face.
- Specify genuine variation across candidates: face shape (oval, square, long, heart, broad jaw), brow ridge, eye spacing/lids, nose bridge width, nostril shape, lip fullness, jawline/chin, ear shape, hairline recession/widow's peak/density, neck length/thickness, and body build (lean, sturdy, broad-shouldered, average, weathered).
- Include natural human texture & imperfections: visible skin pores, subtle under-eye creases, fine laugh lines, natural slight facial asymmetry, authentic hair flyaways, slight tonal variation across forehead/cheeks, real eyelashes and eyelid folds, natural fabric drape/creases, unretouched teeth/lips if parted.
- Explicitly avoid in every prompt: plastic/airbrushed skin, beauty filters, doll-like symmetry, uncanny eyes, overly glossy lips, floating hair edges, distorted ears or hands, fashion-model clichés.
- Remember: realistic cinema casting portraits are NOT glamorized studio AI avatars.

Return strictly valid JSON (no markdown fences) with this exact structure:
{
  "candidates": [
    {
      "label": "Candidate A — concise distinguishing archetype (e.g., Weathered Lean Build, Sharp Jaw)",
      "ageAppearance": "Specific apparent age",
      "facialStructure": "Distinct face shape, brow, cheekbones, nose, jaw, ears",
      "distinctiveFeatures": "Memorable non-generic visual identity anchors",
      "naturalImperfections": "Skin pores, slight asymmetry, fine lines, subtle moles/creases",
      "skinTextureNote": "Natural light response, pore visibility, subtle tone variance",
      "hairAndHairline": "Realistic hairline, density, texture, and natural flyaways",
      "bodyBuild": "Realistic height/shoulder/neck/body proportions",
      "wardrobeFit": "Authentic local attire with natural fabric weight, folds, and wear",
      "lightingAndLens": "${lighting} | ${lens} | ${framing}",
      "portraitPrompt": "Complete photorealistic production casting photograph prompt embedding all anatomical realism details, lighting, lens, depth of field, location atmosphere, and explicit negative avoidances."
    }
  ]
}`;

  const interaction = await ai.interactions.create({
    model: DEFAULT_MODEL,
    input: prompt,
    store: false,
    response_format: { type: 'text', mime_type: 'application/json' },
  });

  if (params.signal?.aborted) {
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const parsed = parseJsonSafe(interaction.output_text || '{}');
  const rawList = Array.isArray(parsed) ? parsed : Array.isArray(parsed.candidates) ? parsed.candidates : [];

  return rawList.slice(0, count).map((c: any, idx: number) => ({
    label: c.label || `Candidate ${String.fromCharCode(65 + idx)}`,
    ageAppearance: c.ageAppearance || params.age || '32',
    facialStructure: c.facialStructure || '',
    distinctiveFeatures: c.distinctiveFeatures || '',
    naturalImperfections: c.naturalImperfections || '',
    skinTextureNote: c.skinTextureNote || '',
    hairAndHairline: c.hairAndHairline || '',
    bodyBuild: c.bodyBuild || '',
    wardrobeFit: c.wardrobeFit || '',
    lightingAndLens: c.lightingAndLens || `${lighting} | ${lens} | ${framing}`,
    portraitPrompt: c.portraitPrompt || '',
    status: 'candidate' as const,
  }));
}

export async function generateCharacterViewPlanAI(params: {
  character: any;
  canonicalCandidate?: any;
  framing: 'Close-Up' | 'Medium Portrait' | 'Three-Quarter' | 'Full-Body' | 'Profile' | 'Low-Light / Night';
  lighting: string;
  lens: string;
  locationProfile?: any;
  notes?: string;
  signal?: AbortSignal;
}) {
  const ai = getAiClient();
  assertZeroBudgetAllowed({
    provider: 'google_gemini',
    model: DEFAULT_MODEL,
    operation: 'generate_character_view',
  });
  const c = params.character || {};
  const cand = params.canonicalCandidate || {};

  const prompt = `${PROMPT_INJECTION_GUARD}

You are a Director of Photography and Continuity Supervisor designing a REFERENCE-CONDITIONED ${params.framing} photograph specification for an already-cast canonical actor.

LOCKED CANONICAL ACTOR IDENTITY (DO NOT CHANGE THE FACE OR BUILD):
Name: ${c.name || 'Character'}
Role: ${c.role || 'Cast'}
Age / Gender / Ethnicity: ${c.age || ''} / ${c.gender || ''} / ${c.ethnicity || ''}
Facial Features: ${cand.facialStructure || c.facialFeatures || ''}
Distinctive Anchors: ${cand.distinctiveFeatures || ''}
Natural Imperfections: ${cand.naturalImperfections || ''}
Skin Tone & Texture: ${c.skinTone || ''} | ${cand.skinTextureNote || ''}
Hair & Hairline: ${cand.hairAndHairline || c.hairstyle || ''}
Body Build & Proportions: ${cand.bodyBuild || c.bodyType || 'Natural realistic proportions'}
Approved Wardrobe: ${cand.wardrobeFit || c.wardrobe || ''}
Canonical Reference Attached: ${c.portraitUrl ? 'YES — condition strictly on the approved canonical portrait image.' : 'Text identity lock only — attach approved portrait before raster rendering.'}

REQUESTED NEW VIEW:
- Framing: ${params.framing}
- Lighting: ${params.lighting}
- Lens Focal Length: ${params.lens}
- Additional Direction: ${wrapUntrustedData('view_notes', params.notes || 'Maintain natural posture and anatomically accurate proportions.')}

${buildLocationGroundingBlock(params.locationProfile)}

CRITICAL CONTINUITY RULES:
- Preserve exact facial structure, nose bridge, jaw, ears, hairline, eye spacing, skin tone, pores, and natural imperfections from the canonical portrait.
- For Full-Body / Three-Quarter views: enforce realistic head-to-body ratio (7–7.5 heads tall for adults), believable shoulder-to-hip proportions, natural weight shift, grounded feet, realistic hand/finger anatomy (5 properly articulated fingers, natural knuckles and joints), and natural clothing folds.
- No beautification drift, no plastic skin smoothing, no distorted fingers, no unnatural stiffness.

Return strictly valid JSON:
{
  "label": "Short descriptive label for this reference view",
  "prompt": "Complete reference-conditioned generation prompt preserving the exact canonical actor identity and embedding anatomy, hands/body, clothing folds, lighting, lens, and location continuity rules.",
  "continuityChecklist": ["Specific face-to-physique anchors to inspect against the canonical portrait"]
}`;

  const interaction = await ai.interactions.create({
    model: DEFAULT_MODEL,
    input: prompt,
    store: false,
    response_format: { type: 'text', mime_type: 'application/json' },
  });

  if (params.signal?.aborted) {
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const parsed = parseJsonSafe(interaction.output_text || '{}');
  return {
    label: parsed.label || `${params.framing} — ${params.lighting}`,
    prompt: parsed.prompt || '',
    continuityChecklist: Array.isArray(parsed.continuityChecklist) ? parsed.continuityChecklist : [],
    conditionedOnCanonical: Boolean(c.portraitUrl || c.canonicalCandidateId),
  };
}

export async function attemptCharacterImageRender(params: {
  prompt: string;
  aspectRatio?: string;
  referenceImageDataUrl?: string;
}): Promise<{
  available: boolean;
  status: 'rendered' | 'blocked_paid' | 'unavailable';
  provider: string;
  costClassification: 'free' | 'paid' | 'unknown';
  expectedCostUsd: number;
  imageUrl?: string;
  reason?: string;
  model?: string;
}> {
  const configuredModel = process.env.CINEFORGE_IMAGE_MODEL?.trim() || 'gemini-3.1-flash-lite-image';

  // Hard Zero-Budget Mode check: always runs before touching any network call.
  try {
    assertZeroBudgetAllowed({
      provider: 'google_gemini',
      model: configuredModel,
      operation: 'character_image_render',
    });
  } catch (blockedErr: any) {
    return {
      available: false,
      status: 'blocked_paid',
      provider: 'google_gemini',
      model: configuredModel,
      costClassification: 'paid',
      expectedCostUsd: 0,
      reason:
        blockedErr?.message ||
        `Blocked by Zero-Budget Policy ($0.00 max charge). "${configuredModel}" requires paid billing. Use the free external prompt + upload workflow instead.`,
    };
  }

  return {
    available: false,
    status: 'unavailable',
    provider: 'google_gemini',
    model: configuredModel,
    costClassification: 'paid',
    expectedCostUsd: 0,
    reason:
      'Direct raster image rendering is not verified as free-tier eligible. No paid endpoint was called and no placeholder image was substituted.',
  };
}

