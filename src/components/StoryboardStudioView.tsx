import React, { useState, useMemo, useEffect } from 'react';
import { Project, StoryboardShot, LocationProfile } from '../types';
import {
  buildGroundedVisualPrompt,
  resolveLocationForScene,
  formatLocationLabel,
} from '../utils/locationGrounding';
import { Clapperboard, Sparkles, Camera, MapPin, AlertTriangle, Eye, Trash2, Lock } from 'lucide-react';
import { StudioSelect } from './ui/StudioDropdown';

interface StoryboardStudioViewProps {
  currentProject: Project;
  locations: LocationProfile[];
  onUpdateProject: (updated: Project) => void;
  onOpenLocation: (locationId?: string) => void;
  setIsGenerating: (val: boolean) => void;
  setGenerationStatusText: (text: string) => void;
}

export const StoryboardStudioView: React.FC<StoryboardStudioViewProps> = ({
  currentProject,
  locations,
  onUpdateProject,
  onOpenLocation,
  setIsGenerating,
  setGenerationStatusText,
}) => {
  const [selectedScene, setSelectedScene] = useState(1);
  const [selectedEpisode, setSelectedEpisode] = useState(1);
  const activeSceneObj = currentProject.screenplay.find((s) => s.sceneNumber === selectedScene);
  const activeEpisodeObj = currentProject.episodes?.find((e) => e.episodeNumber === selectedEpisode);

  const inheritedLocation = resolveLocationForScene(
    locations,
    activeSceneObj?.locationId,
    activeEpisodeObj?.defaultLocationId,
    currentProject.primaryLocationId
  );

  const [overrideLocationId, setOverrideLocationId] = useState<string>(inheritedLocation?.id || '');
  const [selectedCharIds, setSelectedCharIds] = useState<string[]>(
    currentProject.characters.slice(0, 2).map((c) => c.id)
  );
  const [lightingWeather, setLightingWeather] = useState('');
  const [cameraSpec, setCameraSpec] = useState('35mm anamorphic lens, 24fps, physically plausible shadows');
  const [continuityNotes, setContinuityNotes] = useState('');
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    setOverrideLocationId(inheritedLocation?.id || '');
    setLightingWeather(activeSceneObj?.timeOfDay || inheritedLocation?.timeOfDayAndLighting || '');
    setContinuityNotes(activeSceneObj?.continuityNotes || inheritedLocation?.continuityNotes || '');
  }, [selectedScene, selectedEpisode, currentProject.id]);

  const effectiveLocation = locations.find((l) => l.id === overrideLocationId) || inheritedLocation;
  const selectedCharacters = currentProject.characters.filter((c) => selectedCharIds.includes(c.id));

  const groundedPreview = useMemo(
    () =>
      buildGroundedVisualPrompt({
        location: effectiveLocation,
        sceneDescription: activeSceneObj?.action || currentProject.premise,
        characters: selectedCharacters,
        lightingWeather,
        cameraInstructions: cameraSpec,
        continuityRequirements: continuityNotes,
        episodeNumber: selectedEpisode,
        sceneNumber: selectedScene,
      }),
    [effectiveLocation, activeSceneObj, currentProject.premise, selectedCharacters, lightingWeather, cameraSpec, continuityNotes, selectedEpisode, selectedScene]
  );

  const handleGenerateStoryboards = async () => {
    setErrorMsg('');
    setIsGenerating(true);
    setGenerationStatusText(
      effectiveLocation
        ? `Generating shots grounded in ${effectiveLocation.name}...`
        : 'Generating storyboard shots...'
    );

    try {
      const sceneTitle = activeSceneObj?.heading || `Scene ${selectedScene}`;
      const res = await fetch('/api/ai/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          episodeNumber: selectedEpisode,
          sceneNumber: selectedScene,
          sceneTitle,
          sceneDescription: activeSceneObj?.action || currentProject.premise,
          style: currentProject.narrativeStyle,
          locationProfile: effectiveLocation,
          characters: selectedCharacters,
          lightingWeather,
          cameraSpec,
          continuityRequirements: continuityNotes,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to generate storyboard shots.');
      }

      const refImage =
        effectiveLocation?.visualReferenceUrl ||
        currentProject.coverImage ||
        'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=800&q=80';

      const newShots: StoryboardShot[] = (json.data || []).map((item: any, idx: number) => ({
        id: `sb-${Date.now()}-${idx}`,
        sceneNumber: selectedScene,
        shotNumber: item.shotNumber || idx + 1,
        angle: item.angle || 'Wide Shot',
        movement: item.movement || 'Static',
        lighting: item.lighting || lightingWeather || 'Natural cinematic light',
        cameraSpec: item.cameraSpec || cameraSpec,
        description: item.description || 'Cinematic shot description',
        continuitySummary: item.continuitySummary || continuityNotes,
        aiPrompt: item.aiPrompt || groundedPreview.combinedPrompt,
        locationId: effectiveLocation?.id,
        locationName: effectiveLocation?.name,
        characterIds: selectedCharIds,
        weatherAndTime: lightingWeather,
        imageUrl: refImage,
      }));

      onUpdateProject({
        ...currentProject,
        storyboards: [...(currentProject.storyboards || []), ...newShots],
        updatedAt: new Date().toISOString(),
      });
    } catch (err: any) {
      setErrorMsg(err.message || 'Could not generate storyboard shots.');
    } finally {
      setIsGenerating(false);
      setGenerationStatusText('');
    }
  };

  const handleDeleteShot = (shotId: string) => {
    onUpdateProject({
      ...currentProject,
      storyboards: currentProject.storyboards.filter((s) => s.id !== shotId),
      updatedAt: new Date().toISOString(),
    });
  };

  const currentShots = currentProject.storyboards?.filter((s) => s.sceneNumber === selectedScene) || [];
  const sceneNumbers = Array.from(
    new Set([1, 2, 3, ...(currentProject.screenplay || []).map((s) => s.sceneNumber)])
  ).sort((a, b) => a - b);

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-neutral-900 border border-neutral-800 rounded-3xl p-6 shadow-xl">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-md bg-amber-500/20 text-amber-400 text-xs font-semibold">
              {currentProject.title}
            </span>
            <span className="text-xs text-neutral-400">• Scene & Storyboard Studio</span>
          </div>
          <h1 className="text-2xl font-extrabold text-white">Location-Grounded Storyboards</h1>
          <p className="text-xs text-neutral-400">
            Combines location profile, scene action, character references, lighting, camera specs, and continuity lock.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowPromptPreview((p) => !p)}
            className="px-3.5 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <Eye size={14} /> {showPromptPreview ? 'Hide Grounding' : 'Inspect Grounding'}
          </button>
          <button
            onClick={handleGenerateStoryboards}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 text-white font-semibold text-xs shadow-lg shadow-amber-500/20 hover:opacity-95 transition-all flex items-center gap-2"
          >
            <Sparkles size={15} /> Generate Grounded Shots
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
          <AlertTriangle size={14} /> {errorMsg}
        </div>
      )}

      {/* Scene & Episode Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {currentProject.episodes && currentProject.episodes.length > 0 && (
          <StudioSelect
            value={String(selectedEpisode)}
            onChange={(val) => setSelectedEpisode(Number(val))}
            ariaLabel="Episode"
            dropdownTitle="Select Episode"
            preferredWidth={300}
            buttonClassName="bg-neutral-900 border-neutral-800 px-3 py-2 text-xs font-semibold min-w-[200px]"
            options={currentProject.episodes.map((ep) => ({
              value: String(ep.episodeNumber),
              label: `Episode ${ep.episodeNumber}: ${ep.title}`,
              description: ep.summary || undefined,
            }))}
          />
        )}
        {sceneNumbers.map((num) => (
          <button
            key={num}
            onClick={() => setSelectedScene(num)}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
              selectedScene === num
                ? 'bg-amber-500 text-neutral-950 shadow-md shadow-amber-500/30'
                : 'bg-neutral-900 border border-neutral-800 text-neutral-300 hover:text-white'
            }`}
          >
            Scene {num}
          </button>
        ))}
      </div>

      {/* Visual Grounding Controls */}
      <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs shadow-xl">
        <div className="space-y-1">
          <label className="text-neutral-400 font-medium flex items-center justify-between">
            <span className="flex items-center gap-1">
              <MapPin size={11} className="text-amber-400" /> Scene Location
            </span>
            {effectiveLocation && (
              <button
                onClick={() => onOpenLocation(effectiveLocation.id)}
                className="text-[10px] text-violet-400 hover:underline"
              >
                Edit
              </button>
            )}
          </label>
          <StudioSelect
            value={overrideLocationId}
            onChange={(val) => setOverrideLocationId(val)}
            ariaLabel="Scene Location"
            dropdownTitle="Override Scene Location"
            searchable={locations.length > 5}
            buttonClassName="px-3 py-2 text-xs"
            options={locations.map((loc) => ({
              value: loc.id,
              label: loc.name,
              description: formatLocationLabel(loc),
            }))}
          />
        </div>

        <div className="space-y-1">
          <label className="text-neutral-400 font-medium">Lighting & Weather</label>
          <input
            type="text"
            value={lightingWeather}
            onChange={(e) => setLightingWeather(e.target.value)}
            placeholder="Inherits from location..."
            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-white"
          />
        </div>

        <div className="space-y-1">
          <label className="text-neutral-400 font-medium">Camera & Cinematography</label>
          <input
            type="text"
            value={cameraSpec}
            onChange={(e) => setCameraSpec(e.target.value)}
            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-white"
          />
        </div>

        <div className="space-y-1">
          <label className="text-neutral-400 font-medium">Continuity Lock</label>
          <input
            type="text"
            value={continuityNotes}
            onChange={(e) => setContinuityNotes(e.target.value)}
            placeholder="Consistent buildings, props..."
            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-white"
          />
        </div>

        {currentProject.characters.length > 0 && (
          <div className="md:col-span-2 lg:col-span-4 flex flex-wrap items-center gap-2 pt-1">
            <span className="text-neutral-400">Characters in Scene:</span>
            {currentProject.characters.map((c) => {
              const active = selectedCharIds.includes(c.id);
              return (
                <button
                  key={c.id}
                  onClick={() =>
                    setSelectedCharIds((prev) =>
                      prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg border text-[11px] transition-colors inline-flex items-center gap-1.5 ${
                    active
                      ? 'bg-violet-600/25 border-violet-500/50 text-white'
                      : 'bg-neutral-950 border-neutral-800 text-neutral-400'
                  }`}
                >
                  {active ? '✓' : '+'}
                  <span>{c.name}</span>
                  {c.continuityLocked && (
                    <span title="Canonical actor reference locked" className="inline-flex">
                      <Lock size={10} className="text-emerald-400" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {showPromptPreview && (
        <div className="bg-neutral-950 border border-violet-500/30 rounded-2xl p-4 space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-violet-400">
            Visual Grounding Payload — {formatLocationLabel(effectiveLocation)}
          </div>
          <pre className="text-[11px] text-neutral-300 whitespace-pre-wrap font-mono leading-relaxed max-h-60 overflow-y-auto custom-scrollbar">
            {groundedPreview.combinedPrompt}
          </pre>
        </div>
      )}

      {/* Shots Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {currentShots.length === 0 ? (
          <div className="md:col-span-2 text-center py-20 bg-neutral-900 border border-neutral-800 rounded-3xl space-y-4">
            <Camera size={48} className="mx-auto text-neutral-600" />
            <p className="text-neutral-400 text-sm">
              No storyboard shots for Scene {selectedScene} yet.
            </p>
            <button
              onClick={handleGenerateStoryboards}
              className="px-6 py-2.5 rounded-xl bg-violet-600 text-white font-semibold text-xs"
            >
              Generate Grounded Shots for Scene {selectedScene}
            </button>
          </div>
        ) : (
          currentShots.map((shot) => (
            <div
              key={shot.id}
              className="bg-neutral-900 border border-neutral-800 rounded-3xl overflow-hidden shadow-xl flex flex-col justify-between"
            >
              <div className="h-56 relative overflow-hidden group bg-neutral-950">
                <img
                  src={shot.imageUrl}
                  alt={shot.angle}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                />
                <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-neutral-950/85 backdrop-blur-md text-amber-400 text-[10px] font-bold border border-neutral-800">
                  Shot {shot.shotNumber} • {shot.angle}
                </div>
                {shot.locationName && (
                  <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-lg bg-neutral-950/85 backdrop-blur-md text-white text-[10px] font-medium border border-neutral-800 flex items-center gap-1">
                    <MapPin size={10} className="text-violet-400" /> {shot.locationName}
                  </div>
                )}
                <button
                  onClick={() => handleDeleteShot(shot.id)}
                  className="absolute top-3 right-3 p-1.5 rounded-lg bg-neutral-950/80 text-neutral-400 hover:text-rose-400"
                >
                  <Trash2 size={13} />
                </button>
              </div>
              <div className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-400">
                  <span>
                    Movement: <strong className="text-white">{shot.movement}</strong>
                  </span>
                  <span>
                    Lighting: <strong className="text-white">{shot.lighting}</strong>
                  </span>
                </div>
                <p className="text-xs text-neutral-200 leading-relaxed">{shot.description}</p>
                {shot.continuitySummary && (
                  <p className="text-[11px] text-violet-300">
                    Continuity: {shot.continuitySummary}
                  </p>
                )}
                <div className="p-3 rounded-xl bg-neutral-950 border border-neutral-800 text-[10px] text-neutral-300 font-mono max-h-28 overflow-y-auto custom-scrollbar">
                  <span className="text-amber-400 font-bold">Grounded Prompt:</span> {shot.aiPrompt}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
