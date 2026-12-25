import React, { useEffect, useRef, useState } from 'react';
import {
  CastingCandidate,
  Character,
  CharacterAdditionalView,
  CharacterQualityReview,
  LocationProfile,
  Project,
} from '../types';
import { StudioModal, StudioSelect } from './ui/StudioDropdown';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  Flag,
  ImagePlus,
  Link2,
  Lock,
  MapPin,
  Maximize2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Unlock,
  Upload,
  User,
  Users,
} from 'lucide-react';

interface CharacterStudioViewProps {
  currentProject: Project;
  locations: LocationProfile[];
  onUpdateProject: (updated: Project) => void;
  onOpenLocation: (locationId?: string) => void;
  setIsGenerating: (val: boolean) => void;
  setGenerationStatusText: (text: string) => void;
}

const LIGHTING_PRESETS = [
  'Natural Daylight',
  'Studio Portrait',
  'Cinematic Practical',
  'Low-Light',
  'Night Environment',
];

const LENS_OPTIONS = ['35mm', '50mm', '85mm Portrait', '100mm Close-Up'];

const FRAMING_OPTIONS: Array<CharacterAdditionalView['framing']> = [
  'Close-Up',
  'Medium Portrait',
  'Three-Quarter',
  'Full-Body',
  'Profile',
  'Low-Light / Night',
];

const ROLE_OPTIONS = [
  'Protagonist',
  'Antagonist',
  'Supporting',
  'Mentor',
  'Recurring',
  'Cameo',
];

const QUALITY_CRITERIA: Array<{
  key: keyof Omit<CharacterQualityReview, 'assessmentMethod' | 'flaggedDefects' | 'reviewedAt'>;
  label: string;
  hint: string;
}> = [
  { key: 'facialAnatomy', label: 'Facial anatomy', hint: 'Balanced bone structure, brow, nose, cheeks, and jawline.' },
  { key: 'eyeAlignment', label: 'Eye alignment', hint: 'Natural gaze direction, eyelid folds, lashes, and catchlights.' },
  { key: 'teethAndLips', label: 'Teeth & lips', hint: 'Realistic lip texture, corners, and unretouched teeth if visible.' },
  { key: 'hairlineAndTexture', label: 'Hairline & texture', hint: 'Organic hairline transition, strand density, and flyaways.' },
  { key: 'skinPoresAndTexture', label: 'Skin pores & texture', hint: 'Visible natural pores and subtle variation; no plastic smoothing.' },
  { key: 'earStructure', label: 'Ear structure', hint: 'Plausible ear shape, folds, and attachment level.' },
  { key: 'neckProportions', label: 'Neck proportions', hint: 'Realistic neck width, tendon lines, and head attachment.' },
  { key: 'bodyAnatomy', label: 'Body anatomy', hint: 'Grounded head-to-body ratio, shoulders, posture, and weight.' },
  { key: 'handsAndFingers', label: 'Hands & fingers', hint: 'Proper finger count, joints, and proportions when visible.' },
  { key: 'photographicRealism', label: 'Photographic realism', hint: 'Consistent lens depth of field, grain, folds, and light falloff.' },
];

function createEmptyQualityReview(): CharacterQualityReview {
  return {
    facialAnatomy: false,
    eyeAlignment: false,
    teethAndLips: false,
    hairlineAndTexture: false,
    skinPoresAndTexture: false,
    earStructure: false,
    neckProportions: false,
    bodyAnatomy: false,
    handsAndFingers: false,
    photographicRealism: false,
    assessmentMethod: 'creator_manual_inspection',
    flaggedDefects: '',
    reviewedAt: new Date().toISOString(),
  };
}

function isValidImageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('/src/') ||
    trimmed.startsWith('/assets/') ||
    trimmed.startsWith('/api/assets/')
  );
}

type ImageSourceState = 'generated' | 'awaiting_upload' | 'uploaded_reference' | 'canonical_identity';

function getImageStateMeta(state: ImageSourceState): { label: string; className: string } {
  switch (state) {
    case 'generated':
      return {
        label: 'Generated Image',
        className: 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300',
      };
    case 'canonical_identity':
      return {
        label: 'Approved Canonical Identity',
        className: 'bg-emerald-600/90 border-emerald-400/50 text-white',
      };
    case 'uploaded_reference':
      return {
        label: 'Uploaded Reference Image',
        className: 'bg-sky-500/20 border-sky-500/40 text-sky-200',
      };
    case 'awaiting_upload':
    default:
      return {
        label: 'External Image Awaiting Upload',
        className: 'bg-amber-500/20 border-amber-500/40 text-amber-200',
      };
  }
}

async function compressImageToDataUrl(file: File, maxDim = 1280, quality = 0.82): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Could not read image file.'));
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Unsupported image format.'));
    el.src = dataUrl;
  });

  let { width, height } = img;
  if (width > maxDim || height > maxDim) {
    const scale = Math.min(maxDim / width, maxDim / height);
    width = Math.round(width * scale);
    height = Math.round(height * scale);
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;
  ctx.drawImage(img, 0, 0, width, height);

  const outputMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  return outputMime === 'image/png'
    ? canvas.toDataURL('image/png')
    : canvas.toDataURL('image/jpeg', quality);
}

async function uploadCompressedImage(file: File): Promise<{ url: string; storedOnServer: boolean }> {
  const compressedDataUrl = await compressImageToDataUrl(file);
  try {
    const res = await fetch('/api/assets/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: file.name,
        dataUrl: compressedDataUrl,
      }),
    });
    if (res.ok) {
      const json = await res.json();
      if (json.url) {
        return { url: json.url, storedOnServer: true };
      }
    }
  } catch {
    // Fall back to compressed client data URL when server upload is unavailable.
  }
  return { url: compressedDataUrl, storedOnServer: false };
}

type StudioSubTab = 'profile' | 'casting' | 'views' | 'quality';

