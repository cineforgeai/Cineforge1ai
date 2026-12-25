import React, { useState } from 'react';
import { Project, Genre, ActiveTab, LocationProfile, ProjectLocationAssignment } from '../types';
import { formatLocationLabel } from '../utils/locationGrounding';
import { Sparkles, Wand2, MapPin, Plus } from 'lucide-react';
import { StudioSelect } from './ui/StudioDropdown';

interface NewFilmViewProps {
  locations: LocationProfile[];
  onAddProject: (newProj: Project) => void;
  setActiveTab: (tab: ActiveTab) => void;
  onOpenLocation: (locationId?: string) => void;
  setIsGenerating: (val: boolean) => void;
  setGenerationStatusText: (text: string) => void;
}

export const NewFilmView: React.FC<NewFilmViewProps> = ({
  locations,
  onAddProject,
  setActiveTab,
  onOpenLocation,
  setIsGenerating,
  setGenerationStatusText,
}) => {
  const [title, setTitle] = useState('');
  const [genre, setGenre] = useState<Genre>('Drama');
  const [premise, setPremise] = useState('');
  const [primaryLocationId, setPrimaryLocationId] = useState<string>(locations[0]?.id || '');
  const [secondaryLocationIds, setSecondaryLocationIds] = useState<string[]>([]);
  const [targetAudience, setTargetAudience] = useState('Global streaming audiences');
  const [language, setLanguage] = useState(locations[0]?.languageAndAccent || 'English');
  const [duration, setDuration] = useState('15 minutes');
  const [tone, setTone] = useState('Grounded cinematic realism');
  const [narrativeStyle, setNarrativeStyle] = useState('Anamorphic 2.39:1, natural motivated lighting');
  const [episodeType, setEpisodeType] = useState<'Standalone' | 'Episodic'>('Standalone');
  const [characterCount] = useState(3);
  const [sceneCount] = useState(4);
  const [error, setError] = useState('');

  const primaryLocation = locations.find((l) => l.id === primaryLocationId);

  const genres: Genre[] = [
    'Drama',
    'Romance',
    'Thriller',
    'Mystery',
    'Crime',
    'Action',
    'Comedy',
    'Horror',
    'Fantasy',
    'Science Fiction',
    'African Folklore',
    'Historical Drama',
    'Family Drama',
    'Psychological Thriller',
  ];

  const handleSelectPrimary = (id: string) => {
    setPrimaryLocationId(id);
    setSecondaryLocationIds((prev) => prev.filter((sid) => sid !== id));
    const loc = locations.find((l) => l.id === id);
    if (loc?.languageAndAccent) {
      setLanguage(loc.languageAndAccent);
    }
  };

  const toggleSecondary = (id: string) => {
    if (id === primaryLocationId) return;
    setSecondaryLocationIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleGenerateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !premise.trim()) {
      setError('Please provide both a Film Title and a Story Premise.');
      return;
    }

    const secondaryLocations = secondaryLocationIds
      .map((id) => locations.find((l) => l.id === id))
      .filter(Boolean) as LocationProfile[];

    setError('');
    setIsGenerating(true);
    setGenerationStatusText(
      primaryLocation
        ? `Generating film grounded in ${primaryLocation.name}...`
        : 'Generating comprehensive film package...'
    );

    try {
      const locationLabel = primaryLocation
        ? formatLocationLabel(primaryLocation)
        : 'Custom Setting';

      const res = await fetch('/api/ai/story', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate',
          title,
          genre,
          premise,
          location: locationLabel,
          locationProfile: primaryLocation,
          secondaryLocations,
          targetAudience,
          language,
          duration,
          tone,
          narrativeStyle,
          episodeType,
          characterCount,
          sceneCount,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to generate story.');
      }

      const aiData = json.data;
      const assignments: ProjectLocationAssignment[] = [];
      if (primaryLocation) {
        assignments.push({ locationId: primaryLocation.id, role: 'primary' });
      }
      secondaryLocations.forEach((loc) => {
        assignments.push({
          locationId: loc.id,
          role: loc.isFictional ? 'fictional' : 'secondary',
        });
      });

      const coverImg =
        primaryLocation?.visualReferenceUrl ||
        'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=800&q=80';

      const newProject: Project = {
        id: `proj-${Date.now()}`,
        title,
        genre,
        premise,
        location: locationLabel,
        primaryLocationId: primaryLocation?.id,
        locationAssignments: assignments,
        episodes: [
          {
            id: `ep-${Date.now()}-1`,
            episodeNumber: 1,
            title: episodeType === 'Episodic' ? 'Episode 1: Pilot' : title,
            summary: premise.slice(0, 140),
            defaultLocationId: primaryLocation?.id,
          },
        ],
        targetAudience,
        language,
        duration,
        tone,
        narrativeStyle,
        episodeType,
        logline: aiData.logline || premise,
        synopsis: aiData.synopsis || premise,
        detailedPlot: aiData.detailedPlot || premise,
        characters: (aiData.characters || []).map((c: any, i: number) => ({
          id: `char-${Date.now()}-${i}`,
          homeLocationId: primaryLocation?.id,
          name: c.name || `Character ${i + 1}`,
          role: c.role || 'Protagonist',
          age: c.age || '30',
          gender: c.gender || 'Any',
          ethnicity: c.ethnicity || 'Regionally authentic',
          facialFeatures: c.facialFeatures || 'Expressive realistic features',
          skinTone: c.skinTone || 'Natural tone',
          hairstyle: c.hairstyle || 'Authentic styling',
          eyeColor: c.eyeColor || 'Dark brown',
          wardrobe: c.wardrobe || 'Locally plausible attire',
          personality: c.personality || 'Complex and grounded',
          voiceDescription: c.voiceDescription || language,
          backstory: c.backstory || 'Connected to the primary setting.',
          portraitUrl: '',
          continuityLocked: false,
        })),
        screenplay: (aiData.screenplay || []).map((s: any, idx: number) => ({
          sceneNumber: s.sceneNumber || idx + 1,
          episodeNumber: s.episodeNumber || 1,
          locationId: primaryLocation?.id,
          timeOfDay: s.timeOfDay || primaryLocation?.timeOfDayAndLighting || '',
          continuityNotes: s.continuityNotes || primaryLocation?.continuityNotes || '',
          heading: s.heading || `EXT. ${locationLabel.toUpperCase()} - DAY`,
          action: s.action || premise,
          dialogue: s.dialogue || [],
        })),
        sceneBreakdown: (aiData.sceneBreakdown || []).map((b: any, idx: number) => ({
          ...b,
          scene: b.scene || idx + 1,
          episodeNumber: b.episodeNumber || 1,
          locationId: primaryLocation?.id,
        })),
        storyboards: [],
        videos: [],
        poster: {
          id: `post-${Date.now()}`,
          title,
          genre,
          headline: aiData.logline || premise.slice(0, 80),
          artDirection: primaryLocation
            ? `Grounded in ${primaryLocation.name}: ${primaryLocation.timeOfDayAndLighting}`
            : 'Theatrical cinematic poster design.',
          billingBlock: 'CINEFORGE AI PRESENTS • INDEPENDENT CREATOR',
          imageUrl: coverImg,
          locationId: primaryLocation?.id,
        },
        voices: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        coverImage: coverImg,
      };

      onAddProject(newProject);
      setActiveTab('story_studio');
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'AI generation failed. Please check Settings > Secrets.');
    } finally {
      setIsGenerating(false);
      setGenerationStatusText('');
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-8 animate-in fade-in duration-300 pb-12">
      <div className="space-y-2">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs font-medium">
          <Sparkles size={14} /> Location-Grounded AI Film Wizard
        </div>
        <h1 className="text-3xl font-extrabold text-white tracking-tight">Create New Film Production</h1>
        <p className="text-neutral-400 text-sm">
          Assign reusable Primary and Secondary Location Profiles so your screenplay, cast wardrobe, dialogue cadence, and scene continuity stay geographically authentic.
        </p>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">
          {error}
        </div>
      )}

      <form
        onSubmit={handleGenerateProject}
        className="space-y-6 bg-neutral-900 border border-neutral-800 rounded-3xl p-8 shadow-2xl"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider">Film Title *</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Harmattan Letters"
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-3 text-white text-sm focus:outline-none focus:border-amber-500 transition-colors"
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider">Genre *</label>
            <StudioSelect
              value={genre}
              onChange={(val) => setGenre(val as Genre)}
              ariaLabel="Genre"
              dropdownTitle="Select Film Genre"
              buttonClassName="px-4 py-3 text-sm"
              options={genres.map((g) => ({ value: g, label: g }))}
            />
          </div>
        </div>

        {/* Reusable Location Selector */}
        <div className="p-5 rounded-2xl bg-neutral-950 border border-neutral-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-bold text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
              <MapPin size={14} /> Primary Location Profile
            </label>
            <button
              type="button"
              onClick={() => onOpenLocation()}
              className="text-xs text-violet-400 hover:text-violet-300 flex items-center gap-1 font-medium"
            >
              <Plus size={12} /> Create / Manage Locations
            </button>
          </div>

          <StudioSelect
            value={primaryLocationId}
            onChange={(val) => handleSelectPrimary(val)}
            ariaLabel="Primary Location Profile"
            dropdownTitle="Primary Location Profile"
            searchable={locations.length > 5}
            buttonClassName="bg-neutral-900 px-4 py-3 text-sm"
            options={locations.map((loc) => ({
              value: loc.id,
              label: loc.name,
              description: formatLocationLabel(loc),
              badge: loc.locationType,
            }))}
          />

          {primaryLocation && (
            <div className="flex items-start gap-3 p-3 rounded-xl bg-neutral-900/80 border border-neutral-800 text-xs">
              {primaryLocation.visualReferenceUrl && (
                <img
                  src={primaryLocation.visualReferenceUrl}
                  alt={primaryLocation.name}
                  className="w-16 h-16 rounded-lg object-cover shrink-0"
                />
              )}
              <div className="space-y-1 text-neutral-300 min-w-0">
                <p className="text-white font-semibold truncate">
                  Fidelity: <span className="text-amber-400 capitalize">{primaryLocation.locationFidelity}</span>
                </p>
                <p className="line-clamp-2 text-[11px] text-neutral-400">
                  {primaryLocation.architecturalStyle || primaryLocation.climateAndSeason}
                </p>
              </div>
            </div>
          )}

          {locations.length > 1 && (
            <div className="space-y-2 pt-1">
              <div className="text-[11px] text-neutral-400 font-medium">
                Secondary / Recurring Locations (optional multi-location series):
              </div>
              <div className="flex flex-wrap gap-2">
                {locations
                  .filter((l) => l.id !== primaryLocationId)
                  .map((loc) => {
                    const checked = secondaryLocationIds.includes(loc.id);
                    return (
                      <button
                        type="button"
                        key={loc.id}
                        onClick={() => toggleSecondary(loc.id)}
                        className={`px-3 py-1.5 rounded-lg border text-xs transition-colors ${
                          checked
                            ? 'bg-violet-600/25 border-violet-500/60 text-white'
                            : 'bg-neutral-900 border-neutral-800 text-neutral-400 hover:text-white'
                        }`}
                      >
                        {checked ? '✓ ' : '+ '}
                        {loc.city || loc.name}
                      </button>
                    );
                  })}
              </div>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider">
            Story Premise / Logline Idea *
          </label>
          <textarea
            required
            rows={4}
            value={premise}
            onChange={(e) => setPremise(e.target.value)}
            placeholder="Describe the core conflict, characters, and story arc..."
            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-4 text-white text-sm focus:outline-none focus:border-amber-500 transition-colors custom-scrollbar"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="space-y-2">
            <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider">
              Language / Accent
            </label>
            <input
              type="text"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-3 text-white text-sm"
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider">
              Target Duration
            </label>
            <input
              type="text"
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-3 text-white text-sm"
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider">
              Format Type
            </label>
            <StudioSelect
              value={episodeType}
              onChange={(val) => setEpisodeType(val as 'Standalone' | 'Episodic')}
              ariaLabel="Format Type"
              dropdownTitle="Production Format"
              buttonClassName="px-4 py-3 text-sm"
              options={[
                { value: 'Standalone', label: 'Standalone Film / Pilot' },
                { value: 'Episodic', label: 'Episodic Series (Multi-Part)' },
              ]}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider">
              Tone
            </label>
            <input
              type="text"
              value={tone}
              onChange={(e) => setTone(e.target.value)}
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-3 text-white text-sm"
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider">
              Visual Style
            </label>
            <input
              type="text"
              value={narrativeStyle}
              onChange={(e) => setNarrativeStyle(e.target.value)}
              className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-4 py-3 text-white text-sm"
            />
          </div>
        </div>

        <div className="pt-4 flex items-center justify-end gap-4 border-t border-neutral-800">
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className="px-6 py-3 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-white font-medium text-sm transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-8 py-3 rounded-xl bg-gradient-to-r from-amber-500 via-violet-600 to-indigo-600 text-white font-bold text-sm shadow-xl shadow-amber-500/20 hover:opacity-95 transition-all flex items-center gap-2"
          >
            <Wand2 size={18} /> Generate Grounded Film
          </button>
        </div>
      </form>
    </div>
  );
};
