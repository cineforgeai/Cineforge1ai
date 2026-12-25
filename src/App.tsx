import React, { useState, useEffect } from 'react';
import { ActiveTab, Project, LocationProfile, LocationRole } from './types';
import { INITIAL_PROJECTS } from './data/mockData';
import { INITIAL_LOCATIONS } from './data/initialLocations';
import { formatLocationLabel } from './utils/locationGrounding';
import { Sidebar } from './components/Sidebar';
import { TopNav } from './components/TopNav';
import { DashboardView } from './components/DashboardView';
import { NewFilmView } from './components/NewFilmView';
import { StoryStudioView } from './components/StoryStudioView';
import { CharacterStudioView } from './components/CharacterStudioView';
import { StoryboardStudioView } from './components/StoryboardStudioView';
import { VideoStudioView } from './components/VideoStudioView';
import { PosterStudioView } from './components/PosterStudioView';
import { VoiceStudioView } from './components/VoiceStudioView';
import { FilmEditorView } from './components/FilmEditorView';
import { LocationIntelligenceView } from './components/LocationIntelligenceView';
import { ProjectsView } from './components/ProjectsView';
import { CharacterLibraryView } from './components/CharacterLibraryView';
import { AssetLibraryView } from './components/AssetLibraryView';
import { ContentPlannerView } from './components/ContentPlannerView';
import { IntegrationsView } from './components/IntegrationsView';
import { SettingsView } from './components/SettingsView';
import { GitHubSetupWizard } from './components/GitHubSetupWizard';
import { saveSnapshotToIndexedDb } from './utils/idbStore';
import { fetchGitHubStatus, type GitHubStatusPayload } from './utils/githubClient';
import {
  driveApiFetch,
  getDriveAccessToken,
  initDriveAuth,
  subscribeDriveAuth,
  type DriveAuthState,
} from './utils/driveAuth';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [collapsed, setCollapsed] = useState(false);
  const [isDarkMode, setIsDarkMode] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationStatusText, setGenerationStatusText] = useState('');
  const [focusedLocationId, setFocusedLocationId] = useState<string | undefined>(undefined);
  const [driveAuth, setDriveAuth] = useState<DriveAuthState>({
    connected: false,
    reauthRequired: false,
    user: null,
  });
  const [driveSyncing, setDriveSyncing] = useState(false);
  const [githubStatus, setGithubStatus] = useState<GitHubStatusPayload | null>(null);
  const [githubWizardOpen, setGithubWizardOpen] = useState(false);

  // Reusable Location Profiles persisted across projects & episodes
  const [locations, setLocations] = useState<LocationProfile[]>(() => {
    const saved = localStorage.getItem('cineforge_locations');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch {
        return INITIAL_LOCATIONS;
      }
    }
    return INITIAL_LOCATIONS;
  });

  // Projects state persisted in localStorage
  const [projects, setProjects] = useState<Project[]>(() => {
    const saved = localStorage.getItem('cineforge_projects');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const existing = parsed.find((p: Project) => p.id === 'proj-the-last-gate');
          if (!existing) return [INITIAL_PROJECTS[0], ...parsed];
          if ((existing.videos?.length || 0) < (INITIAL_PROJECTS[0].videos?.length || 0)) {
            return parsed.map((p: Project) =>
              p.id === 'proj-the-last-gate' ? INITIAL_PROJECTS[0] : p
            );
          }
          return parsed;
        }
      } catch {
        return INITIAL_PROJECTS;
      }
    }
    return INITIAL_PROJECTS;
  });

  const [currentProject, setCurrentProject] = useState<Project>(() => projects[0] || INITIAL_PROJECTS[0]);

  useEffect(() => {
    try {
      localStorage.setItem('cineforge_locations', JSON.stringify(locations));
    } catch {
      // localStorage quota hit; IndexedDB snapshot below handles larger payloads.
    }
  }, [locations]);

  useEffect(() => {
    const unsubAuth = initDriveAuth();
    const unsubState = subscribeDriveAuth(setDriveAuth);
    void fetchGitHubStatus().then((s) => s && setGithubStatus(s));
    return () => {
      unsubAuth();
      unsubState();
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('cineforge_projects', JSON.stringify(projects));
    } catch {
      // localStorage quota hit; IndexedDB snapshot below handles larger payloads.
    }
    void saveSnapshotToIndexedDb(projects, locations);

    // Debounced auto-sync to Google Drive ONLY when connected with an active in-memory token
    if (!driveAuth.connected || !getDriveAccessToken() || !currentProject) return;
    const timer = window.setTimeout(async () => {
      try {
        const statusRes = await fetch('/api/drive/status');
        const statusJson = statusRes.ok ? await statusRes.json() : null;
        if (!statusJson?.preferences?.autoSyncEnabled) return;
        setDriveSyncing(true);
        await driveApiFetch('/api/drive/sync-project', {
          method: 'POST',
          body: JSON.stringify({
            project: currentProject,
            locations,
            includeEphemeralAssets: false,
          }),
        });
      } catch {
        // Non-blocking: UI surfaces pending/reconnect status honestly
      } finally {
        setDriveSyncing(false);
      }
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [projects, locations, driveAuth.connected, currentProject]);

  const handleRestoreProject = (restoredProject: Project, restoredLocations: LocationProfile[]) => {
    if (restoredLocations.length > 0) {
      setLocations((prev) => {
        const next = [...prev];
        for (const loc of restoredLocations) {
          if (loc?.id && !next.some((l) => l.id === loc.id)) {
            next.push(loc);
          }
        }
        return next;
      });
    }
    setProjects((prev) => [restoredProject, ...prev]);
    setCurrentProject(restoredProject);
  };

  const handleUpdateProject = (updated: Project) => {
    const newProjects = projects.map((p) => (p.id === updated.id ? updated : p));
    setProjects(newProjects);
    setCurrentProject(updated);
  };

  const handleAddProject = (newProj: Project) => {
    const newProjects = [newProj, ...projects];
    setProjects(newProjects);
    setCurrentProject(newProj);
  };

  const handleDeleteProject = (id: string) => {
    const filtered = projects.filter((p) => p.id !== id);
    setProjects(filtered);
    if (currentProject?.id === id) {
      setCurrentProject(filtered[0] || INITIAL_PROJECTS[0]);
    }
  };

  // Location CRUD + multi-location project assignment
  const handleSaveLocation = (loc: LocationProfile) => {
    setLocations((prev) => {
      const exists = prev.some((l) => l.id === loc.id);
      return exists ? prev.map((l) => (l.id === loc.id ? loc : l)) : [loc, ...prev];
    });
    // Sync project primary label/cover if this location is primary
    setProjects((prev) =>
      prev.map((p) =>
        p.primaryLocationId === loc.id
          ? {
              ...p,
              location: formatLocationLabel(loc),
              coverImage: loc.visualReferenceUrl || p.coverImage,
            }
          : p
      )
    );
    if (currentProject.primaryLocationId === loc.id) {
      setCurrentProject((prev) => ({
        ...prev,
        location: formatLocationLabel(loc),
        coverImage: loc.visualReferenceUrl || prev.coverImage,
      }));
    }
  };

  const handleDuplicateLocation = (loc: LocationProfile): LocationProfile => {
    const now = new Date().toISOString();
    const copy: LocationProfile = {
      ...JSON.parse(JSON.stringify(loc)),
      id: `loc-${Date.now()}`,
      name: `${loc.name} (Copy)`,
      createdAt: now,
      updatedAt: now,
    };
    setLocations((prev) => [copy, ...prev]);
    return copy;
  };

  const handleDeleteLocation = (id: string) => {
    setLocations((prev) => prev.filter((l) => l.id !== id));
    setProjects((prev) =>
      prev.map((p) => ({
        ...p,
        primaryLocationId: p.primaryLocationId === id ? undefined : p.primaryLocationId,
        locationAssignments: (p.locationAssignments || []).filter((a) => a.locationId !== id),
      }))
    );
  };

  const handleAssignLocationToProject = (
    projectId: string,
    locationId: string,
    role: LocationRole
  ) => {
    const loc = locations.find((l) => l.id === locationId);
    if (!loc) return;
    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== projectId) return p;
        const existing = (p.locationAssignments || []).filter((a) => a.locationId !== locationId);
        const nextAssignments = [{ locationId, role }, ...existing];
        const updated: Project = {
          ...p,
          locationAssignments: nextAssignments,
          primaryLocationId: role === 'primary' ? locationId : p.primaryLocationId || locationId,
          location: role === 'primary' ? formatLocationLabel(loc) : p.location,
          coverImage:
            role === 'primary' && loc.visualReferenceUrl ? loc.visualReferenceUrl : p.coverImage,
          updatedAt: new Date().toISOString(),
        };
        if (currentProject.id === projectId) {
          setCurrentProject(updated);
        }
        return updated;
      })
    );
  };

  const handleRemoveLocationFromProject = (projectId: string, locationId: string) => {
    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== projectId) return p;
        const updated: Project = {
          ...p,
          locationAssignments: (p.locationAssignments || []).filter((a) => a.locationId !== locationId),
          updatedAt: new Date().toISOString(),
        };
        if (currentProject.id === projectId) {
          setCurrentProject(updated);
        }
        return updated;
      })
    );
  };

  const handleOpenLocation = (locationId?: string) => {
    setFocusedLocationId(locationId);
    setActiveTab('location_intelligence');
  };

  const handleSyncFromServer = (data: { projects: Project[]; locations: LocationProfile[] }) => {
    if (Array.isArray(data.locations) && data.locations.length > 0) {
      setLocations(data.locations);
    }
    if (Array.isArray(data.projects) && data.projects.length > 0) {
      setProjects(data.projects);
      const stillExists = data.projects.find((p) => p.id === currentProject?.id);
      setCurrentProject(stillExists || data.projects[0]);
    }
  };

  const handleQuickStart = (templateTitle: string, genre: any, premise: string) => {
    const defaultLoc =
      templateTitle.toLowerCase().includes('folklore')
        ? locations.find((l) => l.id === 'loc-oyo-savannah') || locations[0]
        : locations.find((l) => l.id === 'loc-lagos-vi') || locations[0];
    const newProj: Project = {
      id: `proj-${Date.now()}`,
      title: templateTitle,
      genre,
      premise,
      location: defaultLoc ? formatLocationLabel(defaultLoc) : 'Global Setting',
      primaryLocationId: defaultLoc?.id,
      locationAssignments: defaultLoc ? [{ locationId: defaultLoc.id, role: 'primary' }] : [],
      episodes: [
        {
          id: `ep-${Date.now()}`,
          episodeNumber: 1,
          title: 'Episode 1',
          summary: premise.slice(0, 120),
          defaultLocationId: defaultLoc?.id,
        },
      ],
      targetAudience: 'Global streaming audiences',
      language: defaultLoc?.languageAndAccent || 'English',
      duration: '15 minutes',
      tone: 'Cinematic drama, high tension',
      narrativeStyle: 'Anamorphic 2.39:1, natural motivated lighting',
      episodeType: 'Standalone',
      logline: premise,
      synopsis: premise,
      detailedPlot: 'Detailed narrative arc...',
      characters: [],
      screenplay: [],
      sceneBreakdown: [],
      storyboards: [],
      videos: [],
      voices: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      coverImage:
        defaultLoc?.visualReferenceUrl ||
        'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=800&q=80',
    };
    handleAddProject(newProj);
    setActiveTab('story_studio');
  };

  return (
    <div
      className={`min-h-screen flex bg-neutral-950 text-neutral-100 font-sans antialiased selection:bg-amber-500 selection:text-neutral-950 ${
        isDarkMode ? 'dark' : ''
      }`}
    >
      <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} collapsed={collapsed} />

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <TopNav
          collapsed={collapsed}
          setCollapsed={setCollapsed}
          currentProject={currentProject}
          projects={projects}
          onSelectProject={setCurrentProject}
          isDarkMode={isDarkMode}
          setIsDarkMode={setIsDarkMode}
          isGenerating={isGenerating}
          generationStatusText={generationStatusText}
          driveStatus={
            driveSyncing
              ? 'syncing'
              : driveAuth.connected
              ? 'connected'
              : driveAuth.reauthRequired
              ? 'reauth'
              : 'local'
          }
          onOpenStorageSettings={() => setActiveTab('settings')}
        />

        <main className="flex-1 overflow-y-auto p-6 sm:p-8 custom-scrollbar">
          {activeTab === 'dashboard' && (
            <DashboardView
              currentProject={currentProject}
              projects={projects}
              setActiveTab={setActiveTab}
              onSelectProject={setCurrentProject}
              onQuickStart={handleQuickStart}
              onOpenGitHubWizard={() => setGithubWizardOpen(true)}
              githubStatus={githubStatus}
              driveConnected={driveAuth.connected}
            />
          )}

          {activeTab === 'new_film' && (
            <NewFilmView
              locations={locations}
              onAddProject={handleAddProject}
              setActiveTab={setActiveTab}
              onOpenLocation={handleOpenLocation}
              setIsGenerating={setIsGenerating}
              setGenerationStatusText={setGenerationStatusText}
            />
          )}

          {activeTab === 'story_studio' && (
            <StoryStudioView
              currentProject={currentProject}
              locations={locations}
              onUpdateProject={handleUpdateProject}
              onOpenLocation={handleOpenLocation}
              setIsGenerating={setIsGenerating}
              setGenerationStatusText={setGenerationStatusText}
            />
          )}

          {activeTab === 'character_studio' && (
            <CharacterStudioView
              currentProject={currentProject}
              locations={locations}
              onUpdateProject={handleUpdateProject}
              onOpenLocation={handleOpenLocation}
              setIsGenerating={setIsGenerating}
              setGenerationStatusText={setGenerationStatusText}
            />
          )}

          {activeTab === 'storyboard_studio' && (
            <StoryboardStudioView
              currentProject={currentProject}
              locations={locations}
              onUpdateProject={handleUpdateProject}
              onOpenLocation={handleOpenLocation}
              setIsGenerating={setIsGenerating}
              setGenerationStatusText={setGenerationStatusText}
            />
          )}

          {activeTab === 'video_studio' && (
            <VideoStudioView
              currentProject={currentProject}
              locations={locations}
              onUpdateProject={handleUpdateProject}
              onOpenLocation={handleOpenLocation}
              setIsGenerating={setIsGenerating}
              setGenerationStatusText={setGenerationStatusText}
            />
          )}

          {activeTab === 'poster_studio' && (
            <PosterStudioView
              currentProject={currentProject}
              locations={locations}
              onUpdateProject={handleUpdateProject}
              setIsGenerating={setIsGenerating}
              setGenerationStatusText={setGenerationStatusText}
            />
          )}

          {activeTab === 'voice_studio' && (
            <VoiceStudioView
              currentProject={currentProject}
              onUpdateProject={handleUpdateProject}
              setIsGenerating={setIsGenerating}
              setGenerationStatusText={setGenerationStatusText}
            />
          )}

          {activeTab === 'film_editor' && (
            <FilmEditorView currentProject={currentProject} locations={locations} />
          )}

          {activeTab === 'location_intelligence' && (
            <LocationIntelligenceView
              currentProject={currentProject}
              locations={locations}
              onSaveLocation={handleSaveLocation}
              onDeleteLocation={handleDeleteLocation}
              onDuplicateLocation={handleDuplicateLocation}
              onAssignLocationToProject={handleAssignLocationToProject}
              onRemoveLocationFromProject={handleRemoveLocationFromProject}
              onUpdateProject={handleUpdateProject}
              setIsGenerating={setIsGenerating}
              setGenerationStatusText={setGenerationStatusText}
              initialLocationId={focusedLocationId}
            />
          )}

          {activeTab === 'projects' && (
            <ProjectsView
              projects={projects}
              locations={locations}
              currentProject={currentProject}
              onSelectProject={setCurrentProject}
              onDeleteProject={handleDeleteProject}
              onRestoreProject={handleRestoreProject}
              setActiveTab={setActiveTab}
            />
          )}

          {activeTab === 'character_library' && <CharacterLibraryView projects={projects} />}

          {activeTab === 'asset_library' && (
            <AssetLibraryView
              projects={projects}
              locations={locations}
              onOpenLocation={handleOpenLocation}
            />
          )}

          {activeTab === 'content_planner' && <ContentPlannerView currentProject={currentProject} />}

          {activeTab === 'integrations' && (
            <IntegrationsView onSyncFromServer={handleSyncFromServer} />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              currentProject={currentProject}
              projects={projects}
              locations={locations}
              onRestoreProject={handleRestoreProject}
              onOpenIntegrations={() => setActiveTab('integrations')}
              onOpenGitHubWizard={() => setGithubWizardOpen(true)}
              githubStatus={githubStatus}
              onGitHubStatusChanged={setGithubStatus}
              driveConnected={driveAuth.connected}
            />
          )}
        </main>
      </div>

      <GitHubSetupWizard
        open={githubWizardOpen}
        onClose={() => setGithubWizardOpen(false)}
        onOpenStorageAndBackups={() => setActiveTab('settings')}
        onStatusChanged={setGithubStatus}
      />
    </div>
  );
}
