import React, { useEffect, useState } from 'react';
import { Project, VoiceClip } from '../types';
import {
  Mic,
  Play,
  Square,
  Volume2,
  Download,
  ShieldCheck,
  Trash2,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { StudioSelect } from './ui/StudioDropdown';

interface VoiceStudioViewProps {
  currentProject: Project;
  onUpdateProject: (updated: Project) => void;
  setIsGenerating: (val: boolean) => void;
  setGenerationStatusText: (text: string) => void;
}

function downloadText(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function formatSrtTime(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(
    2,
    '0'
  )},000`;
}

export const VoiceStudioView: React.FC<VoiceStudioViewProps> = ({
  currentProject,
  onUpdateProject,
}) => {
  const [characterName, setCharacterName] = useState(currentProject.characters?.[0]?.name || 'Narrator');
  const [text, setText] = useState('We cannot run anymore. This ends tonight.');
  const [voicePreset, setVoicePreset] = useState('Calm Hausa-English Baritone (Sokoto)');
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [speakingId, setSpeakingId] = useState<string | null>(null);

  const speechSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const handleSaveCue = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;

    const newVoice: VoiceClip = {
      id: `voice-${Date.now()}`,
      characterName,
      text: text.trim(),
      voicePreset,
      duration: Math.max(2, Math.ceil(text.trim().length / 15)),
      status: 'queued',
    };

    onUpdateProject({
      ...currentProject,
      voices: [...(currentProject.voices || []), newVoice],
      updatedAt: new Date().toISOString(),
    });
    setText('');
    setNotice('Dialogue cue saved locally ($0.00). Use Preview (Browser TTS) or export cues for Audacity.');
    setTimeout(() => setNotice(''), 5000);
  };

  const handleSpeak = (voice: VoiceClip) => {
    if (!speechSupported) {
      setErrorMsg('Your browser does not support Web Speech API preview. Export cues for Audacity instead.');
      return;
    }
    setErrorMsg('');
    if (speakingId === voice.id) {
      window.speechSynthesis.cancel();
      setSpeakingId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(voice.text);
    utterance.rate = 0.96;
    utterance.onend = () => setSpeakingId(null);
    utterance.onerror = () => setSpeakingId(null);
    setSpeakingId(voice.id);
    window.speechSynthesis.speak(utterance);
  };

  const handleDelete = (id: string) => {
    if (speakingId === id && speechSupported) {
      window.speechSynthesis.cancel();
      setSpeakingId(null);
    }
    onUpdateProject({
      ...currentProject,
      voices: (currentProject.voices || []).filter((v) => v.id !== id),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleExportSrt = () => {
    const voices = currentProject.voices || [];
    let cursor = 0;
    const blocks = voices.map((v, idx) => {
      const start = formatSrtTime(cursor);
      const end = formatSrtTime(cursor + v.duration);
      cursor += v.duration + 1;
      return `${idx + 1}\n${start} --> ${end}\n[${v.characterName}] ${v.text}\n`;
    });
    const slug = currentProject.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    downloadText(`${slug}-dialogue.srt`, blocks.join('\n') || '1\n00:00:00,000 --> 00:00:03,000\n[Dialogue cue]\n');
    setNotice('Dialogue cues exported as .srt subtitle file.');
    setTimeout(() => setNotice(''), 4000);
  };

  const handleExportAudacityLabels = () => {
    const voices = currentProject.voices || [];
    let cursor = 0;
    const lines = voices.map((v) => {
      const start = cursor.toFixed(2);
      const end = (cursor + v.duration).toFixed(2);
      cursor += v.duration + 1;
      return `${start}\t${end}\t${v.characterName} (${v.voicePreset}): ${v.text}`;
    });
    const slug = currentProject.title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    downloadText(
      `${slug}-audacity-labels.txt`,
      lines.join('\n') || '0.00\t3.00\tAdd voice recording cue here'
    );
    setNotice('Audacity label track (.txt) exported.');
    setTimeout(() => setNotice(''), 4000);
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-neutral-900 border border-neutral-800 rounded-3xl p-6 shadow-xl">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-md bg-amber-500/25 text-amber-400 text-xs font-semibold">
              {currentProject.title}
            </span>
            <span className="text-xs text-neutral-400">• Voice & Audio Studio</span>
          </div>
          <h1 className="text-2xl font-extrabold text-white">Dialogue Cues & Free Browser TTS Preview</h1>
          <p className="text-xs text-neutral-400">
            Save dialogue cues, audition lines free via your browser Web Speech API, and export cues for recording/mixing in Audacity.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 self-start md:self-auto">
          <button
            type="button"
            onClick={handleExportSrt}
            className="px-3.5 py-2 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Download size={14} /> Export .SRT
          </button>
          <button
            type="button"
            onClick={handleExportAudacityLabels}
            className="px-3.5 py-2 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Download size={14} /> Audacity Labels
          </button>
        </div>
      </div>

      {/* Zero-Budget Honest Notice */}
      <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-100 text-xs flex items-start gap-2.5">
        <ShieldCheck size={16} className="shrink-0 mt-0.5 text-emerald-400" />
        <div className="space-y-1">
          <div className="font-bold text-emerald-300">Zero-Budget Mode — Paid Cloud TTS & Lyria Blocked ($0.00 Limit)</div>
          <p className="text-emerald-100/90 leading-relaxed">
            No paid neural TTS or cloud music API is called. Preview playback uses your device's built-in <strong>Web Speech API (Local, Free, $0)</strong>. Export <strong>.srt</strong> or <strong>Audacity label tracks (.txt)</strong> for recording and mixing free local voiceovers.
          </p>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs flex items-center gap-2">
          <AlertTriangle size={14} /> {errorMsg}
        </div>
      )}

      {notice && (
        <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs flex items-center gap-2">
          <CheckCircle2 size={14} /> {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form onSubmit={handleSaveCue} className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-4 shadow-xl">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Mic size={16} className="text-amber-400" /> Add Dialogue Cue ($0)
          </h3>

          <div className="space-y-1">
            <label className="text-xs text-neutral-400">Character Name</label>
            <StudioSelect
              value={characterName}
              onChange={(val) => setCharacterName(val)}
              ariaLabel="Character Name"
              dropdownTitle="Select Character"
              buttonClassName="p-3 text-xs"
              options={[
                ...(currentProject.characters || []).map((c) => ({
                  value: c.name,
                  label: `${c.name}`,
                  description: c.role,
                })),
                { value: 'Narrator', label: 'Cinematic Narrator', description: 'Voice-over' },
              ]}
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs text-neutral-400">Voice Direction / Accent Note</label>
            <StudioSelect
              value={voicePreset}
              onChange={(val) => setVoicePreset(val)}
              ariaLabel="Voice Preset"
              dropdownTitle="Select Voice Direction"
              buttonClassName="p-3 text-xs"
              options={[
                { value: 'Calm Hausa-English Baritone (Sokoto)', label: 'Calm Hausa-English Baritone (Sokoto)' },
                { value: 'Warm Cinematic Alto (Lagos Accent)', label: 'Warm Cinematic Alto (Lagos Accent)' },
                { value: 'Deep Gritty Baritone', label: 'Deep Gritty Baritone' },
                { value: 'Crisp British RP Narrator', label: 'Crisp British RP Narrator' },
                { value: 'Emotional Soprano', label: 'Emotional Soprano' },
              ]}
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs text-neutral-400">Dialogue Script *</label>
            <textarea
              required
              rows={4}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Enter line of dialogue..."
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-white text-xs custom-scrollbar"
            />
          </div>

          <button
            type="submit"
            className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 text-white font-bold text-xs shadow-lg shadow-amber-500/20 hover:opacity-95 transition-all flex items-center justify-center gap-2"
          >
            <Mic size={16} /> Save Dialogue Cue (Script Only)
          </button>
        </form>

        <div className="lg:col-span-2 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-neutral-400 uppercase tracking-wider">
              Saved Dialogue Cues ({currentProject.voices?.length || 0})
            </h3>
            <span className="text-[10px] text-neutral-500">
              Preview uses local browser speechSynthesis (free)
            </span>
          </div>

          <div className="space-y-3">
            {currentProject.voices?.length === 0 ? (
              <div className="text-center py-16 bg-neutral-900 border border-neutral-800 rounded-3xl text-neutral-500 text-xs">
                No dialogue cues saved yet.
              </div>
            ) : (
              currentProject.voices?.map((voice) => {
                const isSpeaking = speakingId === voice.id;
                return (
                  <div
                    key={voice.id}
                    className="bg-neutral-900 border border-neutral-800 rounded-2xl p-4 flex items-center justify-between gap-3 shadow-xl"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-violet-600/20 border border-violet-500/30 flex items-center justify-center text-amber-400 shrink-0">
                        <Volume2 size={18} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-bold text-white text-xs">{voice.characterName}</h4>
                          <span className="px-2 py-0.5 rounded bg-neutral-800 text-[9px] text-neutral-300 uppercase">
                            Cue / Local Browser TTS
                          </span>
                        </div>
                        <p className="text-[10px] text-neutral-500 truncate">{voice.voicePreset}</p>
                        <p className="text-xs text-neutral-300 italic mt-1">"{voice.text}"</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] text-neutral-400">~{voice.duration}s</span>
                      <button
                        type="button"
                        onClick={() => handleSpeak(voice)}
                        title={isSpeaking ? 'Stop local preview' : 'Play local browser TTS preview (Free)'}
                        className={`px-3 py-2 rounded-xl text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                          isSpeaking ? 'bg-rose-600 hover:bg-rose-500' : 'bg-violet-600 hover:bg-violet-500'
                        }`}
                      >
                        {isSpeaking ? <Square size={12} /> : <Play size={12} />}
                        {isSpeaking ? 'Stop' : 'Preview'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(voice.id)}
                        className="p-2 rounded-xl bg-neutral-800 hover:text-rose-400 text-neutral-400"
                        aria-label="Delete dialogue cue"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
