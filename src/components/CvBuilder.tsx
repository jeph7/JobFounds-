import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownUp,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  CopyPlus,
  Crown,
  Download,
  FileCheck2,
  FilePlus2,
  FileText,
  FileUp,
  LayoutGrid,
  Loader2,
  Lock,
  Palette,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  UploadCloud,
  Wand2,
} from 'lucide-react';
import {
  CvApplicationStatus,
  CvCertification,
  CvDocument,
  CvEducation,
  CvExperience,
  CvFontFamily,
  CvLayoutMode,
  CvProject,
  JobListing,
  Lang,
} from '../types';
import {
  BillingEntitlements,
  CvExtractionReportClient,
  CvOfferMatchResult,
  analyzeCvOfferMatch,
  importCvFile,
  optimizeCv,
} from '../utils/api';
import { exportCvAsPdf, exportCvAsWord } from '../utils/exportCv';
import {
  CV_ACCENT_PALETTE,
  CV_FONT_OPTIONS,
  CV_LAYOUT_OPTIONS,
  CvTemplateDefinition,
  resolveCvTemplate,
} from '../data/cvTemplates';
import { CvDocumentRenderer } from './CvDocumentRenderer';
import { CvTemplateGallery } from './CvTemplateGallery';
import { CvGuidedWizard } from './CvGuidedWizard';

interface CvBuilderProps {
  lang: Lang;
  versions: CvDocument[];
  activeVersionId: string;
  onSelectVersion: (id: string) => void;
  onUpdateVersions: (versions: CvDocument[]) => void;
  targetJobPrefill: JobListing | null;
  entitlements?: BillingEntitlements | null;
  onUpgradePlan?: () => void;
  onCvImported?: (cv: CvDocument) => void;
}

type CvWorkspaceView = 'library' | 'editor' | 'templates' | 'import' | 'guided' | 'optimize';

const ACCEPTED_EXTENSIONS = ['.pdf', '.doc', '.docx', '.txt'];
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

const CV_STATUS_META: Array<{
  id: CvApplicationStatus;
  labelFr: string;
  labelEn: string;
  dotClass: string;
}> = [
  { id: 'draft', labelFr: 'Brouillon', labelEn: 'Draft', dotClass: 'bg-[#8C939A]' },
  { id: 'sent', labelFr: 'Envoyée', labelEn: 'Sent', dotClass: 'bg-[#111827]' },
  { id: 'interview', labelFr: 'Entretien', labelEn: 'Interview', dotClass: 'bg-[#F5B727]' },
  { id: 'offer', labelFr: 'Offre', labelEn: 'Offer', dotClass: 'bg-[#16A34A]' },
  { id: 'rejected', labelFr: 'Refusée', labelEn: 'Rejected', dotClass: 'bg-[#E11D48]' },
];

function isCvGenerated(cv: CvDocument): boolean {
  return Boolean(
    cv.fullName?.trim() ||
      cv.headline?.trim() ||
      cv.summary?.trim() ||
      (cv.experiences && cv.experiences.length > 0) ||
      (cv.education && cv.education.length > 0) ||
      (cv.skills && cv.skills.length > 0)
  );
}

