import React, { useEffect, useState } from 'react';
import { Project, LocationProfile } from '../types';
import {
  Image as ImageIcon,
  Video,
  MapPin,
  Download,
  ShieldAlert,
  User,
  HardDrive,
} from 'lucide-react';
import { downloadAllServerAssetsZip } from '../utils/backupHelpers';

interface AssetLibraryViewProps {
  projects: Project[];
  locations: LocationProfile[];
  onOpenLocation: (locationId?: string) => void;
}

interface ServerAssetItem {
  filename: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  modifiedAt: string;
}

export const AssetLibraryView: React.FC<AssetLibraryViewProps> = ({
  projects,
  locations,
  onOpenLocation,
}) => {
  const [serverAssets, setServerAssets] = useState<ServerAssetItem[]>([]);
  const [isEphemeral, setIsEphemeral] = useState(true);
  const [downloadingAll, setDownloadingAll] = useState(false);

  useEffect(() => {
    fetch('/api/assets')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.assets)) setServerAssets(data.assets);
        if (typeof data?.storage?.containerStorageEphemeral === 'boolean') {
          setIsEphemeral(data.storage.containerStorageEphemeral);
        }
      })
      .catch(() => {});
  }, []);

  const allVideos = projects.flatMap((p) => p.videos || []);
  const allStoryboards = projects.flatMap((p) => p.storyboards || []);
  const allLocationRefs = locations.flatMap((loc) =>
    loc.references.map((r) => ({ ...r, locationId: loc.id, locationName: loc.name }))
  );
  const allCharacterAssets = projects.flatMap((p) =>
    (p.characters || [])
      .filter((c) => Boolean(c.portraitUrl || c.fullBodyUrl))
      .map((c) => ({
        id: c.id,
        projectTitle: p.title,
        name: c.name,
        role: c.role,
        locked: c.continuityLocked,
        portraitUrl: c.portraitUrl,
        fullBodyUrl: c.fullBodyUrl,
      }))
  );

  const handleDownloadAll = async () => {
    setDownloadingAll(true);
    try {
      await downloadAllServerAssetsZip();
    } finally {
      setDownloadingAll(false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 shadow-xl flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold text-white">Central Asset Gallery</h1>
          <p className="text-xs text-neutral-400">
            All canonical actor references, uploaded temporary server files, location references, storyboards, and shot packages.
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadAll}
          disabled={downloadingAll}
          className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs inline-flex items-center gap-2 shrink-0 self-start md:self-auto disabled:opacity-50"
        >
          <Download size={14} /> {downloadingAll ? 'Packing ZIP…' : 'Download All Uploaded Assets (.zip)'}
        </button>
      </div>

      <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-100 text-xs flex items-start gap-2.5">
        <ShieldAlert size={16} className="text-amber-400 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          {isEphemeral
            ? 'Google Cloud Run ephemeral storage detected: files in server/data/assets/ are temporary and can disappear on container restart or redeploy. Always download your asset ZIP or project ZIP backup.'
            : 'Local server disk (server/data/assets/) is used for temporary processing only. Download ZIP backups for permanent protection.'}
        </p>
      </div>

      <div className="space-y-8">
        {/* Uploaded Temporary Server Assets */}
        <div className="space-y-3">
          <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <HardDrive size={16} className="text-amber-400" /> Temporary Server Uploads ({serverAssets.length})
          </h2>
          {serverAssets.length === 0 ? (
            <p className="text-xs text-neutral-500">No temporary files currently stored in server/data/assets/.</p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              {serverAssets.map((a) => (
                <div key={a.filename} className="rounded-2xl bg-neutral-900 border border-neutral-800 overflow-hidden shadow-xl">
                  <img
                    src={a.url}
                    alt={a.filename}
                    referrerPolicy="no-referrer"
                    className="w-full h-32 object-cover bg-neutral-950"
                  />
                  <div className="p-3 space-y-1 text-[10px]">
                    <p className="font-mono text-white truncate">{a.filename}</p>
                    <div className="flex items-center justify-between text-neutral-400">
                      <span>{(a.sizeBytes / 1024).toFixed(1)} KB</span>
                      <a
                        href={a.url}
                        download={a.filename}
                        className="text-emerald-400 hover:underline inline-flex items-center gap-1"
                      >
                        <Download size={10} /> Save
                      </a>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Canonical Character Portraits */}
        <div className="space-y-3">
          <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <User size={16} className="text-violet-400" /> Character Portraits & References ({allCharacterAssets.length})
          </h2>
          {allCharacterAssets.length === 0 ? (
            <p className="text-xs text-neutral-500">No character portrait references attached yet.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {allCharacterAssets.map((c) => (
                <div key={c.id} className="rounded-2xl bg-neutral-900 border border-neutral-800 overflow-hidden shadow-xl">
                  {c.portraitUrl && (
                    <img
                      src={c.portraitUrl}
                      alt={c.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-40 object-cover object-top"
                    />
                  )}
                  <div className="p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-white truncate">{c.name}</p>
                      {c.locked && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-bold">
                          LOCKED
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-neutral-400 truncate">
                      {c.projectTitle} • {c.role}
                    </p>
                    {c.portraitUrl && (
                      <a
                        href={c.portraitUrl}
                        download={`${c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-portrait`}
                        className="text-[10px] text-emerald-400 hover:underline inline-flex items-center gap-1 pt-0.5"
                      >
                        <Download size={10} /> Download Portrait
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Location References */}
        <div className="space-y-3">
          <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <MapPin size={16} className="text-emerald-400" /> Location References ({allLocationRefs.length})
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {allLocationRefs.map((ref) => (
              <div
                key={ref.id}
                onClick={() => onOpenLocation(ref.locationId)}
                className="rounded-2xl bg-neutral-900 border border-neutral-800 hover:border-amber-500/40 overflow-hidden shadow-xl cursor-pointer group"
              >
                <img
                  src={ref.url}
                  alt={ref.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-36 object-cover group-hover:scale-105 transition-transform"
                />
                <div className="p-3 space-y-0.5">
                  <p className="text-xs font-bold text-white truncate">{ref.title}</p>
                  <p className="text-[10px] text-amber-400 truncate">{ref.locationName}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Video Shot Packages */}
        <div className="space-y-3">
          <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <Video size={16} className="text-amber-400" /> Video Shot Packages ({allVideos.length})
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {allVideos.map((vid) => (
              <div key={vid.id} className="rounded-2xl bg-neutral-900 border border-neutral-800 overflow-hidden shadow-xl">
                {vid.videoUrl ? (
                  <video src={vid.videoUrl} poster={vid.thumbnailUrl} controls className="w-full h-36 object-cover" />
                ) : vid.thumbnailUrl ? (
                  <img src={vid.thumbnailUrl} alt={vid.title} referrerPolicy="no-referrer" className="w-full h-36 object-cover" />
                ) : (
                  <div className="w-full h-36 bg-neutral-950 flex items-center justify-center text-neutral-500 text-xs">
                    Prompt Only
                  </div>
                )}
                <div className="p-3 space-y-0.5">
                  <p className="text-xs font-bold text-white truncate">{vid.title}</p>
                  {vid.locationName && <p className="text-[10px] text-violet-300 truncate">{vid.locationName}</p>}
                </div>
              </div>
            ))}
            {allVideos.length === 0 && <p className="text-xs text-neutral-500">No video shot packages created yet.</p>}
          </div>
        </div>

        {/* Storyboards */}
        <div className="space-y-3">
          <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <ImageIcon size={16} className="text-violet-400" /> Storyboard Frames ({allStoryboards.length})
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {allStoryboards.map((sb) => (
              <div key={sb.id} className="rounded-2xl bg-neutral-900 border border-neutral-800 overflow-hidden shadow-xl group">
                <img src={sb.imageUrl} alt={sb.angle} referrerPolicy="no-referrer" className="w-full h-32 object-cover group-hover:scale-105 transition-transform" />
                <div className="p-2.5 space-y-0.5">
                  <p className="text-[10px] font-bold text-white truncate">{sb.angle}</p>
                  {sb.locationName && <p className="text-[9px] text-neutral-400 truncate">{sb.locationName}</p>}
                </div>
              </div>
            ))}
            {allStoryboards.length === 0 && <p className="text-xs text-neutral-500">No storyboards generated yet.</p>}
          </div>
        </div>
      </div>
    </div>
  );
};
