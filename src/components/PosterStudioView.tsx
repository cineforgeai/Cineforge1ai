import React from 'react';
import { Project, MoviePoster, LocationProfile } from '../types';
import { Image as ImageIcon, Sparkles, MapPin } from 'lucide-react';

interface PosterStudioViewProps {
  currentProject: Project;
  locations: LocationProfile[];
  onUpdateProject: (updated: Project) => void;
  setIsGenerating: (val: boolean) => void;
  setGenerationStatusText: (text: string) => void;
}

export const PosterStudioView: React.FC<PosterStudioViewProps> = ({
  currentProject,
  locations,
  onUpdateProject,
  setIsGenerating,
  setGenerationStatusText,
}) => {
  const primaryLocation = locations.find((l) => l.id === currentProject.primaryLocationId);

  const handleGeneratePoster = async () => {
    setIsGenerating(true);
    setGenerationStatusText('Generating location-grounded movie poster concept...');

    try {
      const res = await fetch('/api/ai/poster', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: currentProject.title,
          genre: currentProject.genre,
          logline: currentProject.logline || currentProject.premise,
          locationProfile: primaryLocation,
        }),
      });
      const json = await res.json();
      if (json.success) {
        const data = json.data;
        const newPoster: MoviePoster = {
          id: `post-${Date.now()}`,
          title: currentProject.title,
          genre: currentProject.genre,
          headline: data.headline || 'A Cinematic Story',
          artDirection: data.artDirection || 'Grounded theatrical design',
          billingBlock: data.billingBlock || 'CINEFORGE AI PRESENTS',
          imageUrl:
            primaryLocation?.visualReferenceUrl ||
            currentProject.coverImage ||
            'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?auto=format&fit=crop&w=800&q=80',
          locationId: primaryLocation?.id,
        };

        onUpdateProject({
          ...currentProject,
          poster: newPoster,
          updatedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsGenerating(false);
      setGenerationStatusText('');
    }
  };

  const poster = currentProject.poster;

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-neutral-900 border border-neutral-800 rounded-3xl p-6 shadow-xl">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-md bg-amber-500/20 text-amber-400 text-xs font-semibold">
              {currentProject.title}
            </span>
            {primaryLocation && (
              <span className="text-xs text-violet-300 flex items-center gap-1">
                <MapPin size={11} /> {primaryLocation.name}
              </span>
            )}
          </div>
          <h1 className="text-2xl font-extrabold text-white">AI Movie Posters & Cover Art</h1>
          <p className="text-xs text-neutral-400">
            Design theatrical poster concepts grounded in your project's primary location palette and architecture.
          </p>
        </div>

        <button
          onClick={handleGeneratePoster}
          className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 text-white font-semibold text-xs shadow-lg shadow-amber-500/20 hover:opacity-95 transition-all flex items-center gap-2"
        >
          <Sparkles size={16} /> Generate Grounded Concept
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-neutral-900 border border-neutral-800 rounded-3xl p-8 flex flex-col items-center justify-center relative overflow-hidden shadow-2xl">
          {poster ? (
            <div className="max-w-md w-full rounded-2xl overflow-hidden border border-neutral-800 shadow-2xl relative group bg-neutral-950">
              <img src={poster.imageUrl} alt={poster.title} referrerPolicy="no-referrer" className="w-full h-[450px] object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-neutral-950 via-neutral-950/40 to-transparent flex flex-col justify-end p-6 text-center space-y-2">
                <h2 className="text-2xl font-extrabold text-white tracking-widest uppercase">{poster.title}</h2>
                <p className="text-xs text-amber-400 italic">"{poster.headline}"</p>
                <p className="text-[9px] text-neutral-400 uppercase tracking-widest pt-2 border-t border-neutral-800">
                  {poster.billingBlock}
                </p>
              </div>
            </div>
          ) : (
            <div className="text-center py-24 space-y-4">
              <ImageIcon size={48} className="mx-auto text-neutral-600" />
              <p className="text-neutral-400 text-xs">No movie poster concept generated yet.</p>
              <button
                onClick={handleGeneratePoster}
                className="px-6 py-2.5 rounded-xl bg-violet-600 text-white text-xs font-semibold"
              >
                Generate Poster Concept
              </button>
            </div>
          )}
        </div>

        <div className="space-y-6">
          <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-4 shadow-xl">
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">Poster Details</h3>
            {poster ? (
              <div className="space-y-3 text-xs text-neutral-300">
                <p><strong className="text-amber-400">Headline:</strong> {poster.headline}</p>
                <p><strong className="text-amber-400">Art Direction:</strong> {poster.artDirection}</p>
                <p><strong className="text-amber-400">Billing Block:</strong> {poster.billingBlock}</p>
              </div>
            ) : (
              <p className="text-xs text-neutral-500">Generate a poster concept to view art direction specs.</p>
            )}
          </div>

          <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-3 shadow-xl">
            <h3 className="text-xs font-bold text-neutral-400 uppercase tracking-wider">Cast Continuity Refs</h3>
            {currentProject.characters.length === 0 ? (
              <p className="text-xs text-neutral-500">No characters added to project yet.</p>
            ) : (
              <div className="space-y-2">
                {currentProject.characters.slice(0, 6).map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 text-xs p-2 rounded-xl bg-neutral-950 border border-neutral-800">
                    <span className="text-white truncate">{c.name}</span>
                    <span className={`text-[10px] font-semibold shrink-0 ${c.continuityLocked ? 'text-emerald-400' : 'text-neutral-500'}`}>
                      {c.continuityLocked ? 'Locked' : 'Draft'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