function formatCvCardDate(iso?: string): string {
  if (!iso) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  const dd = String(parsed.getDate()).padStart(2, '0');
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  const yyyy = parsed.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function CvBuilder({
  lang,
  versions,
  activeVersionId,
  onSelectVersion,
  onUpdateVersions,
  targetJobPrefill,
  entitlements,
  onUpgradePlan,
  onCvImported,
}: CvBuilderProps) {
  const isFr = lang === 'fr';
  const currentCv = versions.find((v) => v.id === activeVersionId) ?? versions[0];
  const canOptimize = entitlements ? entitlements.canOptimizeCv : false;
  const canCreateCoverLetter = entitlements ? entitlements.canGenerateCoverLetters : false;

  const [view, setView] = useState<CvWorkspaceView>(() => (targetJobPrefill ? 'optimize' : 'library'));
  const [statusFilter, setStatusFilter] = useState<'all' | CvApplicationStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const [openStatusMenuId, setOpenStatusMenuId] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [importRawText, setImportRawText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [extractionReport, setExtractionReport] = useState<CvExtractionReportClient | null>(null);

  const [targetJobText, setTargetJobText] = useState('');
  const [offerMatch, setOfferMatch] = useState<CvOfferMatchResult | null>(null);
  const [aiLoading, setAiLoading] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [changeLog, setChangeLog] = useState<string[]>([]);
  const [honestGaps, setHonestGaps] = useState<string[]>([]);
  const [coverLetter, setCoverLetter] = useState<{ subject: string; letter: string } | null>(null);
  const [copiedCover, setCopiedCover] = useState(false);
  const [exportingWord, setExportingWord] = useState(false);
  const [styleBarOpen, setStyleBarOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (targetJobPrefill) {
      setTargetJobText(
        `${targetJobPrefill.title} — ${targetJobPrefill.company} (${targetJobPrefill.city}, ${targetJobPrefill.country})\nSkills: ${targetJobPrefill.skills.join(', ')}\n${targetJobPrefill.description}`
      );
      setView('optimize');
    }
  }, [targetJobPrefill]);

  useEffect(() => {
    if (!openStatusMenuId) return;
    const handleOutside = () => setOpenStatusMenuId(null);
    window.addEventListener('click', handleOutside);
    return () => window.removeEventListener('click', handleOutside);
  }, [openStatusMenuId]);

  const statusCounts = useMemo(() => {
    const counts: Record<'all' | CvApplicationStatus, number> = {
      all: versions.length,
      draft: 0,
      sent: 0,
      interview: 0,
      offer: 0,
      rejected: 0,
    };
    for (const v of versions) {
      const st: CvApplicationStatus = v.applicationStatus || 'draft';
      counts[st] = (counts[st] || 0) + 1;
    }
    return counts;
  }, [versions]);

  const filteredVersions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = versions.filter((v) => {
      const st: CvApplicationStatus = v.applicationStatus || 'draft';
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (!q) return true;
      const hay = [
        v.versionName,
        v.fullName,
        v.headline,
        v.summary,
        ...(v.skills || []),
        ...(v.experiences || []).map((e) => `${e.role} ${e.company}`),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
    return [...list].sort((a, b) => {
      const dateA = Date.parse(a.updatedAt || a.createdAt || '') || 0;
      const dateB = Date.parse(b.updatedAt || b.createdAt || '') || 0;
      if (dateA !== dateB) {
        return sortOrder === 'newest' ? dateB - dateA : dateA - dateB;
      }
      return sortOrder === 'newest' ? b.id.localeCompare(a.id) : a.id.localeCompare(b.id);
    });
  }, [versions, statusFilter, searchQuery, sortOrder]);

  const fallbackCv: CvDocument = currentCv ?? {
    id: `cv_${Date.now()}`,
    versionName: isFr ? 'CV sans titre' : 'Untitled CV',
    createdAt: new Date().toISOString().slice(0, 10),
    updatedAt: new Date().toISOString().slice(0, 10),
    applicationStatus: 'draft',
    template: 'classic',
    accentColor: '#102B52',
    fontFamily: 'sans',
    layout: 'single',
    fullName: '',
    headline: '',
    email: '',
    phone: '',
    location: '',
    linkedin: '',
    summary: '',
    experiences: [],
    education: [],
    skills: [],
    softSkills: [],
    languages: [],
    certifications: [],
    projects: [],
    otherInfo: '',
  };

  const activeCv = currentCv ?? fallbackCv;
  const activeTemplateDef = resolveCvTemplate(activeCv.template);

  const patchCurrentCv = (patch: Partial<CvDocument>) => {
    const updated: CvDocument = {
      ...activeCv,
      ...patch,
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    const exists = versions.some((v) => v.id === activeCv.id);
    onUpdateVersions(
      exists ? versions.map((v) => (v.id === activeCv.id ? updated : v)) : [updated, ...versions]
    );
  };

  const handleUpdateCvStatus = (id: string, nextStatus: CvApplicationStatus) => {
    onUpdateVersions(
      versions.map((v) =>
        v.id === id
          ? {
              ...v,
              applicationStatus: nextStatus,
              updatedAt: v.updatedAt || new Date().toISOString().slice(0, 10),
            }
          : v
      )
    );
    setOpenStatusMenuId(null);
  };

  const handleDuplicateVersion = (sourceCv: CvDocument = activeCv) => {
    const today = new Date().toISOString().slice(0, 10);
    const copy: CvDocument = {
      ...sourceCv,
      id: `cv_${Date.now()}`,
      versionName: `${sourceCv.versionName || (isFr ? 'CV sans titre' : 'Untitled CV')} (${isFr ? 'Copie' : 'Copy'})`,
      createdAt: today,
      updatedAt: today,
      applicationStatus: 'draft',
    };
    onUpdateVersions([copy, ...versions]);
    onSelectVersion(copy.id);
  };

  const handleCreateBlankVersion = (targetView: CvWorkspaceView = 'editor') => {
    const today = new Date().toISOString().slice(0, 10);
    const blank: CvDocument = {
      id: `cv_${Date.now()}`,
      versionName: isFr ? 'CV sans titre' : 'Untitled CV',
      createdAt: today,
      updatedAt: today,
      applicationStatus: 'draft',
      template: 'modern',
      accentColor: '#102B52',
      fontFamily: 'sans',
      layout: 'sidebar',
      fullName: '',
      headline: '',
      email: '',
      phone: '',
      location: '',
      linkedin: '',
      summary: '',
      experiences: [],
      education: [],
      skills: [],
      softSkills: [],
      languages: [],
      certifications: [],
      projects: [],
      otherInfo: '',
    };
    onUpdateVersions([blank, ...versions]);
    onSelectVersion(blank.id);
    setView(targetView);
  };

  const handleDeleteVersion = (id: string) => {
    const remaining = versions.filter((v) => v.id !== id);
    onUpdateVersions(remaining);
    if (activeVersionId === id) {
      onSelectVersion(remaining[0]?.id ?? '');
    }
    if (remaining.length === 0) {
      setView('library');
    }
  };

  const handleApplyTemplate = (tpl: CvTemplateDefinition) => {
    // Strictly preserve ALL user data when changing template
    patchCurrentCv({
      template: tpl.id,
      accentColor: tpl.defaultAccent,
      fontFamily: tpl.defaultFont,
      layout: tpl.defaultLayout,
    });
    setView('editor');
  };

  const createImportedCvDocument = (
    parsed: Partial<CvDocument>,
    label: string,
    report?: CvExtractionReportClient
  ) => {
    const today = new Date().toISOString().slice(0, 10);
    const newCv: CvDocument = {
      id: `cv_${Date.now()}`,
      versionName: label,
      createdAt: today,
      updatedAt: today,
      applicationStatus: 'draft',
      template: activeCv.template || 'classic',
      accentColor: activeCv.accentColor || activeTemplateDef.defaultAccent,
      fontFamily: activeCv.fontFamily || activeTemplateDef.defaultFont,
      layout: activeCv.layout || activeTemplateDef.defaultLayout,
      fullName: parsed.fullName || '',
      headline: parsed.headline || '',
      email: parsed.email || '',
      phone: parsed.phone || '',
      location: parsed.location || '',
      linkedin: parsed.linkedin || '',
      summary: parsed.summary || '',
      experiences: Array.isArray(parsed.experiences) ? parsed.experiences : [],
      education: Array.isArray(parsed.education) ? parsed.education : [],
      skills: Array.isArray(parsed.skills) ? parsed.skills : [],
      softSkills: Array.isArray(parsed.softSkills) ? parsed.softSkills : [],
      languages: Array.isArray(parsed.languages) ? parsed.languages : [],
      certifications: Array.isArray(parsed.certifications) ? parsed.certifications : [],
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
      otherInfo: typeof parsed.otherInfo === 'string' ? parsed.otherInfo : '',
    };
    onUpdateVersions([newCv, ...versions]);
    onSelectVersion(newCv.id);
    if (report) setExtractionReport(report);
    if (onCvImported) onCvImported(newCv);
    setView('editor');
  };

  const handleFileUpload = async (file: File) => {
    setImportError(null);
    setExtractionReport(null);

    const lower = file.name.toLowerCase();
    const validExt = ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
    if (!validExt) {
      setImportError(
        isFr
          ? `Format non pris en charge (« ${file.name} »). Importez un fichier PDF, DOC, DOCX ou TXT.`
          : `Unsupported format ("${file.name}"). Upload a PDF, DOC, DOCX, or TXT file.`
      );
      return;
    }

    if (file.size === 0) {
      setImportError(isFr ? 'Le fichier sélectionné est vide (0 octet).' : 'The selected file is empty (0 bytes).');
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      setImportError(
        isFr
          ? 'Fichier trop volumineux (limite : 10 Mo). Compressez votre CV avant l’importation.'
          : 'File exceeds the 10 MB limit. Please compress your CV and try again.'
      );
      return;
    }

    setUploading(true);
    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result || '');
          const idx = result.indexOf(',');
          resolve(idx >= 0 ? result.slice(idx + 1) : result);
        };
        reader.onerror = () =>
          reject(new Error(isFr ? 'Impossible de lire le fichier local.' : 'Failed to read local file.'));
        reader.readAsDataURL(file);
      });

      const parsed = await importCvFile({
        fileName: file.name,
        mimeType: file.type || '',
        base64Data,
        lang,
      });

      if (!parsed || (!parsed.fullName && !(parsed.experiences?.length) && !(parsed.skills?.length) && !parsed.summary)) {
        throw new Error(
          isFr
            ? 'Le serveur n’a pas pu extraire de contenu exploitable de ce CV.'
            : 'The server could not extract usable CV content from this file.'
        );
      }

      const cleanTitle = file.name.replace(/\.[^.]+$/, '').slice(0, 60);
      createImportedCvDocument(
        parsed,
        isFr ? `Importé — ${cleanTitle}` : `Imported — ${cleanTitle}`,
        parsed.extractionReport
      );
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : isFr
            ? 'Échec de l’importation du CV.'
            : 'Failed to import CV.'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleImportPastedText = async () => {
    setImportError(null);
    const trimmed = importRawText.trim();
    if (trimmed.length < 25) {
      setImportError(
        isFr
          ? 'Collez un contenu de CV complet (au moins 25 caractères) avant d’extraire.'
          : 'Please paste complete resume text (at least 25 characters) before extracting.'
      );
      return;
    }

    setUploading(true);
    try {
      const parsed = await importCvFile({
        fileName: 'cv_colle.txt',
        mimeType: 'text/plain',
        base64Data: btoa(unescape(encodeURIComponent(trimmed))),
        lang,
      });
      createImportedCvDocument(
        parsed,
        isFr ? `CV importé (${new Date().toISOString().slice(0, 10)})` : `Imported CV (${new Date().toISOString().slice(0, 10)})`,
        parsed.extractionReport
      );
      setImportRawText('');
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : isFr ? 'Extraction impossible.' : 'Extraction failed.'
      );
    } finally {
      setUploading(false);
    }
  };

  const handleRunOfferComparison = async () => {
    setAiError(null);
    if (!targetJobText.trim()) {
      setAiError(
        isFr
          ? 'Collez la description complète de l’offre d’emploi pour analyser la compatibilité ATS.'
          : 'Paste the full job offer description to analyze ATS compatibility.'
      );
      return;
    }
    setAiLoading('offer_match');
    try {
      const res = await analyzeCvOfferMatch({
        cvData: activeCv,
        offerText: targetJobText,
        lang,
      });
      setOfferMatch(res);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Erreur lors de la comparaison ATS.');
    } finally {
      setAiLoading(null);
    }
  };

  const handleAiOptimize = async (action: 'correct' | 'optimize' | 'tailor' | 'cover_letter') => {
    setAiError(null);
    if ((action === 'optimize' || action === 'tailor') && !canOptimize) {
      setAiError(
        isFr
          ? 'L’optimisation IA avancée est réservée au Plan Premium (29,99 $ / mois).'
          : 'Advanced AI optimization requires the Premium Plan ($29.99/mo).'
      );
      return;
    }
    if (action === 'cover_letter' && !canCreateCoverLetter) {
      setAiError(
        isFr
          ? 'La génération automatique de lettres de motivation est réservée au Plan Premium (29,99 $ / mois).'
          : 'Automated cover letter generation requires the Premium Plan ($29.99/mo).'
      );
      return;
    }
    if ((action === 'tailor' || action === 'cover_letter') && !targetJobText.trim()) {
      setAiError(
        isFr
          ? 'Indiquez d’abord l’offre d’emploi ciblée ci-dessous.'
          : 'Please enter the target job offer below first.'
      );
      return;
    }

    setAiLoading(action);
    try {
      const res = await optimizeCv({
        action,
        cvData: activeCv,
        targetJob: targetJobText,
        lang,
      });

      if (action === 'cover_letter') {
        setCoverLetter({ subject: res.subject || '', letter: res.letter || '' });
        setHonestGaps(Array.isArray(res.honestGapNotes) ? res.honestGapNotes : []);
      } else {
        patchCurrentCv({
          headline: res.headline || activeCv.headline,
          summary: res.summary || activeCv.summary,
          experiences: Array.isArray(res.experiences) && res.experiences.length > 0 ? res.experiences : activeCv.experiences,
          skills: Array.isArray(res.skills) && res.skills.length > 0 ? res.skills : activeCv.skills,
        });
        setChangeLog(Array.isArray(res.changeLog) ? res.changeLog : []);
        setHonestGaps(Array.isArray(res.honestGapNotes) ? res.honestGapNotes : []);
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Erreur service IA.');
    } finally {
      setAiLoading(null);
    }
  };

  const handleExportWord = async () => {
    setExportingWord(true);
    try {
      await exportCvAsWord(activeCv, lang);
    } finally {
      setExportingWord(false);
    }
  };

  // Structured array helpers
  const updateExperience = (idx: number, patch: Partial<CvExperience>) => {
    const next = [...activeCv.experiences];
    next[idx] = { ...next[idx], ...patch };
    patchCurrentCv({ experiences: next });
  };

  const updateEducation = (idx: number, patch: Partial<CvEducation>) => {
    const next = [...activeCv.education];
    next[idx] = { ...next[idx], ...patch };
    patchCurrentCv({ education: next });
  };

  const updateCertification = (idx: number, patch: Partial<CvCertification>) => {
    const list = [...(activeCv.certifications || [])];
    list[idx] = { ...list[idx], ...patch };
    patchCurrentCv({ certifications: list });
  };

  const updateProject = (idx: number, patch: Partial<CvProject>) => {
    const list = [...(activeCv.projects || [])];
    list[idx] = { ...list[idx], ...patch };
    patchCurrentCv({ projects: list });
  };

  const navItems: Array<{ id: CvWorkspaceView; labelFr: string; labelEn: string; icon: React.ReactNode }> = [
    { id: 'editor', labelFr: 'Éditeur & Aperçu', labelEn: 'Editor & Preview', icon: <FileText className="h-4 w-4" /> },
    { id: 'import', labelFr: 'Importer un CV', labelEn: 'Import CV', icon: <FileUp className="h-4 w-4" /> },
    { id: 'guided', labelFr: 'Créer de zéro (IA)', labelEn: 'Build Guided (AI)', icon: <Wand2 className="h-4 w-4" /> },
    { id: 'templates', labelFr: 'Modèles (13)', labelEn: 'Templates (13)', icon: <LayoutGrid className="h-4 w-4" /> },
    { id: 'optimize', labelFr: 'ATS & Adaptation offre', labelEn: 'ATS & Job Tailor', icon: <Target className="h-4 w-4" /> },
  ];

  if (view === 'library') {
    return (
      <div className="space-y-6">
        {/* Header */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7D7C76]">
              CVBOOST
            </p>
            <h1 className="font-display text-2xl sm:text-[32px] font-bold tracking-tight text-[#111111]">
              {isFr ? 'Mes CV générés' : 'My Generated CVs'}
            </h1>
          </div>

          <button
            type="button"
            onClick={() => handleCreateBlankVersion('editor')}
            className="inline-flex items-center justify-center gap-2.5 self-start sm:self-auto px-5 py-3 rounded-2xl bg-[#F7BD2C] hover:bg-[#EBAE1E] active:scale-[0.99] text-[#111111] text-sm font-semibold shadow-[0_6px_18px_-6px_rgba(247,189,44,0.65)] transition-all cursor-pointer whitespace-nowrap"
          >
            <span className="w-5 h-5 rounded-full bg-[#14171A] text-white inline-flex items-center justify-center">
              <Plus className="w-3.5 h-3.5 stroke-[2.75]" />
            </span>
            <span>{isFr ? 'Créer un CV' : 'Create a CV'}</span>
          </button>
        </header>

        {/* Filters, Search & Sort Row */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                statusFilter === 'all'
                  ? 'bg-[#0F211C] text-white shadow-xs'
                  : 'bg-white border border-[#E5E4DE] text-[#3F403D] hover:bg-[#F3F2EC]'
              }`}
            >
              <span>{isFr ? 'Tous' : 'All'}</span>
              <span
                className={`tabular-nums ${
                  statusFilter === 'all' ? 'text-white/75' : 'text-[#8C8B84]'
                }`}
              >
                {statusCounts.all}
              </span>
            </button>

            {CV_STATUS_META.map((st) => {
              const active = statusFilter === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatusFilter(st.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#0F211C] text-white shadow-xs'
                      : 'bg-white border border-[#E5E4DE] text-[#2D2E2B] hover:bg-[#F3F2EC]'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-white' : st.dotClass}`} />
                  <span>{isFr ? st.labelFr : st.labelEn}</span>
                  <span
                    className={`tabular-nums ${active ? 'text-white/75' : 'text-[#8C8B84]'}`}
                  >
                    {statusCounts[st.id]}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 self-start lg:self-auto w-full lg:w-auto">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-4 h-4 text-[#8C8B84] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isFr ? 'Rechercher un poste, une entreprise…' : 'Search a role, company…'
                }
                className="w-full pl-9 pr-3.5 py-2 rounded-full bg-white border border-[#E5E4DE] text-xs text-[#111111] placeholder:text-[#989790] focus:outline-none focus:border-[#111111]"
              />
            </div>

            <button
              type="button"
              onClick={() => setSortOrder((prev) => (prev === 'newest' ? 'oldest' : 'newest'))}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2D2E2B] hover:text-[#111111] whitespace-nowrap cursor-pointer px-2 py-1.5"
            >
              <ArrowDownUp className="w-3.5 h-3.5 text-[#6E6D67]" />
              <span>
                {sortOrder === 'newest'
                  ? isFr
                    ? 'Plus récents'
                    : 'Newest'
                  : isFr
                    ? 'Plus anciens'
                    : 'Oldest'}
              </span>
            </button>
          </div>
        </div>

        {/* Counter */}
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs font-medium text-[#7D7C76] tabular-nums">
            {filteredVersions.length} CV
          </p>
          <button
            type="button"
            onClick={() => {
              if (!currentCv) {
                handleCreateBlankVersion('import');
              } else {
                setView('import');
              }
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5A5954] hover:text-[#111111] cursor-pointer"
          >
            <FileUp className="w-3.5 h-3.5" />
            <span>{isFr ? 'Importer un fichier CV (PDF, DOCX)' : 'Import a CV file (PDF, DOCX)'}</span>
          </button>
        </div>

        {/* CV Cards Grid */}
        {filteredVersions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#DFDDD4] bg-[#FAF9F5] px-6 py-14 text-center space-y-4">
            <p className="text-sm text-[#7D7C76]">
              {versions.length === 0
                ? isFr
                  ? 'Aucun CV enregistré pour le moment.'
                  : 'No CVs saved yet.'
                : isFr
                  ? 'Aucun CV ne correspond à ce filtre.'
                  : 'No CV matches this filter.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => handleCreateBlankVersion('editor')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#F7BD2C] hover:bg-[#EBAE1E] text-[#111111] text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isFr ? 'Créer un CV' : 'Create a CV'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleCreateBlankVersion('import')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-[#E5E4DE] text-[#2D2E2B] hover:bg-[#F3F2EC] text-xs font-semibold cursor-pointer"
              >
                <FileUp className="w-3.5 h-3.5" />
                <span>{isFr ? 'Importer un CV' : 'Import CV'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredVersions.map((cv) => {
              const generated = isCvGenerated(cv);
              const cvStatus: CvApplicationStatus = cv.applicationStatus || 'draft';
              const statusMeta =
                CV_STATUS_META.find((s) => s.id === cvStatus) ?? CV_STATUS_META[0];
              const cardTitle =
                cv.versionName?.trim() ||
                cv.headline?.trim() ||
                (isFr ? 'CV sans titre' : 'Untitled CV');
              const cardDate = formatCvCardDate(cv.updatedAt || cv.createdAt);

              return (
                <article
                  key={cv.id}
                  className="group rounded-2xl bg-white border border-[#E7E6E0] shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:shadow-[0_10px_28px_-14px_rgba(17,17,17,0.18)] transition-all flex flex-col"
                >
                  {/* Visual Preview Area */}
                  {generated ? (
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        onSelectVersion(cv.id);
                        setView('editor');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectVersion(cv.id);
                          setView('editor');
                        }
                      }}
                      className="relative h-56 overflow-hidden rounded-t-2xl bg-[#F4F4F2] border-b border-[#EFECE6] cursor-pointer"
                    >
                      <div className="pointer-events-none origin-top-left scale-[0.42] w-[238%] select-none">
                        <CvDocumentRenderer cv={cv} lang={lang} miniature />
                      </div>
                      <div className="absolute inset-0 bg-gradient-to-t from-black/25 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                        <span className="px-3.5 py-2 rounded-xl bg-white/95 text-[#111111] text-xs font-semibold shadow-sm">
                          {isFr ? 'Ouvrir l’éditeur' : 'Open editor'}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDuplicateVersion(cv);
                          }}
                          title={isFr ? 'Dupliquer' : 'Duplicate'}
                          className="p-2 rounded-xl bg-white/95 text-[#2D2E2B] hover:text-[#111111] shadow-sm cursor-pointer"
                        >
                          <CopyPlus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteVersion(cv.id);
                          }}
                          title={isFr ? 'Supprimer' : 'Delete'}
                          className="p-2 rounded-xl bg-white/95 text-rose-600 hover:bg-rose-50 shadow-sm cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="relative h-56 rounded-t-2xl bg-[#C8CCCF]/80 border-b border-[#E4E4E0] flex flex-col items-center justify-center gap-3 px-4">
                      <FilePlus2 className="w-7 h-7 text-[#6E7378]/70" />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectVersion(cv.id);
                            setView('guided');
                          }}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/95 hover:bg-white text-[#4A4E54] hover:text-[#111111] text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-[#7A7E85]" />
                          <span>{isFr ? 'Générer' : 'Generate'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteVersion(cv.id)}
                          title={isFr ? 'Supprimer ce brouillon' : 'Delete draft'}
                          className="p-2 rounded-xl bg-white/95 hover:bg-rose-50 text-[#7A7E85] hover:text-rose-600 shadow-xs transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <span className="text-xs font-medium text-[#5A5F66]">
                        {isFr ? 'CV à générer' : 'CV to generate'}
                      </span>
                    </div>
                  )}

                  {/* Card Footer */}
                  <div className="px-4 py-3.5 space-y-3 flex-1 flex flex-col justify-between">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectVersion(cv.id);
                        setView(generated ? 'editor' : 'guided');
                      }}
                      className="text-left text-sm font-bold text-[#111111] hover:text-[#1D4ED8] transition-colors truncate cursor-pointer"
                    >
                      {cardTitle}
                    </button>

                    <div className="flex items-center justify-between gap-2">
                      <div className="relative">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenStatusMenuId((prev) => (prev === cv.id ? null : cv.id));
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#EFEFED] hover:bg-[#E6E5E0] text-[#4A4B47] text-xs font-medium transition-colors cursor-pointer"
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                          <span>{isFr ? statusMeta.labelFr : statusMeta.labelEn}</span>
                          <ChevronDown className="w-3 h-3 text-[#7D7C76]" />
                        </button>

                        {openStatusMenuId === cv.id && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="absolute left-0 bottom-full mb-1.5 z-30 w-40 rounded-xl bg-white border border-[#E5E4DE] shadow-lg py-1"
                          >
                            {CV_STATUS_META.map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => handleUpdateCvStatus(cv.id, opt.id)}
                                className={`w-full px-3 py-1.5 text-left text-xs flex items-center gap-2 hover:bg-[#F5F4EF] cursor-pointer ${
                                  cvStatus === opt.id
                                    ? 'font-semibold text-[#111111]'
                                    : 'text-[#4A4B47]'
                                }`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${opt.dotClass}`} />
                                <span>{isFr ? opt.labelFr : opt.labelEn}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {cardDate && (
                        <span className="text-[11px] font-medium text-[#8C8B84] tabular-nums">
                          {cardDate}
                        </span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (!currentCv) return null;

  return (
    <div className="space-y-5">
      {/* Top Executive Header & Primary Action Bar */}
      <div className="rounded-2xl border border-[#ECEBE4] bg-[#FAF9F5] p-5 shadow-xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5">
            <button
              type="button"
              onClick={() => setView('library')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#66655F] hover:text-[#111111] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{isFr ? 'Retour à Mes CV générés' : 'Back to My Generated CVs'}</span>
            </button>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-bold text-[#111111]">
                {currentCv.versionName || (isFr ? 'CV sans titre' : 'Untitled CV')}
              </h2>
            </div>
            <p className="text-xs text-[#6E6D67]">
              {isFr
                ? 'Importez votre CV réel (PDF, DOC, DOCX, TXT), choisissez parmi 13 modèles professionnels, adaptez sans invention et exportez en PDF ou Word.'
                : 'Import your real CV (PDF, DOC, DOCX, TXT), choose from 13 executive templates, tailor truthfully, and export to PDF or DOCX.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportCvAsPdf(currentCv, lang)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#111111] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#2A2A2A] whitespace-nowrap cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              {isFr ? 'Exporter PDF' : 'Export PDF'}
            </button>
            <button
              type="button"
              disabled={exportingWord}
              onClick={handleExportWord}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5E4DE] bg-white px-3.5 py-2 text-xs font-semibold text-[#2D2E2B] hover:bg-[#F3F2EC] whitespace-nowrap disabled:opacity-60 cursor-pointer"
            >
              {exportingWord ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
              {isFr ? 'Exporter DOCX' : 'Export DOCX'}
            </button>
          </div>
        </div>

        {/* Workspace Navigation & Version Switcher */}
        <div className="mt-4 flex flex-col gap-3 border-t border-[#E6E5DE] pt-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {navItems.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setView(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  view === tab.id
                    ? 'bg-[#0F211C] text-white shadow-xs'
                    : 'bg-white border border-[#E5E4DE] text-[#2D2E2B] hover:bg-[#F3F2EC]'
                }`}
              >
                {tab.icon}
                {isFr ? tab.labelFr : tab.labelEn}
              </button>
            ))}
          </div>

          {/* Multi-version management */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={currentCv.id}
              onChange={(e) => onSelectVersion(e.target.value)}
              aria-label={isFr ? 'Version de CV' : 'CV Version'}
              className="rounded-xl border border-[#E5E4DE] bg-white px-3 py-1.5 text-xs font-semibold text-[#111111] max-w-[210px]"
            >
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.versionName || v.fullName || 'CV'}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => handleDuplicateVersion(currentCv)}
              title={isFr ? 'Dupliquer cette version' : 'Duplicate version'}
              className="inline-flex items-center gap-1 rounded-xl border border-[#E5E4DE] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#2D2E2B] hover:bg-[#F3F2EC] whitespace-nowrap cursor-pointer"
            >
              <CopyPlus className="h-3.5 w-3.5" />
              {isFr ? 'Dupliquer' : 'Duplicate'}
            </button>
            <button
              type="button"
              onClick={() => handleCreateBlankVersion('editor')}
              title={isFr ? 'Nouvelle version vierge' : 'New blank version'}
              className="inline-flex items-center gap-1 rounded-xl bg-[#F7BD2C] hover:bg-[#EBAE1E] px-2.5 py-1.5 text-xs font-semibold text-[#111111] whitespace-nowrap cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              {isFr ? 'Nouveau' : 'New'}
            </button>
            {versions.length > 0 && (
              <button
                type="button"
                onClick={() => handleDeleteVersion(currentCv.id)}
                title={isFr ? 'Supprimer cette version' : 'Delete version'}
                className="rounded-xl border border-rose-200 bg-white p-1.5 text-rose-600 hover:bg-rose-50 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Post-import honest verification banner */}
      {extractionReport && view === 'editor' && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <FileCheck2 className="h-5 w-5 text-emerald-700 shrink-0 mt-0.5" />
            <div className="text-xs text-emerald-950 space-y-1">
              <div className="font-bold">
                {isFr
                  ? `CV importé et analysé réellement : ${extractionReport.fileName} (${extractionReport.detectedFormat.toUpperCase()} · ${(extractionReport.sizeBytes / 1024).toFixed(1)} Ko)`
                  : `CV genuinely imported and parsed: ${extractionReport.fileName} (${extractionReport.detectedFormat.toUpperCase()} · ${(extractionReport.sizeBytes / 1024).toFixed(1)} KB)`}
              </div>
              <div className="text-emerald-800">
                {isFr
                  ? `Détecté : ${extractionReport.sectionsDetected.experiencesCount} expérience(s), ${extractionReport.sectionsDetected.educationCount} formation(s), ${extractionReport.sectionsDetected.skillsCount} compétence(s), ${extractionReport.sectionsDetected.languagesCount} langue(s), ${extractionReport.sectionsDetected.certificationsCount} certification(s), ${extractionReport.sectionsDetected.projectsCount} projet(s). Vérifiez et complétez les champs ci-dessous.`
                  : `Detected: ${extractionReport.sectionsDetected.experiencesCount} experience(s), ${extractionReport.sectionsDetected.educationCount} education, ${extractionReport.sectionsDetected.skillsCount} skill(s), ${extractionReport.sectionsDetected.languagesCount} language(s), ${extractionReport.sectionsDetected.certificationsCount} certification(s), ${extractionReport.sectionsDetected.projectsCount} project(s). Review and refine below.`}
              </div>
              {extractionReport.warnings.length > 0 && (
                <div className="text-amber-800 font-medium">{extractionReport.warnings.join(' · ')}</div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setExtractionReport(null)}
            className="text-xs font-semibold text-emerald-800 hover:underline self-end sm:self-center"
          >
            {isFr ? 'Masquer' : 'Dismiss'}
          </button>
        </div>
      )}

      {/* VIEW 1: IMPORT EXISTING CV (OPTION A) */}
      {view === 'import' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-2xl border border-[#D5E4F2] bg-white p-6 space-y-4">
            <div>
              <h3 className="text-base font-bold text-[#06132F]">
                {isFr ? 'Option A — Importer un CV depuis votre appareil' : 'Option A — Import a CV from your device'}
              </h3>
              <p className="mt-1 text-xs text-[#556E91]">
                {isFr
                  ? 'Formats réellement pris en charge : PDF, DOC, DOCX, TXT (max 10 Mo). Validation stricte de l’intégrité du fichier et extraction complète vers l’éditeur.'
                  : 'Truly supported formats: PDF, DOC, DOCX, TXT (max 10 MB). Strict file integrity validation and full structured extraction into the editor.'}
              </p>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleFileUpload(file);
              }}
              onClick={() => !uploading && fileInputRef.current?.click()}
              className={`cursor-pointer rounded-2xl border-2 border-dashed p-8 text-center transition-colors ${
                dragActive
                  ? 'border-[#287BC7] bg-[#F0F7FF]'
                  : 'border-[#B8D0E8] bg-[#F8FBFE] hover:border-[#287BC7]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.doc,.docx,.txt,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFileUpload(f);
                  e.target.value = '';
                }}
              />
              {uploading ? (
                <div className="flex flex-col items-center gap-2 py-2">
                  <Loader2 className="h-8 w-8 animate-spin text-[#287BC7]" />
                  <p className="text-sm font-semibold text-[#06132F]">
                    {isFr ? 'Réception, vérification et extraction réelle du CV en cours…' : 'Receiving, validating, and extracting your CV…'}
                  </p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2">
                  <UploadCloud className="h-9 w-9 text-[#287BC7]" />
                  <p className="text-sm font-bold text-[#06132F]">
                    {isFr ? 'Glissez-déposez votre CV ici ou cliquez pour choisir un fichier' : 'Drag & drop your CV here or click to browse'}
                  </p>
                  <p className="text-xs text-[#556E91]">
                    PDF · DOCX · DOC · TXT — {isFr ? 'jusqu’à 10 Mo' : 'up to 10 MB'}
                  </p>
                </div>
              )}
            </div>

            {importError && (
              <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">{isFr ? 'Importation impossible' : 'Import failed'}</div>
                  <p className="mt-0.5">{importError}</p>
                </div>
              </div>
            )}

            <div className="rounded-xl bg-[#F5F9FD] p-3.5 text-xs text-[#35537A] space-y-1">
              <div className="font-semibold text-[#06132F]">
                {isFr ? 'Informations extraites automatiquement :' : 'Automatically extracted fields:'}
              </div>
              <p>
                {isFr
                  ? 'Identité, coordonnées, résumé professionnel, expériences, formations & diplômes, compétences techniques, savoir-être, langues, certifications, projets et informations complémentaires.'
                  : 'Identity, contacts, summary, experiences, education & degrees, technical skills, soft skills, languages, certifications, projects, and additional details.'}
              </p>
            </div>
          </div>

          {/* Paste text alternative */}
          <div className="rounded-2xl border border-[#D5E4F2] bg-white p-6 space-y-4">
            <div>
              <h3 className="text-base font-bold text-[#06132F]">
                {isFr ? 'Ou collez le texte brut de votre CV' : 'Or paste raw resume text'}
              </h3>
              <p className="mt-1 text-xs text-[#556E91]">
                {isFr
                  ? 'Pratique si votre CV provient d’un document protégé ou d’un profil LinkedIn.'
                  : 'Useful if your resume comes from a protected file or LinkedIn profile.'}
              </p>
            </div>

            <textarea
              rows={10}
              value={importRawText}
              onChange={(e) => setImportRawText(e.target.value)}
              placeholder={
                isFr
                  ? 'Collez ici le contenu intégral de votre CV…'
                  : 'Paste your full resume content here…'
              }
              className="w-full rounded-xl border border-[#D5E4F2] p-3 text-xs text-[#06132F] focus:border-[#287BC7] focus:outline-none"
            />

            <button
              type="button"
              disabled={uploading || importRawText.trim().length < 25}
              onClick={handleImportPastedText}
              className="inline-flex items-center gap-2 rounded-xl bg-[#06132F] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#102B52] disabled:opacity-50"
            >
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {isFr ? 'Extraire et ouvrir dans l’éditeur' : 'Extract & open in editor'}
            </button>
          </div>
        </div>
      )}

      {/* VIEW 2: GUIDED CREATION FROM SCRATCH (OPTION B) */}
      {view === 'guided' && (
        <CvGuidedWizard
          lang={lang}
          onComplete={(createdCv) => {
            onUpdateVersions([createdCv, ...versions]);
            onSelectVersion(createdCv.id);
            if (onCvImported) onCvImported(createdCv);
            setView('editor');
          }}
          onCancel={() => setView('editor')}
        />
      )}

      {/* VIEW 3: 13-CATEGORY TEMPLATE GALLERY */}
      {view === 'templates' && (
        <CvTemplateGallery
          lang={lang}
          currentCv={currentCv}
          onSelectTemplate={handleApplyTemplate}
        />
      )}

      {/* VIEW 4: ATS OFFER COMPARISON & TRUTHFUL TAILORING */}
      {view === 'optimize' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-2xl border border-[#D5E4F2] bg-white p-5 space-y-4">
            <div>
              <h3 className="text-base font-bold text-[#06132F]">
                {isFr ? 'Analyser une offre d’emploi & adapter votre CV' : 'Analyze a Job Offer & Tailor Your CV'}
              </h3>
              <p className="mt-1 text-xs text-[#556E91]">
                {isFr
                  ? 'Règle d’intégrité absolue : JOBFOUNDS n’invente jamais d’expériences, de diplômes ou de compétences. Il identifie les écarts réels et optimise la présentation de votre vrai parcours.'
                  : 'Strict integrity guarantee: JOBFOUNDS never invents experiences, degrees, or skills. It highlights genuine matches, flags real gaps, and refines truthful wording.'}
              </p>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#1F385C]">
                {isFr ? 'Description de l’offre d’emploi ciblée' : 'Target job offer description'}
              </label>
              <textarea
                rows={7}
                value={targetJobText}
                onChange={(e) => setTargetJobText(e.target.value)}
                placeholder={
                  isFr
                    ? 'Collez l’intitulé, l’entreprise, les missions et les compétences demandées dans l’offre…'
                    : 'Paste job title, company, responsibilities, and required skills…'
                }
                className="w-full rounded-xl border border-[#D5E4F2] p-3 text-xs text-[#06132F] focus:border-[#287BC7] focus:outline-none"
              />
            </div>

            {aiError && (
              <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <span>{aiError}</span>
                {onUpgradePlan && !canOptimize && (
                  <button
                    type="button"
                    onClick={onUpgradePlan}
                    className="shrink-0 rounded-lg bg-[#06132F] px-2.5 py-1 text-[11px] font-semibold text-white"
                  >
                    {isFr ? 'Voir Premium' : 'Upgrade'}
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={Boolean(aiLoading)}
                onClick={handleRunOfferComparison}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#287BC7] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1F69AC] disabled:opacity-50"
              >
                {aiLoading === 'offer_match' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Target className="h-3.5 w-3.5" />}
                {isFr ? 'Comparer Offre vs CV (ATS)' : 'Compare Offer vs CV (ATS)'}
              </button>

              <button
                type="button"
                disabled={Boolean(aiLoading)}
                onClick={() => handleAiOptimize('correct')}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#D5E4F2] bg-white px-4 py-2.5 text-xs font-semibold text-[#1F385C] hover:bg-[#F5F9FD] disabled:opacity-50"
              >
                {aiLoading === 'correct' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                {isFr ? 'Corriger grammaire & clarté' : 'Fix grammar & clarity'}
              </button>

              <button
                type="button"
                disabled={Boolean(aiLoading)}
                onClick={() => handleAiOptimize('tailor')}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#06132F] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#102B52] disabled:opacity-50"
              >
                {aiLoading === 'tailor' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : canOptimize ? (
                  <Sparkles className="h-3.5 w-3.5" />
                ) : (
                  <Lock className="h-3.5 w-3.5" />
                )}
                {isFr ? 'Adapter le CV à cette offre' : 'Tailor CV to this offer'}
              </button>

              <button
                type="button"
                disabled={Boolean(aiLoading)}
                onClick={() => handleAiOptimize('cover_letter')}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#06132F] bg-white px-4 py-2.5 text-xs font-semibold text-[#06132F] hover:bg-[#F5F9FD] disabled:opacity-50"
              >
                {aiLoading === 'cover_letter' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : canCreateCoverLetter ? (
                  <Crown className="h-3.5 w-3.5 text-amber-600" />
                ) : (
                  <Lock className="h-3.5 w-3.5" />
                )}
                {isFr ? 'Lettre de motivation ciblée' : 'Tailored Cover Letter'}
              </button>
            </div>
          </div>

          {/* Right column: Comparison Results, Change Log & Cover Letter */}
          <div className="space-y-4">
            {offerMatch ? (
              <div className="rounded-2xl border border-[#D5E4F2] bg-white p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-[#E6EEF6] pb-3">
                  <div>
                    <h4 className="text-sm font-bold text-[#06132F]">
                      {isFr ? 'Diagnostic ATS Offre vs CV' : 'Offer vs CV ATS Diagnostic'}
                    </h4>
                    <p className="text-[11px] text-[#556E91]">{offerMatch.integrityNote}</p>
                  </div>
                  <div className="text-right">
                    <div className="text-2xl font-extrabold text-[#06132F] tabular-nums">
                      {offerMatch.atsScore}%
                    </div>
                    <div className="text-[10px] font-semibold uppercase text-[#556E91]">Score ATS</div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-xl bg-emerald-50/70 p-3">
                    <div className="text-xs font-bold text-emerald-900">
                      {isFr ? 'Compétences correspondantes' : 'Matching Skills'}
                    </div>
                    <p className="mt-1 text-xs text-emerald-800">
                      {offerMatch.matchingSkills.length > 0
                        ? offerMatch.matchingSkills.join(' · ')
                        : isFr
                          ? 'Aucune correspondance directe détectée.'
                          : 'No direct match detected.'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-amber-50/80 p-3">
                    <div className="text-xs font-bold text-amber-900">
                      {isFr ? 'Compétences manquantes (à ne pas inventer)' : 'Missing Skills (Do Not Fabricate)'}
                    </div>
                    <p className="mt-1 text-xs text-amber-800">
                      {offerMatch.missingSkills.length > 0
                        ? offerMatch.missingSkills.join(' · ')
                        : isFr
                          ? 'Aucun manque majeur détecté.'
                          : 'No major gaps detected.'}
                    </p>
                  </div>
                </div>

                {offerMatch.importantAtsKeywords.length > 0 && (
                  <div className="text-xs">
                    <span className="font-bold text-[#06132F]">
                      {isFr ? 'Mots-clés ATS importants : ' : 'Key ATS keywords: '}
                    </span>
                    <span className="text-[#35537A]">{offerMatch.importantAtsKeywords.join(', ')}</span>
                  </div>
                )}

                {offerMatch.relevantExperiences.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold text-[#06132F]">
                      {isFr ? 'Expériences les plus pertinentes à mettre en avant :' : 'Most relevant experiences:'}
                    </div>
                    {offerMatch.relevantExperiences.map((re, i) => (
                      <div key={i} className="rounded-lg bg-[#F8FBFE] px-3 py-2 text-xs">
                        <span className="font-semibold text-[#06132F]">
                          {re.role} {re.company ? `· ${re.company}` : ''}
                        </span>
                        <div className="text-[#556E91]">{re.reason}</div>
                      </div>
                    ))}
                  </div>
                )}

                {offerMatch.improvements.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-[#06132F]">
                      {isFr ? 'Améliorations recommandées :' : 'Recommended improvements:'}
                    </div>
                    <ul className="list-disc space-y-1 pl-4 text-xs text-[#1F385C]">
                      {offerMatch.improvements.map((imp, i) => (
                        <li key={i}>{imp}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-[#CBDCEE] bg-[#F8FBFE] p-8 text-center text-xs text-[#556E91]">
                {isFr
                  ? 'Lancez « Comparer Offre vs CV (ATS) » pour obtenir l’analyse détaillée des compétences correspondantes, manquantes et des mots-clés ATS.'
                  : 'Run "Compare Offer vs CV (ATS)" to see matching skills, missing skills, and important ATS keywords.'}
              </div>
            )}

            {(changeLog.length > 0 || honestGaps.length > 0) && (
              <div className="rounded-2xl border border-[#D5E4F2] bg-white p-4 space-y-2 text-xs">
                {changeLog.length > 0 && (
                  <div>
                    <div className="font-bold text-emerald-800">
                      {isFr ? 'Améliorations appliquées à votre CV :' : 'Improvements applied:'}
                    </div>
                    <ul className="mt-1 list-disc pl-4 text-[#1F385C] space-y-0.5">
                      {changeLog.map((c, i) => (
                        <li key={i}>{c}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {honestGaps.length > 0 && (
                  <div>
                    <div className="font-bold text-amber-800">
                      {isFr ? 'Écarts réels conservés (non inventés) :' : 'Honest gaps noted (never fabricated):'}
                    </div>
                    <ul className="mt-1 list-disc pl-4 text-amber-900 space-y-0.5">
                      {honestGaps.map((g, i) => (
                        <li key={i}>{g}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {coverLetter && (
              <div className="rounded-2xl border border-[#D5E4F2] bg-white p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#06132F]">
                      {isFr ? 'Lettre de motivation personnalisée' : 'Tailored Cover Letter'}
                    </div>
                    <div className="text-[11px] text-[#556E91]">{coverLetter.subject}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(`${coverLetter.subject}\n\n${coverLetter.letter}`);
                      setCopiedCover(true);
                      setTimeout(() => setCopiedCover(false), 2000);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#D5E4F2] px-2.5 py-1.5 text-xs font-semibold text-[#1F385C] hover:bg-[#F5F9FD]"
                  >
                    {copiedCover ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedCover ? (isFr ? 'Copiée' : 'Copied') : isFr ? 'Copier' : 'Copy'}
                  </button>
                </div>
                <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#1F385C] bg-[#F8FBFE] rounded-xl p-3.5 border border-[#E6EEF6]">
                  {coverLetter.letter}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 5 (DEFAULT): FULL STRUCTURED EDITOR + LIVE A4 TEMPLATE PREVIEW */}
      {view === 'editor' && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Left 6 cols: Full Structured Editor */}
          <div className="xl:col-span-6 space-y-4">
            {/* Template & Visual Style Bar */}
            <div className="rounded-2xl border border-[#D5E4F2] bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Palette className="h-4 w-4 text-[#287BC7]" />
                  <span className="text-xs font-bold text-[#06132F]">
                    {isFr ? `Modèle actif : ${activeTemplateDef.nameFr}` : `Active template: ${activeTemplateDef.nameEn}`}
                  </span>
                  <span className="text-[11px] font-semibold text-emerald-700">
                    ({isFr ? activeTemplateDef.atsLabelFr : activeTemplateDef.atsLabelEn})
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStyleBarOpen((v) => !v)}
                    className="rounded-lg border border-[#D5E4F2] px-2.5 py-1 text-xs font-semibold text-[#1F385C] hover:bg-[#F5F9FD]"
                  >
                    {isFr ? 'Couleur & Style' : 'Color & Style'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setView('templates')}
                    className="rounded-lg bg-[#F0F7FF] px-2.5 py-1 text-xs font-semibold text-[#287BC7] hover:bg-[#E0EFFF]"
                  >
                    {isFr ? 'Changer de modèle' : 'Change template'}
                  </button>
                </div>
              </div>

              {styleBarOpen && (
                <div className="space-y-3 border-t border-[#E6EEF6] pt-3">
                  <div>
                    <div className="mb-1.5 text-[11px] font-semibold text-[#556E91]">
                      {isFr ? 'Couleur principale professionnelle' : 'Professional Accent Color'}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {CV_ACCENT_PALETTE.map((c) => {
                        const activeHex = currentCv.accentColor || activeTemplateDef.defaultAccent;
                        return (
                          <button
                            key={c.hex}
                            type="button"
                            onClick={() => patchCurrentCv({ accentColor: c.hex })}
                            title={isFr ? c.nameFr : c.nameEn}
                            className={`h-7 w-7 rounded-full border-2 transition-transform ${
                              activeHex.toLowerCase() === c.hex.toLowerCase()
                                ? 'scale-110 border-[#06132F] ring-2 ring-[#287BC7]/30'
                                : 'border-white shadow-xs hover:scale-105'
                            }`}
                            style={{ backgroundColor: c.hex }}
                          />
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <div className="mb-1 text-[11px] font-semibold text-[#556E91]">
                        {isFr ? 'Typographie' : 'Typography'}
                      </div>
                      <select
                        value={currentCv.fontFamily || activeTemplateDef.defaultFont}
                        onChange={(e) => patchCurrentCv({ fontFamily: e.target.value as CvFontFamily })}
                        className="w-full rounded-lg border border-[#D5E4F2] px-2.5 py-1.5 text-xs text-[#06132F]"
                      >
                        {CV_FONT_OPTIONS.map((f) => (
                          <option key={f.id} value={f.id}>
                            {isFr ? f.labelFr : f.labelEn}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <div className="mb-1 text-[11px] font-semibold text-[#556E91]">
                        {isFr ? 'Structure de mise en page' : 'Layout Structure'}
                      </div>
                      <select
                        value={currentCv.layout || activeTemplateDef.defaultLayout}
                        onChange={(e) => patchCurrentCv({ layout: e.target.value as CvLayoutMode })}
                        className="w-full rounded-lg border border-[#D5E4F2] px-2.5 py-1.5 text-xs text-[#06132F]"
                      >
                        {CV_LAYOUT_OPTIONS.map((l) => (
                          <option key={l.id} value={l.id}>
                            {isFr ? l.labelFr : l.labelEn}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Section 1: Identity & Contact */}
            <div className="rounded-2xl border border-[#D5E4F2] bg-white p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#06132F]">
                {isFr ? '1. Identité & coordonnées' : '1. Identity & Contact'}
              </h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#556E91]">
                    {isFr ? 'Nom de version (usage interne)' : 'Version Name'}
                  </label>
                  <input
                    value={currentCv.versionName}
                    onChange={(e) => patchCurrentCv({ versionName: e.target.value })}
                    className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-xs text-[#06132F]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[#556E91]">
                    {isFr ? 'Nom et prénom' : 'Full Name'}
                  </label>
                  <input
                    value={currentCv.fullName}
                    onChange={(e) => patchCurrentCv({ fullName: e.target.value })}
                    className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-xs text-[#06132F]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[11px] font-semibold text-[#556E91]">
                    {isFr ? 'Titre professionnel / poste ciblé' : 'Professional Headline'}
                  </label>
                  <input
                    value={currentCv.headline}
                    onChange={(e) => patchCurrentCv({ headline: e.target.value })}
                    className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-xs text-[#06132F]"
                  />
                </div>
                <input
                  value={currentCv.email}
                  onChange={(e) => patchCurrentCv({ email: e.target.value })}
                  placeholder="Email"
                  className="rounded-xl border border-[#D5E4F2] px-3 py-2 text-xs text-[#06132F]"
                />
                <input
                  value={currentCv.phone}
                  onChange={(e) => patchCurrentCv({ phone: e.target.value })}
                  placeholder={isFr ? 'Téléphone' : 'Phone'}
                  className="rounded-xl border border-[#D5E4F2] px-3 py-2 text-xs text-[#06132F]"
                />
                <input
                  value={currentCv.location}
                  onChange={(e) => patchCurrentCv({ location: e.target.value })}
                  placeholder={isFr ? 'Ville, Pays' : 'City, Country'}
                  className="rounded-xl border border-[#D5E4F2] px-3 py-2 text-xs text-[#06132F]"
                />
                <input
                  value={currentCv.linkedin}
                  onChange={(e) => patchCurrentCv({ linkedin: e.target.value })}
                  placeholder="LinkedIn / Portfolio"
                  className="rounded-xl border border-[#D5E4F2] px-3 py-2 text-xs text-[#06132F]"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#556E91]">
                  {isFr ? 'Résumé professionnel' : 'Professional Summary'}
                </label>
                <textarea
                  rows={3}
                  value={currentCv.summary}
                  onChange={(e) => patchCurrentCv({ summary: e.target.value })}
                  className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-xs text-[#06132F]"
                />
              </div>
            </div>

            {/* Section 2: Experiences */}
            <div className="rounded-2xl border border-[#D5E4F2] bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#06132F]">
                  {isFr ? '2. Expériences professionnelles' : '2. Work Experience'}
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    patchCurrentCv({
                      experiences: [
                        ...currentCv.experiences,
                        { id: `exp_${Date.now()}`, role: '', company: '', location: '', period: '', highlights: [''] },
                      ],
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-[#F0F7FF] px-2.5 py-1 text-xs font-semibold text-[#287BC7]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {isFr ? 'Ajouter' : 'Add'}
                </button>
              </div>

              {currentCv.experiences.map((exp, idx) => (
                <div key={exp.id} className="rounded-xl border border-[#E6EEF6] bg-[#F8FBFE] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-[#35537A]">
                      {exp.role || `${isFr ? 'Expérience' : 'Experience'} #${idx + 1}`}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        patchCurrentCv({
                          experiences: currentCv.experiences.filter((_, i) => i !== idx),
                        })
                      }
                      className="text-rose-600 hover:text-rose-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      value={exp.role}
                      onChange={(e) => updateExperience(idx, { role: e.target.value })}
                      placeholder={isFr ? 'Intitulé du poste' : 'Role title'}
                      className="rounded-lg border border-[#D5E4F2] bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      value={exp.company}
                      onChange={(e) => updateExperience(idx, { company: e.target.value })}
                      placeholder={isFr ? 'Entreprise' : 'Company'}
                      className="rounded-lg border border-[#D5E4F2] bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      value={exp.location}
                      onChange={(e) => updateExperience(idx, { location: e.target.value })}
                      placeholder={isFr ? 'Lieu' : 'Location'}
                      className="rounded-lg border border-[#D5E4F2] bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      value={exp.period}
                      onChange={(e) => updateExperience(idx, { period: e.target.value })}
                      placeholder={isFr ? 'Période (ex: 2022 – Présent)' : 'Period'}
                      className="rounded-lg border border-[#D5E4F2] bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <textarea
                    rows={3}
                    value={exp.highlights.join('\n')}
                    onChange={(e) => updateExperience(idx, { highlights: e.target.value.split('\n') })}
                    placeholder={isFr ? 'Réalisations clés (1 par ligne)' : 'Key achievements (1 per line)'}
                    className="w-full rounded-lg border border-[#D5E4F2] bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              ))}
            </div>

            {/* Section 3: Education */}
            <div className="rounded-2xl border border-[#D5E4F2] bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#06132F]">
                  {isFr ? '3. Formations & Diplômes' : '3. Education & Degrees'}
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    patchCurrentCv({
                      education: [
                        ...currentCv.education,
                        { id: `edu_${Date.now()}`, degree: '', institution: '', year: '' },
                      ],
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-[#F0F7FF] px-2.5 py-1 text-xs font-semibold text-[#287BC7]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {isFr ? 'Ajouter' : 'Add'}
                </button>
              </div>
              {currentCv.education.map((edu, idx) => (
                <div key={edu.id} className="grid grid-cols-1 gap-2 rounded-xl border border-[#E6EEF6] bg-[#F8FBFE] p-3 sm:grid-cols-12">
                  <input
                    value={edu.degree}
                    onChange={(e) => updateEducation(idx, { degree: e.target.value })}
                    placeholder={isFr ? 'Diplôme' : 'Degree'}
                    className="sm:col-span-5 rounded-lg border border-[#D5E4F2] bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    value={edu.institution}
                    onChange={(e) => updateEducation(idx, { institution: e.target.value })}
                    placeholder={isFr ? 'Établissement' : 'Institution'}
                    className="sm:col-span-4 rounded-lg border border-[#D5E4F2] bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    value={edu.year}
                    onChange={(e) => updateEducation(idx, { year: e.target.value })}
                    placeholder={isFr ? 'Année' : 'Year'}
                    className="sm:col-span-2 rounded-lg border border-[#D5E4F2] bg-white px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      patchCurrentCv({ education: currentCv.education.filter((_, i) => i !== idx) })
                    }
                    className="sm:col-span-1 flex items-center justify-center text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {/* Section 4: Technical Skills, Soft Skills & Languages */}
            <div className="rounded-2xl border border-[#D5E4F2] bg-white p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#06132F]">
                {isFr ? '4. Compétences techniques, personnelles & langues' : '4. Technical Skills, Soft Skills & Languages'}
              </h3>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#556E91]">
                  {isFr ? 'Compétences techniques (séparées par des virgules)' : 'Technical skills (comma-separated)'}
                </label>
                <input
                  value={currentCv.skills.join(', ')}
                  onChange={(e) =>
                    patchCurrentCv({
                      skills: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                    })
                  }
                  className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-xs text-[#06132F]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#556E91]">
                  {isFr ? 'Compétences personnelles / savoir-être' : 'Soft skills'}
                </label>
                <input
                  value={(currentCv.softSkills || []).join(', ')}
                  onChange={(e) =>
                    patchCurrentCv({
                      softSkills: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                    })
                  }
                  placeholder={isFr ? 'Ex: Leadership, Rigueur, Communication' : 'e.g. Leadership, Problem solving'}
                  className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-xs text-[#06132F]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#556E91]">
                  {isFr ? 'Langues (séparées par des virgules)' : 'Languages (comma-separated)'}
                </label>
                <input
                  value={currentCv.languages.join(', ')}
                  onChange={(e) =>
                    patchCurrentCv({
                      languages: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                    })
                  }
                  className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-xs text-[#06132F]"
                />
              </div>
            </div>

            {/* Section 5: Certifications, Projects & Other Info */}
            <div className="rounded-2xl border border-[#D5E4F2] bg-white p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#06132F]">
                  {isFr ? '5. Certifications, projets & autres informations' : '5. Certifications, Projects & Other Info'}
                </h3>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      patchCurrentCv({
                        certifications: [
                          ...(currentCv.certifications || []),
                          { id: `cert_${Date.now()}`, name: '', issuer: '', year: '' },
                        ],
                      })
                    }
                    className="rounded-lg bg-[#F0F7FF] px-2.5 py-1 text-[11px] font-semibold text-[#287BC7]"
                  >
                    + {isFr ? 'Certification' : 'Cert'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      patchCurrentCv({
                        projects: [
                          ...(currentCv.projects || []),
                          { id: `proj_${Date.now()}`, name: '', period: '', description: '' },
                        ],
                      })
                    }
                    className="rounded-lg bg-[#F0F7FF] px-2.5 py-1 text-[11px] font-semibold text-[#287BC7]"
                  >
                    + {isFr ? 'Projet' : 'Project'}
                  </button>
                </div>
              </div>

              {(currentCv.certifications || []).map((cert, idx) => (
                <div key={cert.id} className="grid grid-cols-1 gap-2 rounded-xl border border-[#E6EEF6] bg-[#F8FBFE] p-2.5 sm:grid-cols-12">
                  <input
                    value={cert.name}
                    onChange={(e) => updateCertification(idx, { name: e.target.value })}
                    placeholder={isFr ? 'Certification' : 'Certification'}
                    className="sm:col-span-5 rounded-lg border border-[#D5E4F2] bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    value={cert.issuer}
                    onChange={(e) => updateCertification(idx, { issuer: e.target.value })}
                    placeholder={isFr ? 'Organisme' : 'Issuer'}
                    className="sm:col-span-4 rounded-lg border border-[#D5E4F2] bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    value={cert.year}
                    onChange={(e) => updateCertification(idx, { year: e.target.value })}
                    placeholder={isFr ? 'Année' : 'Year'}
                    className="sm:col-span-2 rounded-lg border border-[#D5E4F2] bg-white px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      patchCurrentCv({
                        certifications: (currentCv.certifications || []).filter((_, i) => i !== idx),
                      })
                    }
                    className="sm:col-span-1 flex items-center justify-center text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}

              {(currentCv.projects || []).map((proj, idx) => (
                <div key={proj.id} className="space-y-2 rounded-xl border border-[#E6EEF6] bg-[#F8FBFE] p-3">
                  <div className="flex items-center gap-2">
                    <input
                      value={proj.name}
                      onChange={(e) => updateProject(idx, { name: e.target.value })}
                      placeholder={isFr ? 'Nom du projet' : 'Project name'}
                      className="flex-1 rounded-lg border border-[#D5E4F2] bg-white px-2.5 py-1.5 text-xs"
                    />
                    <input
                      value={proj.period || ''}
                      onChange={(e) => updateProject(idx, { period: e.target.value })}
                      placeholder={isFr ? 'Année' : 'Year'}
                      className="w-24 rounded-lg border border-[#D5E4F2] bg-white px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        patchCurrentCv({
                          projects: (currentCv.projects || []).filter((_, i) => i !== idx),
                        })
                      }
                      className="text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={proj.description}
                    onChange={(e) => updateProject(idx, { description: e.target.value })}
                    placeholder={isFr ? 'Description & impact concret…' : 'Description & concrete impact…'}
                    className="w-full rounded-lg border border-[#D5E4F2] bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              ))}

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[#556E91]">
                  {isFr ? 'Autres informations pertinentes (permis, bénévolat, publications…)' : 'Other relevant information'}
                </label>
                <textarea
                  rows={2}
                  value={currentCv.otherInfo || ''}
                  onChange={(e) => patchCurrentCv({ otherInfo: e.target.value })}
                  className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-xs text-[#06132F]"
                />
              </div>
            </div>
          </div>

          {/* Right 6 cols: Sticky Live A4 Document Preview */}
          <div className="xl:col-span-6">
            <div className="sticky top-4 space-y-3">
              <div className="flex items-center justify-between rounded-xl border border-[#D5E4F2] bg-[#F8FBFE] px-4 py-2.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#06132F]">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  {isFr ? 'Aperçu A4 en temps réel' : 'Live A4 Document Preview'}
                </span>
                <span className="text-[#556E91]">
                  {isFr ? activeTemplateDef.nameFr : activeTemplateDef.nameEn}
                </span>
              </div>
              <CvDocumentRenderer cv={currentCv} lang={lang} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
