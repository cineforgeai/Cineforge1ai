import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Project } from '../types';
import {
  PanelLeftClose,
  PanelLeft,
  Sun,
  Moon,
  Sparkles,
  Film,
  ChevronDown,
  CheckCircle2,
  Search,
  X,
  Cloud,
  CloudOff,
} from 'lucide-react';

interface TopNavProps {
  collapsed: boolean;
  setCollapsed: (val: boolean | ((prev: boolean) => boolean)) => void;
  currentProject: Project;
  projects: Project[];
  onSelectProject: (proj: Project) => void;
  isDarkMode: boolean;
  setIsDarkMode: (val: boolean | ((prev: boolean) => boolean)) => void;
  isGenerating: boolean;
  generationStatusText: string;
  driveStatus?: 'connected' | 'syncing' | 'reauth' | 'local';
  onOpenStorageSettings?: () => void;
}

export const TopNav: React.FC<TopNavProps> = ({
  collapsed,
  setCollapsed,
  currentProject,
  projects,
  onSelectProject,
  isDarkMode,
  setIsDarkMode,
  isGenerating,
  generationStatusText,
  driveStatus = 'local',
  onOpenStorageSettings,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    isMobileSheet: boolean;
  }>({
    top: 0,
    left: 0,
    width: 340,
    maxHeight: 380,
    isMobileSheet: false,
  });

  const showSearch = projects.length > 5;
  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.genre.toLowerCase().includes(q) ||
        p.location.toLowerCase().includes(q)
    );
  }, [projects, query]);

  const computePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;

    if (vw < 640) {
      setMenuPos({
        top: 0,
        left: 0,
        width: vw,
        maxHeight: Math.min(vh * 0.72, 460),
        isMobileSheet: true,
      });
      return;
    }

    const rect = el.getBoundingClientRect();
    const width = Math.min(Math.max(rect.width, 340), vw - margin * 2);
    const left = Math.max(margin, Math.min(rect.left, vw - width - margin));
    const maxHeight = Math.max(180, Math.min(420, vh - rect.bottom - margin - 8));
    setMenuPos({
      top: rect.bottom + 8,
      left,
      width,
      maxHeight,
      isMobileSheet: false,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    computePosition();
  }, [open, computePosition]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const currentIdx = Math.max(
      0,
      filteredProjects.findIndex((p) => p.id === currentProject?.id)
    );
    setActiveIndex(currentIdx);
    if (showSearch) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }

    const handleResize = () => computePosition();
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % Math.max(1, filteredProjects.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex(
          (prev) => (prev - 1 + Math.max(1, filteredProjects.length)) % Math.max(1, filteredProjects.length)
        );
      } else if (e.key === 'Enter' && document.activeElement !== triggerRef.current) {
        const picked = filteredProjects[activeIndex];
        if (picked) {
          e.preventDefault();
          onSelectProject(picked);
          setOpen(false);
          triggerRef.current?.focus();
        }
      }
    };

    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleResize, true);
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleResize, true);
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, computePosition, filteredProjects, activeIndex, currentProject?.id, onSelectProject, showSearch]);

  const dropdownPortal = open
    ? createPortal(
        <>
          {/* Click-shield on mobile sheet */}
          {menuPos.isMobileSheet && (
            <div
              onClick={() => setOpen(false)}
              style={{ zIndex: 'calc(var(--cf-z-popover) - 1)' as any }}
              className="fixed inset-0 bg-black/75"
            />
          )}
          <div
            ref={panelRef}
            role="listbox"
            aria-label="Active Film Project Switcher"
            style={
              menuPos.isMobileSheet
                ? { zIndex: 'var(--cf-z-popover)' as any, maxHeight: `${menuPos.maxHeight}px` }
                : {
                    position: 'fixed',
                    zIndex: 'var(--cf-z-popover)' as any,
                    top: `${menuPos.top}px`,
                    left: `${menuPos.left}px`,
                    width: `${menuPos.width}px`,
                    maxHeight: `${menuPos.maxHeight}px`,
                  }
            }
            className={`cf-overlay-animate bg-[#121216] border border-neutral-700/90 shadow-[0_24px_64px_rgba(0,0,0,0.88)] flex flex-col overflow-hidden ${
              menuPos.isMobileSheet ? 'fixed inset-x-0 bottom-0 rounded-t-3xl border-b-0' : 'rounded-2xl'
            }`}
          >
            <div className="px-4 py-3 border-b border-neutral-800 bg-[#17171d] flex items-center justify-between gap-2 shrink-0">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-neutral-200">
                  Switch Film Project
                </div>
                <div className="text-[10px] text-neutral-400">
                  {projects.length} project{projects.length === 1 ? '' : 's'} in studio
                </div>
              </div>
              {menuPos.isMobileSheet && (
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="p-1.5 rounded-lg bg-neutral-800 text-neutral-300 hover:text-white"
                  aria-label="Close project switcher"
                >
                  <X size={16} />
                </button>
              )}
            </div>

            {showSearch && (
              <div className="p-2 border-b border-neutral-800 bg-[#121216] shrink-0">
                <div className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-neutral-950 border border-neutral-800 focus-within:border-amber-500/60">
                  <Search size={13} className="text-neutral-400 shrink-0" />
                  <input
                    ref={searchRef}
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setActiveIndex(0);
                    }}
                    placeholder="Search projects…"
                    className="w-full bg-transparent text-xs text-white placeholder:text-neutral-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="overflow-y-auto custom-scrollbar p-2 space-y-1.5 flex-1 bg-[#121216]">
              {filteredProjects.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-neutral-400">
                  No projects match your filter.
                </div>
              ) : (
                filteredProjects.map((proj, idx) => {
                  const isSelected = proj.id === currentProject?.id;
                  const isActive = idx === activeIndex;
                  return (
                    <button
                      key={proj.id}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        onSelectProject(proj);
                        setOpen(false);
                        triggerRef.current?.focus();
                      }}
                      className={`w-full text-left px-3 py-2.5 rounded-xl transition-colors flex items-center justify-between gap-3 border ${
                        isSelected
                          ? 'bg-[#241e38] border-violet-500/50 text-white'
                          : isActive
                          ? 'bg-neutral-800/90 border-neutral-700 text-white'
                          : 'bg-[#17171c] border-neutral-800/80 text-neutral-200 hover:bg-neutral-800/90 hover:border-neutral-700'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-9 h-9 rounded-lg overflow-hidden bg-neutral-950 border border-neutral-700/70 shrink-0 flex items-center justify-center">
                          {proj.coverImage ? (
                            <img
                              src={proj.coverImage}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Film size={14} className="text-amber-400" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="text-xs font-bold text-white truncate">{proj.title}</p>
                          <p className="text-[11px] text-neutral-400 truncate">
                            {proj.genre} • {proj.duration}
                          </p>
                        </div>
                      </div>
                      {isSelected && (
                        <CheckCircle2 size={16} className="text-amber-400 shrink-0" />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </>,
        document.body
      )
    : null;

  return (
    <header
      style={{ zIndex: 'var(--cf-z-header)' as any }}
      className="relative h-16 border-b border-neutral-800 bg-[#0d0d10] px-4 sm:px-6 flex items-center justify-between gap-3 shrink-0"
    >
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          className="p-2 rounded-xl bg-neutral-900 border border-neutral-800 text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors shrink-0"
          title={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
        >
          {collapsed ? <PanelLeft size={18} /> : <PanelLeftClose size={18} />}
        </button>

        {/* Active Film Project Switcher */}
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
          className={`flex items-center gap-3 px-3 py-1.5 rounded-xl border transition-all text-left min-w-0 max-w-[68vw] sm:max-w-[340px] ${
            open
              ? 'bg-[#18181f] border-amber-500/60 shadow-lg'
              : 'bg-neutral-900 border-neutral-800 hover:border-neutral-600'
          }`}
        >
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-amber-500/20 to-violet-600/20 border border-amber-500/30 flex items-center justify-center shrink-0">
            <Film size={14} className="text-amber-400" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[10px] text-neutral-400 font-semibold uppercase tracking-wider leading-tight">
              Active Film Project
            </div>
            <div className="text-sm font-semibold text-white truncate">
              {currentProject?.title || 'Select Project'}
            </div>
          </div>
          <ChevronDown
            size={14}
            className={`text-neutral-300 shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          />
        </button>

        {dropdownPortal}
      </div>

      {/* Generation Status & Utilities */}
      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={onOpenStorageSettings}
          title="Open Settings → Storage & Google Drive"
          className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border text-[11px] font-semibold transition-colors ${
            driveStatus === 'connected'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
              : driveStatus === 'syncing'
              ? 'bg-sky-500/10 border-sky-500/30 text-sky-300'
              : 'bg-amber-500/10 border-amber-500/35 text-amber-300 hover:bg-amber-500/20'
          }`}
        >
          {driveStatus === 'connected' || driveStatus === 'syncing' ? (
            <Cloud size={13} />
          ) : (
            <CloudOff size={13} />
          )}
          <span>
            {driveStatus === 'connected'
              ? 'Drive Connected'
              : driveStatus === 'syncing'
              ? 'Syncing Drive...'
              : driveStatus === 'reauth'
              ? 'Reconnect Drive'
              : 'LOCAL / Not Backed Up'}
          </span>
        </button>

        <div
          className={`hidden lg:flex items-center gap-2 px-3 py-1.5 rounded-full border text-xs font-medium ${
            isGenerating
              ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
              : 'bg-neutral-900 border-neutral-800 text-neutral-400'
          }`}
        >
          {isGenerating ? (
            <>
              <Sparkles size={14} className="animate-spin text-amber-400" />
              <span className="max-w-[240px] truncate">
                {generationStatusText || 'AI processing…'}
              </span>
            </>
          ) : (
            <>
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>Zero-Budget ($0.00 Cap)</span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setIsDarkMode((prev) => !prev)}
          className="p-2 rounded-xl bg-neutral-900 border border-neutral-800 text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors"
          title={isDarkMode ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
        >
          {isDarkMode ? (
            <Sun size={18} className="text-amber-400" />
          ) : (
            <Moon size={18} className="text-violet-400" />
          )}
        </button>

        <div className="flex items-center gap-2 pl-2 border-l border-neutral-800">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-violet-600 to-indigo-500 flex items-center justify-center text-white font-bold text-xs shadow-md shadow-violet-500/20">
            IC
          </div>
        </div>
      </div>
    </header>
  );
};
