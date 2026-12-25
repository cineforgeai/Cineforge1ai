import React from 'react';
import { Project, ActiveTab } from '../types';
import { 
  Sparkles, 
  Film, 
  Users, 
  Clapperboard, 
  ArrowRight, 
  Play, 
  Plus, 
  Clock, 
  Globe, 
  Heart, 
  Zap, 
  ShieldCheck,
  GitBranch,
  Cloud
} from 'lucide-react';
import type { GitHubStatusPayload } from '../utils/githubClient';

interface DashboardViewProps {
  currentProject: Project;
  projects: Project[];
  setActiveTab: (tab: ActiveTab) => void;
  onSelectProject: (proj: Project) => void;
  onQuickStart: (templateTitle: string, genre: any, premise: string) => void;
  onOpenGitHubWizard: () => void;
  githubStatus?: GitHubStatusPayload | null;
  driveConnected?: boolean;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  currentProject,
  projects,
  setActiveTab,
  onSelectProject,
  onQuickStart,
  onOpenGitHubWizard,
  githubStatus,
  driveConnected = false,
}) => {
  const quickTemplates = [
    {
      title: 'Nigerian Drama / Nollywood',
      genre: 'Drama',
      premise: 'A high-stakes family inheritance battle in upscale Victoria Island reveals decades of buried secrets.',
      icon: <Film className="text-amber-400" size={20} />,
      gradient: 'from-amber-500/20 via-neutral-900 to-neutral-950',
      border: 'border-amber-500/30 hover:border-amber-500/60'
    },
    {
      title: 'Romantic Short Film',
      genre: 'Romance',
      premise: 'Two star-crossed artists reconnect in a rain-swept Lagos art gallery after seven years apart.',
      icon: <Heart className="text-rose-400" size={20} />,
      gradient: 'from-rose-500/20 via-neutral-900 to-neutral-950',
      border: 'border-rose-500/30 hover:border-rose-500/60'
    },
    {
      title: 'Global Political Thriller',
      genre: 'Thriller',
      premise: 'An intelligence analyst uncovers a cyber-conspiracy targeting African undersea communications cables.',
      icon: <Zap className="text-cyan-400" size={20} />,
      gradient: 'from-cyan-500/20 via-neutral-900 to-neutral-950',
      border: 'border-cyan-500/30 hover:border-cyan-500/60'
    },
    {
      title: 'African Folklore Myth',
      genre: 'African Folklore',
      premise: 'An ancient water deity awakens to protect a sacred village river from industrial dredging.',
      icon: <Globe className="text-emerald-400" size={20} />,
      gradient: 'from-emerald-500/20 via-neutral-900 to-neutral-950',
      border: 'border-emerald-500/30 hover:border-emerald-500/60'
    },
    {
      title: 'Sci-Fi Epic',
      genre: 'Science Fiction',
      premise: 'In 2145 Lagos, a quantum engineer builds the continent’s first teleportation gateway.',
      icon: <Sparkles className="text-violet-400" size={20} />,
      gradient: 'from-violet-500/20 via-neutral-900 to-neutral-950',
      border: 'border-violet-500/30 hover:border-violet-500/60'
    },
    {
      title: 'YouTube Cinematic Short',
      genre: 'Drama',
      premise: 'A fast-paced 5-minute viral drama about Lagos street hustlers with high production aesthetics.',
      icon: <Clapperboard className="text-orange-400" size={20} />,
      gradient: 'from-orange-500/20 via-neutral-900 to-neutral-950',
      border: 'border-orange-500/30 hover:border-orange-500/60'
    }
  ];

  const ghReady = githubStatus?.lastBackupStatus === 'succeeded';
  const ghConnected = Boolean(githubStatus?.connected);

  return (
    <div className="space-y-8 animate-in fade-in duration-300">
      {/* Welcome Banner */}
      <div className="relative rounded-3xl overflow-hidden bg-gradient-to-r from-neutral-900 via-neutral-900/90 to-neutral-950 border border-neutral-800 p-8 shadow-2xl">
        <div className="absolute top-0 right-0 -mt-12 -mr-12 w-96 h-96 bg-violet-600/10 rounded-full blur-3xl pointer-events-none" />
        <div className="absolute bottom-0 right-1/4 -mb-12 w-64 h-64 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />
        
        <div className="relative z-10 max-w-2xl space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-violet-500/10 border border-violet-500/30 text-violet-400 text-xs font-medium">
            <ShieldCheck size={14} /> Private Cinematic Production Studio
          </div>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
            Bring Your Vision to Life with <span className="bg-gradient-to-r from-amber-400 via-violet-400 to-indigo-400 bg-clip-text text-transparent">Cineforge AI</span>
          </h1>
          <p className="text-neutral-400 text-sm sm:text-base leading-relaxed">
            Generate Hollywood-grade scripts, consistent AI characters, cinematic storyboards, video scenes, and professional movie posters in one unified workspace.
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-2">
            <button
              onClick={() => setActiveTab('new_film')}
              className="px-6 py-3 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 text-white font-semibold text-sm shadow-lg shadow-amber-500/20 hover:opacity-95 transition-all flex items-center gap-2"
            >
              <Plus size={18} /> Create New Film
            </button>
            <button
              onClick={() => setActiveTab('story_studio')}
              className="px-6 py-3 rounded-xl bg-neutral-800 border border-neutral-700 text-white font-medium text-sm hover:bg-neutral-700 transition-all flex items-center gap-2"
            >
              <Sparkles size={18} className="text-amber-400" /> Open AI Story Studio
            </button>
          </div>
        </div>
      </div>

      {/* Prominent Central Protection & GitHub Setup Entry Point */}
      <div className="rounded-2xl bg-neutral-900 border border-neutral-800 p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <div className="text-xs text-neutral-400 flex flex-wrap items-center gap-2">
            <span className={ghReady ? 'text-emerald-300 font-medium' : ghConnected ? 'text-sky-300 font-medium' : 'text-amber-300 font-medium'}>
              <GitBranch size={12} className="inline mr-1" />
              GitHub: {ghReady ? `Backed up (${githubStatus?.latestCommit?.shortSha})` : ghConnected ? `Connected (@${githubStatus?.account?.login})` : 'Not Connected'}
            </span>
            <span aria-hidden="true">·</span>
            <span className={driveConnected ? 'text-emerald-300 font-medium' : 'text-neutral-300'}>
              <Cloud size={12} className="inline mr-1" />
              Google Drive: {driveConnected ? 'Connected' : 'Local / Connect in Storage'}
            </span>
            <span aria-hidden="true">·</span>
            <span className="text-emerald-300">$0.00 Max Charge</span>
          </div>
          <h2 className="text-lg font-bold text-white tracking-tight">
            Protect Your CINEFORGE Project
          </h2>
          <p className="text-xs sm:text-sm text-neutral-300 leading-relaxed">
            Run the one-stop guided setup to connect GitHub, create your private <code className="font-mono text-violet-300">cineforge-ai</code> source repository, scan for secrets, and complete your initial backup without leaving the dashboard.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onOpenGitHubWizard}
            className="px-5 py-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm transition-colors inline-flex items-center gap-2 whitespace-nowrap"
          >
            <ShieldCheck size={16} /> Protect Your CINEFORGE Project
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className="px-4 py-3 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-neutral-200 font-medium text-xs transition-colors whitespace-nowrap"
          >
            Storage &amp; Backups
          </button>
        </div>
      </div>

      {/* Continue Working Section */}
      {currentProject && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-white tracking-wide flex items-center gap-2">
              <Clock size={18} className="text-amber-400" /> Continue Production
            </h2>
            <button
              onClick={() => setActiveTab('story_studio')}
              className="text-xs text-violet-400 hover:text-violet-300 font-medium flex items-center gap-1"
            >
              Open Workspace <ArrowRight size={14} />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-2 rounded-2xl bg-neutral-900 border border-neutral-800 p-6 flex flex-col justify-between relative overflow-hidden group">
              <div className="absolute inset-0 z-0 opacity-20 bg-cover bg-center transition-transform duration-700 group-hover:scale-105" style={{ backgroundImage: `url(${currentProject.coverImage})` }} />
              <div className="absolute inset-0 bg-gradient-to-t from-neutral-950 via-neutral-900/80 to-transparent z-0" />
              
              <div className="relative z-10 space-y-3">
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/30 text-amber-400 text-xs font-semibold">
                    {currentProject.genre}
                  </span>
                  <span className="text-xs text-neutral-300 flex items-center gap-1">
                    <Clock size={12} /> {currentProject.duration}
                  </span>
                </div>
                <h3 className="text-2xl font-bold text-white">{currentProject.title}</h3>
                <p className="text-sm text-neutral-300 line-clamp-2 max-w-xl">{currentProject.premise}</p>
              </div>

              <div className="relative z-10 pt-6 flex items-center gap-3">
                <button
                  onClick={() => setActiveTab('story_studio')}
                  className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs transition-colors flex items-center gap-2 shadow-lg shadow-violet-600/30"
                >
                  <Play size={14} /> Resume AI Studio
                </button>
                <button
                  onClick={() => setActiveTab('character_studio')}
                  className="px-4 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-white font-medium text-xs transition-colors flex items-center gap-2"
                >
                  <Users size={14} /> Characters ({currentProject.characters?.length || 0})
                </button>
              </div>
            </div>

            {/* Quick Stats / Recent Asset */}
            <div className="rounded-2xl bg-neutral-900 border border-neutral-800 p-6 flex flex-col justify-between">
              <div>
                <h3 className="text-sm font-semibold text-white mb-2">Production Status</h3>
                <div className="space-y-3 text-xs text-neutral-300">
                  <div className="flex justify-between items-center py-1 border-b border-neutral-800">
                    <span>Script Scenes</span>
                    <span className="font-semibold text-white">{currentProject.screenplay?.length || 0} Scenes</span>
                  </div>
                  <div className="flex justify-between items-center py-1 border-b border-neutral-800">
                    <span>Saved Characters</span>
                    <span className="font-semibold text-white">{currentProject.characters?.length || 0} Actors</span>
                  </div>
                  <div className="flex justify-between items-center py-1 border-b border-neutral-800">
                    <span>Storyboard Shots</span>
                    <span className="font-semibold text-white">{currentProject.storyboards?.length || 0} Shots</span>
                  </div>
                  <div className="flex justify-between items-center py-1">
                    <span>Rendered Videos</span>
                    <span className="font-semibold text-white">{currentProject.videos?.length || 0} Clips</span>
                  </div>
                </div>
              </div>

              <button
                onClick={() => setActiveTab('film_editor')}
                className="w-full mt-4 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-white text-xs font-semibold transition-colors text-center"
              >
                Open Film Editor
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Start Templates */}
      <div className="space-y-4">
        <h2 className="text-lg font-bold text-white tracking-wide flex items-center gap-2">
          <Sparkles size={18} className="text-amber-400" /> Quick Start Templates
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {quickTemplates.map((template, idx) => (
            <div
              key={idx}
              onClick={() => onQuickStart(template.title, template.genre, template.premise)}
              className={`rounded-2xl bg-gradient-to-b ${template.gradient} border ${template.border} p-5 cursor-pointer transition-all duration-300 hover:shadow-xl hover:-translate-y-1 group flex flex-col justify-between`}
            >
              <div className="space-y-3">
                <div className="w-10 h-10 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center shadow-md">
                  {template.icon}
                </div>
                <h3 className="font-bold text-white group-hover:text-amber-300 transition-colors">{template.title}</h3>
                <p className="text-xs text-neutral-300 leading-relaxed line-clamp-3">{template.premise}</p>
              </div>

              <div className="pt-4 flex items-center justify-between text-xs text-neutral-300 font-medium">
                <span className="px-2 py-0.5 rounded bg-neutral-900 border border-neutral-800">{template.genre}</span>
                <span className="text-amber-400 flex items-center gap-1 group-hover:translate-x-1 transition-transform">
                  Launch Studio <ArrowRight size={14} />
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Recent Projects List */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-white tracking-wide flex items-center gap-2">
            <Film size={18} className="text-violet-400" /> Recent Projects ({projects.length})
          </h2>
          <button
            onClick={() => setActiveTab('projects')}
            className="text-xs text-neutral-300 hover:text-white font-medium"
          >
            View All
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {projects.map((proj) => (
            <div
              key={proj.id}
              onClick={() => {
                onSelectProject(proj);
                setActiveTab('story_studio');
              }}
              className="rounded-2xl bg-neutral-900 border border-neutral-800 overflow-hidden group cursor-pointer hover:border-neutral-700 transition-all shadow-lg"
            >
              <div className="h-40 overflow-hidden relative">
                <img
                  src={proj.coverImage}
                  alt={proj.title}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-neutral-900 via-transparent to-transparent" />
                <span className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-neutral-950/80 backdrop-blur-md text-white text-[10px] font-semibold border border-neutral-800">
                  {proj.genre}
                </span>
              </div>
              <div className="p-5 space-y-2">
                <h3 className="font-bold text-white group-hover:text-amber-400 transition-colors text-base truncate">{proj.title}</h3>
                <p className="text-xs text-neutral-400 line-clamp-2">{proj.premise}</p>
                <div className="pt-2 flex items-center justify-between text-[11px] text-neutral-300">
                  <span>{proj.duration}</span>
                  <span className="text-violet-400 font-medium">Open Project →</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
