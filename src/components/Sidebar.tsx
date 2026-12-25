import React from 'react';
import { ActiveTab } from '../types';
import { 
  LayoutDashboard, 
  Film, 
  BookOpen, 
  Users, 
  Clapperboard, 
  Video, 
  Image as ImageIcon, 
  Mic, 
  Scissors, 
  FolderKanban, 
  Bookmark, 
  Grid, 
  CalendarDays, 
  Settings as SettingsIcon,
  Sparkles,
  Globe,
  Link2
} from 'lucide-react';

interface SidebarProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  collapsed: boolean;
}

export const Sidebar: React.FC<SidebarProps> = ({ activeTab, setActiveTab, collapsed }) => {
  const navItems: { id: ActiveTab; label: string; icon: React.ReactNode; category: string }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard size={18} />, category: 'Overview' },
    { id: 'new_film', label: 'Create New Film', icon: <Sparkles size={18} className="text-amber-400" />, category: 'Overview' },
    
    { id: 'story_studio', label: 'AI Story Studio', icon: <BookOpen size={18} />, category: 'Studios' },
    { id: 'character_studio', label: 'Character Studio', icon: <Users size={18} />, category: 'Studios' },
    { id: 'storyboard_studio', label: 'Scene & Storyboard', icon: <Clapperboard size={18} />, category: 'Studios' },
    { id: 'video_studio', label: 'AI Video Studio', icon: <Video size={18} />, category: 'Studios' },
    { id: 'poster_studio', label: 'Poster & Cover', icon: <ImageIcon size={18} />, category: 'Studios' },
    { id: 'voice_studio', label: 'Voice & Audio', icon: <Mic size={18} />, category: 'Studios' },
    { id: 'film_editor', label: 'Film Editor', icon: <Scissors size={18} />, category: 'Studios' },
    { id: 'location_intelligence', label: 'Location Intelligence', icon: <Globe size={18} />, category: 'Studios' },

    { id: 'projects', label: 'My Projects', icon: <FolderKanban size={18} />, category: 'Library' },
    { id: 'character_library', label: 'Character Library', icon: <Bookmark size={18} />, category: 'Library' },
    { id: 'asset_library', label: 'Asset Library', icon: <Grid size={18} />, category: 'Library' },
    
    { id: 'content_planner', label: 'Content Planner', icon: <CalendarDays size={18} />, category: 'Management' },
    { id: 'integrations', label: 'Integrations & MCP', icon: <Link2 size={18} />, category: 'Management' },
    { id: 'settings', label: 'Settings', icon: <SettingsIcon size={18} />, category: 'Management' },
  ];

  return (
    <aside
      style={{ zIndex: 'var(--cf-z-sidebar)' as any }}
      className={`bg-neutral-950 border-r border-neutral-800/80 flex flex-col transition-all duration-300 ${collapsed ? 'w-20' : 'w-64'} shrink-0 relative`}
    >
      {/* Brand Header */}
      <div className="h-16 flex items-center px-4 border-b border-neutral-800/80 gap-3 bg-neutral-900/40">
        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 via-violet-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-amber-500/10 shrink-0">
          <Film className="text-white" size={22} />
        </div>
        {!collapsed && (
          <div className="overflow-hidden">
            <h1 className="font-bold text-white tracking-wider text-sm flex items-center gap-1.5">
              CINEFORGE <span className="text-amber-400 text-xs px-1.5 py-0.5 rounded bg-amber-500/10 font-mono">AI</span>
            </h1>
            <p className="text-xs text-neutral-400 truncate">Cinematic Studio v2.4</p>
          </div>
        )}
      </div>

      {/* Navigation List */}
      <div className="flex-1 overflow-y-auto py-4 px-3 space-y-6 custom-scrollbar">
        {['Overview', 'Studios', 'Library', 'Management'].map((category) => {
          const categoryItems = navItems.filter(item => item.category === category);
          if (categoryItems.length === 0) return null;

          return (
            <div key={category} className="space-y-1">
              {!collapsed && (
                <div className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-wider text-neutral-300">
                  {category}
                </div>
              )}
              {categoryItems.map((item) => {
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setActiveTab(item.id)}
                    title={collapsed ? item.label : undefined}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all group ${
                      isActive 
                        ? 'bg-gradient-to-r from-violet-600/30 to-amber-500/20 text-white border border-violet-500/30 shadow-lg shadow-violet-900/20' 
                        : 'text-neutral-400 hover:text-white hover:bg-neutral-900/80'
                    }`}
                  >
                    <span className={`${isActive ? 'text-amber-400' : 'text-neutral-400 group-hover:text-neutral-200'} transition-colors`}>
                      {item.icon}
                    </span>
                    {!collapsed && <span className="truncate">{item.label}</span>}
                    {isActive && !collapsed && (
                      <div className="ml-auto w-1.5 h-1.5 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]" />
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>

      {/* Footer Creator Badge */}
      {!collapsed && (
        <div className="p-4 border-t border-neutral-800/80 bg-neutral-900/30">
          <div className="flex items-center gap-3 p-2 rounded-xl bg-neutral-900/80 border border-neutral-800">
            <div className="w-8 h-8 rounded-full bg-gradient-to-r from-violet-500 to-indigo-600 flex items-center justify-center text-white font-bold text-xs">
              IC
            </div>
            <div className="overflow-hidden flex-1">
              <p className="text-xs font-medium text-white truncate">Independent Creator</p>
              <p className="text-[10px] text-emerald-400 flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> Studio Ready
              </p>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
};
