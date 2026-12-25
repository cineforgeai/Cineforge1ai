import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Project,
  LocationProfile,
  LocationType,
  LocationFidelity,
  LocationRole,
  CurrentAffairsBriefing,
  LocationReference,
} from '../types';
import { buildGroundedVisualPrompt, formatLocationLabel } from '../utils/locationGrounding';
import { StudioSelect } from './ui/StudioDropdown';
import {
  Globe,
  Sparkles,
  MapPin,
  Building2,
  Shield,
  Search,
  ExternalLink,
  CheckCircle2,
  Plus,
  Copy,
  Trash2,
  Save,
  Upload,
  Eye,
  AlertTriangle,
  Link2,
  Layers,
  Image as ImageIcon,
  Check,
  X,
  Compass,
  BookOpen,
} from 'lucide-react';

interface LocationIntelligenceViewProps {
  currentProject: Project;
  locations: LocationProfile[];
  onSaveLocation: (loc: LocationProfile) => void;
  onDeleteLocation: (id: string) => void;
  onDuplicateLocation: (loc: LocationProfile) => LocationProfile;
  onAssignLocationToProject: (projectId: string, locationId: string, role: LocationRole) => void;
  onRemoveLocationFromProject: (projectId: string, locationId: string) => void;
  onUpdateProject: (updated: Project) => void;
  setIsGenerating: (val: boolean) => void;
  setGenerationStatusText: (text: string) => void;
  initialLocationId?: string;
}

const LOCATION_TYPES: LocationType[] = [
  'urban',
  'suburban',
  'rural',
  'traditional residential',
  'modern residential',
  'commercial',
  'historical',
  'natural',
  'fictional',
  'custom',
];

const FIDELITY_MODES: { value: LocationFidelity; desc: string }[] = [
  { value: 'generic atmosphere', desc: 'Regional mood and lighting without strict geographic landmarks.' },
  { value: 'geographically authentic', desc: 'Accurate architecture, climate, roads, vegetation, and culture.' },
  { value: 'recognisable public landmarks', desc: 'Grounds scenes with verified public landmarks and cityscapes.' },
  { value: 'high-fidelity reference-based recreation', desc: 'Closely follows uploaded/saved reference imagery and continuity notes.' },
];

const LOCATION_ROLES: LocationRole[] = [
  'primary',
  'secondary',
  'recurring',
  'episode-specific',
  'flashback',
  'fictional',
];

const STUDIO_ASSETS = [
  {
    title: 'Sokoto Traditional Residential Street (Studio Generated)',
    url: '/src/assets/images/sokoto_residential_neighbourhood_1798125262219.jpg',
    notes: 'Hausa mudbrick compounds, flat roofs, dry-season Harmattan haze, ochre sandy lane.',
  },
];

function createEmptyLocation(isFictional = false): LocationProfile {
  const now = new Date().toISOString();
  return {
    id: `loc-${Date.now()}`,
    name: isFictional ? 'New Fictional Setting' : 'New Location Profile',
    country: isFictional ? '' : '',
    stateOrProvince: '',
    city: '',
    neighbourhood: '',
    landmark: '',
    locationType: isFictional ? 'fictional' : 'urban',
    locationFidelity: isFictional ? 'generic atmosphere' : 'geographically authentic',
    architecturalStyle: '',
    buildingMaterials: '',
    climateAndSeason: '',
    terrainAndVegetation: '',
    roadAndTransport: '',
    culturalAndSocialContext: '',
    localClothingAndDetails: '',
    languageAndAccent: '',
    timeOfDayAndLighting: '',
    avoidContradictions: '',
    continuityNotes: '',
    worldBuildingSummary: isFictional ? '' : undefined,
    isFictional,
    references: [],
    visualReferenceUrl: '',
    publicLandmarks: [],
    researchSources: [],
    researchStatus: isFictional ? 'fictional_worldbuilding' : 'never_researched',
    researchNotes: isFictional
      ? 'Fictional setting ready for world-building.'
      : 'Not yet researched. Fill manually or run live web-grounded research.',
    userOverrides: [],
    safety: {
      publicLandmarksOnly: !isFictional,
      fictionalCompositeHomes: true,
      noPrivateAddresses: true,
      noFictionalCrimesAtRealPrivateLocations: true,
      fictionDisclaimer: true,
      customRestrictions: '',
    },
    createdAt: now,
    updatedAt: now,
  };
}

function getStatusBadge(status: LocationProfile['researchStatus']) {
  switch (status) {
    case 'verified_live':
      return {
        label: 'Live Web Grounded',
        className: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300',
      };
    case 'fictional_worldbuilding':
      return {
        label: 'Fictional World',
        className: 'bg-violet-500/15 border-violet-500/30 text-violet-300',
      };
    case 'live_unavailable':
      return {
        label: 'Live Search Unavailable',
        className: 'bg-rose-500/15 border-rose-500/30 text-rose-300',
      };
    case 'unverified_model':
      return {
        label: 'Baseline / Unverified',
        className: 'bg-amber-500/15 border-amber-500/30 text-amber-300',
      };
    default:
      return {
        label: 'Not Researched',
        className: 'bg-neutral-800 border-neutral-700 text-neutral-300',
      };
  }
}

