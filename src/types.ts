export type Genre =
  | 'Drama'
  | 'Romance'
  | 'Thriller'
  | 'Mystery'
  | 'Crime'
  | 'Action'
  | 'Comedy'
  | 'Horror'
  | 'Fantasy'
  | 'Science Fiction'
  | 'African Folklore'
  | 'Historical Drama'
  | 'Family Drama'
  | 'Psychological Thriller';

export type LocationType =
  | 'urban'
  | 'suburban'
  | 'rural'
  | 'traditional residential'
  | 'modern residential'
  | 'commercial'
  | 'historical'
  | 'natural'
  | 'fictional'
  | 'custom';

export type LocationFidelity =
  | 'generic atmosphere'
  | 'geographically authentic'
  | 'recognisable public landmarks'
  | 'high-fidelity reference-based recreation';

export type LocationRole =
  | 'primary'
  | 'secondary'
  | 'recurring'
  | 'episode-specific'
  | 'flashback'
  | 'fictional';

export type VerificationStatus = 'verified_web' | 'creative_assumption' | 'user_override';

export type ResearchStatus =
  | 'never_researched'
  | 'verified_live'
  | 'unverified_model'
  | 'live_unavailable'
  | 'fictional_worldbuilding';

export interface LocationReference {
  id: string;
  title: string;
  url: string;
  sourceType: 'uploaded' | 'studio_asset' | 'web_reference' | 'manual_url';
  notes?: string;
  attribution?: string;
  isVerifiedPublic?: boolean;
  addedAt: string;
}

export interface PublicLandmarkItem {
  name: string;
  description: string;
  verification: VerificationStatus;
}

export interface ResearchSourceItem {
  title: string;
  url: string;
  snippet?: string;
}

export interface LocationSafetySettings {
  publicLandmarksOnly: boolean;
  fictionalCompositeHomes: boolean;
  noPrivateAddresses: boolean;
  noFictionalCrimesAtRealPrivateLocations: boolean;
  fictionDisclaimer: boolean;
  customRestrictions: string;
}

