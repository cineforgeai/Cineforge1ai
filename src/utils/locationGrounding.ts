import { LocationProfile, Character } from '../types';

export interface GroundingContextInput {
  location?: LocationProfile;
  sceneDescription: string;
  characters?: Character[];
  lightingWeather?: string;
  cameraInstructions?: string;
  continuityRequirements?: string;
  episodeNumber?: number;
  sceneNumber?: number;
}

export interface GroundedPromptResult {
  combinedPrompt: string;
  negativeConstraints: string[];
  safetyDirectives: string[];
  locationSummary: string;
  hasRealLocation: boolean;
  referenceCount: number;
}

export function formatLocationLabel(loc?: LocationProfile | null): string {
  if (!loc) return 'Unassigned Location';
  if (loc.isFictional) {
    return `${loc.name} (Fictional Setting)`;
  }
  const parts = [loc.neighbourhood, loc.city, loc.stateOrProvince, loc.country].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : loc.name;
}

export function getShortLocationLabel(loc?: LocationProfile | null): string {
  if (!loc) return 'No location';
  if (loc.isFictional) return `${loc.name} (Fictional)`;
  return [loc.city, loc.country].filter(Boolean).join(', ') || loc.name;
}

export function resolveLocationForScene(
  locations: LocationProfile[],
  sceneLocationId?: string,
  episodeLocationId?: string,
  primaryLocationId?: string
): LocationProfile | undefined {
  const byId = (id?: string) => (id ? locations.find((l) => l.id === id) : undefined);
  return byId(sceneLocationId) || byId(episodeLocationId) || byId(primaryLocationId);
}

export function buildGroundedVisualPrompt(input: GroundingContextInput): GroundedPromptResult {
  const {
    location,
    sceneDescription,
    characters = [],
    lightingWeather,
    cameraInstructions,
    continuityRequirements,
    episodeNumber,
    sceneNumber,
  } = input;

  const sections: string[] = [];
  const negativeConstraints: string[] = [];
  const safetyDirectives: string[] = [];

  if (episodeNumber || sceneNumber) {
    sections.push(
      `PRODUCTION CONTEXT: ${episodeNumber ? `Episode ${episodeNumber}` : 'Standalone'}${sceneNumber ? `, Scene ${sceneNumber}` : ''}.`
    );
  }

  if (sceneDescription.trim()) {
    sections.push(`SCENE ACTION: ${sceneDescription.trim()}`);
  }

  if (location) {
    const locLines: string[] = [
      `LOCATION PROFILE — ${location.name} (${location.isFictional ? 'Fictional World-Building' : location.locationFidelity}):`,
      `Hierarchy: ${[
        location.country,
        location.stateOrProvince,
        location.city,
        location.neighbourhood,
        location.landmark ? `Public landmark/focus: ${location.landmark}` : '',
      ]
        .filter(Boolean)
        .join(' → ')}`,
      `Environment Type: ${location.locationType === 'custom' && location.customLocationType ? location.customLocationType : location.locationType}.`,
    ];

    if (location.isFictional && location.worldBuildingSummary) {
      locLines.push(`World-building: ${location.worldBuildingSummary}`);
    }
    if (location.architecturalStyle) {
      locLines.push(`Architecture: ${location.architecturalStyle}`);
    }
    if (location.buildingMaterials) {
      locLines.push(`Materials & Textures: ${location.buildingMaterials}`);
    }
    if (location.terrainAndVegetation) {
      locLines.push(`Terrain & Vegetation: ${location.terrainAndVegetation}`);
    }
    if (location.roadAndTransport) {
      locLines.push(`Roads & Transport: ${location.roadAndTransport}`);
    }
    if (location.culturalAndSocialContext) {
      locLines.push(`Cultural & Social Context: ${location.culturalAndSocialContext}`);
    }
    if (location.localClothingAndDetails) {
      locLines.push(`Local Clothing & Props: ${location.localClothingAndDetails}`);
    }
    if (location.climateAndSeason) {
      locLines.push(`Climate & Season: ${location.climateAndSeason}`);
    }
    if (location.references.length > 0) {
      locLines.push(
        `Visual References (${location.references.length}): ${location.references
          .map((r) => r.title)
          .slice(0, 4)
          .join('; ')}.`
      );
    }

    sections.push(locLines.join('\n'));

    if (location.avoidContradictions.trim()) {
      negativeConstraints.push(
        ...location.avoidContradictions
          .split(/[,;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      );
    }

    if (location.safety.fictionalCompositeHomes) {
      safetyDirectives.push('Residential buildings must be fictional regional composites, not exact private homes.');
    }
    if (location.safety.noPrivateAddresses) {
      safetyDirectives.push('Do not display real private street numbers or personally identifying residential addresses.');
    }
    if (location.safety.publicLandmarksOnly) {
      safetyDirectives.push('Only depict public landmarks and general neighbourhood character.');
    }
    if (location.safety.noFictionalCrimesAtRealPrivateLocations) {
      safetyDirectives.push('Do not imply fictional crimes occurred at real identifiable private locations.');
    }
    if (location.safety.fictionDisclaimer) {
      safetyDirectives.push('Clearly framed as fictional cinematic storytelling, not factual documentary footage.');
    }
    if (location.safety.customRestrictions.trim()) {
      safetyDirectives.push(location.safety.customRestrictions.trim());
    }
  }

  if (characters.length > 0) {
    const charLines = characters.map((c) => {
      const lockLabel = c.continuityLocked ? ' [CANONICAL IDENTITY LOCKED]' : '';
      const bodyPart = c.bodyType ? `; build: ${c.bodyType}` : '';
      const refPart = c.portraitUrl
        ? `; approved portrait ref attached`
        : '';
      const fullBodyPart = c.fullBodyUrl
        ? `; full-body ref attached`
        : '';
      return `${c.name}${lockLabel} (${c.role}, ${c.age}, ${c.ethnicity}): ${c.facialFeatures}; skin tone: ${c.skinTone}; hair: ${c.hairstyle}${bodyPart}; wardrobe: ${c.wardrobe}${refPart}${fullBodyPart}. Preserve exact facial identity, skin texture, hairline, and body proportions without beautification drift.`;
    });
    sections.push(`CHARACTER REFERENCES:\n${charLines.join('\n')}`);
  }

  const lightingText = lightingWeather?.trim() || location?.timeOfDayAndLighting?.trim();
  if (lightingText) {
    sections.push(`LIGHTING & ATMOSPHERE: ${lightingText}`);
  }

  if (cameraInstructions?.trim()) {
    sections.push(`CAMERA & CINEMATOGRAPHY: ${cameraInstructions.trim()}`);
  }

  const contLines = [location?.continuityNotes?.trim(), continuityRequirements?.trim()].filter(Boolean);
  if (contLines.length > 0) {
    sections.push(`CONTINUITY LOCK: ${contLines.join(' | ')}`);
  }

  if (negativeConstraints.length > 0) {
    sections.push(`AVOID CONTRADICTIONS: ${negativeConstraints.join(', ')}.`);
  }

  if (safetyDirectives.length > 0) {
    sections.push(`SAFETY & PRIVACY: ${safetyDirectives.join(' ')}`);
  }

  return {
    combinedPrompt: sections.join('\n\n'),
    negativeConstraints,
    safetyDirectives,
    locationSummary: formatLocationLabel(location),
    hasRealLocation: Boolean(location && !location.isFictional),
    referenceCount: location?.references.length || 0,
  };
}
