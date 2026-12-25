import React, { useState, useEffect } from 'react';
import { Project, LocationProfile } from '../types';
import { formatLocationLabel, resolveLocationForScene } from '../utils/locationGrounding';
import { BookOpen, Sparkles, Edit3, Film, Layers, MapPin, Plus, AlertTriangle } from 'lucide-react';
import { StudioSelect } from './ui/StudioDropdown';

interface StoryStudioViewProps {
  currentProject: Project;
  locations: LocationProfile[];
  onUpdateProject: (updated: Project) => void;
  onOpenLocation: (locationId?: string) => void;
  setIsGenerating: (val: boolean) => void;
  setGenerationStatusText: (text: string) => void;
}

export const StoryStudioView: React.FC<StoryStudioViewProps> = ({
  currentProject,
  locations,
  onUpdateProject,
  onOpenLocation,
  setIsGenerating,
  setGenerationStatusText,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'overview' | 'screenplay' | 'breakdown'>('overview');
  const [synopsis, setSynopsis] = useState(currentProject.synopsis || '');
  const [logline, setLogline] = useState(currentProject.logline || '');
  const [detailedPlot, setDetailedPlot] = useState(currentProject.detailedPlot || '');
  const [isEditing, setIsEditing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [newEpTitle, setNewEpTitle] = useState('');

  useEffect(() => {
    setSynopsis(currentProject.synopsis || '');
    setLogline(currentProject.logline || '');
    setDetailedPlot(currentProject.detailedPlot || '');
    setIsEditing(false);
  }, [currentProject.id]);

  const primaryLocation = locations.find((l) => l.id === currentProject.primaryLocationId);
  const secondaryLocations = (currentProject.locationAssignments || [])
    .filter((a) => a.locationId !== currentProject.primaryLocationId)
    .map((a) => locations.find((l) => l.id === a.locationId))
    .filter(Boolean) as LocationProfile[];

  const handleSave = () => {
    onUpdateProject({
      ...currentProject,
      synopsis,
      logline,
      detailedPlot,
      updatedAt: new Date().toISOString(),
    });
    setIsEditing(false);
  };

  const handleAiRefine = async () => {
    setErrorMsg('');
    setIsGenerating(true);
    setGenerationStatusText(
      primaryLocation
        ? `Refining story grounded in ${primaryLocation.name}...`
        : 'Refining story screenplay...'
    );
    try {
      const res = await fetch('/api/ai/story', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate',
          title: currentProject.title,
          genre: currentProject.genre,
          premise: currentProject.premise,
          location: primaryLocation ? formatLocationLabel(primaryLocation) : currentProject.location,
          locationProfile: primaryLocation,
          secondaryLocations,
          currentAffairsBriefing: currentProject.currentAffairsBriefing,
          targetAudience: currentProject.targetAudience,
          language: currentProject.language,
          duration: currentProject.duration,
          tone: currentProject.tone,
          narrativeStyle: currentProject.narrativeStyle,
          episodeType: currentProject.episodeType,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Story generation failed.');
      }
      const data = json.data;
      const updated: Project = {
        ...currentProject,
        logline: data.logline || currentProject.logline,
        synopsis: data.synopsis || currentProject.synopsis,
        detailedPlot: data.detailedPlot || currentProject.detailedPlot,
        screenplay: (data.screenplay || currentProject.screenplay).map((s: any, i: number) => ({
          ...s,
          sceneNumber: s.sceneNumber || i + 1,
          locationId: s.locationId || currentProject.primaryLocationId,
        })),
        sceneBreakdown: (data.sceneBreakdown || currentProject.sceneBreakdown).map((b: any, i: number) => ({
          ...b,
          scene: b.scene || i + 1,
          locationId: b.locationId || currentProject.primaryLocationId,
        })),
        updatedAt: new Date().toISOString(),
      };
      onUpdateProject(updated);
      setLogline(updated.logline || '');
      setSynopsis(updated.synopsis || '');
      setDetailedPlot(updated.detailedPlot || '');
    } catch (err: any) {
      setErrorMsg(err.message || 'Could not refine story with AI.');
    } finally {
      setIsGenerating(false);
      setGenerationStatusText('');
    }
  };

  const handleAssignSceneLocation = (sceneIdx: number, locationId: string) => {
    const nextScreenplay = currentProject.screenplay.map((s, idx) =>
      idx === sceneIdx ? { ...s, locationId } : s
    );
    onUpdateProject({
      ...currentProject,
      screenplay: nextScreenplay,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleAssignEpisodeLocation = (epId: string, locationId: string) => {
    const nextEpisodes = (currentProject.episodes || []).map((ep) =>
      ep.id === epId ? { ...ep, defaultLocationId: locationId } : ep
    );
    onUpdateProject({
      ...currentProject,
      episodes: nextEpisodes,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleAddEpisode = () => {
    if (!newEpTitle.trim()) return;
    const nextNum = (currentProject.episodes?.length || 0) + 1;
    onUpdateProject({
      ...currentProject,
      episodeType: 'Episodic',
      episodes: [
        ...(currentProject.episodes || []),
        {
          id: `ep-${Date.now()}`,
          episodeNumber: nextNum,
          title: newEpTitle.trim(),
          summary: '',
          defaultLocationId: currentProject.primaryLocationId,
        },
      ],
      updatedAt: new Date().toISOString(),
    });
    setNewEpTitle('');
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-neutral-900 border border-neutral-800 rounded-3xl p-6 shadow-xl">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-md bg-amber-500/20 text-amber-400 text-xs font-semibold">
              {currentProject.genre}
            </span>
            {primaryLocation && (
              <button
                onClick={() => onOpenLocation(primaryLocation.id)}
                className="px-2.5 py-0.5 rounded-md bg-violet-500/20 border border-violet-500/30 text-violet-300 text-xs font-medium flex items-center gap-1 hover:bg-violet-500/30"
              >
                <MapPin size={11} /> {primaryLocation.name}
              </button>
            )}
            <span className="text-xs text-neutral-400">• {currentProject.duration}</span>
          </div>
          <h1 className="text-2xl font-extrabold text-white">{currentProject.title} — AI Story Studio</h1>
          <p className="text-xs text-neutral-400">
            Location-grounded screenwriting with per-scene and per-episode location assignment.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={handleAiRefine}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 text-white font-semibold text-xs shadow-lg shadow-amber-500/20 hover:opacity-95 transition-all flex items-center gap-2"
          >
            <Sparkles size={14} /> AI Rewrite & Expand
          </button>
          {isEditing ? (
            <button
              onClick={handleSave}
              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs transition-colors"
            >
              Save Changes
            </button>
          ) : (
            <button
              onClick={() => setIsEditing(true)}
              className="px-4 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-white font-medium text-xs transition-colors flex items-center gap-2"
            >
              <Edit3 size={14} /> Edit Story
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
          <AlertTriangle size={14} /> {errorMsg}
        </div>
      )}

      {/* Sub Tabs */}
      <div className="flex items-center gap-2 border-b border-neutral-800 pb-2">
        <button
          onClick={() => setActiveSubTab('overview')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 ${
            activeSubTab === 'overview'
              ? 'bg-violet-600 text-white shadow-md shadow-violet-600/30'
              : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
          }`}
        >
          <BookOpen size={14} /> Narrative & Locations
        </button>
        <button
          onClick={() => setActiveSubTab('screenplay')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 ${
            activeSubTab === 'screenplay'
              ? 'bg-violet-600 text-white shadow-md shadow-violet-600/30'
              : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
          }`}
        >
          <Film size={14} /> Screenplay & Scene Locations ({currentProject.screenplay?.length || 0})
        </button>
        <button
          onClick={() => setActiveSubTab('breakdown')}
          className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all flex items-center gap-2 ${
            activeSubTab === 'breakdown'
              ? 'bg-violet-600 text-white shadow-md shadow-violet-600/30'
              : 'text-neutral-400 hover:text-white hover:bg-neutral-900'
          }`}
        >
          <Layers size={14} /> Scene Breakdown ({currentProject.sceneBreakdown?.length || 0})
        </button>
      </div>

      {/* OVERVIEW */}
      {activeSubTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-4 shadow-xl">
              <h3 className="text-sm font-bold uppercase tracking-wider text-amber-400">Cinematic Logline</h3>
              {isEditing ? (
                <input
                  type="text"
                  value={logline}
                  onChange={(e) => setLogline(e.target.value)}
                  className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-white text-sm"
                />
              ) : (
                <p className="text-white text-base italic leading-relaxed bg-neutral-950/60 p-4 rounded-xl border border-neutral-800/80">
                  "{logline || currentProject.premise}"
                </p>
              )}
            </div>

            <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-4 shadow-xl">
              <h3 className="text-sm font-bold uppercase tracking-wider text-amber-400">Synopsis</h3>
              {isEditing ? (
                <textarea
                  rows={5}
                  value={synopsis}
                  onChange={(e) => setSynopsis(e.target.value)}
                  className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-4 text-white text-sm custom-scrollbar"
                />
              ) : (
                <p className="text-neutral-300 text-sm leading-relaxed whitespace-pre-wrap">
                  {synopsis || 'No synopsis provided yet.'}
                </p>
              )}
            </div>

            <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-4 shadow-xl">
              <h3 className="text-sm font-bold uppercase tracking-wider text-amber-400">Detailed Plot Arc</h3>
              {isEditing ? (
                <textarea
                  rows={6}
                  value={detailedPlot}
                  onChange={(e) => setDetailedPlot(e.target.value)}
                  className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-4 text-white text-sm custom-scrollbar"
                />
              ) : (
                <p className="text-neutral-300 text-sm leading-relaxed whitespace-pre-wrap">
                  {detailedPlot || 'No detailed plot arc provided yet.'}
                </p>
              )}
            </div>
          </div>

          {/* Right Rail: Location Continuity & Episodes */}
          <div className="space-y-6">
            <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-4 shadow-xl">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                  <MapPin size={14} className="text-amber-400" /> Active Locations
                </h3>
                <button
                  onClick={() => onOpenLocation(primaryLocation?.id)}
                  className="text-[11px] text-violet-400 hover:underline"
                >
                  Manage
                </button>
              </div>
              <div className="space-y-2.5 text-xs">
                <div className="space-y-1">
                  <span className="text-[10px] text-neutral-400 uppercase font-semibold">Primary Project Location</span>
                  <StudioSelect
                    value={currentProject.primaryLocationId || ''}
                    onChange={(val) => {
                      const loc = locations.find((l) => l.id === val);
                      onUpdateProject({
                        ...currentProject,
                        primaryLocationId: loc?.id,
                        location: loc ? formatLocationLabel(loc) : currentProject.location,
                        coverImage: loc?.visualReferenceUrl || currentProject.coverImage,
                        updatedAt: new Date().toISOString(),
                      });
                    }}
                    ariaLabel="Primary Project Location"
                    dropdownTitle="Primary Project Location"
                    searchable={locations.length > 5}
                    buttonClassName="px-3 py-2 text-xs"
                    options={[
                      { value: '', label: 'Unassigned' },
                      ...locations.map((loc) => ({
                        value: loc.id,
                        label: loc.name,
                        description: formatLocationLabel(loc),
                      })),
                    ]}
                  />
                </div>

                {secondaryLocations.length > 0 && (
                  <div className="pt-2 space-y-1.5">
                    <span className="text-[10px] text-neutral-400 uppercase font-semibold">
                      Secondary / Recurring ({secondaryLocations.length})
                    </span>
                    {secondaryLocations.map((sl) => (
                      <button
                        key={sl.id}
                        onClick={() => onOpenLocation(sl.id)}
                        className="w-full text-left p-2.5 rounded-xl bg-neutral-950 border border-neutral-800 hover:border-violet-500/40 flex items-center gap-2.5"
                      >
                        {sl.visualReferenceUrl && (
                          <img src={sl.visualReferenceUrl} alt={sl.name} className="w-8 h-8 rounded-lg object-cover shrink-0" />
                        )}
                        <div className="min-w-0">
                          <p className="text-white font-semibold truncate">{sl.name}</p>
                          <p className="text-[10px] text-neutral-400 truncate">{formatLocationLabel(sl)}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Episodes Default Locations */}
            <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-3 shadow-xl text-xs">
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                Episodes ({currentProject.episodes?.length || 0})
              </h3>
              <div className="space-y-2">
                {(currentProject.episodes || []).map((ep) => (
                  <div key={ep.id} className="p-3 rounded-xl bg-neutral-950 border border-neutral-800 space-y-2">
                    <div className="font-bold text-white">
                      Ep {ep.episodeNumber}: {ep.title}
                    </div>
                    <StudioSelect
                      value={ep.defaultLocationId || currentProject.primaryLocationId || ''}
                      onChange={(val) => handleAssignEpisodeLocation(ep.id, val)}
                      ariaLabel={`Default location for Episode ${ep.episodeNumber}`}
                      dropdownTitle={`Ep ${ep.episodeNumber} Default Location`}
                      buttonClassName="bg-neutral-900 rounded-lg px-2.5 py-1.5 text-[11px]"
                      options={locations.map((loc) => ({
                        value: loc.id,
                        label: `Default: ${loc.name}`,
                        description: formatLocationLabel(loc),
                      }))}
                    />
                  </div>
                ))}
              </div>
              <div className="flex gap-2 pt-1">
                <input
                  type="text"
                  value={newEpTitle}
                  onChange={(e) => setNewEpTitle(e.target.value)}
                  placeholder="New episode title..."
                  className="flex-1 bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2 text-white text-xs"
                />
                <button
                  onClick={handleAddEpisode}
                  className="px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold"
                >
                  <Plus size={14} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SCREENPLAY */}
      {activeSubTab === 'screenplay' && (
        <div className="space-y-6">
          {currentProject.screenplay?.length === 0 ? (
            <div className="text-center py-16 bg-neutral-900 border border-neutral-800 rounded-3xl space-y-4">
              <Film size={48} className="mx-auto text-neutral-600" />
              <p className="text-neutral-400 text-sm">No screenplay scenes generated yet.</p>
              <button
                onClick={handleAiRefine}
                className="px-6 py-2.5 rounded-xl bg-violet-600 text-white font-semibold text-xs"
              >
                Generate Location-Grounded Screenplay
              </button>
            </div>
          ) : (
            <div className="max-w-4xl mx-auto space-y-8 bg-neutral-900 border border-neutral-800 rounded-3xl p-6 sm:p-10 shadow-2xl">
              <div className="text-center pb-6 border-b border-neutral-800 font-mono">
                <h2 className="text-xl font-bold text-white tracking-widest uppercase">{currentProject.title}</h2>
                <p className="text-xs text-neutral-400 mt-1">LOCATION-GROUNDED MASTER SCRIPT</p>
              </div>

              {currentProject.screenplay.map((scene, idx) => {
                const ep = currentProject.episodes?.find((e) => e.episodeNumber === scene.episodeNumber);
                const sceneLoc = resolveLocationForScene(
                  locations,
                  scene.locationId,
                  ep?.defaultLocationId,
                  currentProject.primaryLocationId
                );
                return (
                  <div key={idx} className="space-y-4 pt-5 border-t border-neutral-800/70 first:border-0">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-neutral-950 p-3 rounded-xl border border-neutral-800">
                      <div className="text-xs font-bold text-amber-400 font-mono tracking-wide">
                        {scene.episodeNumber ? `EP ${scene.episodeNumber} • ` : ''}SCENE {scene.sceneNumber}: {scene.heading}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <MapPin size={12} className="text-violet-400" />
                        <StudioSelect
                          value={sceneLoc?.id || ''}
                          onChange={(val) => handleAssignSceneLocation(idx, val)}
                          ariaLabel={`Location for Scene ${scene.sceneNumber}`}
                          dropdownTitle={`Scene ${scene.sceneNumber} Location`}
                          preferredWidth={260}
                          buttonClassName="bg-neutral-900 border-neutral-700 rounded-lg px-2.5 py-1.5 text-[11px] min-w-[160px]"
                          options={locations.map((l) => ({
                            value: l.id,
                            label: l.name,
                            description: formatLocationLabel(l),
                          }))}
                        />
                      </div>
                    </div>

                    <p className="text-xs text-neutral-300 leading-relaxed pl-4 border-l-2 border-neutral-700">
                      {scene.action}
                    </p>
                    {scene.continuityNotes && (
                      <p className="text-[11px] text-violet-300 pl-4">
                        Continuity: {scene.continuityNotes}
                      </p>
                    )}
                    <div className="space-y-2 pl-6 sm:pl-14">
                      {scene.dialogue?.map((d, dIdx) => (
                        <div key={dIdx} className="space-y-0.5 my-2.5">
                          <div className="text-xs font-bold text-violet-400 uppercase tracking-widest font-mono">
                            {d.character}
                          </div>
                          <div className="text-xs text-neutral-200 pl-4">{d.line}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* BREAKDOWN */}
      {activeSubTab === 'breakdown' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {currentProject.sceneBreakdown?.map((item, idx) => {
            const loc = resolveLocationForScene(
              locations,
              item.locationId,
              undefined,
              currentProject.primaryLocationId
            );
            return (
              <div key={idx} className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-4 shadow-xl">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="px-2.5 py-0.5 rounded bg-violet-500/20 text-violet-400 text-xs font-bold">
                    Scene {item.scene}
                  </span>
                  {loc && (
                    <span className="text-[11px] text-amber-400 flex items-center gap-1">
                      <MapPin size={11} /> {loc.city || loc.name}
                    </span>
                  )}
                </div>
                <h3 className="text-base font-bold text-white">{item.title}</h3>
                <div className="space-y-2 text-xs text-neutral-300">
                  <p><strong className="text-amber-400">Visual Direction:</strong> {item.visualDirection}</p>
                  <p><strong className="text-amber-400">Audio Notes:</strong> {item.audioNotes}</p>
                  <p><strong className="text-violet-400">Emotion:</strong> {item.emotionalProgression}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