export interface LocationProfile {
  id: string;
  name: string;
  country: string;
  stateOrProvince: string;
  city: string;
  neighbourhood: string;
  landmark: string;
  locationType: LocationType;
  locationFidelity: LocationFidelity;
  customLocationType?: string;
  architecturalStyle: string;
  buildingMaterials: string;
  climateAndSeason: string;
  terrainAndVegetation: string;
  roadAndTransport: string;
  culturalAndSocialContext: string;
  localClothingAndDetails: string;
  languageAndAccent: string;
  timeOfDayAndLighting: string;
  avoidContradictions: string;
  continuityNotes: string;
  worldBuildingSummary?: string;
  isFictional: boolean;
  references: LocationReference[];
  visualReferenceUrl: string;
  publicLandmarks: PublicLandmarkItem[];
  researchSources: ResearchSourceItem[];
  researchStatus: ResearchStatus;
  researchNotes: string;
  lastResearchedAt?: string;
  userOverrides: string[];
  safety: LocationSafetySettings;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectLocationAssignment {
  locationId: string;
  role: LocationRole;
  notes?: string;
}

export interface Episode {
  id: string;
  episodeNumber: number;
  title: string;
  summary: string;
  defaultLocationId?: string;
}

export interface CastingCandidate {
  id: string;
  label: string;
  ageAppearance: string;
  facialStructure: string;
  distinctiveFeatures: string;
  naturalImperfections: string;
  skinTextureNote: string;
  hairAndHairline: string;
  bodyBuild: string;
  wardrobeFit: string;
  lightingAndLens: string;
  portraitPrompt: string;
  imageUrl?: string;
  imageSource?: 'generated' | 'awaiting_upload' | 'uploaded_reference' | 'canonical_identity';
  status: 'candidate' | 'approved' | 'flagged_regenerate';
  defectNotes?: string;
  createdAt: string;
}

export interface CharacterQualityReview {
  facialAnatomy: boolean;
  eyeAlignment: boolean;
  teethAndLips: boolean;
  hairlineAndTexture: boolean;
  skinPoresAndTexture: boolean;
  earStructure: boolean;
  neckProportions: boolean;
  bodyAnatomy: boolean;
  handsAndFingers: boolean;
  photographicRealism: boolean;
  assessmentMethod: 'creator_manual_inspection';
  flaggedDefects: string;
  reviewedAt: string;
}

export interface CharacterAdditionalView {
  id: string;
  label: string;
  framing: 'Close-Up' | 'Medium Portrait' | 'Three-Quarter' | 'Full-Body' | 'Profile' | 'Low-Light / Night';
  lighting: string;
  lens: string;
  prompt: string;
  imageUrl?: string;
  conditionedOnCanonical: boolean;
  createdAt: string;
}

export interface Character {
  id: string;
  projectId?: string;
  homeLocationId?: string;
  name: string;
  role: string;
  age: string;
  gender: string;
  ethnicity: string;
  facialFeatures: string;
  skinTone: string;
  hairstyle: string;
  eyeColor: string;
  wardrobe: string;
  personality: string;
  voiceDescription: string;
  backstory: string;
  portraitUrl: string;
  portraitSource?: 'generated' | 'awaiting_upload' | 'uploaded_reference' | 'canonical_identity';
  fullBodyUrl?: string;
  fullBodySource?: 'generated' | 'awaiting_upload' | 'uploaded_reference' | 'canonical_identity';
  expressions?: string[];
  poses?: string[];
  outfits?: string[];
  bodyType?: string;
  motivation?: string;
  relationships?: string;
  canonicalCandidateId?: string;
  continuityLocked?: boolean;
  castingCandidates?: CastingCandidate[];
  additionalViews?: CharacterAdditionalView[];
  qualityReview?: CharacterQualityReview;
  photographicSettings?: {
    lightingPreset: string;
    lensFocalLength: string;
    shotFraming: string;
    environmentStyle: string;
  };
}

export interface ScreenplayScene {
  sceneNumber: number;
  heading: string;
  action: string;
  dialogue: { character: string; line: string }[];
  locationId?: string;
  episodeNumber?: number;
  timeOfDay?: string;
  weatherOverride?: string;
  continuityNotes?: string;
}

export interface SceneBreakdownItem {
  scene: number;
  title: string;
  visualDirection: string;
  audioNotes: string;
  emotionalProgression: string;
  locationId?: string;
  episodeNumber?: number;
}

export interface StoryboardShot {
  id: string;
  sceneNumber: number;
  shotNumber: number;
  angle: string;
  movement: string;
  lighting: string;
  description: string;
  aiPrompt: string;
  imageUrl: string;
  locationId?: string;
  locationName?: string;
  characterIds?: string[];
  weatherAndTime?: string;
  continuitySummary?: string;
  cameraSpec?: string;
}

export interface VideoClip {
  id: string;
  title: string;
  prompt: string;
  groundedPrompt?: string;
  duration: number;
  aspectRatio: '16:9' | '9:16' | '1:1';
  motion: string;
  cameraSpec?: string;
  lightingWeather?: string;
  continuityNotes?: string;
  locationId?: string;
  locationName?: string;
  sceneNumber?: number;
  episodeNumber?: number;
  characterIds?: string[];
  status: 'draft' | 'shot_plan_ready' | 'completed';
  videoUrl?: string;
  thumbnailUrl: string;
  directorNotes?: string;
  continuityChecklist?: string[];
  safetyNotes?: string;
  negativeConstraints?: string[];
  isLocalImport?: boolean;
  localFileName?: string;
  createdAt?: string;
}

export interface MoviePoster {
  id: string;
  title: string;
  genre: Genre;
  headline: string;
  artDirection: string;
  billingBlock: string;
  imageUrl: string;
  locationId?: string;
}

export interface VoiceClip {
  id: string;
  characterName: string;
  text: string;
  voicePreset: string;
  duration: number;
  audioUrl?: string;
  status: 'generated' | 'queued';
  locationAccentNote?: string;
}

export interface ContentPlanItem {
  id: string;
  title: string;
  platform: 'YouTube' | 'TikTok' | 'Instagram Reels' | 'Cinema Release';
  scheduledDate: string;
  status: 'Planned' | 'In Production' | 'Ready' | 'Published';
  format: 'Short' | 'Trailer' | 'Full Feature' | 'Teaser';
}

export interface CurrentAffairsBriefing {
  enabled: boolean;
  settingType: 'Contemporary Setting' | 'Historical Period' | 'Fictional Future' | 'Alternate History';
  targetDate: string;
  scope: 'Selected Country & City' | 'International Developments' | 'Regional';
  briefingSummary: string;
  sources: { title: string; url: string; date: string }[];
  suggestedIntegration: string;
  sensitivities: string;
  factChecked: boolean;
  liveSearchUsed?: boolean;
  researchNotice?: string;
}

export interface Project {
  id: string;
  title: string;
  genre: Genre;
  premise: string;
  location: string;
  primaryLocationId?: string;
  locationAssignments?: ProjectLocationAssignment[];
  episodes?: Episode[];
  locationProfile?: LocationProfile;
  currentAffairsBriefing?: CurrentAffairsBriefing;
  targetAudience: string;
  language: string;
  duration: string;
  tone: string;
  narrativeStyle: string;
  episodeType: 'Standalone' | 'Episodic';
  logline?: string;
  synopsis?: string;
  detailedPlot?: string;
  characters: Character[];
  screenplay: ScreenplayScene[];
  sceneBreakdown: SceneBreakdownItem[];
  storyboards: StoryboardShot[];
  videos: VideoClip[];
  poster?: MoviePoster;
  voices: VoiceClip[];
  createdAt: string;
  updatedAt: string;
  coverImage: string;
}

export type ActiveTab =
  | 'dashboard'
  | 'new_film'
  | 'story_studio'
  | 'character_studio'
  | 'storyboard_studio'
  | 'video_studio'
  | 'poster_studio'
  | 'voice_studio'
  | 'film_editor'
  | 'location_intelligence'
  | 'projects'
  | 'character_library'
  | 'asset_library'
  | 'content_planner'
  | 'integrations'
  | 'settings';
