import React, { useRef, useState } from 'react';
import { Project, LocationProfile, ActiveTab } from '../types';
import { Plus, Trash2, Clock, Download, Upload, ShieldAlert, CheckCircle2, AlertTriangle } from 'lucide-react';
import { downloadProjectZip, restoreProjectZipFile } from '../utils/backupHelpers';

interface ProjectsViewProps {
  projects: Project[];
  locations: LocationProfile[];
  currentProject: Project;
  onSelectProject: (proj: Project) => void;
  onDeleteProject: (id: string) => void;
  onRestoreProject: (proj: Project, locations: LocationProfile[]) => void;
  setActiveTab: (tab: ActiveTab) => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  locations,
  currentProject,
  onSelectProject,
  onDeleteProject,
  onRestoreProject,
  setActiveTab,
}) => {
  const restoreInputRef = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);

  const handleExportZip = async (proj: Project) => {
    setExportingId(proj.id);
    setErrorMsg('');
    try {
      const res = await downloadProjectZip(proj, locations);
      setNotice(
        `Exported "${res.filename}" with ${res.embeddedAssetsCount} archived image asset(s) and canonical character locks.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to export ZIP archive.');
    } finally {
      setExportingId(null);
    }
  };

  const handleRestoreChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setRestoring(true);
    setErrorMsg('');
    setNotice('');
    try {
      const result = await restoreProjectZipFile(file, false);
      onRestoreProject(result.project, result.locations);
      setNotice(
        `Restored "${result.project.title}" as a fresh project instance with ${result.restoredAssetsCount} image asset(s).${
          result.warnings.length ? ` Warnings: ${result.warnings.join(' | ')}` : ''
        }`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to restore ZIP backup.');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      <input
        ref={restoreInputRef}
        type="file"
        accept=".zip,application/zip"
        onChange={handleRestoreChange}
        className="hidden"
      />

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-neutral-900 border border-neutral-800 rounded-3xl p-6 shadow-xl">
        <div className="space-y-1">
          <h1 className="text-2xl font-extrabold text-white">My Film Projects ({projects.length})</h1>
          <p className="text-xs text-neutral-400">
            Manage, export complete ZIP backups with assets, or restore archives into fresh project instances.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={restoring}
            onClick={() => restoreInputRef.current?.click()}
            className="px-4 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-emerald-300 font-semibold text-xs flex items-center gap-2 disabled:opacity-50"
          >
            <Upload size={15} /> {restoring ? 'Restoring…' : 'Restore Backup (.zip)'}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('new_film')}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 text-white font-semibold text-xs shadow-lg shadow-amber-500/20 hover:opacity-95 transition-all flex items-center gap-2"
          >
            <Plus size={16} /> Create New Film
          </button>
        </div>
      </div>

      <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-100 text-xs flex items-start gap-2.5">
        <ShieldAlert size={15} className="text-amber-400 shrink-0 mt-0.5" />
        <span>
          <strong>Backup Reminder:</strong> On Google Cloud Run, local container disk (<code className="font-mono">server/data/assets/</code>) is ephemeral. Export a <strong>.zip backup</strong> before major production steps or redeploys.
        </span>
      </div>

      {notice && (
        <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs flex items-center gap-2">
          <CheckCircle2 size={14} className="shrink-0" /> {notice}
        </div>
      )}
      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs flex items-center gap-2">
          <AlertTriangle size={14} className="shrink-0" /> {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {projects.map((proj) => {
          const isCurrent = proj.id === currentProject?.id;
          return (
            <div
              key={proj.id}
              onClick={() => {
                onSelectProject(proj);
                setActiveTab('story_studio');
              }}
              className={`rounded-3xl bg-neutral-900 border overflow-hidden cursor-pointer transition-all shadow-xl flex flex-col justify-between group ${
                isCurrent ? 'border-amber-500/60 ring-2 ring-amber-500/20' : 'border-neutral-800 hover:border-neutral-700'
              }`}
            >
              <div className="h-48 relative overflow-hidden bg-neutral-950">
                {proj.coverImage && (
                  <img
                    src={proj.coverImage}
                    alt={proj.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-neutral-900 via-transparent to-transparent" />
                <span className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-neutral-950/80 backdrop-blur-md text-amber-400 text-[10px] font-bold border border-neutral-800">
                  {proj.genre}
                </span>
                {isCurrent && (
                  <span className="absolute top-3 right-3 px-2.5 py-1 rounded-lg bg-violet-600 text-white text-[10px] font-bold shadow-lg">
                    Active Studio
                  </span>
                )}
              </div>
              <div className="p-6 space-y-3">
                <h3 className="text-lg font-bold text-white group-hover:text-amber-400 transition-colors">
                  {proj.title}
                </h3>
                <p className="text-xs text-neutral-400 line-clamp-2">{proj.premise}</p>
                <div className="pt-2 flex items-center justify-between gap-2 text-xs text-neutral-400 border-t border-neutral-800">
                  <span className="flex items-center gap-1">
                    <Clock size={12} /> {proj.duration}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={exportingId === proj.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleExportZip(proj);
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                      title="Export project + assets as ZIP archive"
                    >
                      <Download size={12} /> {exportingId === proj.id ? '…' : 'ZIP'}
                    </button>
                    {projects.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteProject(proj.id);
                        }}
                        className="p-2 text-neutral-500 hover:text-rose-400 transition-colors"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                    <span className="text-violet-400 font-semibold">Open →</span>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