export const CharacterStudioView: React.FC<CharacterStudioViewProps> = ({
  currentProject,
  locations,
  onUpdateProject,
  onOpenLocation,
  setIsGenerating,
  setGenerationStatusText,
}) => {
  const [selectedCharId, setSelectedCharId] = useState<string>(
    currentProject.characters?.[0]?.id || ''
  );
  const [subTab, setSubTab] = useState<StudioSubTab>('casting');
  const [isCreatingNew, setIsCreatingNew] = useState(false);

  // Create form
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('Protagonist');
  const [newAge, setNewAge] = useState('32');
  const [newGender, setNewGender] = useState('');
  const [newEthnicity, setNewEthnicity] = useState('');
  const [newBackground, setNewBackground] = useState('');
  const [newHomeLocationId, setNewHomeLocationId] = useState(
    currentProject.primaryLocationId || locations[0]?.id || ''
  );

  // Photographic settings
  const [lightingPreset, setLightingPreset] = useState('Natural Daylight');
  const [lensFocalLength, setLensFocalLength] = useState('85mm Portrait');
  const [shotFraming, setShotFraming] = useState<CharacterAdditionalView['framing']>('Medium Portrait');
  const [environmentStyle, setEnvironmentStyle] = useState('Authentic on-location background');

  // Additional view generator
  const [viewFraming, setViewFraming] = useState<CharacterAdditionalView['framing']>('Full-Body');
  const [viewLighting, setViewLighting] = useState('Natural Daylight');
  const [viewLens, setViewLens] = useState('50mm');
  const [viewNotes, setViewNotes] = useState('');

  // Feedback / overlays
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [providerNotice, setProviderNotice] = useState('');
  const [lightboxCandidate, setLightboxCandidate] = useState<CastingCandidate | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ title: string; subtitle: string; url: string; prompt?: string } | null>(null);
  const [flaggingCandidateId, setFlaggingCandidateId] = useState<string | null>(null);
  const [defectFeedback, setDefectFeedback] = useState('');
  const [urlInputTarget, setUrlInputTarget] = useState<{ kind: 'portrait' | 'fullBody' | 'candidate' | 'view'; id?: string } | null>(null);
  const [urlInputValue, setUrlInputValue] = useState('');
  const [renderingId, setRenderingId] = useState<string | null>(null);
  const [reviewDraft, setReviewDraft] = useState<CharacterQualityReview>(createEmptyQualityReview());
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number; currentName: string }>({
    current: 0,
    total: 0,
    currentName: '',
  });
  const [batchFailures, setBatchFailures] = useState<Array<{ charId: string; name: string; error: string }>>([]);
  const batchAbortRef = useRef<AbortController | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadTargetRef = useRef<{ kind: 'portrait' | 'fullBody' | 'candidate' | 'view'; id?: string } | null>(null);

  const selectedChar =
    currentProject.characters.find((c) => c.id === selectedCharId) ||
    currentProject.characters?.[0] ||
    null;

  useEffect(() => {
    if (!selectedChar && currentProject.characters.length > 0) {
      setSelectedCharId(currentProject.characters[0].id);
    } else if (selectedChar && selectedChar.id !== selectedCharId) {
      setSelectedCharId(selectedChar.id);
    }
  }, [currentProject.id, currentProject.characters.length]);

  useEffect(() => {
    if (!selectedChar) return;
    setReviewDraft(selectedChar.qualityReview || createEmptyQualityReview());
    if (selectedChar.photographicSettings) {
      setLightingPreset(selectedChar.photographicSettings.lightingPreset || 'Natural Daylight');
      setLensFocalLength(selectedChar.photographicSettings.lensFocalLength || '85mm Portrait');
      setShotFraming((selectedChar.photographicSettings.shotFraming as CharacterAdditionalView['framing']) || 'Medium Portrait');
      setEnvironmentStyle(selectedChar.photographicSettings.environmentStyle || 'Authentic on-location background');
    }
    setProviderNotice('');
  }, [selectedChar?.id]);

  const updateCharacterInProject = (charId: string, updater: (char: Character) => Character) => {
    const nextChars = currentProject.characters.map((c) => (c.id === charId ? updater(c) : c));
    onUpdateProject({
      ...currentProject,
      characters: nextChars,
      updatedAt: new Date().toISOString(),
    });
  };

  const showNotice = (msg: string) => {
    setNoticeMsg(msg);
    setTimeout(() => setNoticeMsg((prev) => (prev === msg ? '' : prev)), 5000);
  };

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const triggerFileUpload = (target: { kind: 'portrait' | 'fullBody' | 'candidate' | 'view'; id?: string }) => {
    uploadTargetRef.current = target;
    fileInputRef.current?.click();
  };

  const applyAttachedImage = (
    target: { kind: 'portrait' | 'fullBody' | 'candidate' | 'view'; id?: string },
    dataOrUrl: string,
    sourceLabel = 'Reference image attached.'
  ) => {
    if (!selectedChar) return;
    if (!isValidImageUrl(dataOrUrl)) {
      setErrorMsg('Please provide a valid https://, http://, /api/assets/, or image file reference.');
      return;
    }
    setErrorMsg('');
    if (target.kind === 'portrait') {
      updateCharacterInProject(selectedChar.id, (c) => ({
        ...c,
        portraitUrl: dataOrUrl,
        portraitSource: c.continuityLocked ? 'canonical_identity' : 'uploaded_reference',
      }));
      showNotice(sourceLabel);
    } else if (target.kind === 'fullBody') {
      updateCharacterInProject(selectedChar.id, (c) => ({
        ...c,
        fullBodyUrl: dataOrUrl,
        fullBodySource: 'uploaded_reference',
      }));
      showNotice(sourceLabel);
    } else if (target.kind === 'candidate' && target.id) {
      updateCharacterInProject(selectedChar.id, (c) => ({
        ...c,
        castingCandidates: (c.castingCandidates || []).map((cand) =>
          cand.id === target.id
            ? {
                ...cand,
                imageUrl: dataOrUrl,
                imageSource: c.canonicalCandidateId === target.id ? 'canonical_identity' : 'uploaded_reference',
              }
            : cand
        ),
        ...(c.canonicalCandidateId === target.id
          ? { portraitUrl: dataOrUrl, portraitSource: 'canonical_identity' as const }
          : {}),
      }));
      showNotice(sourceLabel);
    } else if (target.kind === 'view' && target.id) {
      updateCharacterInProject(selectedChar.id, (c) => ({
        ...c,
        additionalViews: (c.additionalViews || []).map((v) =>
          v.id === target.id ? { ...v, imageUrl: dataOrUrl } : v
        ),
      }));
      showNotice(sourceLabel);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = uploadTargetRef.current;
    e.target.value = '';
    if (!file || !target) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Please upload a valid image file (PNG, JPG, WebP).');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      setErrorMsg('Image exceeds 12 MB pre-compression limit.');
      return;
    }
    try {
      setErrorMsg('');
      const { url, storedOnServer } = await uploadCompressedImage(file);
      applyAttachedImage(
        target,
        url,
        storedOnServer
          ? 'Compressed & saved to local server disk (/api/assets/, $0.00).'
          : 'Compressed & attached to browser storage ($0.00).'
      );
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not process image upload.');
    }
  };

  const handleCreateNewCharacter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;

    const homeLoc = locations.find((l) => l.id === newHomeLocationId);
    setErrorMsg('');
    setIsGenerating(true);
    setGenerationStatusText(
      homeLoc
        ? `Creating casting dossier grounded in ${homeLoc.name}...`
        : `Creating casting dossier for ${newName}...`
    );

    try {
      const res = await fetch('/api/ai/character', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName.trim(),
          role: newRole,
          background: newBackground.trim() || currentProject.premise,
          genre: currentProject.genre,
          locationProfile: homeLoc,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Could not generate character dossier.');
      }
      const aiData = json.data || {};

      const newChar: Character = {
        id: `char-${Date.now()}`,
        projectId: currentProject.id,
        homeLocationId: newHomeLocationId || undefined,
        name: newName.trim(),
        role: newRole,
        age: newAge.trim() || '32',
        gender: newGender.trim() || 'Unspecified',
        ethnicity: newEthnicity.trim() || aiData.ethnicity || 'Regionally authentic',
        facialFeatures: aiData.facialFeatures || '',
        skinTone: 'Natural complexion',
        hairstyle: 'Natural authentic styling',
        eyeColor: 'Dark brown',
        wardrobe: aiData.wardrobe || 'Locally plausible wardrobe',
        personality: aiData.personalitySummary || 'Grounded, complex',
        voiceDescription: aiData.voiceProfile || homeLoc?.languageAndAccent || 'Natural cadence',
        backstory: newBackground.trim() || 'Connected to the story setting.',
        portraitUrl: '',
        continuityLocked: false,
        castingCandidates: [],
        additionalViews: [],
        photographicSettings: {
          lightingPreset,
          lensFocalLength,
          shotFraming,
          environmentStyle,
        },
      };

      onUpdateProject({
        ...currentProject,
        characters: [...(currentProject.characters || []), newChar],
        updatedAt: new Date().toISOString(),
      });
      setSelectedCharId(newChar.id);
      setSubTab('casting');
      setIsCreatingNew(false);
      setNewName('');
      setNewGender('');
      setNewEthnicity('');
      setNewBackground('');
      showNotice(`Created "${newChar.name}". Next, generate 4 distinct casting candidates.`);
    } catch (err: any) {
      setErrorMsg(err.message || 'Character dossier creation failed.');
    } finally {
      setIsGenerating(false);
      setGenerationStatusText('');
    }
  };

  const handleGenerateCandidates = async (replaceCandidate?: CastingCandidate, feedback?: string) => {
    if (!selectedChar) return;
    const homeLoc = locations.find((l) => l.id === selectedChar.homeLocationId || l.id === currentProject.primaryLocationId);
    const existing = selectedChar.castingCandidates || [];
    const excludeDescriptions = existing
      .filter((c) => !replaceCandidate || c.id !== replaceCandidate.id)
      .map((c) => `${c.label}: ${c.facialStructure} ${c.distinctiveFeatures}`.slice(0, 320));

    setErrorMsg('');
    setProviderNotice('');
    setIsGenerating(true);
    setGenerationStatusText(
      replaceCandidate
        ? `Regenerating distinct replacement for ${replaceCandidate.label}...`
        : `Casting 4 distinct photorealistic candidates for ${selectedChar.name}...`
    );

    try {
      const res = await fetch('/api/ai/casting-candidates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: selectedChar.name,
          role: selectedChar.role,
          age: selectedChar.age,
          gender: selectedChar.gender,
          ethnicity: selectedChar.ethnicity,
          background: `${selectedChar.personality}. ${selectedChar.backstory}`,
          genre: currentProject.genre,
          lightingPreset,
          lensFocalLength,
          shotFraming,
          environmentStyle,
          locationProfile: homeLoc,
          candidateCount: replaceCandidate ? 1 : 4,
          excludeDescriptions,
          defectFeedback: feedback || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Could not generate casting candidates.');
      }

      const now = new Date().toISOString();
      const incoming: CastingCandidate[] = (json.candidates || []).map((c: any, idx: number) => ({
        id: `cand-${Date.now()}-${idx}`,
        label: c.label || `Candidate ${String.fromCharCode(65 + idx)}`,
        ageAppearance: c.ageAppearance || selectedChar.age,
        facialStructure: c.facialStructure || '',
        distinctiveFeatures: c.distinctiveFeatures || '',
        naturalImperfections: c.naturalImperfections || '',
        skinTextureNote: c.skinTextureNote || '',
        hairAndHairline: c.hairAndHairline || '',
        bodyBuild: c.bodyBuild || '',
        wardrobeFit: c.wardrobeFit || '',
        lightingAndLens: c.lightingAndLens || `${lightingPreset} | ${lensFocalLength} | ${shotFraming}`,
        portraitPrompt: c.portraitPrompt || '',
        imageSource: 'awaiting_upload',
        status: 'candidate',
        createdAt: now,
      }));

      if (incoming.length === 0) {
        throw new Error('No casting candidates returned.');
      }

      updateCharacterInProject(selectedChar.id, (char) => {
        const nextList = replaceCandidate
          ? (char.castingCandidates || []).map((cand) =>
              cand.id === replaceCandidate.id ? { ...incoming[0], id: cand.id } : cand
            )
          : incoming;
        return {
          ...char,
          castingCandidates: nextList,
          photographicSettings: {
            lightingPreset,
            lensFocalLength,
            shotFraming,
            environmentStyle,
          },
        };
      });

      if (!json.imageProviderAvailable) {
        setProviderNotice(
          'Zero-Budget Mode ($0.00 max charge): 4 distinct casting concepts & copyable prompts are ready via free-tier Gemini text AI. Paid Gemini image models are hard-blocked — generate portraits externally for free and upload them here to lock canonical identity.'
        );
      }

      setFlaggingCandidateId(null);
      setDefectFeedback('');
      showNotice(
        replaceCandidate
          ? 'Replacement candidate prompt generated with distinct identity anchors.'
          : `Generated ${incoming.length} distinct casting prompts for ${selectedChar.name}.`
      );
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to generate casting candidates.');
    } finally {
      setIsGenerating(false);
      setGenerationStatusText('');
    }
  };

  const handleBatchGenerateCastPrompts = async (targetChars?: Character[]) => {
    const queue = (targetChars || currentProject.characters || []).filter(
      (c) => !(c.continuityLocked && (c.castingCandidates?.length || 0) > 0)
    );
    if (queue.length === 0) {
      showNotice('All cast members already have locked identities with casting prompts.');
      return;
    }

    const abortController = new AbortController();
    batchAbortRef.current = abortController;
    setBatchRunning(true);
    setBatchFailures([]);
    setErrorMsg('');
    setBatchProgress({ current: 0, total: queue.length, currentName: queue[0].name });

    const failures: Array<{ charId: string; name: string; error: string }> = [];
    let workingChars = [...(currentProject.characters || [])];

    for (let i = 0; i < queue.length; i++) {
      if (abortController.signal.aborted) {
        showNotice(`Batch stopped after ${i} of ${queue.length} cast members.`);
        break;
      }
      const char = queue[i];
      setBatchProgress({ current: i + 1, total: queue.length, currentName: char.name });
      const homeLoc = locations.find((l) => l.id === char.homeLocationId || l.id === currentProject.primaryLocationId);

      try {
        const res = await fetch('/api/ai/casting-candidates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: abortController.signal,
          body: JSON.stringify({
            name: char.name,
            role: char.role,
            age: char.age,
            gender: char.gender,
            ethnicity: char.ethnicity,
            background: `${char.personality}. ${char.backstory}`,
            genre: currentProject.genre,
            lightingPreset,
            lensFocalLength,
            shotFraming,
            environmentStyle,
            locationProfile: homeLoc,
            candidateCount: 4,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || `HTTP ${res.status}`);
        }
        const now = new Date().toISOString();
        const incoming: CastingCandidate[] = (json.candidates || []).map((c: any, idx: number) => ({
          id: `cand-${Date.now()}-${i}-${idx}`,
          label: c.label || `Candidate ${String.fromCharCode(65 + idx)}`,
          ageAppearance: c.ageAppearance || char.age,
          facialStructure: c.facialStructure || '',
          distinctiveFeatures: c.distinctiveFeatures || '',
          naturalImperfections: c.naturalImperfections || '',
          skinTextureNote: c.skinTextureNote || '',
          hairAndHairline: c.hairAndHairline || '',
          bodyBuild: c.bodyBuild || '',
          wardrobeFit: c.wardrobeFit || '',
          lightingAndLens: c.lightingAndLens || `${lightingPreset} | ${lensFocalLength} | ${shotFraming}`,
          portraitPrompt: c.portraitPrompt || '',
          imageSource: 'awaiting_upload',
          status: 'candidate',
          createdAt: now,
        }));

        workingChars = workingChars.map((existing) =>
          existing.id === char.id
            ? {
                ...existing,
                castingCandidates: incoming,
                photographicSettings: {
                  lightingPreset,
                  lensFocalLength,
                  shotFraming,
                  environmentStyle,
                },
              }
            : existing
        );

        onUpdateProject({
          ...currentProject,
          characters: workingChars,
          updatedAt: now,
        });
      } catch (err: any) {
        if (abortController.signal.aborted) break;
        failures.push({ charId: char.id, name: char.name, error: err?.message || 'Generation failed' });
      }
    }

    setBatchFailures(failures);
    setBatchRunning(false);
    batchAbortRef.current = null;
    if (!abortController.signal.aborted) {
      const okCount = queue.length - failures.length;
      showNotice(
        failures.length === 0
          ? `Batch complete: generated 4 casting prompts for all ${okCount} character(s) ($0.00).`
          : `Batch finished: ${okCount} succeeded, ${failures.length} failed. Retry failed entries anytime.`
      );
    }
  };

  const handleExportCastPromptsMarkdown = () => {
    const slug = currentProject.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'cineforge';
    const lines: string[] = [
      `# ${currentProject.title} — Cast Prompts & Canonical Continuity Pack`,
      '',
      `- **Mode:** Zero-Budget Operating Mode ($0.00 max charge)`,
      `- **Exported:** ${new Date().toISOString()}`,
      `- **Total Characters:** ${currentProject.characters?.length || 0}`,
      '',
    ];

    for (const c of currentProject.characters || []) {
      lines.push(`## ${c.name} (${c.role}, Age ${c.age})`);
      lines.push(`- **Continuity Locked:** ${c.continuityLocked ? 'Yes' : 'No'}`);
      lines.push(`- **Portrait State:** ${c.portraitSource || (c.portraitUrl ? 'uploaded_reference' : 'awaiting_upload')}`);
      lines.push(`- **Facial Features:** ${c.facialFeatures}`);
      lines.push(`- **Wardrobe:** ${c.wardrobe}`);
      lines.push(`- **Voice:** ${c.voiceDescription}`);
      lines.push('');
      if ((c.castingCandidates || []).length > 0) {
        lines.push('### Casting Candidates');
        for (const cand of c.castingCandidates || []) {
          lines.push(`- **${cand.label}** — Status: \`${cand.imageSource || 'awaiting_upload'}\``);
          lines.push(`  - Anatomy: ${cand.facialStructure}`);
          lines.push(`  - Imperfections: ${cand.naturalImperfections}`);
          lines.push('  ```text');
          lines.push(`  ${cand.portraitPrompt}`);
          lines.push('  ```');
        }
        lines.push('');
      }
      if ((c.additionalViews || []).length > 0) {
        lines.push('### Reference-Conditioned Views');
        for (const v of c.additionalViews || []) {
          lines.push(`- **${v.label}** (${v.framing} / ${v.lighting} / ${v.lens})`);
          lines.push('  ```text');
          lines.push(`  ${v.prompt}`);
          lines.push('  ```');
        }
        lines.push('');
      }
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}-cast-prompts.md`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice(`Exported ${slug}-cast-prompts.md.`);
  };

  const handleTryAiRender = async (
    prompt: string,
    target: { kind: 'candidate' | 'view'; id: string },
    referenceImageDataUrl?: string
  ) => {
    setErrorMsg('');
    setRenderingId(target.id);
    try {
      const res = await fetch('/api/ai/character-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          referenceImageDataUrl: referenceImageDataUrl?.startsWith('data:image/')
            ? referenceImageDataUrl
            : undefined,
        }),
      });
      const json = await res.json();
      if (json.available && json.imageUrl) {
        applyAttachedImage(target, json.imageUrl);
        showNotice(`Rendered via ${json.provider} (${json.model || 'image model'}).`);
      } else {
        setProviderNotice(
          json.reason ||
            'Direct image rendering is currently unavailable on this server. No stock portrait was substituted.'
        );
      }
    } catch (err: any) {
      setProviderNotice(err?.message || 'Unable to reach image rendering endpoint.');
    } finally {
      setRenderingId(null);
    }
  };

  const handleApproveCanonical = (candidate: CastingCandidate) => {
    if (!selectedChar) return;
    const hasImage = Boolean(candidate.imageUrl || selectedChar.portraitUrl);
    updateCharacterInProject(selectedChar.id, (c) => ({
      ...c,
      canonicalCandidateId: candidate.id,
      continuityLocked: true,
      facialFeatures: `${candidate.facialStructure}${candidate.distinctiveFeatures ? ` — ${candidate.distinctiveFeatures}` : ''}`,
      hairstyle: candidate.hairAndHairline || c.hairstyle,
      bodyType: candidate.bodyBuild || c.bodyType,
      wardrobe: candidate.wardrobeFit || c.wardrobe,
      portraitUrl: candidate.imageUrl || c.portraitUrl,
      portraitSource: hasImage ? 'canonical_identity' : 'awaiting_upload',
      castingCandidates: (c.castingCandidates || []).map((item) => ({
        ...item,
        status:
          item.id === candidate.id
            ? 'approved'
            : item.status === 'approved'
            ? 'candidate'
            : item.status,
        imageSource:
          item.id === candidate.id
            ? item.imageUrl
              ? 'canonical_identity'
              : 'awaiting_upload'
            : item.imageSource === 'canonical_identity'
            ? item.imageUrl
              ? 'uploaded_reference'
              : 'awaiting_upload'
            : item.imageSource,
      })),
    }));
    showNotice(`Locked "${candidate.label}" as canonical actor identity for ${selectedChar.name}.`);
  };

  const handleGenerateViewPlan = async () => {
    if (!selectedChar) return;
    const homeLoc = locations.find((l) => l.id === selectedChar.homeLocationId || l.id === currentProject.primaryLocationId);
    const canonicalCand = selectedChar.castingCandidates?.find(
      (c) => c.id === selectedChar.canonicalCandidateId
    );
    setErrorMsg('');
    setIsGenerating(true);
    setGenerationStatusText(`Building reference-conditioned ${viewFraming} view for ${selectedChar.name}...`);

    try {
      const res = await fetch('/api/ai/character-view', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          character: selectedChar,
          canonicalCandidate: canonicalCand,
          framing: viewFraming,
          lighting: viewLighting,
          lens: viewLens,
          locationProfile: homeLoc,
          notes: viewNotes,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Could not generate reference-conditioned view plan.');
      }

      const plan = json.viewPlan || {};
      const newView: CharacterAdditionalView = {
        id: `view-${Date.now()}`,
        label: plan.label || `${viewFraming} — ${viewLighting}`,
        framing: viewFraming,
        lighting: viewLighting,
        lens: viewLens,
        prompt: plan.prompt || '',
        conditionedOnCanonical: Boolean(plan.conditionedOnCanonical),
        createdAt: new Date().toISOString(),
      };

      updateCharacterInProject(selectedChar.id, (c) => ({
        ...c,
        additionalViews: [newView, ...(c.additionalViews || [])],
      }));

      if (!json.imageProviderAvailable) {
        setProviderNotice(
          `Reference-conditioned ${viewFraming} specification created. Attach the rendered image after generating with your image model, or enable server-side paid image rendering.`
        );
      }
      setViewNotes('');
      showNotice(`Added reference-conditioned ${viewFraming} view for ${selectedChar.name}.`);
    } catch (err: any) {
      setErrorMsg(err.message || 'View generation failed.');
    } finally {
      setIsGenerating(false);
      setGenerationStatusText('');
    }
  };

  const handleSaveQualityReview = () => {
    if (!selectedChar) return;
    const saved: CharacterQualityReview = {
      ...reviewDraft,
      assessmentMethod: 'creator_manual_inspection',
      reviewedAt: new Date().toISOString(),
    };
    updateCharacterInProject(selectedChar.id, (c) => ({
      ...c,
      qualityReview: saved,
    }));
    showNotice('Manual 10-point quality review saved.');
  };

  const handleDeleteCharacter = (id: string) => {
    const updatedChars = currentProject.characters.filter((c) => c.id !== id);
    onUpdateProject({
      ...currentProject,
      characters: updatedChars,
      updatedAt: new Date().toISOString(),
    });
    if (selectedChar?.id === id) {
      setSelectedCharId(updatedChars[0]?.id || '');
    }
  };

  const passedCount = QUALITY_CRITERIA.filter((item) => reviewDraft[item.key]).length;
  const canonicalCandidate = selectedChar?.castingCandidates?.find(
    (c) => c.id === selectedChar.canonicalCandidateId
  );

  return (
    <div className="space-y-6 animate-in fade-in duration-300 pb-12">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-neutral-900 border border-neutral-800 rounded-3xl p-6 shadow-xl">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-md bg-amber-500/20 text-amber-400 text-xs font-semibold">
              {currentProject.title}
            </span>
            <span className="text-xs text-neutral-400">• Casting Director Studio</span>
          </div>
          <h1 className="text-2xl font-extrabold text-white">Photorealistic Casting & Continuity</h1>
          <p className="text-xs text-neutral-400">
            Generate 4 distinct actor candidates, lock canonical identity, build reference-conditioned full-body views, and log manual 10-point anatomy checks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start md:self-auto shrink-0">
          {batchRunning ? (
            <button
              type="button"
              onClick={() => batchAbortRef.current?.abort()}
              className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs flex items-center gap-2"
            >
              <Square size={14} /> Cancel Batch ({batchProgress.current}/{batchProgress.total})
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleBatchGenerateCastPrompts()}
              className="px-4 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-amber-300 font-semibold text-xs flex items-center gap-2"
            >
              <Sparkles size={14} /> Generate All Cast (Prompts)
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCastPromptsMarkdown}
            className="px-3.5 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-emerald-300 font-semibold text-xs flex items-center gap-1.5"
          >
            <Download size={14} /> Export .md
          </button>
          <button
            type="button"
            onClick={async () => {
              try {
                const { downloadProjectZip } = await import('../utils/backupHelpers');
                const res = await downloadProjectZip(currentProject, locations);
                showNotice(
                  `Backup downloaded (${res.filename}) with ${res.embeddedAssetsCount} archived image(s). Keep ZIP off Cloud Run ephemeral disk.`
                );
              } catch (err: any) {
                setErrorMsg(err?.message || 'Backup ZIP download failed.');
              }
            }}
            className="px-3.5 py-2.5 rounded-xl bg-neutral-800 border border-neutral-700 hover:bg-neutral-700 text-sky-300 font-semibold text-xs flex items-center gap-1.5"
            title="Download full ZIP backup of project & actor portraits (recommended before major edits)"
          >
            <Download size={14} /> Backup .zip
          </button>
          <button
            type="button"
            onClick={() => setIsCreatingNew((prev) => !prev)}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 text-white font-semibold text-xs shadow-lg shadow-amber-500/20 hover:opacity-95 transition-all flex items-center gap-2"
          >
            <Plus size={16} /> New Character
          </button>
        </div>
      </div>

      {/* Batch Progress & Retry Bar */}
      {(batchRunning || batchFailures.length > 0) && (
        <div className="p-4 rounded-2xl bg-neutral-900 border border-neutral-700 space-y-2.5 text-xs">
          {batchRunning && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-neutral-200">
                <span className="font-semibold">
                  Generating casting prompts ($0.00 free tier): {batchProgress.currentName}
                </span>
                <span className="font-mono text-amber-300">
                  {batchProgress.current} / {batchProgress.total}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-neutral-950 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-amber-500 to-violet-500 transition-all"
                  style={{
                    width: `${batchProgress.total ? (batchProgress.current / batchProgress.total) * 100 : 0}%`,
                  }}
                />
              </div>
            </div>
          )}
          {batchFailures.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-rose-200">
              <span>
                {batchFailures.length} character(s) failed:{' '}
                {batchFailures.map((f) => `${f.name} (${f.error})`).join('; ')}
              </span>
              <button
                type="button"
                onClick={() =>
                  handleBatchGenerateCastPrompts(
                    currentProject.characters.filter((c) => batchFailures.some((f) => f.charId === c.id))
                  )
                }
                className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold text-[11px]"
              >
                Retry Failed
              </button>
            </div>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs flex items-center gap-2">
          <AlertTriangle size={14} className="shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {noticeMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-xs flex items-center gap-2">
          <CheckCircle2 size={14} className="shrink-0" />
          <span>{noticeMsg}</span>
        </div>
      )}

      {providerNotice && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/35 text-amber-200 text-xs flex items-start gap-2.5">
          <ShieldAlert size={16} className="shrink-0 mt-0.5 text-amber-400" />
          <div className="space-y-1">
            <div className="font-bold text-amber-300">Image Provider Status — Honest Mode</div>
            <p className="leading-relaxed text-amber-100/90">{providerNotice}</p>
          </div>
        </div>
      )}

      {/* Create Character Form */}
      {isCreatingNew && (
        <form
          onSubmit={handleCreateNewCharacter}
          className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-4 shadow-xl"
        >
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Sparkles size={16} className="text-amber-400" /> New Cast Member Brief
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="space-y-1">
              <label className="text-neutral-400">Character Name *</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Aisha Bello"
                className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-neutral-400">Role</label>
              <StudioSelect
                value={newRole}
                onChange={setNewRole}
                ariaLabel="Character Role"
                dropdownTitle="Character Role"
                options={ROLE_OPTIONS.map((r) => ({ value: r, label: r }))}
              />
            </div>
            <div className="space-y-1">
              <label className="text-neutral-400">Home / Recurring Location</label>
              <StudioSelect
                value={newHomeLocationId}
                onChange={setNewHomeLocationId}
                ariaLabel="Home Location"
                dropdownTitle="Home Location"
                searchable={locations.length > 5}
                options={[
                  { value: '', label: 'None' },
                  ...locations.map((l) => ({ value: l.id, label: l.name, description: l.city || l.country })),
                ]}
              />
            </div>
            <div className="space-y-1">
              <label className="text-neutral-400">Age / Range</label>
              <input
                type="text"
                value={newAge}
                onChange={(e) => setNewAge(e.target.value)}
                placeholder="e.g. 28"
                className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-neutral-400">Gender Presentation</label>
              <input
                type="text"
                value={newGender}
                onChange={(e) => setNewGender(e.target.value)}
                placeholder="e.g. Female / Male"
                className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-neutral-400">Ethnicity / Heritage</label>
              <input
                type="text"
                value={newEthnicity}
                onChange={(e) => setNewEthnicity(e.target.value)}
                placeholder="Matches location if blank"
                className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-2.5 text-white"
              />
            </div>
            <div className="md:col-span-3 space-y-1">
              <label className="text-neutral-400">Background, Personality & Visual Notes</label>
              <textarea
                rows={2}
                value={newBackground}
                onChange={(e) => setNewBackground(e.target.value)}
                placeholder="Describe personality, life history, occupation, and visual presence..."
                className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-white custom-scrollbar"
              />
            </div>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setIsCreatingNew(false)}
              className="px-4 py-2 rounded-xl bg-neutral-800 text-white text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-6 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold"
            >
              Create Cast Brief
            </button>
          </div>
        </form>
      )}

      {/* Main Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Cast Sidebar */}
        <div className="xl:col-span-3 space-y-3">
          <h3 className="text-xs font-bold text-neutral-400 uppercase tracking-wider px-1 flex items-center gap-1.5">
            <Users size={13} /> Project Cast ({currentProject.characters?.length || 0})
          </h3>
          <div className="space-y-2">
            {currentProject.characters?.length === 0 ? (
              <div className="text-xs text-neutral-400 p-5 bg-neutral-900 border border-neutral-800 rounded-2xl">
                No characters yet. Click <strong>New Character</strong> to begin casting.
              </div>
            ) : (
              currentProject.characters.map((char) => {
                const isSelected = selectedChar?.id === char.id;
                const revPassed = char.qualityReview
                  ? QUALITY_CRITERIA.filter((k) => char.qualityReview?.[k.key]).length
                  : null;
                return (
                  <div
                    key={char.id}
                    onClick={() => setSelectedCharId(char.id)}
                    className={`p-3 rounded-2xl border cursor-pointer transition-all flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'bg-violet-600/20 border-violet-500/50 shadow-lg shadow-violet-900/20'
                        : 'bg-neutral-900 border-neutral-800 hover:border-neutral-700'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {char.portraitUrl ? (
                        <img
                          src={char.portraitUrl}
                          alt={char.name}
                          referrerPolicy="no-referrer"
                          className="w-12 h-12 rounded-xl object-cover shrink-0 border border-neutral-700"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-xl bg-neutral-950 border border-dashed border-neutral-700 flex items-center justify-center text-neutral-500 shrink-0">
                          <User size={18} />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h4 className="font-bold text-white text-sm truncate">{char.name}</h4>
                          {char.continuityLocked && (
                            <span title="Canonical identity locked" className="inline-flex shrink-0">
                              <Lock size={11} className="text-emerald-400" />
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-amber-400 truncate">
                          {char.role} • Age {char.age}
                        </p>
                        <div className="text-[10px] text-neutral-400 flex items-center gap-2 mt-0.5">
                          <span>{char.castingCandidates?.length || 0} cast</span>
                          {revPassed !== null && (
                            <span className={revPassed === 10 ? 'text-emerald-400' : 'text-amber-300'}>
                              QA {revPassed}/10
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteCharacter(char.id);
                      }}
                      className="p-2 text-neutral-500 hover:text-rose-400 transition-colors shrink-0"
                      aria-label={`Delete ${char.name}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Workspace */}
        <div className="xl:col-span-9 space-y-5">
          {selectedChar ? (
            <>
              {/* Character Hero Banner */}
              <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-5 shadow-2xl">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="relative shrink-0">
                      {selectedChar.portraitUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxImage({
                              title: `${selectedChar.name} — Canonical Portrait`,
                              subtitle: `${selectedChar.role} • ${selectedChar.ethnicity}`,
                              url: selectedChar.portraitUrl,
                            })
                          }
                          className="block rounded-2xl overflow-hidden border-2 border-amber-500/40 hover:border-amber-400 transition-colors"
                        >
                          <img
                            src={selectedChar.portraitUrl}
                            alt={selectedChar.name}
                            referrerPolicy="no-referrer"
                            className="w-20 h-20 object-cover"
                          />
                        </button>
                      ) : (
                        <div className="w-20 h-20 rounded-2xl bg-neutral-950 border border-dashed border-neutral-700 flex flex-col items-center justify-center text-neutral-500 text-[10px] gap-1">
                          <User size={22} />
                          <span>No Photo</span>
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-2xl font-bold text-white truncate">{selectedChar.name}</h2>
                        <span className="px-2.5 py-0.5 rounded-md bg-amber-500/20 text-amber-400 text-xs font-semibold">
                          {selectedChar.role}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase inline-flex items-center gap-1 border ${
                            selectedChar.continuityLocked
                              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                              : 'bg-neutral-800 border-neutral-700 text-neutral-400'
                          }`}
                        >
                          {selectedChar.continuityLocked ? <Lock size={10} /> : <Unlock size={10} />}
                          {selectedChar.continuityLocked ? 'Canonical Lock Active' : 'Unlocked'}
                        </span>
                        {(() => {
                          const state: ImageSourceState =
                            selectedChar.portraitSource ||
                            (selectedChar.portraitUrl
                              ? selectedChar.continuityLocked
                                ? 'canonical_identity'
                                : 'uploaded_reference'
                              : 'awaiting_upload');
                          const meta = getImageStateMeta(state);
                          return (
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${meta.className}`}
                            >
                              {meta.label}
                            </span>
                          );
                        })()}
                      </div>
                      <p className="text-xs text-neutral-400">
                        {selectedChar.ethnicity} • Age {selectedChar.age} • {selectedChar.gender}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => triggerFileUpload({ kind: 'portrait' })}
                          className="px-2.5 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-[11px] font-medium inline-flex items-center gap-1"
                        >
                          <Upload size={11} /> Upload Portrait
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setUrlInputTarget({ kind: 'portrait' });
                            setUrlInputValue(selectedChar.portraitUrl || '');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-[11px] font-medium inline-flex items-center gap-1"
                        >
                          <Link2 size={11} /> Portrait URL
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            updateCharacterInProject(selectedChar.id, (c) => ({
                              ...c,
                              continuityLocked: !c.continuityLocked,
                            }))
                          }
                          className="px-2.5 py-1 rounded-lg bg-neutral-950 border border-neutral-700 hover:border-emerald-500/50 text-neutral-200 text-[11px] font-medium inline-flex items-center gap-1"
                        >
                          {selectedChar.continuityLocked ? <Unlock size={11} /> : <Lock size={11} />}
                          {selectedChar.continuityLocked ? 'Unlock Identity' : 'Lock Identity'}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Home Location Strip */}
                <div className="p-3.5 rounded-2xl bg-neutral-950 border border-neutral-800 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 text-neutral-300">
                    <MapPin size={14} className="text-amber-400" />
                    <span className="font-semibold text-white">Home / Continuity Location:</span>
                  </div>
                  <div className="flex items-center gap-2 min-w-[220px]">
                    <StudioSelect
                      value={selectedChar.homeLocationId || ''}
                      onChange={(val) =>
                        updateCharacterInProject(selectedChar.id, (c) => ({
                          ...c,
                          homeLocationId: val || undefined,
                        }))
                      }
                      ariaLabel="Recurring Home Location"
                      dropdownTitle="Recurring Home Location"
                      searchable={locations.length > 5}
                      className="flex-1"
                      buttonClassName="bg-neutral-900 border-neutral-700 px-3 py-1.5 text-xs"
                      options={[
                        { value: '', label: 'Unassigned' },
                        ...locations.map((l) => ({ value: l.id, label: l.name, description: l.city || l.country })),
                      ]}
                    />
                    {selectedChar.homeLocationId && (
                      <button
                        type="button"
                        onClick={() => onOpenLocation(selectedChar.homeLocationId)}
                        className="text-violet-400 hover:underline text-xs shrink-0"
                      >
                        Open
                      </button>
                    )}
                  </div>
                </div>

                {/* Sub-tabs */}
                <div className="flex flex-wrap items-center gap-2 border-t border-neutral-800 pt-4">
                  {[
                    { id: 'casting' as const, label: `4-Candidate Casting (${selectedChar.castingCandidates?.length || 0})`, icon: <Users size={13} /> },
                    { id: 'views' as const, label: `Full-Body & Views (${selectedChar.additionalViews?.length || 0})`, icon: <Camera size={13} /> },
                    { id: 'quality' as const, label: `10-Point QA (${passedCount}/10)`, icon: <ClipboardCheck size={13} /> },
                    { id: 'profile' as const, label: 'Dossier & Voice', icon: <User size={13} /> },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setSubTab(tab.id)}
                      className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-all inline-flex items-center gap-1.5 ${
                        subTab === tab.id
                          ? 'bg-violet-600 text-white shadow-md shadow-violet-600/30'
                          : 'bg-neutral-950 border border-neutral-800 text-neutral-400 hover:text-white'
                      }`}
                    >
                      {tab.icon} {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* SUBTAB: 4-CANDIDATE CASTING */}
              {subTab === 'casting' && (
                <div className="space-y-5">
                  <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-5 space-y-4 shadow-xl">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-bold text-white">Photographic Casting Controls</h3>
                        <p className="text-[11px] text-neutral-400">
                          Generates 4 genuinely distinct fictional actors with real skin pores, asymmetry, hairline variance, and zero airbrush clichés.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleGenerateCandidates()}
                        className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 text-white font-bold text-xs shadow-lg shadow-amber-500/20 hover:opacity-95 transition-all flex items-center gap-2 shrink-0"
                      >
                        <Sparkles size={14} /> Generate 4 Distinct Candidates
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      <div className="space-y-1">
                        <label className="text-neutral-400">Lighting Preset</label>
                        <StudioSelect
                          value={lightingPreset}
                          onChange={setLightingPreset}
                          ariaLabel="Lighting Preset"
                          dropdownTitle="Lighting Preset"
                          options={LIGHTING_PRESETS.map((l) => ({ value: l, label: l }))}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-neutral-400">Lens Focal Length</label>
                        <StudioSelect
                          value={lensFocalLength}
                          onChange={setLensFocalLength}
                          ariaLabel="Lens Focal Length"
                          dropdownTitle="Lens Focal Length"
                          options={LENS_OPTIONS.map((l) => ({ value: l, label: l }))}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-neutral-400">Shot Framing</label>
                        <StudioSelect
                          value={shotFraming}
                          onChange={(val) => setShotFraming(val as CharacterAdditionalView['framing'])}
                          ariaLabel="Shot Framing"
                          dropdownTitle="Shot Framing"
                          options={FRAMING_OPTIONS.map((f) => ({ value: f, label: f }))}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-neutral-400">Environment Style</label>
                        <input
                          type="text"
                          value={environmentStyle}
                          onChange={(e) => setEnvironmentStyle(e.target.value)}
                          className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2.5 text-white text-xs"
                        />
                      </div>
                    </div>
                  </div>

                  {!selectedChar.castingCandidates || selectedChar.castingCandidates.length === 0 ? (
                    <div className="text-center py-16 bg-neutral-900 border border-dashed border-neutral-700 rounded-3xl space-y-3 px-6">
                      <Users size={36} className="mx-auto text-neutral-600" />
                      <h4 className="text-sm font-bold text-white">No casting candidates generated yet</h4>
                      <p className="text-xs text-neutral-400 max-w-md mx-auto">
                        Click <strong>Generate 4 Distinct Candidates</strong> above to create four anatomically distinct actor identities with full camera & lighting prompts.
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      {selectedChar.castingCandidates.map((cand) => {
                        const isCanonical = selectedChar.canonicalCandidateId === cand.id;
                        const isFlagging = flaggingCandidateId === cand.id;
                        return (
                          <div
                            key={cand.id}
                            className={`bg-neutral-900 border rounded-3xl overflow-hidden shadow-xl flex flex-col ${
                              isCanonical ? 'border-emerald-500/70 ring-1 ring-emerald-500/40' : 'border-neutral-800'
                            }`}
                          >
                            {/* Visual Area */}
                            <div className="relative h-64 bg-neutral-950 border-b border-neutral-800 flex items-center justify-center overflow-hidden">
                              {cand.imageUrl ? (
                                <img
                                  src={cand.imageUrl}
                                  alt={cand.label}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover object-top"
                                />
                              ) : (
                                <div className="text-center px-6 space-y-2">
                                  <ImagePlus size={30} className="mx-auto text-neutral-600" />
                                  <p className="text-[11px] font-semibold text-neutral-300">
                                    Portrait Image Not Rendered Yet
                                  </p>
                                  <p className="text-[10px] text-neutral-500 max-w-xs mx-auto">
                                    Copy prompt below to render externally, upload your image, or test direct server rendering. No stock placeholder used.
                                  </p>
                                </div>
                              )}
                              {(() => {
                                const state: ImageSourceState =
                                  cand.imageSource ||
                                  (cand.imageUrl
                                    ? isCanonical
                                      ? 'canonical_identity'
                                      : 'uploaded_reference'
                                    : 'awaiting_upload');
                                const meta = getImageStateMeta(state);
                                return (
                                  <div
                                    className={`absolute top-3 left-3 px-2.5 py-1 rounded-lg border text-[10px] font-bold flex items-center gap-1 shadow-lg ${meta.className}`}
                                  >
                                    {isCanonical && <Lock size={11} />}
                                    <span>{meta.label}</span>
                                  </div>
                                );
                              })()}
                              <button
                                type="button"
                                onClick={() => setLightboxCandidate(cand)}
                                className="absolute top-3 right-3 px-2.5 py-1.5 rounded-lg bg-neutral-950/90 border border-neutral-700 text-white text-[10px] font-semibold flex items-center gap-1 hover:bg-neutral-800"
                              >
                                <Maximize2 size={11} /> Inspect
                              </button>
                            </div>

                            {/* Details */}
                            <div className="p-5 space-y-3 text-xs flex-1 flex flex-col justify-between">
                              <div className="space-y-2">
                                <div className="flex items-start justify-between gap-2">
                                  <h4 className="font-bold text-white text-sm leading-snug">{cand.label}</h4>
                                  <span className="shrink-0 text-[10px] px-2 py-0.5 rounded bg-neutral-800 text-neutral-300">
                                    Age {cand.ageAppearance}
                                  </span>
                                </div>
                                <p className="text-[11px] text-neutral-300">
                                  <strong className="text-amber-400">Facial Anatomy:</strong> {cand.facialStructure}
                                </p>
                                <p className="text-[11px] text-neutral-300">
                                  <strong className="text-violet-400">Natural Imperfections:</strong> {cand.naturalImperfections}
                                </p>
                                <p className="text-[11px] text-neutral-400">
                                  <strong className="text-neutral-200">Build:</strong> {cand.bodyBuild}
                                </p>
                                <p className="text-[11px] text-neutral-400">
                                  <strong className="text-neutral-200">Hairline:</strong> {cand.hairAndHairline}
                                </p>
                                <div className="p-2.5 rounded-xl bg-neutral-950 border border-neutral-800 font-mono text-[10px] text-neutral-300 max-h-24 overflow-y-auto custom-scrollbar">
                                  {cand.portraitPrompt}
                                </div>
                              </div>

                              {/* Actions */}
                              <div className="space-y-2 pt-2 border-t border-neutral-800">
                                <div className="flex flex-wrap gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleApproveCanonical(cand)}
                                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                                      isCanonical
                                        ? 'bg-emerald-600/25 border border-emerald-500/50 text-emerald-300'
                                        : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                                    }`}
                                  >
                                    <Check size={12} /> {isCanonical ? 'Canonical Selected' : 'Select Canonical'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => triggerFileUpload({ kind: 'candidate', id: cand.id })}
                                    className="px-2.5 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-[11px] inline-flex items-center gap-1"
                                  >
                                    <Upload size={11} /> Upload
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setUrlInputTarget({ kind: 'candidate', id: cand.id });
                                      setUrlInputValue(cand.imageUrl || '');
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-[11px] inline-flex items-center gap-1"
                                  >
                                    <Link2 size={11} /> URL
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(cand.id, cand.portraitPrompt)}
                                    className="px-2.5 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-[11px] inline-flex items-center gap-1"
                                  >
                                    {copiedKey === cand.id ? <CheckCircle2 size={11} className="text-emerald-400" /> : <Copy size={11} />}
                                    Prompt
                                  </button>
                                  <button
                                    type="button"
                                    disabled={renderingId === cand.id}
                                    onClick={() =>
                                      handleTryAiRender(cand.portraitPrompt, { kind: 'candidate', id: cand.id })
                                    }
                                    className="px-2.5 py-1.5 rounded-lg bg-violet-600/25 border border-violet-500/40 hover:bg-violet-600/40 text-violet-200 text-[11px] inline-flex items-center gap-1 disabled:opacity-50"
                                  >
                                    <Sparkles size={11} />
                                    {renderingId === cand.id ? 'Checking…' : 'Check Image Provider'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setFlaggingCandidateId(isFlagging ? null : cand.id);
                                      setDefectFeedback(cand.defectNotes || '');
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg bg-neutral-800 hover:text-amber-300 text-neutral-400 text-[11px] inline-flex items-center gap-1"
                                  >
                                    <Flag size={11} /> Replace
                                  </button>
                                </div>

                                {isFlagging && (
                                  <div className="p-3 rounded-xl bg-neutral-950 border border-amber-500/30 space-y-2">
                                    <label className="text-[10px] font-semibold text-amber-300 block">
                                      What should change in the replacement candidate?
                                    </label>
                                    <input
                                      type="text"
                                      value={defectFeedback}
                                      onChange={(e) => setDefectFeedback(e.target.value)}
                                      placeholder="e.g. Less polished skin, stronger jaw, older build..."
                                      className="w-full bg-neutral-900 border border-neutral-700 rounded-lg px-2.5 py-1.5 text-[11px] text-white"
                                    />
                                    <div className="flex justify-end gap-2">
                                      <button
                                        type="button"
                                        onClick={() => setFlaggingCandidateId(null)}
                                        className="px-2.5 py-1 rounded-lg bg-neutral-800 text-neutral-300 text-[10px]"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleGenerateCandidates(cand, defectFeedback)}
                                        className="px-3 py-1 rounded-lg bg-amber-500 text-neutral-950 font-bold text-[10px] inline-flex items-center gap-1"
                                      >
                                        <RefreshCw size={10} /> Regenerate Distinct
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* SUBTAB: FACE-TO-PHYSIQUE FULL-BODY & ADDITIONAL VIEWS */}
              {subTab === 'views' && (
                <div className="space-y-5">
                  <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-5 space-y-4 shadow-xl">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <h3 className="text-sm font-bold text-white">Face-to-Physique Reference Conditioning</h3>
                        <p className="text-[11px] text-neutral-400">
                          Builds full-body, three-quarter, profile, and low-light views strictly anchored to the canonical actor's facial anatomy, hairline, skin tone, and build.
                        </p>
                        <div className="text-[11px] text-emerald-300 flex items-center gap-1.5 pt-0.5">
                          <Lock size={11} />
                          {canonicalCandidate
                            ? `Anchored to canonical candidate: ${canonicalCandidate.label}`
                            : selectedChar.portraitUrl
                            ? 'Anchored to attached canonical portrait image.'
                            : 'Text identity lock only — approve a casting candidate or upload a portrait first for visual conditioning.'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleGenerateViewPlan}
                        className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 text-white font-bold text-xs flex items-center gap-1.5 shrink-0"
                      >
                        <Camera size={14} /> Build Conditioned View
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <div className="space-y-1">
                        <label className="text-neutral-400">Framing</label>
                        <StudioSelect
                          value={viewFraming}
                          onChange={(val) => setViewFraming(val as CharacterAdditionalView['framing'])}
                          ariaLabel="View Framing"
                          dropdownTitle="Reference Framing"
                          options={FRAMING_OPTIONS.map((f) => ({ value: f, label: f }))}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-neutral-400">Lighting</label>
                        <StudioSelect
                          value={viewLighting}
                          onChange={setViewLighting}
                          ariaLabel="View Lighting"
                          dropdownTitle="Reference Lighting"
                          options={LIGHTING_PRESETS.map((l) => ({ value: l, label: l }))}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-neutral-400">Lens Focal Length</label>
                        <StudioSelect
                          value={viewLens}
                          onChange={setViewLens}
                          ariaLabel="View Lens"
                          dropdownTitle="Reference Lens"
                          options={LENS_OPTIONS.map((l) => ({ value: l, label: l }))}
                        />
                      </div>
                      <div className="sm:col-span-3 space-y-1">
                        <label className="text-neutral-400">Pose / Action / Wardrobe Notes</label>
                        <input
                          type="text"
                          value={viewNotes}
                          onChange={(e) => setViewNotes(e.target.value)}
                          placeholder="e.g. Standing full-body relaxed stance, hands naturally visible at sides, sandals on dusty ochre lane..."
                          className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3 py-2.5 text-white text-xs"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Primary Full-Body Slot */}
                  <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-4">
                      {selectedChar.fullBodyUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxImage({
                              title: `${selectedChar.name} — Canonical Full-Body Reference`,
                              subtitle: selectedChar.bodyType || 'Locked full-body proportion reference',
                              url: selectedChar.fullBodyUrl!,
                            })
                          }
                          className="rounded-xl overflow-hidden border border-neutral-700 shrink-0"
                        >
                          <img
                            src={selectedChar.fullBodyUrl}
                            alt={`${selectedChar.name} full body`}
                            referrerPolicy="no-referrer"
                            className="w-16 h-20 object-cover"
                          />
                        </button>
                      ) : (
                        <div className="w-16 h-20 rounded-xl bg-neutral-950 border border-dashed border-neutral-700 flex items-center justify-center text-neutral-500 text-[10px] text-center px-1 shrink-0">
                          Full-Body
                        </div>
                      )}
                      <div className="space-y-1 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-bold text-white">Canonical Full-Body Reference</h4>
                          {(() => {
                            const state: ImageSourceState =
                              selectedChar.fullBodySource ||
                              (selectedChar.fullBodyUrl ? 'uploaded_reference' : 'awaiting_upload');
                            const meta = getImageStateMeta(state);
                            return (
                              <span className={`px-2 py-0.5 rounded border text-[9px] font-semibold ${meta.className}`}>
                                {meta.label}
                              </span>
                            );
                          })()}
                        </div>
                        <p className="text-neutral-400 text-[11px]">
                          Used across Storyboard Studio, Video Studio, and MCP continuity references.
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => triggerFileUpload({ kind: 'fullBody' })}
                        className="px-3 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs inline-flex items-center gap-1"
                      >
                        <Upload size={12} /> Upload Full-Body
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setUrlInputTarget({ kind: 'fullBody' });
                          setUrlInputValue(selectedChar.fullBodyUrl || '');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs inline-flex items-center gap-1"
                      >
                        <Link2 size={12} /> URL
                      </button>
                    </div>
                  </div>

                  {/* Generated Additional Views */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {(selectedChar.additionalViews || []).map((view) => (
                      <div key={view.id} className="bg-neutral-900 border border-neutral-800 rounded-3xl p-5 space-y-3 text-xs shadow-xl">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h4 className="font-bold text-white">{view.label}</h4>
                            <p className="text-[11px] text-neutral-400">
                              {view.framing} • {view.lighting} • {view.lens}
                            </p>
                          </div>
                          {view.conditionedOnCanonical && (
                            <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-semibold shrink-0">
                              Conditioned
                            </span>
                          )}
                        </div>
                        {view.imageUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxImage({
                                title: view.label,
                                subtitle: `${view.framing} • ${view.lighting}`,
                                url: view.imageUrl!,
                                prompt: view.prompt,
                              })
                            }
                            className="block w-full h-48 rounded-2xl overflow-hidden bg-neutral-950 border border-neutral-800"
                          >
                            <img
                              src={view.imageUrl}
                              alt={view.label}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover object-top"
                            />
                          </button>
                        )}
                        <div className="p-2.5 rounded-xl bg-neutral-950 border border-neutral-800 font-mono text-[10px] text-neutral-300 max-h-28 overflow-y-auto custom-scrollbar">
                          {view.prompt}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => triggerFileUpload({ kind: 'view', id: view.id })}
                            className="px-2.5 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-[11px] inline-flex items-center gap-1"
                          >
                            <Upload size={11} /> Upload
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopy(view.id, view.prompt)}
                            className="px-2.5 py-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-[11px] inline-flex items-center gap-1"
                          >
                            {copiedKey === view.id ? <CheckCircle2 size={11} className="text-emerald-400" /> : <Copy size={11} />}
                            Copy Prompt
                          </button>
                          <button
                            type="button"
                            disabled={renderingId === view.id}
                            onClick={() =>
                              handleTryAiRender(
                                view.prompt,
                                { kind: 'view', id: view.id },
                                selectedChar.portraitUrl
                              )
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-violet-600/25 border border-violet-500/40 text-violet-200 text-[11px] inline-flex items-center gap-1"
                          >
                            <Sparkles size={11} /> Check Image Provider
                          </button>
                          {view.imageUrl && view.framing === 'Full-Body' && (
                            <button
                              type="button"
                              onClick={() => {
                                updateCharacterInProject(selectedChar.id, (c) => ({
                                  ...c,
                                  fullBodyUrl: view.imageUrl,
                                }));
                                showNotice('Set as canonical full-body reference.');
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold"
                            >
                              Set Full-Body Ref
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* SUBTAB: 10-POINT MANUAL QUALITY REVIEW */}
              {subTab === 'quality' && (
                <div className="bg-neutral-900 border border-neutral-800 rounded-3xl p-6 space-y-5 shadow-xl">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <h3 className="text-sm font-bold text-white flex items-center gap-2">
                        <ClipboardCheck size={16} className="text-amber-400" /> 10-Point Character Quality Review
                      </h3>
                      <p className="text-xs text-neutral-400">
                        Creator Manual Inspection — no automated computer-vision or identity-similarity scoring is executed on this server.
                      </p>
                    </div>
                    <div className="text-right">
                      <div className={`text-lg font-extrabold ${passedCount === 10 ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {passedCount} / 10 Passed
                      </div>
                      <div className="w-36 h-1.5 bg-neutral-800 rounded-full overflow-hidden mt-1">
                        <div
                          className={`h-full transition-all ${passedCount === 10 ? 'bg-emerald-500' : 'bg-amber-500'}`}
                          style={{ width: `${passedCount * 10}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {QUALITY_CRITERIA.map((item, idx) => {
                      const checked = reviewDraft[item.key];
                      return (
                        <label
                          key={item.key}
                          className={`p-3.5 rounded-2xl border cursor-pointer transition-colors flex items-start gap-3 ${
                            checked
                              ? 'bg-emerald-500/10 border-emerald-500/40'
                              : 'bg-neutral-950 border-neutral-800 hover:border-neutral-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setReviewDraft((prev) => ({ ...prev, [item.key]: e.target.checked }))
                            }
                            className="mt-0.5 accent-emerald-500"
                          />
                          <div className="space-y-0.5 text-xs">
                            <div className="font-bold text-white">
                              {idx + 1}. {item.label}
                            </div>
                            <div className="text-[11px] text-neutral-400">{item.hint}</div>
                          </div>
                        </label>
                      );
                    })}
                  </div>

                  <div className="space-y-1.5 text-xs">
                    <label className="text-neutral-300 font-semibold">Flagged Defects / Regeneration Notes</label>
                    <textarea
                      rows={3}
                      value={reviewDraft.flaggedDefects}
                      onChange={(e) =>
                        setReviewDraft((prev) => ({ ...prev, flaggedDefects: e.target.value }))
                      }
                      placeholder="Log any unnatural skin sheen, hand/finger artifacts, ear mismatch, or wardrobe drift..."
                      className="w-full bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-white custom-scrollbar"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-neutral-800">
                    <div className="text-[11px] text-neutral-500">
                      {selectedChar.qualityReview?.reviewedAt
                        ? `Last reviewed: ${new Date(selectedChar.qualityReview.reviewedAt).toLocaleString()}`
                        : 'Not reviewed yet.'}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {passedCount < 10 && (
                        <button
                          type="button"
                          onClick={() => {
                            handleSaveQualityReview();
                            setSubTab('casting');
                          }}
                          className="px-4 py-2 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5"
                        >
                          <Flag size={13} /> Flag & Return to Casting
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleSaveQualityReview}
                        className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <CheckCircle2 size={14} /> Save Quality Review
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* SUBTAB: DOSSIER & VOICE */}
              {subTab === 'profile' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
                  <div className="space-y-3 bg-neutral-900 p-6 rounded-3xl border border-neutral-800 shadow-xl">
                    <h3 className="font-bold text-amber-400 uppercase tracking-wider text-xs">
                      Visual & Anatomy Profile
                    </h3>
                    <div className="space-y-2.5 text-neutral-300 leading-relaxed">
                      <p><strong className="text-white">Facial Features:</strong> {selectedChar.facialFeatures || 'Not specified'}</p>
                      <p><strong className="text-white">Skin Tone:</strong> {selectedChar.skinTone}</p>
                      <p><strong className="text-white">Hair & Hairline:</strong> {selectedChar.hairstyle}</p>
                      <p><strong className="text-white">Eye Color:</strong> {selectedChar.eyeColor}</p>
                      {selectedChar.bodyType && (
                        <p><strong className="text-white">Body Type / Build:</strong> {selectedChar.bodyType}</p>
                      )}
                      <p><strong className="text-white">Wardrobe:</strong> {selectedChar.wardrobe}</p>
                    </div>
                  </div>

                  <div className="space-y-3 bg-neutral-900 p-6 rounded-3xl border border-neutral-800 shadow-xl">
                    <h3 className="font-bold text-violet-400 uppercase tracking-wider text-xs">
                      Personality, Voice & Arc
                    </h3>
                    <div className="space-y-2.5 text-neutral-300 leading-relaxed">
                      <p><strong className="text-white">Personality:</strong> {selectedChar.personality}</p>
                      <p><strong className="text-white">Voice Profile:</strong> {selectedChar.voiceDescription}</p>
                      {selectedChar.motivation && (
                        <p><strong className="text-white">Motivation:</strong> {selectedChar.motivation}</p>
                      )}
                      {selectedChar.relationships && (
                        <p><strong className="text-white">Relationships:</strong> {selectedChar.relationships}</p>
                      )}
                      <p><strong className="text-white">Backstory:</strong> {selectedChar.backstory}</p>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="text-center py-24 bg-neutral-900 border border-neutral-800 rounded-3xl text-neutral-500 text-sm">
              Select a character from the list or click <strong>New Character</strong>.
            </div>
          )}
        </div>
      </div>

      {/* Candidate Comparison Lightbox Modal */}
      <StudioModal
        open={Boolean(lightboxCandidate)}
        onClose={() => setLightboxCandidate(null)}
        title={lightboxCandidate?.label || 'Candidate Inspection'}
        subtitle={lightboxCandidate?.lightingAndLens}
        maxWidthClass="max-w-3xl"
      >
        {lightboxCandidate && (
          <div className="space-y-4 text-xs">
            {lightboxCandidate.imageUrl ? (
              <img
                src={lightboxCandidate.imageUrl}
                alt={lightboxCandidate.label}
                referrerPolicy="no-referrer"
                className="w-full max-h-[55vh] object-contain rounded-2xl bg-neutral-950 border border-neutral-800"
              />
            ) : (
              <div className="p-8 rounded-2xl bg-neutral-950 border border-dashed border-neutral-700 text-center text-neutral-400">
                No raster portrait attached yet. Upload or render using the prompt below.
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-neutral-950 border border-neutral-800 space-y-1.5">
                <div className="text-amber-400 font-bold uppercase text-[10px]">Facial Structure</div>
                <p className="text-neutral-200">{lightboxCandidate.facialStructure}</p>
                <div className="text-amber-400 font-bold uppercase text-[10px] pt-1">Distinctive Anchors</div>
                <p className="text-neutral-200">{lightboxCandidate.distinctiveFeatures}</p>
              </div>
              <div className="p-3.5 rounded-xl bg-neutral-950 border border-neutral-800 space-y-1.5">
                <div className="text-violet-400 font-bold uppercase text-[10px]">Skin, Hair & Imperfections</div>
                <p className="text-neutral-200">{lightboxCandidate.naturalImperfections}</p>
                <p className="text-neutral-300">{lightboxCandidate.skinTextureNote}</p>
                <p className="text-neutral-300">{lightboxCandidate.hairAndHairline}</p>
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-neutral-950 border border-neutral-800 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-neutral-400 font-bold uppercase text-[10px]">Full Photorealistic Prompt</span>
                <button
                  type="button"
                  onClick={() => handleCopy('lb', lightboxCandidate.portraitPrompt)}
                  className="text-amber-400 hover:underline inline-flex items-center gap-1"
                >
                  {copiedKey === 'lb' ? <CheckCircle2 size={12} /> : <Copy size={12} />} Copy
                </button>
              </div>
              <p className="font-mono text-[11px] text-neutral-300 whitespace-pre-wrap leading-relaxed">
                {lightboxCandidate.portraitPrompt}
              </p>
            </div>
          </div>
        )}
      </StudioModal>

      {/* Generic Image Lightbox */}
      <StudioModal
        open={Boolean(lightboxImage)}
        onClose={() => setLightboxImage(null)}
        title={lightboxImage?.title}
        subtitle={lightboxImage?.subtitle}
        maxWidthClass="max-w-3xl"
      >
        {lightboxImage && (
          <div className="space-y-4">
            <img
              src={lightboxImage.url}
              alt={lightboxImage.title}
              referrerPolicy="no-referrer"
              className="w-full max-h-[65vh] object-contain rounded-2xl bg-neutral-950 border border-neutral-800"
            />
            {lightboxImage.prompt && (
              <p className="p-3.5 rounded-xl bg-neutral-950 border border-neutral-800 font-mono text-[11px] text-neutral-300 whitespace-pre-wrap">
                {lightboxImage.prompt}
              </p>
            )}
          </div>
        )}
      </StudioModal>

      {/* Attach Image URL Modal */}
      <StudioModal
        open={Boolean(urlInputTarget)}
        onClose={() => setUrlInputTarget(null)}
        title="Attach Reference Image URL"
        subtitle="Use a verified https:// or local studio asset path."
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4 text-xs">
          <input
            type="url"
            value={urlInputValue}
            onChange={(e) => setUrlInputValue(e.target.value)}
            placeholder="https://example.com/actor-portrait.jpg"
            className="w-full bg-neutral-950 border border-neutral-800 rounded-xl px-3.5 py-2.5 text-white"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setUrlInputTarget(null)}
              className="px-4 py-2 rounded-xl bg-neutral-800 text-neutral-200 font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                if (urlInputTarget) applyAttachedImage(urlInputTarget, urlInputValue);
                setUrlInputTarget(null);
              }}
              className="px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold"
            >
              Attach Image
            </button>
          </div>
        </div>
      </StudioModal>
    </div>
  );
};
