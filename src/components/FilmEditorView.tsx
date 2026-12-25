import React, { useState } from 'react';
import { LocationProfile, Project } from '../types';
import {
  Scissors,
  Download,
  CheckCircle2,
  ShieldCheck,
  FileJson,
  FileText,
  Terminal,
  Wrench,
  Archive,
  AlertTriangle,
} from 'lucide-react';
import { StudioSelect } from './ui/StudioDropdown';
import { downloadProjectZip } from '../utils/backupHelpers';

interface FilmEditorViewProps {
  currentProject: Project;
  locations?: LocationProfile[];
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'cineforge-project';
}

export const FilmEditorView: React.FC<FilmEditorViewProps> = ({ currentProject, locations = [] }) => {
  const [colorGrade, setColorGrade] = useState('Warm Savannah Golden Hour');
  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState('');
  const [exportError, setExportError] = useState('');

  const slug = slugify(currentProject.title);

  const handleExportZip = async () => {
    setExporting(true);
    setExportNotice('');
    setExportError('');
    try {
      const { filename, embeddedAssetsCount } = await downloadProjectZip(currentProject, locations);
      setExportNotice(
        `Downloaded complete ZIP backup (${filename}) with ${embeddedAssetsCount} archived image asset(s) and canonical character locks.`
      );
    } catch (err: any) {
      setExportError(err?.message || 'Could not export ZIP archive.');
    } finally {
      setExporting(false);
    }
  };

  const handleExportJsonBundle = async () => {
    setExporting(true);
    setExportNotice('');
    setExportError('');
    try {
      const res = await fetch(`/api/export/project/${encodeURIComponent(currentProject.id)}`);
      if (res.ok) {
        const bundle = await res.json();
        downloadFile(
          `${slug}-zero-budget-bundle.json`,
          JSON.stringify({ ...bundle, preferredColorGrade: colorGrade }, null, 2),
          'application/json'
        );
        setExportNotice(
          `Downloaded server-verified Zero-Budget bundle (${slug}-zero-budget-bundle.json) with full assetManifest. No server-side MP4 was rendered.`
        );
        return;
      }
    } catch {
      // Fall back to local state bundle when project is browser-only.
    } finally {
      setExporting(false);
    }

    const localBundle = {
      exportedAt: new Date().toISOString(),
      zeroBudgetMode: true,
      maxPermittedChargeUsd: 0,
      mediaRendered: false,
      preferredColorGrade: colorGrade,
      note: 'Production blueprint & prompts only — no paid cloud MP4/ProRes was rendered.',
      recommendedFreeTools: ['FFmpeg', 'Kdenlive', 'Audacity'],
      project: currentProject,
      locations,
    };
    downloadFile(
      `${slug}-zero-budget-bundle.json`,
      JSON.stringify(localBundle, null, 2),
      'application/json'
    );
    setExportNotice(
      `Downloaded local Zero-Budget JSON bundle for "${currentProject.title}". Ready for free local editing in Kdenlive/FFmpeg/Audacity.`
    );
  };

  const handleExportFfmpegScript = () => {
    const clips = [...(currentProject.videos || [])].reverse();
    const lines = [
      '#!/usr/bin/env bash',
      `# CINEFORGE AI — Free Local Assembly Script ($0.00)`,
      `# Project: ${currentProject.title}`,
      `# Color Grade Note: ${colorGrade}`,
      '# Status: Script only — requires your local clip files in this folder.',
      'set -euo pipefail',
      '',
      'cat > clips.txt <<EOF',
      ...(clips.length
        ? clips.map((c, i) => {
            const fname = c.localFileName || `${String(i + 1).padStart(2, '0')}_${slugify(c.title)}.mp4`;
            return `file '${fname.replace(/'/g, "'\\''")}'`;
          })
        : ["file 'shot_01.mp4'", "file 'shot_02.mp4'"]),
      'EOF',
      '',
      'ffmpeg -f concat -safe 0 -i clips.txt -c copy episode_master.mp4',
      'echo "Local episode master written to episode_master.mp4"',
    ];
    downloadFile(`${slug}-assemble.sh`, lines.join('\n'), 'text/x-shellscript;charset=utf-8');
    setExportNotice(`Downloaded FFmpeg assembly script (${slug}-assemble.sh).`);
  };

  const handleExportMarkdownPrompts = () => {
    const md: string[] = [
      `# ${currentProject.title} — Zero-Budget Production Prompts`,
      '',
      `- **Genre:** ${currentProject.genre}`,
      `- **Setting:** ${currentProject.location}`,
      `- **Color Grade Direction:** ${colorGrade}`,
      `- **Media Status:** Blueprints & Prompts Only (No Cloud MP4 Rendered)`,
      '',
      '## Premise',
      currentProject.premise,
      '',
      '## Cast & Canonical Prompts',
      ...(currentProject.characters || []).flatMap((c) => [
        `### ${c.name} (${c.role}, Age ${c.age})`,
        `- **Continuity Locked:** ${c.continuityLocked ? 'Yes' : 'No'}`,
        `- **Facial Features:** ${c.facialFeatures}`,
        `- **Wardrobe:** ${c.wardrobe}`,
        `- **Voice:** ${c.voiceDescription}`,
        ...(c.castingCandidates || []).map(
          (cand) => `  - **${cand.label}** (${cand.imageSource || 'awaiting_upload'}): \`${cand.portraitPrompt}\``
        ),
        '',
      ]),
      '## Video Shot Packages',
      ...(currentProject.videos || []).flatMap((v, idx) => [
        `### ${idx + 1}. ${v.title} (${v.duration}s, ${v.aspectRatio})`,
        '```text',
        v.groundedPrompt || v.prompt,
        '```',
        '',
      ]),
      '## Dialogue Cues',
      ...(currentProject.voices || []).map(
        (v, idx) => `${idx + 1}. **${v.characterName}** (${v.voicePreset}): "${v.text}"`
      ),
    ];
    downloadFile(`${slug}-production-prompts.md`, md.join('\n'), 'text/markdown;charset=utf-8');
    setExportNotice(`Downloaded Markdown prompt pack (${slug}-production-prompts.md).`);
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-neutral-900 border border-neutral-800 rounded-3xl p-6 shadow-xl">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-md bg-amber-500/25 text-amber-400 text-xs font-semibold">
              {currentProject.title}
            </span>
            <span className="text-xs text-neutral-400">• Film Editor & Free Local Export</span>
          </div>
          <h1 className="text-2xl font-extrabold text-white">Timeline Blueprint & Local Assembly Pack</h1>
          <p className="text-xs text-neutral-400">
            Review your shot/dialogue sequence and export free production bundles, FFmpeg concat scripts, and Markdown prompt sheets.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportMarkdownPrompts}
            className="px-4 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-white font-semibold text-xs flex items-center gap-2"
          >
            <FileText size={15} /> Prompts (.md)
          </button>
          <button
            type="button"
            onClick={handleExportFfmpegScript}
            className="px-4 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-emerald-300 font-semibold text-xs flex items-center gap-2"
          >
            <Terminal size={15} /> FFmpeg (.sh)
          </button>
          <button
            type="button"
            onClick={handleExportJsonBundle}
            disabled={exporting}
            className="px-4 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-white font-semibold text-xs flex items-center gap-2 disabled:opacity-50"
          >
            <FileJson size={15} /> Bundle (.json)
          </button>
          <button
            type="button"
            onClick={handleExportZip}
            disabled={exporting}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 text-white font-semibold text-xs shadow-lg shadow-amber-500/20 hover:opacity-95 transition-all flex items-center gap-2 disabled:opacity-50"
          >
            {exporting ? <Download size={15} className="animate-bounce" /> : <Archive size={15} />}
            {exporting ? 'Exporting…' : 'Backup (.zip)'}
          </button>
        </div>
      </div>

      {exportError && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs flex items-center gap-2">
          <AlertTriangle size={14} className="shrink-0" />
          <span>{exportError}</span>
        </div>
      )}

      {/* Zero-Budget Honest Status */}
      <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-100 text-xs flex items-start gap-2.5">
        <ShieldCheck size={16} className="shrink-0 mt-0.5 text-emerald-400" />
        <div className="space-y-1">
          <div className="font-bold text-emerald-300">Honest Production Status — Blueprint Only (No Paid MP4 Rendered)</div>
          <p className="text-emerald-100/90 leading-relaxed">
            This studio never claims an episode is rendered when only scripts, storyboards, and prompts exist. Download your bundle above and finish editing at <strong>$0.00</strong> using free open-source tools below.
          </p>
        </div>
      </div>

      {exportNotice && (
        <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs flex items-center gap-2">
          <CheckCircle2 size={14} className="shrink-0" />
          <span>{exportNotice}</span>
        </div>
      )}

      {/* Preview Monitor */}
      <div className="bg-neutral-900 border border-neutral-800 rounded-3xl overflow-hidden shadow-2xl">
        <div className="h-80 bg-neutral-950 relative flex items-center justify-center overflow-hidden">
          {currentProject.coverImage && (
            <img
              src={currentProject.coverImage}
              alt={currentProject.title}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover opacity-55"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-neutral-950 via-transparent to-neutral-950/40" />
          <div className="relative z-10 text-center px-6 space-y-2 max-w-md">
            <span className="inline-block px-3 py-1 rounded-md bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[11px] font-bold uppercase tracking-wider">
              Cover / Blueprint Preview
            </span>
            <p className="text-xs text-neutral-200">
              {currentProject.videos?.length || 0} shot plan(s) • {currentProject.voices?.length || 0} dialogue cue(s) • {currentProject.storyboards?.length || 0} storyboard frame(s)
            </p>
          </div>
          <div className="absolute bottom-4 left-4 right-4 flex items-center justify-between text-xs text-white font-mono bg-neutral-950/85 px-4 py-2 rounded-xl border border-neutral-800">
            <span>BLUEPRINT</span>
            <span className="text-amber-400">{colorGrade}</span>
            <span>{currentProject.duration}</span>
          </div>
        </div>

        {/* Timeline Tracks */}
        <div className="p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-2">
              <Scissors size={14} className="text-amber-400" /> Multi-Track Sequence Plan
            </h3>
            <div className="flex items-center gap-2">
              <span className="text-xs text-neutral-400">Grade Note:</span>
              <StudioSelect
                value={colorGrade}
                onChange={(val) => setColorGrade(val)}
                ariaLabel="Color Grade Preset"
                dropdownTitle="Color Grade Note"
                preferredWidth={260}
                buttonClassName="px-3 py-1.5 text-xs min-w-[210px]"
                options={[
                  { value: 'Warm Savannah Golden Hour', label: 'Warm Savannah Golden Hour' },
                  { value: 'Teal & Amber Blockbuster', label: 'Teal & Amber Blockbuster' },
                  { value: 'Neon Noir High Contrast', label: 'Neon Noir High Contrast' },
                  { value: 'Bleach Bypass Historical', label: 'Bleach Bypass Historical' },
                ]}
              />
            </div>
          </div>

          <div className="space-y-3 font-mono text-xs">
            {/* Video Track */}
            <div className="space-y-1">
              <div className="text-[10px] text-neutral-400 uppercase tracking-wider">
                Video Track V1 ({currentProject.videos?.length || 0} Shot Plans / Local Imports)
              </div>
              <div className="flex gap-2 overflow-x-auto pb-2 custom-scrollbar">
                {currentProject.videos?.length === 0 ? (
                  <div className="w-full py-4 text-center text-neutral-500 bg-neutral-950 rounded-xl border border-neutral-800">
                    No video shot plans or imported clips yet.
                  </div>
                ) : (
                  currentProject.videos?.map((vid) => (
                    <div
                      key={vid.id}
                      className="w-48 h-20 rounded-xl bg-neutral-950 border border-neutral-800 p-2 shrink-0 relative overflow-hidden flex flex-col justify-between"
                    >
                      {vid.thumbnailUrl && (
                        <div
                          className="absolute inset-0 opacity-30 bg-cover bg-center"
                          style={{ backgroundImage: `url(${vid.thumbnailUrl})` }}
                        />
                      )}
                      <span className="relative z-10 text-[10px] font-bold text-white truncate">
                        {vid.title}
                      </span>
                      <span className="relative z-10 text-[9px] text-amber-400">
                        {vid.duration}s • {vid.isLocalImport ? 'LOCAL' : 'PROMPT'}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Audio Track */}
            <div className="space-y-1">
              <div className="text-[10px] text-neutral-400 uppercase tracking-wider">
                Dialogue Track A1 ({currentProject.voices?.length || 0} Script Cues)
              </div>
              <div className="flex gap-2 overflow-x-auto pb-2 custom-scrollbar">
                {currentProject.voices?.length === 0 ? (
                  <div className="w-full py-4 text-center text-neutral-500 bg-neutral-950 rounded-xl border border-neutral-800">
                    No dialogue cues saved yet.
                  </div>
                ) : (
                  currentProject.voices?.map((voice) => (
                    <div
                      key={voice.id}
                      className="w-48 h-16 rounded-xl bg-violet-950/40 border border-violet-800/50 p-2 shrink-0 flex flex-col justify-between"
                    >
                      <span className="text-[10px] font-bold text-white truncate">
                        {voice.characterName}
                      </span>
                      <span className="text-[9px] text-violet-300 truncate">"{voice.text}"</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Free Local Tools Workflow */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="bg-neutral-900 border border-neutral-800 rounded-2xl p-5 space-y-2">
          <div className="font-bold text-white flex items-center gap-2">
            <Terminal size={14} className="text-emerald-400" /> FFmpeg (Free CLI)
          </div>
          <p className="text-neutral-400 leading-relaxed">
            Run your downloaded <code className="text-amber-300">.sh</code> script locally to join MP4 clips losslessly with zero cloud fees.
          </p>
        </div>
        <div className="bg-neutral-900 border border-neutral-800 rounded-2xl p-5 space-y-2">
          <div className="font-bold text-white flex items-center gap-2">
            <Wrench size={14} className="text-amber-400" /> Kdenlive (Free Editor)
          </div>
          <p className="text-neutral-400 leading-relaxed">
            Import clips, .srt subtitles, and audio tracks into Kdenlive for transitions, color grading (<span className="text-white">{colorGrade}</span>), and final export.
          </p>
        </div>
        <div className="bg-neutral-900 border border-neutral-800 rounded-2xl p-5 space-y-2">
          <div className="font-bold text-white flex items-center gap-2">
            <Wrench size={14} className="text-violet-400" /> Audacity (Free Audio)
          </div>
          <p className="text-neutral-400 leading-relaxed">
            Import Audacity label tracks from Voice Studio to record, denoise, and mix dialogue and ambience locally at $0.
          </p>
        </div>
      </div>
    </div>
  );
};
