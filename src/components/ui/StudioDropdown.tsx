import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface StudioSelectOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  disabled?: boolean;
}

interface FloatingPosition {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  isMobileSheet: boolean;
  flipped: boolean;
}

function useFloatingPosition(
  open: boolean,
  triggerRef: React.RefObject<HTMLElement | null>,
  options: { preferredWidth?: number; minWidth?: number; estimatedHeight?: number } = {}
): FloatingPosition {
  const [pos, setPos] = useState<FloatingPosition>({
    top: 0,
    left: 0,
    width: 240,
    maxHeight: 320,
    isMobileSheet: false,
    flipped: false,
  });

  const compute = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;

    if (vw < 640) {
      setPos({
        top: 0,
        left: 0,
        width: vw,
        maxHeight: Math.min(vh * 0.72, 460),
        isMobileSheet: true,
        flipped: false,
      });
      return;
    }

    const rect = el.getBoundingClientRect();
    const desiredWidth = Math.max(
      options.preferredWidth ?? rect.width,
      options.minWidth ?? rect.width
    );
    const width = Math.min(desiredWidth, vw - margin * 2);

    const spaceBelow = vh - rect.bottom - margin - 6;
    const spaceAbove = rect.top - margin - 6;
    const estimated = options.estimatedHeight ?? 280;
    const shouldFlip = spaceBelow < Math.min(estimated, 220) && spaceAbove > spaceBelow;

    const maxHeight = Math.max(140, Math.min(360, shouldFlip ? spaceAbove : spaceBelow));
    const top = shouldFlip ? Math.max(margin, rect.top - 6 - Math.min(estimated, maxHeight)) : rect.bottom + 6;
    const rawLeft = rect.left;
    const left = Math.max(margin, Math.min(rawLeft, vw - width - margin));

    setPos({
      top: shouldFlip ? rect.top - 6 : top,
      left,
      width,
      maxHeight,
      isMobileSheet: false,
      flipped: shouldFlip,
    });
  }, [triggerRef, options.estimatedHeight, options.minWidth, options.preferredWidth]);

  useLayoutEffect(() => {
    if (!open) return;
    compute();
  }, [open, compute]);

  useEffect(() => {
    if (!open) return;
    const onResizeOrScroll = () => compute();
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    return () => {
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
    };
  }, [open, compute]);

  return pos;
}

interface StudioSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: StudioSelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  searchable?: boolean;
  className?: string;
  buttonClassName?: string;
  dropdownTitle?: string;
  preferredWidth?: number;
  disabled?: boolean;
}

