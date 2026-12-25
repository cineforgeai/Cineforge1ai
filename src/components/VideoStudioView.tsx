import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Project, VideoClip, LocationProfile } from '../types';
import {
  buildGroundedVisualPrompt,
  resolveLocationForScene,
  formatLocationLabel,
} from '../utils/locationGrounding';
import {
  Video,
  Sparkles,
  MapPin,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  Copy,
  Eye,
  Lock,
  Upload,
  Download,
  ShieldCheck,
  Film,
} from 'lucide-react';
import { StudioSelect } from './ui/StudioDropdown';

interface VideoStudioViewProps {
  currentProject: Project;
  locations: LocationProfile[];
  onUpdateProject: (updated: Project) => void;
  onOpenLocation: (locationId?: string) => void;
  setIsGenerating: (val: boolean) => void;
  setGenerationStatusText: (text: string) => void;
}

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function safeFileName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'clip';
}

export const VideoStudioView: React.FC<VideoStudioViewProps> = ({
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

  const [locationId, setLocationId] = useState(inheritedLocation?.id || '');
  const [title, setTitle] = useState('');
  const [sceneAction, setSceneAction] = useState('');
  const [duration, setDuration] = useState(8);
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16' | '1:1'>('16:9');
  const [motion, setMotion] = useState('Slow steady forward dolly');
  const [cameraSpec, setCameraSpec] = useState('35mm anamorphic lens, 24fps, physically plausible shadows');
  const [lightingWeather, setLightingWeather] = useState('');
  const [continuityNotes, setContinuityNotes] = useState('');
  const [selectedCharIds, setSelectedCharIds] = useState<string[]>([]);
  const [showPreview, setShowPreview] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const localVideoInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLocationId(inheritedLocation?.id || '');
    setLightingWeather(activeSceneObj?.timeOfDay || inheritedLocation?.timeOfDayAndLighting || '');
    setContinuityNotes(activeSceneObj?.continuityNotes || inheritedLocation?.continuityNotes || '');
    if (activeSceneObj && !sceneAction) {
      setSceneAction(activeSceneObj.action);
    }
  }, [selectedScene, selectedEpisode, currentProject.id]);

  const activeLocation = locations.find((l) => l.id === locationId) || inheritedLocation;
  const selectedChars = currentProject.characters.filter((c) => selectedCharIds.includes(c.id));

  const groundedPreview = useMemo(
    () =>
      buildGroundedVisualPrompt({
        location: activeLocation,
        sceneDescription: sceneAction || activeSceneObj?.action || currentProject.premise,
        characters: selectedChars,
        lightingWeather,
        cameraInstructions: `${motion}; ${cameraSpec}`,
        continuityRequirements: continuityNotes,
        episodeNumber: selectedEpisode,
        sceneNumber: selectedScene,
      }),
    [
      activeLocation,
      sceneAction,
      activeSceneObj,
      currentProject.premise,
      selectedChars,
      lightingWeather,
      motion,
      cameraSpec,
      continuityNotes,
      selectedEpisode,
      selectedScene,
    ]
  );

  const showNotice = (msg: string) => {
    setNoticeMsg(msg);
    setTimeout(() => setNoticeMsg((prev) => (prev === msg ? '' : prev)), 5000);
  };

  const handleGenerateShotPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sceneAction.trim()) {
      setErrorMsg('Please describe the scene action before generating a grounded video shot plan.');
      return;
    }

    setErrorMsg('');
    setIsGenerating(true);
    setGenerationStatusText(
      activeLocation
        ? `Building grounded video shot package for ${activeLocation.name}...`
        : 'Building grounded video shot package...'
    );

    try {
      const res = await fetch('/api/ai/video-shot-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim() || `Scene ${selectedScene} Shot`,
          sceneDescription: sceneAction.trim(),
          duration,
          aspectRatio,
          motion,
          cameraSpec,
          lightingWeather,
          continuityRequirements: continuityNotes,
          episodeNumber: selectedEpisode,
          sceneNumber: selectedScene,
          locationProfile: activeLocation,
          characters: selectedChars,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to generate video shot package.');
      }
      const d = json.data;
      const newClip: VideoClip = {
        id: `vid-${Date.now()}`,
        title: title.trim() || `Ep ${selectedEpisode} Sc ${selectedScene} — ${activeLocation?.city || 'Shot'}`,
        prompt: sceneAction.trim(),
        groundedPrompt: d.groundedPrompt || groundedPreview.combinedPrompt,
        duration,
        aspectRatio,
        motion,
        cameraSpec,
        lightingWeather,
        continuityNotes,
        locationId: activeLocation?.id,
        locationName: activeLocation?.name,
        sceneNumber: selectedScene,
        episodeNumber: selectedEpisode,
        characterIds: selectedCharIds,
        status: 'shot_plan_ready',
        thumbnailUrl: activeLocation?.visualReferenceUrl || currentProject.coverImage || '',
        directorNotes: d.directorNotes || '',
        continuityChecklist: Array.isArray(d.continuityChecklist) ? d.continuityChecklist : [],
        negativeConstraints: Array.isArray(d.negativeConstraints)
          ? d.negativeConstraints
          : groundedPreview.negativeConstraints,
        safetyNotes: d.safetyNotes || '',
        createdAt: new Date().toISOString(),
      };

      onUpdateProject({
        ...currentProject,
        videos: [newClip, ...(currentProject.videos || [])],
        updatedAt: new Date().toISOString(),
      });
      setTitle('');
      showNotice('Free grounded shot prompt package created ($0.00). Export or pair with local clips.');
    } catch (err: any) {
      setErrorMsg(err.message || 'Could not generate video shot plan.');
    } finally {
      setIsGenerating(false);
      setGenerationStatusText('');
    }
  };

  const handleImportLocalVideo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('video/')) {
      setErrorMsg('Please select a valid video file (MP4, WebM, MOV).');
      return;
    }
    const blobUrl = URL.createObjectURL(file);
    const clip: VideoClip = {
      id: `vid-local-${Date.now()}`,
      title: file.name.replace(/\.[^.]+$/, ''),
      prompt: 'Locally imported video clip',
      groundedPrompt: `Local clip imported for manual timeline assembly: ${file.name} (${(
        file.size /
        (1024 * 1024)
      ).toFixed(2)} MB). Note: browser preview URL is session-local; keep the original file in your local FFmpeg/Kdenlive project folder.`,
      duration: 8,
      aspectRatio: '16:9',
      motion: 'Original imported footage',
      locationId: activeLocation?.id,
      locationName: activeLocation?.name,
      sceneNumber: selectedScene,
      episodeNumber: selectedEpisode,
      status: 'completed',
      videoUrl: blobUrl,
      thumbnailUrl: activeLocation?.visualReferenceUrl || currentProject.coverImage || '',
      isLocalImport: true,
      localFileName: file.name,
      createdAt: new Date().toISOString(),
    };
    onUpdateProject({
      ...currentProject,
      videos: [clip, ...(currentProject.videos || [])],
      updatedAt: new Date().toISOString(),
    });
    setErrorMsg('');
    showNotice(`Imported local clip "${file.name}" for session preview ($0.00).`);
  };

  const handleDownloadFfmpegScript = () => {
    const clips = [...(currentProject.videos || [])].reverse();
    const lines: string[] = [
      '#!/usr/bin/env bash',
      `# CINEFORGE AI — Free Local FFmpeg Assembly Script ($0.00)`,
      `# Project: ${currentProject.title}`,
      `# Exported: ${new Date().toISOString()}`,
      '# Place your rendered/captured MP4 clips in the same folder with matching names, then run:',
      '#   chmod +x assemble_episode.sh && ./assemble_episode.sh',
      '',
      'set -euo pipefail',
      '',
      'cat > clips.txt <<EOF',
    ];

    if (clips.length === 0) {
      lines.push("file 'shot_01.mp4'");
      lines.push("file 'shot_02.mp4'");
    } else {
      clips.forEach((c, idx) => {
        const name = c.localFileName || `${String(idx + 1).padStart(2, '0')}_${safeFileName(c.title)}.mp4`;
        lines.push(`file '${name.replace(/'/g, "'\\''")}'`);
      });
    }

    lines.push('EOF');
    lines.push('');
    lines.push('ffmpeg -f concat -safe 0 -i clips.txt -c copy episode_master.mp4');
    lines.push('echo "Done! Local master assembled -> episode_master.mp4"');
    lines.push('');
    lines.push('# Optional: if clips have different codecs/resolutions, re-encode with:');
    lines.push(
      '# ffmpeg -f concat -safe 0 -i clips.txt -c:v libx264 -crf 18 -preset medium -c:a aac -b:a 192k episode_master.mp4'
    );
    lines.push('# Free NLE alternative: import the same clips into Kdenlive (https://kdenlive.org).');

    const slug = safeFileName(currentProject.title);
    downloadTextFile(`${slug}-assemble-ffmpeg.sh`, lines.join('\n'), 'text/x-shellscript;charset=utf-8');
    showNotice('FFmpeg assembly script (.sh) downloaded.');
  };

  const handleCopyPrompt = (clip: VideoClip) => {
    navigator.clipboard?.writeText(clip.groundedPrompt || clip.prompt);
    setCopiedId(clip.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleDeleteClip = (id: string) => {
    const target = currentProject.videos.find((v) => v.id === id);
    if (target?.isLocalImport && target.videoUrl?.startsWith('blob:')) {
      URL.revokeObjectURL(target.videoUrl);
    }
    onUpdateProject({
      ...currentProject,
      videos: currentProject.videos.filter((v) => v.id !== id),
      updatedAt: new Date().toISOString(),
    });
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      <input
        ref={localVideoInputRef}
        type="file"
        accept="video/*"
        onChange={handleImportLocalVideo}
        className="hidden"
      />

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-neutral-900 border border-neutral-800 rounded-3xl p-6 shadow-xl">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-md bg-amber-500/20 text-amber-400 text-xs font-semibold">
              {currentProject.title}
            </span>
            <span className="text-xs text-neutral-400">• AI Video Studio</span>
          </div>
          <h1 className="text-2xl font-extrabold text-white">Location-Grounded Video Shot Packages</h1>
          <p className="text-xs text-neutral-400">
            Creates free grounded shot plans with Gemini text AI, lets you import local MP4/WebM clips, and exports FFmpeg concat scripts for free assembly.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
          <button
            type="button"
            onClick={() => localVideoInputRef.current?.click()}
            className="px-3.5 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <Upload size={14} /> Import Local Clip
          </button>
          <button
            type="button"
            onClick={handleDownloadFfmpegScript}
            className="px-3.5 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-emerald-300 text-xs font-semibold flex items-center gap-1.5"
          >
            <Download size={14} /> FFmpeg Script
          </button>
          <button
            type="button"
            onClick={() => setShowPreview((p) => !p)}
            className="px-3.5 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-white text-xs font-semibold flex items-center gap-1.5"
          >
            <Eye size={14} /> {showPreview ? 'Hide Grounding' : 'Inspect Prompt'}
          </button>
        </div>
      </div>

      {/* Zero-Budget Honest Notice */}
      <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-100 text-xs flex items-start gap-2.5">
        <ShieldCheck size={16} className="shrink-0 mt-0.5 text-emerald-400" />
        <div className="space-y-1">
          <div className="font-bold text-emerald-300">Zero-Budget Mode Active — Max Charge $0.00</div>
          <p className="text-emerald-100/90 leading-relaxed">
            Paid cloud video rendering (Veo / Omni Flash) is <strong>hard-blocked</strong> so no charges can occur. Shot prompts use free-tier Gemini text generation. Import local video clips you captured or rendered elsewhere, then assemble them for free with <strong>FFmpeg</strong> or <strong>Kdenlive</strong>.
          </p>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
          <AlertTriangle size={14} /> {errorMsg}
        </div>
      )}

      {noticeMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs flex items-center gap-2">
          <CheckCircle2 size={14} /> {noticeMsg}
        </div>
      )}

      {showPreview && (
        <div className="bg-neutral-950 border border-violet-500/30 rounded-2xl p-4 space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-violet-400">
            Live Grounding Input — {formatLocationLabel(activeLocation)}
          </div>
          <pre className="text-[11px] text-neutral-300 whitespace-pre-wrap font-mono leading-relaxed max-h-56 overflow-y-auto custom-scrollbar">
            {groundedPreview.combinedPrompt}
          </pre>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form onSubmit={handleGenerateShotPlan} className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-4 shadow-xl text-xs">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Sparkles size={15} className="text-amber-400" /> Build Grounded Shot ($0)
          </h3>

          <div className="space-y-1">
            <label className="text-neutral-400 flex items-center justify-between">
              <span className="flex items-center gap-1">
                <MapPin size={11} className="text-amber-400" /> Assigned Location Profile
              </span>
              {activeLocation && (
                <button
                  type="button"
                  onClick={() => onOpenLocation(activeLocation.id)}
                  className="text-[10px] text-violet-400 hover:underline"
                >
                  Edit
                </button>
              )}
            </label>
            <StudioSelect
              value={locationId}
              onChange={(val) => setLocationId(val)}
              ariaLabel="Assigned Location Profile"
              dropdownTitle="Assigned Location Profile"
              searchable={locations.length > 5}
              buttonClassName="p-2.5 text-xs"
              options={locations.map((loc) => ({
                value: loc.id,
                label: loc.name,
                description: formatLocationLabel(loc),
              }))}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-neutral-400">Episode</label>
              <input
                type="number"
                min={1}
                value={selectedEpisode}
                onChange={(e) => setSelectedEpisode(Number(e.target.value) || 1)}
                className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-neutral-400">Scene</label>
              <input
                type="number"
                min={1}
                value={selectedScene}
                onChange={(e) => setSelectedScene(Number(e.target.value) || 1)}
                className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-white"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-neutral-400">Shot Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Gate Arrival in Golden Haze"
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-white"
            />
          </div>

          <div className="space-y-1">
            <label className="text-neutral-400">Scene Action *</label>
            <textarea
              required
              rows={3}
              value={sceneAction}
              onChange={(e) => setSceneAction(e.target.value)}
              placeholder="Describe the exact physical action, subject movement, and mood..."
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-white custom-scrollbar"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-neutral-400">Duration (sec)</label>
              <StudioSelect
                value={String(duration)}
                onChange={(val) => setDuration(Number(val))}
                ariaLabel="Duration"
                dropdownTitle="Shot Duration"
                buttonClassName="p-2.5 text-xs"
                options={[
                  { value: '4', label: '4 Seconds' },
                  { value: '8', label: '8 Seconds' },
                  { value: '12', label: '12 Seconds' },
                ]}
              />
            </div>
            <div className="space-y-1">
              <label className="text-neutral-400">Aspect Ratio</label>
              <StudioSelect
                value={aspectRatio}
                onChange={(val) => setAspectRatio(val as '16:9' | '9:16' | '1:1')}
                ariaLabel="Aspect Ratio"
                dropdownTitle="Aspect Ratio"
                buttonClassName="p-2.5 text-xs"
                options={[
                  { value: '16:9', label: '16:9 Cinematic' },
                  { value: '9:16', label: '9:16 Vertical' },
                  { value: '1:1', label: '1:1 Square' },
                ]}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-neutral-400">Camera Motion</label>
            <input
              type="text"
              value={motion}
              onChange={(e) => setMotion(e.target.value)}
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-white"
            />
          </div>

          <div className="space-y-1">
            <label className="text-neutral-400">Camera / Lens Spec</label>
            <input
              type="text"
              value={cameraSpec}
              onChange={(e) => setCameraSpec(e.target.value)}
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-white"
            />
          </div>

          <div className="space-y-1">
            <label className="text-neutral-400">Lighting & Weather</label>
            <input
              type="text"
              value={lightingWeather}
              onChange={(e) => setLightingWeather(e.target.value)}
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-white"
            />
          </div>

          <div className="space-y-1">
            <label className="text-neutral-400">Continuity Lock</label>
            <input
              type="text"
              value={continuityNotes}
              onChange={(e) => setContinuityNotes(e.target.value)}
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-white"
            />
          </div>

          {currentProject.characters.length > 0 && (
            <div className="space-y-1.5">
              <label className="text-neutral-400">Characters in Shot</label>
              <div className="flex flex-wrap gap-1.5">
                {currentProject.characters.map((c) => {
                  const active = selectedCharIds.includes(c.id);
                  return (
                    <button
                      type="button"
                      key={c.id}
                      onClick={() =>
                        setSelectedCharIds((prev) =>
                          prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                        )
                      }
                      className={`px-2 py-1 rounded-lg border text-[10px] inline-flex items-center gap-1 ${
                        active
                          ? 'bg-violet-600/25 border-violet-500/50 text-white'
                          : 'bg-neutral-950 border-neutral-800 text-neutral-400'
                      }`}
                    >
                      <span>{c.name}</span>
                      {c.continuityLocked && <Lock size={9} className="text-emerald-400" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <button
            type="submit"
            className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 text-white font-bold text-xs shadow-lg shadow-amber-500/20 hover:opacity-95 transition-all flex items-center justify-center gap-2"
          >
            <Video size={15} /> Generate Shot Prompt Package
          </button>
        </form>

        <div className="lg:col-span-2 space-y-4">
          <h3 className="text-xs font-bold text-neutral-400 uppercase tracking-wider">
            Shot Prompt Packages & Local Imports ({currentProject.videos?.length || 0})
          </h3>
          <div className="space-y-4">
            {currentProject.videos?.length === 0 ? (
              <div className="text-center py-20 bg-neutral-900 border border-neutral-800 rounded-3xl text-neutral-500 text-xs">
                No shot packages or imported clips yet. Generate a free grounded shot prompt on the left or import a local MP4/WebM file.
              </div>
            ) : (
              currentProject.videos?.map((vid) => (
                <div
                  key={vid.id}
                  className="bg-neutral-900 border border-neutral-800 rounded-3xl overflow-hidden shadow-xl"
                >
                  <div className="grid grid-cols-1 md:grid-cols-12">
                    <div className="md:col-span-4 relative bg-neutral-950 min-h-[180px] flex items-center justify-center">
                      {vid.videoUrl ? (
                        <video
                          src={vid.videoUrl}
                          poster={vid.thumbnailUrl || undefined}
                          controls
                          className="w-full h-full object-cover"
                        />
                      ) : vid.thumbnailUrl ? (
                        <img
                          src={vid.thumbnailUrl}
                          alt={vid.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="text-center p-4 text-neutral-500 space-y-1">
                          <Film size={28} className="mx-auto text-neutral-600" />
                          <div className="text-[10px] font-semibold">Prompt Only — Not Rendered</div>
                        </div>
                      )}
                      <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-neutral-950/85 text-[10px] text-amber-400 font-bold border border-neutral-800">
                        {vid.aspectRatio} • {vid.duration}s
                      </span>
                      {vid.locationName && (
                        <span className="absolute bottom-2.5 left-2.5 px-2 py-0.5 rounded bg-neutral-950/85 text-[10px] text-white flex items-center gap-1 border border-neutral-800">
                          <MapPin size={10} className="text-violet-400" /> {vid.locationName}
                        </span>
                      )}
                    </div>
                    <div className="md:col-span-8 p-5 space-y-3 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="font-bold text-white text-sm">{vid.title}</h4>
                            <span
                              className={`px-2 py-0.5 rounded text-[9px] font-semibold uppercase ${
                                vid.isLocalImport
                                  ? 'bg-sky-500/15 text-sky-300'
                                  : 'bg-amber-500/15 text-amber-300'
                              }`}
                            >
                              {vid.isLocalImport ? 'Local Video Import' : 'Prompt Ready (Not Rendered)'}
                            </span>
                          </div>
                          <p className="text-[11px] text-neutral-400 mt-0.5">
                            {vid.episodeNumber ? `Ep ${vid.episodeNumber} • ` : ''}
                            {vid.sceneNumber ? `Scene ${vid.sceneNumber} • ` : ''}
                            {vid.localFileName ? `${vid.localFileName} • ` : ''}
                            {vid.motion}
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleCopyPrompt(vid)}
                            className="p-2 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200"
                            title="Copy grounded prompt"
                          >
                            {copiedId === vid.id ? (
                              <CheckCircle2 size={13} className="text-emerald-400" />
                            ) : (
                              <Copy size={13} />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteClip(vid.id)}
                            className="p-2 rounded-lg bg-neutral-800 hover:text-rose-400 text-neutral-400"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>

                      <div className="p-3 rounded-xl bg-neutral-950 border border-neutral-800 font-mono text-[10px] text-neutral-300 max-h-32 overflow-y-auto custom-scrollbar">
                        {vid.groundedPrompt || vid.prompt}
                      </div>

                      {vid.directorNotes && (
                        <p className="text-[11px] text-neutral-300">
                          <strong className="text-amber-400">DP Notes:</strong> {vid.directorNotes}
                        </p>
                      )}

                      {vid.continuityChecklist && vid.continuityChecklist.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {vid.continuityChecklist.map((item, i) => (
                            <span
                              key={i}
                              className="px-2 py-0.5 rounded bg-violet-500/10 border border-violet-500/20 text-[10px] text-violet-300"
                            >
                              ✓ {item}
                            </span>
                          ))}
                        </div>
                      )}

                      {vid.safetyNotes && (
                        <p className="text-[10px] text-emerald-300/90">{vid.safetyNotes}</p>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