export const LocationIntelligenceView: React.FC<LocationIntelligenceViewProps> = ({
  currentProject,
  locations,
  onSaveLocation,
  onDeleteLocation,
  onDuplicateLocation,
  onAssignLocationToProject,
  onRemoveLocationFromProject,
  onUpdateProject,
  setIsGenerating,
  setGenerationStatusText,
  initialLocationId,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>(
    initialLocationId || currentProject.primaryLocationId || locations[0]?.id || ''
  );
  const [draft, setDraft] = useState<LocationProfile | null>(null);
  const [dirty, setDirty] = useState(false);
  const [savedToast, setSavedToast] = useState('');
  const [errorBanner, setErrorBanner] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [activeSubTab, setActiveSubTab] = useState<
    'profile' | 'research' | 'references' | 'safety' | 'project_map'
  >('profile');

  // Assign modal/inline control
  const [assignRole, setAssignRole] = useState<LocationRole>('secondary');

  // Reference input state
  const [newRefTitle, setNewRefTitle] = useState('');
  const [newRefUrl, setNewRefUrl] = useState('');
  const [newRefNotes, setNewRefNotes] = useState('');
  const [refSearchResult, setRefSearchResult] = useState<{
    summary: string;
    citations: { title: string; url: string }[];
    liveSearchUsed: boolean;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Manual landmark add state
  const [newLandmarkName, setNewLandmarkName] = useState('');
  const [newLandmarkDesc, setNewLandmarkDesc] = useState('');

  // Current affairs state (synced with project)
  const [affairsSettingType, setAffairsSettingType] = useState<CurrentAffairsBriefing['settingType']>(
    currentProject.currentAffairsBriefing?.settingType || 'Contemporary Setting'
  );
  const [affairsTargetDate, setAffairsTargetDate] = useState(
    currentProject.currentAffairsBriefing?.targetDate || '2026'
  );
  const [affairsScope, setAffairsScope] = useState<CurrentAffairsBriefing['scope']>(
    currentProject.currentAffairsBriefing?.scope || 'Selected Country & City'
  );
  const [affairsError, setAffairsError] = useState('');

  // Specialized grounded research & fact-check state (routed through fail-closed guard)
  const [groundedMode, setGroundedMode] = useState<
    | 'historical_research'
    | 'script_fact_check'
    | 'documentary_research'
    | 'authenticity_check'
    | 'landmark_research'
    | 'architecture_environment'
    | 'cultural_context'
  >('historical_research');
  const [groundedQuestion, setGroundedQuestion] = useState('');
  const [groundedScriptExcerpt, setGroundedScriptExcerpt] = useState('');
  const [groundedError, setGroundedError] = useState('');
  const [groundedResult, setGroundedResult] = useState<{
    modeLabel: string;
    summary: string;
    findings: Array<{ statement: string; classification: string; confidence: string; note?: string }>;
    warnings: string[];
    productionGuidance: string;
    sources: Array<{ title: string; url: string; publishedDate?: string; retrievedAt: string; excerpt?: string }>;
    cached: boolean;
    retrievedAt: string;
    actualQueriesExecuted: number;
  } | null>(null);

  useEffect(() => {
    if (initialLocationId && locations.some((l) => l.id === initialLocationId)) {
      setSelectedId(initialLocationId);
    }
  }, [initialLocationId, locations]);

  useEffect(() => {
    const found = locations.find((l) => l.id === selectedId) || locations[0] || null;
    if (found) {
      setDraft(JSON.parse(JSON.stringify(found)));
      setDirty(false);
    } else {
      setDraft(null);
    }
  }, [selectedId, locations]);

  const filteredLocations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return locations;
    return locations.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.country.toLowerCase().includes(q) ||
        l.city.toLowerCase().includes(q) ||
        l.neighbourhood.toLowerCase().includes(q) ||
        l.locationType.toLowerCase().includes(q)
    );
  }, [locations, searchQuery]);

  const projectAssignments = currentProject.locationAssignments || [];
  const getAssignmentRole = (locId: string): LocationRole | undefined => {
    if (currentProject.primaryLocationId === locId) return 'primary';
    return projectAssignments.find((a) => a.locationId === locId)?.role;
  };

  const showToast = (msg: string) => {
    setSavedToast(msg);
    setTimeout(() => setSavedToast(''), 2800);
  };

  const updateDraftField = <K extends keyof LocationProfile>(
    key: K,
    value: LocationProfile[K],
    trackOverride = false
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const overrides = new Set(prev.userOverrides || []);
      if (trackOverride) overrides.add(String(key));
      return {
        ...prev,
        [key]: value,
        userOverrides: Array.from(overrides),
      };
    });
    setDirty(true);
  };

  const handleSave = () => {
    if (!draft) return;
    if (!draft.name.trim()) {
      setErrorBanner('Please give this location profile a clear name before saving.');
      return;
    }
    setErrorBanner('');
    const saved: LocationProfile = {
      ...draft,
      updatedAt: new Date().toISOString(),
    };
    onSaveLocation(saved);
    setDirty(false);
    showToast(`Saved "${saved.name}" to reusable Location Library.`);
  };

  const handleCreateNew = (isFictional: boolean) => {
    const fresh = createEmptyLocation(isFictional);
    onSaveLocation(fresh);
    setSelectedId(fresh.id);
    setActiveSubTab('profile');
    showToast(isFictional ? 'Created fictional world-building profile.' : 'Created new location profile.');
  };

  const handleDuplicate = () => {
    if (!draft) return;
    const dup = onDuplicateLocation(draft);
    setSelectedId(dup.id);
    showToast(`Duplicated as "${dup.name}".`);
  };

  const handleDelete = (id: string) => {
    onDeleteLocation(id);
    setConfirmDeleteId(null);
    const next = locations.find((l) => l.id !== id);
    setSelectedId(next?.id || '');
    showToast('Location profile removed.');
  };

  const handleResearchLocation = async () => {
    if (!draft) return;
    if (!draft.isFictional && !draft.country.trim() && !draft.city.trim()) {
      setErrorBanner('Enter at least a Country or City before running real-world location research.');
      return;
    }
    setErrorBanner('');
    setIsGenerating(true);
    setGenerationStatusText(
      draft.isFictional
        ? `Building fictional world rules for ${draft.name}...`
        : `Running live web-grounded research for ${draft.city || draft.name}, ${draft.country}...`
    );

    try {
      const res = await fetch('/api/ai/location-research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: draft.name,
          country: draft.country,
          stateOrProvince: draft.stateOrProvince,
          city: draft.city,
          neighbourhood: draft.neighbourhood,
          landmark: draft.landmark,
          locationType: draft.locationType === 'custom' ? draft.customLocationType : draft.locationType,
          locationFidelity: draft.locationFidelity,
          isFictional: draft.isFictional,
          worldBuildingSummary: draft.worldBuildingSummary,
        }),
      });
      const json = await res.json();

      if (!res.ok || !json.success) {
        const failedUpdated: LocationProfile = {
          ...draft,
          researchStatus: 'live_unavailable',
          researchNotes: json.error || 'Live web research unavailable.',
          updatedAt: new Date().toISOString(),
        };
        setDraft(failedUpdated);
        onSaveLocation(failedUpdated);
        setErrorBanner(
          json.error ||
            'Live web research is currently unavailable. No fabricated facts were saved; you can edit fields manually.'
        );
        return;
      }

      const d = json.data || {};
      const updated: LocationProfile = {
        ...draft,
        architecturalStyle: d.architecturalStyle || draft.architecturalStyle,
        buildingMaterials: d.buildingMaterials || draft.buildingMaterials,
        climateAndSeason: d.climateAndSeason || draft.climateAndSeason,
        terrainAndVegetation: d.terrainAndVegetation || draft.terrainAndVegetation,
        roadAndTransport: d.roadAndTransport || draft.roadAndTransport,
        culturalAndSocialContext: d.culturalAndSocialContext || draft.culturalAndSocialContext,
        localClothingAndDetails: d.localClothingAndDetails || draft.localClothingAndDetails,
        languageAndAccent: d.languageAndAccent || draft.languageAndAccent,
        timeOfDayAndLighting: d.timeOfDayAndLighting || draft.timeOfDayAndLighting,
        avoidContradictions: d.avoidContradictions || draft.avoidContradictions,
        continuityNotes: d.continuityNotes || draft.continuityNotes,
        publicLandmarks: Array.isArray(d.publicLandmarks) ? d.publicLandmarks : draft.publicLandmarks,
        researchSources: Array.isArray(json.researchSources) ? json.researchSources : [],
        researchStatus: json.researchStatus || 'unverified_model',
        researchNotes: json.notice || d.researchNotes || '',
        lastResearchedAt: new Date().toISOString(),
        userOverrides: [],
        updatedAt: new Date().toISOString(),
      };
      setDraft(updated);
      onSaveLocation(updated);
      setDirty(false);
      setActiveSubTab('research');
      showToast(
        json.liveSearchUsed
          ? `Researched and verified with ${json.researchSources.length} web source(s).`
          : draft.isFictional
          ? 'Fictional world-building profile generated and saved.'
          : 'Research completed (unverified — review notes).'
      );
    } catch (err: any) {
      setErrorBanner(err.message || 'Network error while researching location.');
    } finally {
      setIsGenerating(false);
      setGenerationStatusText('');
    }
  };

  const handleResearchAffairs = async () => {
    if (!draft) return;
    setAffairsError('');
    setIsGenerating(true);
    setGenerationStatusText(`Researching current affairs for ${draft.city || draft.name}, ${draft.country}...`);
    try {
      const res = await fetch('/api/ai/current-affairs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          country: draft.country || currentProject.location,
          city: draft.city || draft.name,
          settingType: affairsSettingType,
          targetDate: affairsTargetDate,
          scope: affairsScope,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setAffairsError(json.error || 'Live current affairs search unavailable.');
        return;
      }
      const newBriefing: CurrentAffairsBriefing = {
        enabled: true,
        settingType: affairsSettingType,
        targetDate: affairsTargetDate,
        scope: affairsScope,
        briefingSummary: json.data.briefingSummary || '',
        suggestedIntegration: json.data.suggestedIntegration || '',
        sensitivities: json.data.sensitivities || '',
        sources: json.data.sources || [],
        factChecked: Boolean(json.data.factChecked),
        liveSearchUsed: Boolean(json.data.liveSearchUsed),
        researchNotice: json.data.researchNotice || '',
      };
      onUpdateProject({
        ...currentProject,
        currentAffairsBriefing: newBriefing,
        updatedAt: new Date().toISOString(),
      });
      showToast('Current affairs briefing updated on project.');
    } catch (err: any) {
      setAffairsError(err.message || 'Failed to research current affairs.');
    } finally {
      setIsGenerating(false);
      setGenerationStatusText('');
    }
  };

  const handleRunGroundedResearch = async () => {
    if (!groundedQuestion.trim() || groundedQuestion.trim().length < 5) {
      setGroundedError('Enter a research question (at least 5 characters).');
      return;
    }
    setGroundedError('');
    setGroundedResult(null);
    setIsGenerating(true);
    setGenerationStatusText('Checking Zero-Budget Search Grounding Guard...');
    try {
      const res = await fetch('/api/ai/grounded-research', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: groundedMode,
          question: groundedQuestion.trim(),
          locationContext: draft ? formatLocationLabel(draft) : currentProject.location,
          scriptExcerpt: groundedMode === 'script_fact_check' ? groundedScriptExcerpt.trim() || undefined : undefined,
          timeframe: affairsTargetDate || undefined,
          projectId: currentProject.id,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setGroundedError(
          json.error || `Grounded research blocked or unavailable (HTTP ${res.status}).`
        );
        return;
      }
      setGroundedResult(json.data);
      showToast(
        json.data.cached
          ? 'Reused cached grounded research (0 new queries).'
          : `Grounded research completed (${json.data.sources?.length || 0} citation(s)).`
      );
    } catch (err: any) {
      setGroundedError(err?.message || 'Unable to run grounded research.');
    } finally {
      setIsGenerating(false);
      setGenerationStatusText('');
    }
  };

  const handleUploadReference = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !draft) return;
    if (!file.type.startsWith('image/')) {
      setErrorBanner('Please upload an image file (JPG, PNG, or WebP).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const newRef: LocationReference = {
        id: `ref-${Date.now()}`,
        title: file.name.replace(/\.[^/.]+$/, ''),
        url: dataUrl,
        sourceType: 'uploaded',
        notes: 'Uploaded creator reference image',
        addedAt: new Date().toISOString(),
      };
      const updated: LocationProfile = {
        ...draft,
        references: [...draft.references, newRef],
        visualReferenceUrl: draft.visualReferenceUrl || dataUrl,
        updatedAt: new Date().toISOString(),
      };
      setDraft(updated);
      onSaveLocation(updated);
      showToast(`Uploaded reference "${newRef.title}".`);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleAddManualReference = () => {
    if (!draft || !newRefUrl.trim()) return;
    const newRef: LocationReference = {
      id: `ref-${Date.now()}`,
      title: newRefTitle.trim() || 'Reference Image',
      url: newRefUrl.trim(),
      sourceType: 'manual_url',
      notes: newRefNotes.trim(),
      addedAt: new Date().toISOString(),
    };
    const updated: LocationProfile = {
      ...draft,
      references: [...draft.references, newRef],
      visualReferenceUrl: draft.visualReferenceUrl || newRef.url,
      updatedAt: new Date().toISOString(),
    };
    setDraft(updated);
    onSaveLocation(updated);
    setNewRefTitle('');
    setNewRefUrl('');
    setNewRefNotes('');
    showToast('Added reference image.');
  };

  const handleAddStudioAssetRef = (asset: (typeof STUDIO_ASSETS)[number]) => {
    if (!draft) return;
    if (draft.references.some((r) => r.url === asset.url)) {
      showToast('This studio asset is already attached.');
      return;
    }
    const newRef: LocationReference = {
      id: `ref-${Date.now()}`,
      title: asset.title,
      url: asset.url,
      sourceType: 'studio_asset',
      notes: asset.notes,
      attribution: 'Generated inside CINEFORGE AI Studio',
      addedAt: new Date().toISOString(),
    };
    const updated: LocationProfile = {
      ...draft,
      references: [...draft.references, newRef],
      visualReferenceUrl: draft.visualReferenceUrl || asset.url,
      updatedAt: new Date().toISOString(),
    };
    setDraft(updated);
    onSaveLocation(updated);
    showToast('Attached studio asset to location profile.');
  };

  const handleDiscoverPublicReferences = async () => {
    if (!draft || draft.isFictional) return;
    setIsGenerating(true);
    setGenerationStatusText(`Finding public visual references for ${draft.city || draft.name}...`);
    setErrorBanner('');
    try {
      const res = await fetch('/api/ai/location-references', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          country: draft.country,
          city: draft.city,
          neighbourhood: draft.neighbourhood,
          landmark: draft.landmark,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorBanner(json.error || 'Could not search public references right now.');
        return;
      }
      setRefSearchResult({
        summary: json.summary,
        citations: json.citations || [],
        liveSearchUsed: Boolean(json.liveSearchUsed),
      });
    } catch (err: any) {
      setErrorBanner(err.message || 'Reference search failed.');
    } finally {
      setIsGenerating(false);
      setGenerationStatusText('');
    }
  };

  const handleRemoveRef = (refId: string) => {
    if (!draft) return;
    const nextRefs = draft.references.filter((r) => r.id !== refId);
    const removed = draft.references.find((r) => r.id === refId);
    const updated: LocationProfile = {
      ...draft,
      references: nextRefs,
      visualReferenceUrl:
        removed?.url === draft.visualReferenceUrl ? nextRefs[0]?.url || '' : draft.visualReferenceUrl,
      updatedAt: new Date().toISOString(),
    };
    setDraft(updated);
    onSaveLocation(updated);
  };

  const handleAddManualLandmark = () => {
    if (!draft || !newLandmarkName.trim()) return;
    const updated: LocationProfile = {
      ...draft,
      publicLandmarks: [
        ...draft.publicLandmarks,
        {
          name: newLandmarkName.trim(),
          description: newLandmarkDesc.trim(),
          verification: 'user_override',
        },
      ],
      updatedAt: new Date().toISOString(),
    };
    setDraft(updated);
    onSaveLocation(updated);
    setNewLandmarkName('');
    setNewLandmarkDesc('');
    showToast('Added public landmark override.');
  };

  const groundedPreview = useMemo(() => {
    if (!draft) return null;
    return buildGroundedVisualPrompt({
      location: draft,
      sceneDescription: `Establishing cinematic scene inside ${draft.name}`,
      characters: currentProject.characters?.slice(0, 2) || [],
      cameraInstructions: 'Anamorphic cinema lens, physically plausible shadows, natural depth of field',
      continuityRequirements: draft.continuityNotes,
    });
  }, [draft, currentProject.characters]);

  const badge = draft ? getStatusBadge(draft.researchStatus) : null;
  const activeProjectRole = draft ? getAssignmentRole(draft.id) : undefined;
  const affairs = currentProject.currentAffairsBriefing;

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-neutral-900 border border-neutral-800 rounded-3xl p-6 shadow-xl">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-md bg-violet-500/20 text-violet-300 text-xs font-semibold flex items-center gap-1">
              <Compass size={12} /> Universal Location Intelligence
            </span>
            <span className="text-xs text-neutral-400">
              {locations.length} Reusable Location{locations.length === 1 ? '' : 's'} • Active Film:{' '}
              <strong className="text-white">{currentProject.title}</strong>
            </span>
          </div>
          <h1 className="text-2xl font-extrabold text-white tracking-tight">
            Location Profiles, Web Grounding & Continuity
          </h1>
          <p className="text-xs text-neutral-400">
            Configure reusable real-world and fictional settings that ground scripts, storyboards, character profiles, and video shot plans.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => handleCreateNew(false)}
            className="px-3.5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 text-white font-semibold text-xs shadow-lg shadow-amber-500/20 hover:opacity-95 transition-all flex items-center gap-1.5"
          >
            <Plus size={14} /> New Real-World Location
          </button>
          <button
            onClick={() => handleCreateNew(true)}
            className="px-3.5 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-white font-semibold text-xs transition-colors flex items-center gap-1.5"
          >
            <Sparkles size={14} className="text-violet-400" /> New Fictional World
          </button>
        </div>
      </div>

      {savedToast && (
        <div className="p-3 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-medium flex items-center gap-2">
          <CheckCircle2 size={14} /> {savedToast}
        </div>
      )}

      {errorBanner && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertTriangle size={15} className="shrink-0 mt-0.5" />
            <span>{errorBanner}</span>
          </div>
          <button onClick={() => setErrorBanner('')} className="text-rose-300 hover:text-white">
            <X size={14} />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* LEFT: Saved Location Library */}
        <div className="xl:col-span-4 space-y-4">
          <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-4 space-y-3 shadow-xl">
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search saved locations..."
                className="w-full bg-neutral-950 border border-neutral-800 rounded-xl pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="space-y-2 max-h-[680px] overflow-y-auto pr-1 custom-scrollbar">
              {filteredLocations.map((loc) => {
                const isSelected = loc.id === draft?.id;
                const role = getAssignmentRole(loc.id);
                const locBadge = getStatusBadge(loc.researchStatus);
                return (
                  <div
                    key={loc.id}
                    onClick={() => setSelectedId(loc.id)}
                    className={`rounded-2xl border p-3 cursor-pointer transition-all space-y-2 ${
                      isSelected
                        ? 'bg-violet-600/15 border-violet-500/50 shadow-lg shadow-violet-950/30'
                        : 'bg-neutral-950 border-neutral-800 hover:border-neutral-700'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-14 h-14 rounded-xl overflow-hidden bg-neutral-900 border border-neutral-800 shrink-0 flex items-center justify-center">
                        {loc.visualReferenceUrl ? (
                          <img src={loc.visualReferenceUrl} alt={loc.name} className="w-full h-full object-cover" />
                        ) : (
                          <MapPin size={18} className="text-neutral-600" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-xs font-bold text-white leading-snug line-clamp-2">{loc.name}</h3>
                        </div>
                        <p className="text-[11px] text-neutral-400 truncate">{formatLocationLabel(loc)}</p>
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <span className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold ${locBadge.className}`}>
                            {locBadge.label}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-neutral-900 border border-neutral-800 text-[9px] text-neutral-300 capitalize">
                            {loc.locationType}
                          </span>
                          {role && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[9px] text-amber-300 font-semibold uppercase">
                              {role}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {filteredLocations.length === 0 && (
                <div className="text-center py-8 text-xs text-neutral-500">No matching locations found.</div>
              )}
            </div>
          </div>
        </div>

        {/* RIGHT: Active Location Inspector */}
        <div className="xl:col-span-8 space-y-5">
          {!draft ? (
            <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-12 text-center space-y-4">
              <MapPin size={40} className="mx-auto text-neutral-600" />
              <p className="text-sm text-neutral-300">No location profile selected. Create one to start grounding your production.</p>
            </div>
          ) : (
            <>
              {/* Selected Location Action Bar */}
              <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-5 shadow-xl space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {badge && (
                        <span className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${badge.className}`}>
                          {badge.label}
                        </span>
                      )}
                      {dirty && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 text-[10px] font-semibold">
                          Unsaved Changes
                        </span>
                      )}
                      {activeProjectRole && (
                        <span className="px-2 py-0.5 rounded-md bg-violet-500/20 text-violet-300 text-[10px] font-semibold uppercase">
                          In Project: {activeProjectRole}
                        </span>
                      )}
                    </div>
                    <h2 className="text-xl font-bold text-white truncate">{draft.name}</h2>
                    <p className="text-xs text-neutral-400 truncate">{formatLocationLabel(draft)}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      onClick={handleResearchLocation}
                      className="px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <Sparkles size={13} /> {draft.isFictional ? 'Build World Rules' : 'Search & Research'}
                    </button>
                    <button
                      onClick={handleSave}
                      className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <Save size={13} /> Save
                    </button>
                    <button
                      onClick={handleDuplicate}
                      className="px-3 py-2 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-white text-xs font-medium flex items-center gap-1.5 transition-colors"
                      title="Duplicate location"
                    >
                      <Copy size={13} />
                    </button>
                    {confirmDeleteId === draft.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => handleDelete(draft.id)}
                          className="px-2.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold"
                        >
                          Confirm
                        </button>
                        <button
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-2 rounded-xl bg-neutral-800 text-neutral-300 text-xs"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => setConfirmDeleteId(draft.id)}
                        className="px-3 py-2 rounded-xl bg-neutral-800 border border-neutral-700 hover:border-rose-500/50 hover:text-rose-400 text-neutral-400 text-xs transition-colors"
                        title="Delete location"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Assign to Project Strip */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-neutral-800 text-xs">
                  <div className="flex items-center gap-2 text-neutral-300">
                    <Link2 size={13} className="text-amber-400" />
                    <span>Assign to <strong className="text-white">{currentProject.title}</strong> as:</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <StudioSelect
                      value={assignRole}
                      onChange={(val) => setAssignRole(val as LocationRole)}
                      ariaLabel="Project Location Role"
                      dropdownTitle="Location Role"
                      preferredWidth={190}
                      buttonClassName="rounded-lg px-2.5 py-1.5 text-xs capitalize min-w-[140px]"
                      options={LOCATION_ROLES.map((r) => ({ value: r, label: r }))}
                    />
                    <button
                      onClick={() => {
                        onAssignLocationToProject(currentProject.id, draft.id, assignRole);
                        showToast(`Assigned "${draft.name}" as ${assignRole} location for ${currentProject.title}.`);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-neutral-950 font-bold text-xs transition-colors"
                    >
                      Assign to Project
                    </button>
                  </div>
                </div>
              </div>

              {/* Sub-Navigation */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-neutral-800">
                {[
                  { id: 'profile', label: 'Location Config', icon: <MapPin size={13} /> },
                  { id: 'research', label: 'Research & Current Affairs', icon: <Globe size={13} /> },
                  { id: 'references', label: `Preview & References (${draft.references.length})`, icon: <Eye size={13} /> },
                  { id: 'safety', label: 'Safety & Privacy', icon: <Shield size={13} /> },
                  { id: 'project_map', label: 'Project Locations', icon: <Layers size={13} /> },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setActiveSubTab(tab.id as any)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all flex items-center gap-1.5 ${
                      activeSubTab === tab.id
                        ? 'bg-violet-600 text-white shadow-md shadow-violet-600/30'
                        : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
                    }`}
                  >
                    {tab.icon} {tab.label}
                  </button>
                ))}
              </div>

              {/* SUBTAB: 16-POINT LOCATION PROFILE */}
              {activeSubTab === 'profile' && (
                <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-6 shadow-xl">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Building2 size={15} className="text-amber-400" /> Environment & Continuity Profile
                    </h3>
                    <label className="flex items-center gap-2 text-xs text-neutral-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.isFictional}
                        onChange={(e) =>
                          updateDraftField('isFictional', e.target.checked, true)
                        }
                        className="accent-violet-500"
                      />
                      Fictional world-building setting
                    </label>
                  </div>

                  {/* Identity & Hierarchy */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1 md:col-span-2">
                      <label className="text-neutral-400 font-medium">Profile Name *</label>
                      <input
                        type="text"
                        value={draft.name}
                        onChange={(e) => updateDraftField('name', e.target.value, true)}
                        className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-white"
                      />
                    </div>

                    {!draft.isFictional ? (
                      <>
                        <div className="space-y-1">
                          <label className="text-neutral-400 font-medium">1. Country</label>
                          <input
                            type="text"
                            value={draft.country}
                            onChange={(e) => updateDraftField('country', e.target.value, true)}
                            placeholder="e.g. Nigeria, United Kingdom, Japan"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-neutral-400 font-medium">2. State / Province / Region</label>
                          <input
                            type="text"
                            value={draft.stateOrProvince}
                            onChange={(e) => updateDraftField('stateOrProvince', e.target.value, true)}
                            placeholder="e.g. Sokoto State, Greater London"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-neutral-400 font-medium">3. City / Town / Village</label>
                          <input
                            type="text"
                            value={draft.city}
                            onChange={(e) => updateDraftField('city', e.target.value, true)}
                            placeholder="e.g. Sokoto, London, Kyoto"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-neutral-400 font-medium">4. Neighbourhood / Specific Environment</label>
                          <input
                            type="text"
                            value={draft.neighbourhood}
                            onChange={(e) => updateDraftField('neighbourhood', e.target.value, true)}
                            placeholder="e.g. Traditional Old City Residential Quarter"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-white"
                          />
                        </div>
                        <div className="space-y-1 md:col-span-2">
                          <label className="text-neutral-400 font-medium">Public Landmark / Focal Area (No Private Addresses)</label>
                          <input
                            type="text"
                            value={draft.landmark}
                            onChange={(e) => updateDraftField('landmark', e.target.value, true)}
                            placeholder="e.g. Public market square, cable-stayed bridge, civic plaza"
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-white"
                          />
                        </div>
                      </>
                    ) : (
                      <div className="space-y-1 md:col-span-2">
                        <label className="text-neutral-400 font-medium">Fictional World-Building Summary</label>
                        <textarea
                          rows={2}
                          value={draft.worldBuildingSummary || ''}
                          onChange={(e) => updateDraftField('worldBuildingSummary', e.target.value, true)}
                          placeholder="Describe the invented city, realm, era, and visual identity..."
                          className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-white"
                        />
                      </div>
                    )}

                    <div className="space-y-1">
                      <label className="text-neutral-400 font-medium">5. Location Type</label>
                      <StudioSelect
                        value={draft.locationType}
                        onChange={(val) => updateDraftField('locationType', val as LocationType, true)}
                        ariaLabel="Location Type"
                        dropdownTitle="Location Type"
                        buttonClassName="px-3.5 py-2.5 text-xs capitalize"
                        options={LOCATION_TYPES.map((t) => ({ value: t, label: t }))}
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-neutral-400 font-medium">6. Location Fidelity</label>
                      <StudioSelect
                        value={draft.locationFidelity}
                        onChange={(val) => updateDraftField('locationFidelity', val as LocationFidelity, true)}
                        ariaLabel="Location Fidelity"
                        dropdownTitle="Location Fidelity"
                        buttonClassName="px-3.5 py-2.5 text-xs capitalize"
                        options={FIDELITY_MODES.map((m) => ({
                          value: m.value,
                          label: m.value,
                          description: m.desc,
                        }))}
                      />
                    </div>

                    {draft.locationType === 'custom' && (
                      <div className="space-y-1 md:col-span-2">
                        <label className="text-neutral-400 font-medium">Custom Location Type</label>
                        <input
                          type="text"
                          value={draft.customLocationType || ''}
                          onChange={(e) => updateDraftField('customLocationType', e.target.value, true)}
                          placeholder="e.g. Floating solar archipelago"
                          className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-white"
                        />
                      </div>
                    )}
                  </div>

                  {/* Detailed Physical & Cultural Grounding Fields */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-2 border-t border-neutral-800">
                    {[
                      { key: 'architecturalStyle', label: '7. Architectural Style' },
                      { key: 'buildingMaterials', label: 'Building Materials & Textures' },
                      { key: 'climateAndSeason', label: '8. Climate & Seasonal Conditions' },
                      { key: 'terrainAndVegetation', label: '9. Terrain & Vegetation' },
                      { key: 'roadAndTransport', label: '10. Road & Transportation Characteristics' },
                      { key: 'culturalAndSocialContext', label: '11. Cultural & Social Context' },
                      { key: 'localClothingAndDetails', label: '12. Local Clothing & Environmental Details' },
                      { key: 'languageAndAccent', label: '13. Language & Accent Preferences' },
                      { key: 'timeOfDayAndLighting', label: '14. Time of Day & Lighting Conditions' },
                      { key: 'avoidContradictions', label: 'Contradictions to Avoid (Negative Guardrails)' },
                    ].map((field) => {
                      const isOverridden = draft.userOverrides?.includes(field.key);
                      return (
                        <div key={field.key} className="space-y-1">
                          <label className="text-neutral-400 font-medium flex items-center justify-between">
                            <span>{field.label}</span>
                            {isOverridden && (
                              <span className="text-[9px] text-amber-400 uppercase font-semibold">User Override</span>
                            )}
                          </label>
                          <textarea
                            rows={2}
                            value={(draft as any)[field.key] || ''}
                            onChange={(e) =>
                              updateDraftField(field.key as keyof LocationProfile, e.target.value, true)
                            }
                            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-white leading-relaxed"
                          />
                        </div>
                      );
                    })}

                    <div className="space-y-1 md:col-span-2">
                      <label className="text-neutral-400 font-medium">
                        Continuity Lock Notes (Buildings, Streets, Interiors, Props, Weather)
                      </label>
                      <textarea
                        rows={2}
                        value={draft.continuityNotes}
                        onChange={(e) => updateDraftField('continuityNotes', e.target.value, true)}
                        className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-white leading-relaxed"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* SUBTAB: RESEARCH & CURRENT AFFAIRS */}
              {activeSubTab === 'research' && (
                <div className="space-y-6">
                  {/* Location Verification Card */}
                  <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-5 shadow-xl">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <h3 className="text-sm font-bold text-white flex items-center gap-2">
                          <BookOpen size={15} className="text-amber-400" /> Location Research Verification
                        </h3>
                        <p className="text-xs text-neutral-400">{draft.researchNotes}</p>
                        {draft.lastResearchedAt && (
                          <p className="text-[10px] text-neutral-500">
                            Last researched: {new Date(draft.lastResearchedAt).toLocaleString()}
                          </p>
                        )}
                      </div>
                      <button
                        onClick={handleResearchLocation}
                        className="px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 text-white text-xs font-semibold flex items-center gap-1.5"
                      >
                        <Sparkles size={13} /> {draft.isFictional ? 'Regenerate World' : 'Run Live Web Research'}
                      </button>
                    </div>

                    {/* Verified Web Sources */}
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold text-neutral-300 uppercase tracking-wider">
                        Verified Web Sources ({draft.researchSources.length})
                      </h4>
                      {draft.researchSources.length === 0 ? (
                        <p className="text-xs text-neutral-500 bg-neutral-950 border border-neutral-800 rounded-xl p-3">
                          No live web citations attached yet. Click "Run Live Web Research" to query grounded sources.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {draft.researchSources.map((src, i) => (
                            <a
                              key={i}
                              href={src.url}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center justify-between p-3 rounded-xl bg-neutral-950 border border-neutral-800 hover:border-violet-500/40 text-xs transition-colors"
                            >
                              <span className="text-white truncate pr-3">{src.title}</span>
                              <span className="text-violet-400 flex items-center gap-1 shrink-0">
                                Source <ExternalLink size={12} />
                              </span>
                            </a>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Public Landmarks */}
                    <div className="space-y-3 pt-2 border-t border-neutral-800">
                      <h4 className="text-xs font-bold text-neutral-300 uppercase tracking-wider">
                        Public Landmarks ({draft.publicLandmarks.length})
                      </h4>
                      <div className="space-y-2">
                        {draft.publicLandmarks.map((lm, i) => (
                          <div
                            key={i}
                            className="p-3 rounded-xl bg-neutral-950 border border-neutral-800 flex items-start justify-between gap-3 text-xs"
                          >
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-white">{lm.name}</span>
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase ${
                                    lm.verification === 'verified_web'
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : lm.verification === 'user_override'
                                      ? 'bg-amber-500/15 text-amber-300'
                                      : 'bg-neutral-800 text-neutral-400'
                                  }`}
                                >
                                  {lm.verification.replace('_', ' ')}
                                </span>
                              </div>
                              <p className="text-neutral-400 mt-0.5">{lm.description}</p>
                            </div>
                            <button
                              onClick={() => {
                                const updated = {
                                  ...draft,
                                  publicLandmarks: draft.publicLandmarks.filter((_, idx) => idx !== i),
                                  updatedAt: new Date().toISOString(),
                                };
                                setDraft(updated);
                                onSaveLocation(updated);
                              }}
                              className="text-neutral-500 hover:text-rose-400"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={newLandmarkName}
                          onChange={(e) => setNewLandmarkName(e.target.value)}
                          placeholder="Add public landmark name"
                          className="bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-xs text-white"
                        />
                        <input
                          type="text"
                          value={newLandmarkDesc}
                          onChange={(e) => setNewLandmarkDesc(e.target.value)}
                          placeholder="Short visual description"
                          className="bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-xs text-white"
                        />
                        <button
                          onClick={handleAddManualLandmark}
                          className="px-3 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-white text-xs font-semibold"
                        >
                          + Add Landmark
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Current Affairs Briefing (Project-Level) */}
                  <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-4 shadow-xl">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-bold text-white flex items-center gap-2">
                          <Globe size={15} className="text-violet-400" /> Current Affairs Briefing — {currentProject.title}
                        </h3>
                        <p className="text-xs text-neutral-400">
                          Optional web-grounded context for contemporary stories. Never fabricates sources.
                        </p>
                      </div>
                      <label className="flex items-center gap-2 text-xs text-neutral-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(affairs?.enabled)}
                          onChange={(e) =>
                            onUpdateProject({
                              ...currentProject,
                              currentAffairsBriefing: {
                                enabled: e.target.checked,
                                settingType: affairsSettingType,
                                targetDate: affairsTargetDate,
                                scope: affairsScope,
                                briefingSummary: affairs?.briefingSummary || '',
                                sources: affairs?.sources || [],
                                suggestedIntegration: affairs?.suggestedIntegration || '',
                                sensitivities: affairs?.sensitivities || '',
                                factChecked: Boolean(affairs?.factChecked),
                                liveSearchUsed: affairs?.liveSearchUsed,
                                researchNotice: affairs?.researchNotice,
                              },
                            })
                          }
                          className="accent-amber-500"
                        />
                        Include in AI Story Studio
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
                      <StudioSelect
                        value={affairsSettingType}
                        onChange={(val) => setAffairsSettingType(val as any)}
                        ariaLabel="Current Affairs Setting Type"
                        dropdownTitle="Setting Period"
                        buttonClassName="px-3 py-2 text-xs"
                        options={[
                          { value: 'Contemporary Setting', label: 'Contemporary' },
                          { value: 'Historical Period', label: 'Historical' },
                          { value: 'Fictional Future', label: 'Fictional Future' },
                          { value: 'Alternate History', label: 'Alternate History' },
                        ]}
                      />
                      <input
                        type="text"
                        value={affairsTargetDate}
                        onChange={(e) => setAffairsTargetDate(e.target.value)}
                        placeholder="Year / Date"
                        className="bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-white"
                      />
                      <StudioSelect
                        value={affairsScope}
                        onChange={(val) => setAffairsScope(val as any)}
                        ariaLabel="Current Affairs Scope"
                        dropdownTitle="Research Scope"
                        buttonClassName="px-3 py-2 text-xs"
                        options={[
                          { value: 'Selected Country & City', label: 'City & Country' },
                          { value: 'Regional', label: 'Regional' },
                          { value: 'International Developments', label: 'International' },
                        ]}
                      />
                      <button
                        onClick={handleResearchAffairs}
                        className="px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold"
                      >
                        Research News
                      </button>
                    </div>

                    {affairsError && (
                      <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                        {affairsError}
                      </div>
                    )}

                    {affairs && affairs.briefingSummary && (
                      <div className="space-y-3 text-xs pt-2">
                        {affairs.researchNotice && (
                          <div
                            className={`p-2.5 rounded-xl border text-[11px] ${
                              affairs.liveSearchUsed
                                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                            }`}
                          >
                            {affairs.researchNotice}
                          </div>
                        )}
                        <div className="p-4 rounded-xl bg-neutral-950 border border-neutral-800 space-y-1">
                          <div className="text-amber-400 font-bold uppercase text-[10px]">Briefing Summary</div>
                          <p className="text-neutral-300 leading-relaxed">{affairs.briefingSummary}</p>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div className="p-4 rounded-xl bg-neutral-950 border border-neutral-800 space-y-1">
                            <div className="text-violet-400 font-bold uppercase text-[10px]">Story Integration</div>
                            <p className="text-neutral-300">{affairs.suggestedIntegration}</p>
                          </div>
                          <div className="p-4 rounded-xl bg-neutral-950 border border-neutral-800 space-y-1">
                            <div className="text-rose-400 font-bold uppercase text-[10px]">Factual Sensitivities</div>
                            <p className="text-neutral-300">{affairs.sensitivities}</p>
                          </div>
                        </div>
                        {affairs.sources.length > 0 && (
                          <div className="space-y-1.5">
                            {affairs.sources.map((s, idx) => (
                              <a
                                key={idx}
                                href={s.url}
                                target="_blank"
                                rel="noreferrer"
                                className="flex items-center justify-between p-2.5 rounded-xl bg-neutral-950 border border-neutral-800 hover:border-violet-500/40"
                              >
                                <span className="text-white truncate pr-2">{s.title}</span>
                                <span className="text-violet-400 flex items-center gap-1 shrink-0">
                                  {s.date} <ExternalLink size={11} />
                                </span>
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Specialized Grounded Research & Script Fact-Checking */}
                  <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-4 shadow-xl text-xs">
                    <div className="space-y-1">
                      <h3 className="text-sm font-bold text-white">
                        Grounded Research, Historical Verification &amp; Script Fact-Check
                      </h3>
                      <p className="text-neutral-400">
                        Routed through the strict $0.00 fail-closed Google Search grounding guard. Stays disabled until free-tier eligibility and a hard billing-stop guarantee are verified.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <select
                        value={groundedMode}
                        onChange={(e) => setGroundedMode(e.target.value as any)}
                        className="bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-white"
                      >
                        <option value="historical_research">Historical Research</option>
                        <option value="script_fact_check">Script Fact-Checking</option>
                        <option value="documentary_research">Documentary Research</option>
                        <option value="authenticity_check">Environment Authenticity Check</option>
                        <option value="landmark_research">Public Landmark Research</option>
                        <option value="architecture_environment">Architecture &amp; Environment</option>
                        <option value="cultural_context">Cultural &amp; Contextual Research</option>
                      </select>
                      <input
                        type="text"
                        value={groundedQuestion}
                        onChange={(e) => setGroundedQuestion(e.target.value)}
                        placeholder="e.g. Dry-season Harmattan lighting in Sokoto residential compounds"
                        className="sm:col-span-2 bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-white"
                      />
                    </div>

                    {groundedMode === 'script_fact_check' && (
                      <textarea
                        rows={3}
                        value={groundedScriptExcerpt}
                        onChange={(e) => setGroundedScriptExcerpt(e.target.value)}
                        placeholder="Paste dialogue or scene description to audit against real-world facts..."
                        className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-white"
                      />
                    )}

                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={handleRunGroundedResearch}
                        className="px-4 py-2 rounded-xl bg-amber-500/20 border border-amber-500/40 hover:bg-amber-500/30 text-amber-200 font-semibold"
                      >
                        Run Guarded Research
                      </button>
                      <span className="text-[11px] text-neutral-500">
                        Check live guard status under Settings → Google Search Grounding.
                      </span>
                    </div>

                    {groundedError && (
                      <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 leading-relaxed">
                        {groundedError}
                      </div>
                    )}

                    {groundedResult && (
                      <div className="space-y-3 pt-2">
                        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-[11px] flex flex-wrap justify-between gap-2">
                          <span>
                            {groundedResult.modeLabel} • Retrieved {new Date(groundedResult.retrievedAt).toLocaleString()}
                          </span>
                          <span>
                            {groundedResult.cached
                              ? 'Cached (0 queries)'
                              : `${groundedResult.actualQueriesExecuted} search quer(ies)`}
                          </span>
                        </div>
                        <p className="text-neutral-200 leading-relaxed">{groundedResult.summary}</p>
                        {groundedResult.findings.length > 0 && (
                          <div className="space-y-1.5">
                            {groundedResult.findings.map((f, idx) => (
                              <div key={idx} className="p-3 rounded-xl bg-neutral-950 border border-neutral-800 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="px-2 py-0.5 rounded bg-neutral-800 text-amber-300 text-[10px] font-bold uppercase">
                                    {f.classification.replace(/_/g, ' ')}
                                  </span>
                                  <span className="text-[10px] text-neutral-500">Confidence: {f.confidence}</span>
                                </div>
                                <p className="text-neutral-200">{f.statement}</p>
                                {f.note && <p className="text-[11px] text-neutral-400">{f.note}</p>}
                              </div>
                            ))}
                          </div>
                        )}
                        {groundedResult.sources.length > 0 && (
                          <div className="space-y-1.5">
                            {groundedResult.sources.map((s, idx) => (
                              <a
                                key={idx}
                                href={s.url}
                                target="_blank"
                                rel="noreferrer"
                                className="block p-2.5 rounded-xl bg-neutral-950 border border-neutral-800 hover:border-amber-500/40"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-white font-medium truncate">{s.title}</span>
                                  <ExternalLink size={12} className="text-amber-400 shrink-0" />
                                </div>
                                {s.excerpt && <p className="text-[11px] text-neutral-400 mt-1 line-clamp-2">{s.excerpt}</p>}
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* SUBTAB: PREVIEW & REFERENCES */}
              {activeSubTab === 'references' && (
                <div className="space-y-6">
                  {/* Cinematic Preview Hero */}
                  <div className="bg-neutral-900 border border-neutral-800 rounded-3xl overflow-hidden shadow-2xl">
                    <div className="h-64 relative bg-neutral-950 flex items-center justify-center">
                      {draft.visualReferenceUrl ? (
                        <img
                          src={draft.visualReferenceUrl}
                          alt={draft.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="text-center space-y-2 text-neutral-500">
                          <ImageIcon size={36} className="mx-auto" />
                          <p className="text-xs">Upload or attach a visual reference image to preview this location.</p>
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-neutral-950 via-neutral-950/30 to-transparent" />
                      <div className="absolute bottom-4 left-5 right-5 flex flex-wrap items-end justify-between gap-2">
                        <div>
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-400">
                            {draft.locationFidelity} • {draft.locationType}
                          </div>
                          <h3 className="text-xl font-extrabold text-white">{draft.name}</h3>
                        </div>
                        {draft.safety.fictionDisclaimer && (
                          <span className="px-2 py-1 rounded-md bg-neutral-950/80 border border-neutral-700 text-[10px] text-neutral-300">
                            Fictional Cinematic Reference
                          </span>
                        )}
                      </div>
                    </div>

                    {groundedPreview && (
                      <div className="p-5 space-y-2">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-violet-400">
                          Compiled Downstream Visual Grounding Prompt (Used by Storyboard & Video Studios)
                        </div>
                        <pre className="p-3.5 rounded-2xl bg-neutral-950 border border-neutral-800 text-[11px] text-neutral-300 whitespace-pre-wrap font-mono leading-relaxed max-h-56 overflow-y-auto custom-scrollbar">
                          {groundedPreview.combinedPrompt}
                        </pre>
                      </div>
                    )}
                  </div>

                  {/* Manage References */}
                  <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-5 shadow-xl">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <h3 className="text-sm font-bold text-white">Manage Reference Images</h3>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/*"
                          onChange={handleUploadReference}
                          className="hidden"
                        />
                        <button
                          onClick={() => fileInputRef.current?.click()}
                          className="px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-neutral-950 font-bold text-xs flex items-center gap-1.5"
                        >
                          <Upload size={13} /> Upload Image
                        </button>
                        {!draft.isFictional && (
                          <button
                            onClick={handleDiscoverPublicReferences}
                            className="px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs flex items-center gap-1.5"
                          >
                            <Search size={13} /> Find Public Sources
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Studio Asset Quick Attach */}
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-neutral-400">Attach Studio Asset:</span>
                      {STUDIO_ASSETS.map((asset) => (
                        <button
                          key={asset.url}
                          onClick={() => handleAddStudioAssetRef(asset)}
                          className="px-3 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 hover:border-amber-500/40 text-neutral-200 transition-colors"
                        >
                          + {asset.title}
                        </button>
                      ))}
                    </div>

                    {/* Manual URL */}
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-2 text-xs">
                      <input
                        type="text"
                        value={newRefTitle}
                        onChange={(e) => setNewRefTitle(e.target.value)}
                        placeholder="Title"
                        className="bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-white"
                      />
                      <input
                        type="text"
                        value={newRefUrl}
                        onChange={(e) => setNewRefUrl(e.target.value)}
                        placeholder="https://... image URL"
                        className="bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-white"
                      />
                      <input
                        type="text"
                        value={newRefNotes}
                        onChange={(e) => setNewRefNotes(e.target.value)}
                        placeholder="Notes (optional)"
                        className="bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-white"
                      />
                      <button
                        onClick={handleAddManualReference}
                        className="px-3 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-white font-semibold"
                      >
                        + Add URL Reference
                      </button>
                    </div>

                    {/* Reference Grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {draft.references.map((ref) => {
                        const isPrimary = ref.url === draft.visualReferenceUrl;
                        return (
                          <div
                            key={ref.id}
                            className={`rounded-2xl bg-neutral-950 border overflow-hidden flex flex-col justify-between ${
                              isPrimary ? 'border-amber-500/60' : 'border-neutral-800'
                            }`}
                          >
                            <div className="h-32 relative bg-neutral-900">
                              <img src={ref.url} alt={ref.title} className="w-full h-full object-cover" />
                              <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-neutral-950/80 text-[9px] text-neutral-200 uppercase font-semibold">
                                {ref.sourceType.replace('_', ' ')}
                              </span>
                            </div>
                            <div className="p-3 space-y-2 text-xs">
                              <p className="font-bold text-white truncate">{ref.title}</p>
                              {ref.notes && <p className="text-[10px] text-neutral-400 line-clamp-2">{ref.notes}</p>}
                              <div className="flex items-center justify-between pt-1">
                                <button
                                  onClick={() => {
                                    const updated = { ...draft, visualReferenceUrl: ref.url };
                                    setDraft(updated);
                                    onSaveLocation(updated);
                                  }}
                                  className={`text-[10px] font-semibold flex items-center gap-1 ${
                                    isPrimary ? 'text-amber-400' : 'text-neutral-400 hover:text-white'
                                  }`}
                                >
                                  <Check size={11} /> {isPrimary ? 'Primary Ref' : 'Set Primary'}
                                </button>
                                <button
                                  onClick={() => handleRemoveRef(ref.id)}
                                  className="text-neutral-500 hover:text-rose-400"
                                >
                                  <Trash2 size={12} />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      {draft.references.length === 0 && (
                        <p className="text-xs text-neutral-500 sm:col-span-2 lg:col-span-3">
                          No reference images saved yet.
                        </p>
                      )}
                    </div>

                    {/* Public Reference Search Results */}
                    {refSearchResult && (
                      <div className="p-4 rounded-2xl bg-neutral-950 border border-violet-500/30 space-y-3 text-xs">
                        <div className="font-bold text-violet-300">
                          Public Visual Reference Sources (Check licensing before commercial use)
                        </div>
                        <p className="text-neutral-300">{refSearchResult.summary}</p>
                        {refSearchResult.citations.length > 0 ? (
                          <div className="space-y-1.5">
                            {refSearchResult.citations.map((c, idx) => (
                              <a
                                key={idx}
                                href={c.url}
                                target="_blank"
                                rel="noreferrer"
                                className="flex items-center justify-between p-2.5 rounded-xl bg-neutral-900 border border-neutral-800 hover:border-violet-500/40"
                              >
                                <span className="text-white truncate pr-2">{c.title}</span>
                                <ExternalLink size={12} className="text-violet-400 shrink-0" />
                              </a>
                            ))}
                          </div>
                        ) : (
                          <p className="text-neutral-500">No verified public links returned for this query.</p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* SUBTAB: SAFETY & PRIVACY */}
              {activeSubTab === 'safety' && (
                <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-5 shadow-xl text-xs">
                  <div className="space-y-1">
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Shield size={16} className="text-emerald-400" /> Safety, Privacy & Documentary Boundaries
                    </h3>
                    <p className="text-neutral-400">
                      These guardrails are automatically injected into every downstream script, storyboard, and video prompt using this location.
                    </p>
                  </div>

                  <div className="space-y-3">
                    {[
                      {
                        key: 'publicLandmarksOnly',
                        label: 'Use public landmarks & general neighbourhood character only',
                      },
                      {
                        key: 'fictionalCompositeHomes',
                        label: 'Use fictional composites for private homes & residential compounds',
                      },
                      {
                        key: 'noPrivateAddresses',
                        label: 'Prevent exact private residential addresses from appearing in output',
                      },
                      {
                        key: 'noFictionalCrimesAtRealPrivateLocations',
                        label: 'Do not imply fictional crimes occurred at real identifiable private locations',
                      },
                      {
                        key: 'fictionDisclaimer',
                        label: 'Maintain clear distinction between fictional cinema and documentary depiction',
                      },
                    ].map((item) => (
                      <label
                        key={item.key}
                        className="flex items-center gap-3 p-3.5 rounded-2xl bg-neutral-950 border border-neutral-800 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={(draft.safety as any)[item.key]}
                          onChange={(e) =>
                            updateDraftField('safety', {
                              ...draft.safety,
                              [item.key]: e.target.checked,
                            })
                          }
                          className="accent-emerald-500"
                        />
                        <span className="text-neutral-200">{item.label}</span>
                      </label>
                    ))}
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-neutral-400 font-medium">Custom Location Safety Restrictions</label>
                    <textarea
                      rows={3}
                      value={draft.safety.customRestrictions}
                      onChange={(e) =>
                        updateDraftField('safety', {
                          ...draft.safety,
                          customRestrictions: e.target.value,
                        })
                      }
                      placeholder="Add any specific cultural, legal, or privacy restrictions for this setting..."
                      className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-white"
                    />
                  </div>
                </div>
              )}

              {/* SUBTAB: PROJECT MULTI-LOCATION MAP */}
              {activeSubTab === 'project_map' && (
                <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-5 shadow-xl text-xs">
                  <div>
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Layers size={15} className="text-amber-400" /> Assigned Locations for "{currentProject.title}"
                    </h3>
                    <p className="text-neutral-400 mt-0.5">
                      Supports multi-location films and episodic series. Scenes inherit the episode or primary location unless overridden.
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    {projectAssignments.length === 0 && !currentProject.primaryLocationId ? (
                      <p className="text-neutral-500 p-4 rounded-xl bg-neutral-950 border border-neutral-800">
                        No locations assigned to this project yet. Use the "Assign to Project" bar above.
                      </p>
                    ) : (
                      projectAssignments.map((assign) => {
                        const loc = locations.find((l) => l.id === assign.locationId);
                        if (!loc) return null;
                        const sceneCount = currentProject.screenplay.filter((s) => s.locationId === loc.id).length;
                        return (
                          <div
                            key={assign.locationId}
                            className="p-4 rounded-2xl bg-neutral-950 border border-neutral-800 flex flex-wrap items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-11 h-11 rounded-xl overflow-hidden bg-neutral-900 shrink-0">
                                {loc.visualReferenceUrl && (
                                  <img src={loc.visualReferenceUrl} alt={loc.name} className="w-full h-full object-cover" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="font-bold text-white truncate">{loc.name}</p>
                                <p className="text-[11px] text-neutral-400">
                                  {formatLocationLabel(loc)} • {sceneCount} scene{sceneCount === 1 ? '' : 's'}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="px-2 py-1 rounded bg-amber-500/15 text-amber-300 font-semibold uppercase text-[10px]">
                                {currentProject.primaryLocationId === loc.id ? 'primary' : assign.role}
                              </span>
                              <button
                                onClick={() => setSelectedId(loc.id)}
                                className="px-2.5 py-1 rounded-lg bg-neutral-800 text-neutral-200 hover:bg-neutral-700"
                              >
                                Inspect
                              </button>
                              {currentProject.primaryLocationId !== loc.id && (
                                <button
                                  onClick={() => onRemoveLocationFromProject(currentProject.id, loc.id)}
                                  className="text-neutral-500 hover:text-rose-400 p-1"
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