export const StudioSelect: React.FC<StudioSelectProps> = ({
  value,
  onChange,
  options,
  placeholder = 'Select an option…',
  ariaLabel,
  searchable,
  className = '',
  buttonClassName = '',
  dropdownTitle,
  preferredWidth,
  disabled = false,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const showSearch = searchable ?? options.length > 7;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.description && o.description.toLowerCase().includes(q)) ||
        (o.badge && o.badge.toLowerCase().includes(q))
    );
  }, [options, query]);

  const selected = options.find((o) => o.value === value);
  const pos = useFloatingPosition(open, triggerRef, {
    preferredWidth,
    minWidth: 200,
    estimatedHeight: Math.min(340, options.length * 42 + (showSearch ? 52 : 16)),
  });

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const idx = Math.max(0, options.findIndex((o) => o.value === value));
    setActiveIndex(idx);
    if (showSearch) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open, options, value, showSearch]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % Math.max(1, filtered.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (prev - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length));
      } else if (e.key === 'Home') {
        e.preventDefault();
        setActiveIndex(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setActiveIndex(Math.max(0, filtered.length - 1));
      } else if (e.key === 'Enter' && document.activeElement !== triggerRef.current) {
        const chosen = filtered[activeIndex];
        if (chosen && !chosen.disabled) {
          e.preventDefault();
          onChange(chosen.value);
          setOpen(false);
          triggerRef.current?.focus();
        }
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, filtered, activeIndex, onChange]);

  const panelContent = (
    <div
      ref={panelRef}
      role="listbox"
      aria-label={ariaLabel || dropdownTitle || 'Options'}
      style={
        pos.isMobileSheet
          ? { zIndex: 'var(--cf-z-popover)' as any, maxHeight: `${pos.maxHeight}px` }
          : {
              position: 'fixed',
              zIndex: 'var(--cf-z-popover)' as any,
              left: `${pos.left}px`,
              width: `${pos.width}px`,
              maxHeight: `${pos.maxHeight}px`,
              ...(pos.flipped
                ? { bottom: `${window.innerHeight - pos.top}px` }
                : { top: `${pos.top}px` }),
            }
      }
      className={`cf-overlay-animate bg-[#121216] border border-neutral-700/90 shadow-[0_24px_64px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden ${
        pos.isMobileSheet ? 'fixed inset-x-0 bottom-0 rounded-t-3xl border-b-0' : 'rounded-2xl'
      }`}
    >
      {(dropdownTitle || pos.isMobileSheet) && (
        <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-800 bg-[#16161c] shrink-0">
          <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-300 truncate">
            {dropdownTitle || ariaLabel || 'Select Option'}
          </span>
          {pos.isMobileSheet && (
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800"
              aria-label="Close menu"
            >
              <X size={16} />
            </button>
          )}
        </div>
      )}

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
              placeholder="Filter options…"
              className="w-full bg-transparent text-xs text-white placeholder:text-neutral-500 focus:outline-none"
            />
          </div>
        </div>
      )}

      <div className="overflow-y-auto custom-scrollbar p-1.5 space-y-1 flex-1 bg-[#121216]">
        {filtered.length === 0 ? (
          <div className="px-3 py-5 text-center text-xs text-neutral-400">No matching options</div>
        ) : (
          filtered.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isActive = idx === activeIndex;
            return (
              <button
                key={`${opt.value}-${idx}`}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={opt.disabled}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  if (opt.disabled) return;
                  onChange(opt.value);
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                className={`w-full text-left px-3 py-2.5 rounded-xl text-xs flex items-center justify-between gap-3 transition-colors border ${
                  isSelected
                    ? 'bg-[#251f3a] border-violet-500/50 text-white'
                    : isActive
                    ? 'bg-neutral-800/90 border-neutral-700 text-white'
                    : 'bg-transparent border-transparent text-neutral-200 hover:bg-neutral-800/80'
                } ${opt.disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'}`}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="font-semibold text-white truncate flex items-center gap-2">
                    <span className="truncate">{opt.label}</span>
                    {opt.badge && (
                      <span className="shrink-0 text-[10px] font-medium text-amber-300 bg-amber-500/15 border border-amber-500/30 rounded px-1.5 py-0.5">
                        {opt.badge}
                      </span>
                    )}
                  </div>
                  {opt.description && (
                    <div className="text-[11px] text-neutral-400 truncate">{opt.description}</div>
                  )}
                </div>
                {isSelected && <Check size={14} className="text-amber-400 shrink-0" />}
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <div className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((p) => !p)}
        className={`w-full flex items-center justify-between gap-2 bg-neutral-950 border border-neutral-800 hover:border-neutral-600 focus:border-amber-500/70 focus:outline-none rounded-xl px-3 py-2.5 text-xs text-white transition-colors disabled:opacity-50 ${buttonClassName}`}
      >
        <span className={`truncate ${selected ? 'text-white' : 'text-neutral-400'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          size={14}
          className={`text-neutral-400 shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open &&
        createPortal(
          <>
            {pos.isMobileSheet && (
              <div
                onClick={() => setOpen(false)}
                style={{ zIndex: 'calc(var(--cf-z-popover) - 1)' as any }}
                className="fixed inset-0 bg-black/70"
              />
            )}
            {panelContent}
          </>,
          document.body
        )}
    </div>
  );
};

interface StudioModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}

export const StudioModal: React.FC<StudioModalProps> = ({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-4xl',
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;
  return createPortal(
    <div
      style={{ zIndex: 'var(--cf-z-modal)' as any }}
      className="fixed inset-0 flex items-center justify-center p-4 sm:p-6 bg-black/80 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className={`cf-overlay-animate w-full ${maxWidthClass} max-h-[90vh] bg-[#121216] border border-neutral-700/90 rounded-3xl shadow-[0_32px_96px_rgba(0,0,0,0.9)] flex flex-col overflow-hidden`}
      >
        {(title || subtitle) && (
          <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-neutral-800 bg-[#16161c] shrink-0">
            <div className="min-w-0">
              {title && <h2 className="text-base font-bold text-white truncate">{title}</h2>}
              {subtitle && <p className="text-xs text-neutral-400 truncate mt-0.5">{subtitle}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-neutral-300 hover:text-white shrink-0"
              aria-label="Close modal"
            >
              <X size={16} />
            </button>
          </div>
        )}
        <div className="flex-1 overflow-y-auto custom-scrollbar p-6">{children}</div>
      </div>
    </div>,
    document.body
  );
};
