import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownUp,
  ArrowLeft,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CopyPlus,
  Download,
  Eye,
  FileCheck2,
  FileText,
  FileUp,
  LayoutGrid,
  Loader2,
  Palette,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  UploadCloud,
  X,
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
  importCvFile,
} from '../utils/api';
import { exportCvAsPdf, exportCvAsWord } from '../utils/exportCv';
import {
  CV_ACCENT_PALETTE,
  CV_FONT_OPTIONS,
  CV_LAYOUT_OPTIONS,
  CV_TEMPLATES,
  CvTemplateDefinition,
  isProCvTemplate,
  loadCvPhoto,
  resolveCvTemplate,
  saveCvPhoto,
} from '../data/cvTemplates';
import { hasSubstantiveRegisteredCv } from '../utils/profileCompleteness';
import {
  buildLocalExtractionReport,
  MAX_CV_FILE_BYTES,
  parseCvFile,
  parseCvTextToStructure,
  ParsedCvStructure,
  SUPPORTED_CV_EXTENSIONS,
  SUPPORTED_CV_MIMES,
  utf8ToBase64,
} from '../utils/fileParser';
import { CvDocumentRenderer } from './CvDocumentRenderer';
import { CvTemplatesLibrary, ResponsiveA4Preview } from './CvTemplatesLibrary';
import { auth } from '../firebase';
import {
  deleteUserCvPhoto,
  loadUserCvPhotos,
  saveUserCvPhoto,
} from '../utils/firestoreService';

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

type CvWorkspaceView = 'library' | 'editor' | 'templates' | 'import';

const ACCEPTED_EXTENSIONS = SUPPORTED_CV_EXTENSIONS;
const ACCEPTED_MIMES = SUPPORTED_CV_MIMES;
const MAX_UPLOAD_BYTES = MAX_CV_FILE_BYTES;
const AI_ENRICHMENT_TIMEOUT_MS = 10_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('TIMEOUT')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function mergeParsedCvWithLocalFallback(
  serverCv: Partial<CvDocument>,
  localCv: ParsedCvStructure
): Partial<CvDocument> {
  const hasServerExp = Array.isArray(serverCv.experiences) && serverCv.experiences.length > 0;
  const hasServerEdu = Array.isArray(serverCv.education) && serverCv.education.length > 0;
  const hasServerSkills = Array.isArray(serverCv.skills) && serverCv.skills.length > 0;
  const hasServerSoft = Array.isArray(serverCv.softSkills) && serverCv.softSkills.length > 0;
  const hasServerLangs = Array.isArray(serverCv.languages) && serverCv.languages.length > 0;
  const hasServerCerts = Array.isArray(serverCv.certifications) && serverCv.certifications.length > 0;
  const hasServerProjs = Array.isArray(serverCv.projects) && serverCv.projects.length > 0;

  return {
    fullName: serverCv.fullName?.trim() || localCv.fullName,
    headline: serverCv.headline?.trim() || localCv.headline,
    email: serverCv.email?.trim() || localCv.email,
    phone: serverCv.phone?.trim() || localCv.phone,
    location: serverCv.location?.trim() || localCv.location,
    linkedin: serverCv.linkedin?.trim() || localCv.linkedin,
    summary: serverCv.summary?.trim() || localCv.summary,
    experiences: hasServerExp ? serverCv.experiences : localCv.experiences,
    education: hasServerEdu ? serverCv.education : localCv.education,
    skills: hasServerSkills ? serverCv.skills : localCv.skills,
    softSkills: hasServerSoft ? serverCv.softSkills : localCv.softSkills,
    languages: hasServerLangs ? serverCv.languages : localCv.languages,
    certifications: hasServerCerts ? serverCv.certifications : localCv.certifications,
    projects: hasServerProjs ? serverCv.projects : localCv.projects,
    otherInfo: serverCv.otherInfo?.trim() || localCv.otherInfo,
  };
}

function readFileAsBase64(file: File, errMsg: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error(errMsg));
    reader.readAsDataURL(file);
  });
}

async function prepareImageForOcrUpload(
  file: File,
  readErrMsg: string
): Promise<{ base64Data: string; mimeType: string; fileName: string }> {
  const rawBase64 = await readFileAsBase64(file, readErrMsg);
  const origMime = file.type || (file.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg');
  // Downscale large smartphone photos / high-DPI PNGs (> 850KB) to max 1800px crisp JPEG for fast reliable OCR
  if (file.size <= 850 * 1024 || typeof document === 'undefined') {
    return { base64Data: rawBase64, mimeType: origMime, fileName: file.name };
  }
  try {
    const dataUrl = `data:${origMime};base64,${rawBase64}`;
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode_failed'));
      el.src = dataUrl;
    });
    const maxDim = 1800;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { base64Data: rawBase64, mimeType: origMime, fileName: file.name };
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const compressedUrl = canvas.toDataURL('image/jpeg', 0.88);
    const idx = compressedUrl.indexOf(',');
    const compressedB64 = idx >= 0 ? compressedUrl.slice(idx + 1) : rawBase64;
    if (compressedB64.length > 0 && compressedB64.length < rawBase64.length) {
      const normalizedName = file.name.replace(/\.[^.]+$/, '') + '.jpg';
      return { base64Data: compressedB64, mimeType: 'image/jpeg', fileName: normalizedName };
    }
  } catch {
    // Fall back to original bytes if Canvas decode is unsupported
  }
  return { base64Data: rawBase64, mimeType: origMime, fileName: file.name };
}

async function resizePortraitPhoto(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('read_failed'));
    reader.readAsDataURL(file);
  });

  if (typeof document === 'undefined') return dataUrl;

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('decode_failed'));
    el.src = dataUrl;
  });

  const size = 220;
  const side = Math.min(img.width || size, img.height || size);
  const sx = Math.max(0, Math.round(((img.width || size) - side) / 2));
  const sy = Math.max(0, Math.round(((img.height || size) - side) / 2));

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);

  let out = canvas.toDataURL('image/jpeg', 0.84);
  if (out.length > 34_000) {
    out = canvas.toDataURL('image/jpeg', 0.68);
  }
  if (out.length > 34_000) {
    canvas.width = 176;
    canvas.height = 176;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, 176, 176);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, 176, 176);
    out = canvas.toDataURL('image/jpeg', 0.66);
  }
  return out;
}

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
  entitlements,
  onUpgradePlan,
  onCvImported,
}: CvBuilderProps) {
  const isFr = lang === 'fr';
  const realVersions = useMemo(
    () => versions.filter((v) => hasSubstantiveRegisteredCv(v)),
    [versions]
  );
  const hasRealCv = realVersions.length > 0;
  const currentCv = realVersions.find((v) => v.id === activeVersionId) ?? realVersions[0] ?? null;
  const canUseProTemplates = entitlements ? entitlements.canUseProCvTemplates : false;

  const [view, setView] = useState<CvWorkspaceView>(() => (hasRealCv ? 'editor' : 'import'));
  const [statusFilter, setStatusFilter] = useState<'all' | CvApplicationStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest'>('newest');
  const [openStatusMenuId, setOpenStatusMenuId] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [importRawText, setImportRawText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [importStatusText, setImportStatusText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [proUpgradeNotice, setProUpgradeNotice] = useState<string | null>(null);
  const [extractionReport, setExtractionReport] = useState<CvExtractionReportClient | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingWord, setExportingWord] = useState(false);
  const [styleBarOpen, setStyleBarOpen] = useState(false);
  const [previewTemplate, setPreviewTemplate] = useState<CvTemplateDefinition | null>(null);
  const [liveStripOpen, setLiveStripOpen] = useState(true);
  const [cloudPhotos, setCloudPhotos] = useState<Record<string, string>>({});

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const livePreviewRef = useRef<HTMLDivElement | null>(null);
  const prevHasRealCvRef = useRef<boolean>(hasRealCv);

  // Sync compact CV portrait photos from Firestore once per signed-in session
  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    let active = true;
    loadUserCvPhotos(uid).then((photos) => {
      if (!active || Object.keys(photos).length === 0) return;
      for (const [cvId, url] of Object.entries(photos)) {
        saveCvPhoto(cvId, url);
      }
      setCloudPhotos((prev) => ({ ...prev, ...photos }));
    });
    return () => {
      active = false;
    };
  }, [activeVersionId]);

  // Reset transient template preview when switching CV versions
  useEffect(() => {
    setPreviewTemplate(null);
  }, [currentCv?.id]);

  // Enforce mandatory import gate: lock to import when empty, and auto-open editor as soon as the first real CV arrives
  useEffect(() => {
    const hadRealCv = prevHasRealCvRef.current;
    prevHasRealCvRef.current = hasRealCv;

    if (!hasRealCv && view !== 'import') {
      setView('import');
    } else if (!hadRealCv && hasRealCv && view === 'import') {
      setView('editor');
    } else if (hasRealCv && currentCv && activeVersionId !== currentCv.id) {
      onSelectVersion(currentCv.id);
    }
  }, [hasRealCv, view, currentCv, activeVersionId, onSelectVersion]);

  useEffect(() => {
    if (!openStatusMenuId) return;
    const handleOutside = () => setOpenStatusMenuId(null);
    window.addEventListener('click', handleOutside);
    return () => window.removeEventListener('click', handleOutside);
  }, [openStatusMenuId]);

  const statusCounts = useMemo(() => {
    const counts: Record<'all' | CvApplicationStatus, number> = {
      all: realVersions.length,
      draft: 0,
      sent: 0,
      interview: 0,
      offer: 0,
      rejected: 0,
    };
    for (const v of realVersions) {
      const st: CvApplicationStatus = v.applicationStatus || 'draft';
      counts[st] = (counts[st] || 0) + 1;
    }
    return counts;
  }, [realVersions]);

  const filteredVersions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = realVersions.filter((v) => {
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
  }, [realVersions, statusFilter, searchQuery, sortOrder]);

  // Suggest best-fit templates for the imported CV (always includes top standard designs + tailored industry pick)
  const recommendedTemplates = useMemo(() => {
    const hay = `${currentCv?.headline || ''} ${(currentCv?.skills || []).join(' ')} ${(currentCv?.experiences || []).map((e) => e.role).join(' ')}`.toLowerCase();
    const pickedIds: string[] = ['modern', 'classic', 'minimalist'];
    if (/direct|ceo|cfo|head|vp|manager|finance|comptab|audit|banq/.test(hay)) {
      pickedIds.push('executive');
    } else if (/ingenieur|engineer|civil|mecan|electr|dev|tech|data|cloud|agronom/.test(hay)) {
      pickedIds.push('engineer');
    } else if (/marketing|vente|sales|comm|design|crea|hotel/.test(hay)) {
      pickedIds.push('marketing');
    } else if (/prof|enseign|recherch|academ|medecin|infirmier|sante|ong|ngo|internat/.test(hay)) {
      pickedIds.push('international');
    } else {
      pickedIds.push('executive');
    }
    return pickedIds
      .map((id) => CV_TEMPLATES.find((t) => t.id === id))
      .filter((t): t is CvTemplateDefinition => Boolean(t));
  }, [currentCv]);

  const activeCv: CvDocument = currentCv ?? {
    id: '',
    versionName: '',
    createdAt: '',
    updatedAt: '',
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

  const activeTemplateDef = resolveCvTemplate(activeCv.template);

  const patchCurrentCv = (patch: Partial<CvDocument>) => {
    if (!currentCv) return;
    const updated: CvDocument = {
      ...currentCv,
      ...patch,
      updatedAt: new Date().toISOString().slice(0, 10),
    };
    onUpdateVersions(realVersions.map((v) => (v.id === currentCv.id ? updated : v)));
  };

  const handleUpdateCvStatus = (id: string, nextStatus: CvApplicationStatus) => {
    onUpdateVersions(
      realVersions.map((v) =>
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

  const handleDuplicateVersion = (sourceCv: CvDocument) => {
    const today = new Date().toISOString().slice(0, 10);
    const baseName =
      sourceCv.versionName?.trim() ||
      sourceCv.headline?.trim() ||
      sourceCv.fullName?.trim() ||
      'CV';
    const copy: CvDocument = {
      ...sourceCv,
      id: `cv_${Date.now()}`,
      versionName: `${baseName} (${isFr ? 'Copie' : 'Copy'})`,
      createdAt: today,
      updatedAt: today,
      applicationStatus: 'draft',
    };
    onUpdateVersions([copy, ...realVersions]);
    onSelectVersion(copy.id);
  };

  const handleDeleteVersion = (id: string) => {
    const remaining = realVersions.filter((v) => v.id !== id);
    onUpdateVersions(remaining);
    if (activeVersionId === id) {
      onSelectVersion(remaining[0]?.id ?? '');
    }
    if (remaining.length === 0) {
      setExtractionReport(null);
      setView('import');
    }
  };

  const handleApplyTemplate = (tpl: CvTemplateDefinition) => {
    if (!currentCv) return;
    if (isProCvTemplate(tpl.id) && !canUseProTemplates) {
      setProUpgradeNotice(
        isFr
          ? `Le modèle professionnel « ${tpl.nameFr} » est réservé au Plan Premium (29,99 $ / mois). Passez au Plan Premium pour l’appliquer et l’exporter.`
          : `The Pro template "${tpl.nameEn}" is reserved for the Premium Plan ($29.99/mo). Upgrade to Premium to apply and export it.`
      );
      return;
    }
    setProUpgradeNotice(null);
    // Strictly preserve ALL user data when transforming the active CvDocument structure
    patchCurrentCv({
      template: tpl.id,
      accentColor: tpl.defaultAccent,
      fontFamily: tpl.defaultFont,
      layout: tpl.defaultLayout,
    });
    setPreviewTemplate(null);
    setView('editor');
  };

  const stepPreviewTemplate = (delta: number) => {
    const currentId = previewTemplate?.id ?? activeTemplateDef.id;
    const currentIdx = Math.max(
      0,
      CV_TEMPLATES.findIndex((t) => t.id === currentId)
    );
    const nextIdx = (currentIdx + delta + CV_TEMPLATES.length) % CV_TEMPLATES.length;
    const nextTpl = CV_TEMPLATES[nextIdx];
    setPreviewTemplate(nextTpl.id === activeTemplateDef.id ? null : nextTpl);
  };

  const handlePhotoUpload = async (file: File) => {
    if (!currentCv) return;
    if (!file.type.startsWith('image/')) return;
    try {
      const croppedUrl = await resizePortraitPhoto(file);
      saveCvPhoto(currentCv.id, croppedUrl);
      setCloudPhotos((prev) => ({ ...prev, [currentCv.id]: croppedUrl }));
      patchCurrentCv({ photoUrl: croppedUrl });
      const uid = auth.currentUser?.uid;
      if (uid) {
        saveUserCvPhoto(uid, currentCv.id, croppedUrl).catch(() => {});
      }
    } catch {
      // Ignore unreadable image files
    }
  };

  const handleRemovePhoto = () => {
    if (!currentCv) return;
    saveCvPhoto(currentCv.id, null);
    setCloudPhotos((prev) => {
      const next = { ...prev };
      delete next[currentCv.id];
      return next;
    });
    patchCurrentCv({ photoUrl: undefined });
    const uid = auth.currentUser?.uid;
    if (uid) {
      deleteUserCvPhoto(uid, currentCv.id).catch(() => {});
    }
  };

  const createImportedCvDocument = (
    parsed: Partial<CvDocument>,
    label: string,
    report?: CvExtractionReportClient
  ) => {
    const today = new Date().toISOString().slice(0, 10);
    const resolvedTitle =
      parsed.headline?.trim() ||
      parsed.fullName?.trim() ||
      label.trim() ||
      `CV (${today})`;
    const defaultTpl = currentCv ? resolveCvTemplate(currentCv.template) : resolveCvTemplate('modern');
    const newCv: CvDocument = {
      id: `cv_${Date.now()}`,
      versionName: resolvedTitle,
      createdAt: today,
      updatedAt: today,
      applicationStatus: 'draft',
      template: defaultTpl.id,
      accentColor: currentCv?.accentColor || defaultTpl.defaultAccent,
      fontFamily: currentCv?.fontFamily || defaultTpl.defaultFont,
      layout: currentCv?.layout || defaultTpl.defaultLayout,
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
    if (!hasSubstantiveRegisteredCv(newCv)) {
      throw new Error(
        isFr
          ? 'Le document a été lu mais trop peu d’informations de CV ont été reconnues (nom, expériences, formation ou compétences). Vérifiez le fichier ou collez le texte de votre CV à droite.'
          : 'The file was read, but too few CV details were recognized (name, experience, education, or skills). Please check the file or paste your resume text on the right.'
      );
    }

    onUpdateVersions([newCv, ...realVersions]);
    onSelectVersion(newCv.id);
    if (report) setExtractionReport(report);
    if (onCvImported) onCvImported(newCv);
    setView('editor');
  };

  const handleFileUpload = async (file: File) => {
    setImportError(null);
    setExtractionReport(null);

    const lower = file.name.toLowerCase();
    const lowerMime = (file.type || '').toLowerCase();
    const validExt = ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
    const validMime = ACCEPTED_MIMES.has(lowerMime);
    if (!validExt && !validMime) {
      setImportError(
        isFr
          ? `Format non pris en charge (« ${file.name} »). Importez un fichier PDF, DOC, DOCX, TXT ou image (JPG, PNG, WEBP).`
          : `Unsupported format ("${file.name}"). Upload a PDF, DOC, DOCX, TXT, or image (JPG, PNG, WEBP) file.`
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
    setImportStatusText(
      isFr ? 'Lecture et analyse locale du fichier…' : 'Reading and analyzing file locally…'
    );
    try {
      const readErrMsg = isFr ? 'Impossible de lire le fichier local.' : 'Failed to read local file.';
      const cleanTitle = file.name.replace(/\.[^.]+$/, '').slice(0, 60);
      const importLabel = isFr ? `Importé — ${cleanTitle}` : `Imported — ${cleanTitle}`;

      // 1. Parse file reliably client-side first (pdfjs-dist 2-col for PDF, mammoth for DOCX, OLE2 for DOC, TXT)
      const localParsed = await parseCvFile(file, lang);

      // 2. Scanned image-only PDFs or image files (PNG/JPG/WEBP):
      //    Try fast server multimodal OCR first (12s timeout), then seamlessly fall back to
      //    real client-side Tesseract.js OCR inside the browser so images/scans never fail on server 503.
      if (localParsed.needsOcr) {
        setImportStatusText(
          isFr
            ? 'Document image/scanné détecté — lecture OCR en cours…'
            : 'Image/scanned document detected — running OCR…'
        );

        let ocrCv: Partial<CvDocument> | null = null;
        let ocrReport: CvExtractionReportClient | undefined;

        try {
          let uploadFileName = file.name;
          let uploadMimeType = localParsed.mimeType || file.type || '';
          let base64Data: string;

          if (localParsed.format === 'image') {
            const prepared = await prepareImageForOcrUpload(file, readErrMsg);
            base64Data = prepared.base64Data;
            uploadMimeType = prepared.mimeType;
            uploadFileName = prepared.fileName;
          } else {
            base64Data = await readFileAsBase64(file, readErrMsg);
          }

          const serverOcr = await withTimeout(
            importCvFile({
              fileName: uploadFileName,
              mimeType: uploadMimeType,
              base64Data,
              lang,
            }),
            12_000
          );

          if (
            serverOcr &&
            (serverOcr.fullName ||
              serverOcr.experiences?.length ||
              serverOcr.skills?.length ||
              serverOcr.summary ||
              serverOcr.otherInfo)
          ) {
            ocrCv = serverOcr;
            ocrReport = serverOcr.extractionReport;
          }
        } catch {
          // Server OCR slow, unavailable, or 503 -> run local browser Tesseract.js OCR below
        }

        if (!ocrCv) {
          const { runClientImageOcr, runClientScannedPdfOcr } = await import('../utils/clientOcr');
          let ocrRawText = '';

          if (localParsed.format === 'image') {
            ocrRawText = await runClientImageOcr(file, lang, (msg) => setImportStatusText(msg));
          } else {
            const buf = await file.arrayBuffer();
            const pdfOcr = await runClientScannedPdfOcr(buf, lang, (msg) =>
              setImportStatusText(msg)
            );
            ocrRawText = pdfOcr.text;
          }

          if (ocrRawText.replace(/\s+/g, '').length < 25) {
            throw new Error(
              isFr
                ? 'Aucun texte lisible n’a pu être extrait de cette image ou de ce PDF scanné. Utilisez une photo plus nette ou collez le texte de votre CV à droite.'
                : 'No readable text could be extracted from this image or scanned PDF. Please use a clearer image or paste your CV text on the right.'
            );
          }

          const localOcrStructured = parseCvTextToStructure(ocrRawText);
          const localOcrParseResult = {
            ...localParsed,
            rawText: ocrRawText,
            structuredCv: localOcrStructured,
            needsOcr: false,
            extractionSource: 'tesseract_ocr_local' as const,
            warnings: [
              isFr
                ? 'Texte extrait localement via OCR navigateur (Tesseract).'
                : 'Text extracted locally via browser OCR (Tesseract).',
            ],
          };

          ocrCv = localOcrStructured;
          ocrReport = buildLocalExtractionReport(localOcrParseResult, localOcrStructured);
        }

        createImportedCvDocument(ocrCv, importLabel, ocrReport);
        return;
      }

      // 3. Text extracted cleanly client-side: try fast AI structuring on the extracted text,
      //    with guaranteed zero-failure fallback to localParsed.structuredCv.
      setImportStatusText(
        isFr ? 'Structuration des sections de votre CV…' : 'Structuring your CV sections…'
      );

      let finalCv: Partial<CvDocument> = localParsed.structuredCv;
      let finalReport: CvExtractionReportClient = buildLocalExtractionReport(
        localParsed,
        localParsed.structuredCv
      );

      try {
        const textPayload = localParsed.rawText.slice(0, 45_000);
        const enriched = await withTimeout(
          importCvFile({
            fileName: `${cleanTitle || 'cv'}.txt`,
            mimeType: 'text/plain',
            base64Data: utf8ToBase64(textPayload),
            lang,
          }),
          AI_ENRICHMENT_TIMEOUT_MS
        );

        if (enriched) {
          const merged = mergeParsedCvWithLocalFallback(enriched, localParsed.structuredCv);
          finalCv = merged;
          finalReport = enriched.extractionReport
            ? {
                ...enriched.extractionReport,
                fileName: file.name,
                detectedFormat: localParsed.format,
                sizeBytes: file.size,
                extractedChars: localParsed.rawText.length,
              }
            : buildLocalExtractionReport(localParsed, merged);
        }
      } catch {
        // Server AI enrichment unavailable or timed out — keep reliable client-side pdfjs/mammoth/OLE2 extraction
      }

      createImportedCvDocument(finalCv, importLabel, finalReport);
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
      setImportStatusText('');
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
      const localStructured = parseCvTextToStructure(trimmed);
      const localSyntheticResult = {
        fileName: 'cv_colle.txt',
        format: 'txt' as const,
        mimeType: 'text/plain',
        sizeBytes: new TextEncoder().encode(trimmed).byteLength,
        rawText: trimmed,
        structuredCv: localStructured,
        needsOcr: false,
        extractionSource: 'txt_local' as const,
        warnings: [],
      };

      let finalCv: Partial<CvDocument> = localStructured;
      let finalReport: CvExtractionReportClient = buildLocalExtractionReport(
        localSyntheticResult,
        localStructured
      );

      try {
        const enriched = await withTimeout(
          importCvFile({
            fileName: 'cv_colle.txt',
            mimeType: 'text/plain',
            base64Data: utf8ToBase64(trimmed.slice(0, 45_000)),
            lang,
          }),
          AI_ENRICHMENT_TIMEOUT_MS
        );
        if (enriched) {
          finalCv = mergeParsedCvWithLocalFallback(enriched, localStructured);
          finalReport = enriched.extractionReport || buildLocalExtractionReport(localSyntheticResult, finalCv);
        }
      } catch {
        // Fallback immediately to local structured CV
      }

      createImportedCvDocument(
        finalCv,
        isFr ? `CV importé (${new Date().toISOString().slice(0, 10)})` : `Imported CV (${new Date().toISOString().slice(0, 10)})`,
        finalReport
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

  const handleExportPdf = async () => {
    if (!currentCv) return;
    const targetTemplateId = previewTemplate?.id ?? currentCv.template;
    if (isProCvTemplate(targetTemplateId) && !canUseProTemplates) {
      setProUpgradeNotice(
        isFr
          ? 'L’export PDF avec un modèle professionnel JOBFOUNDS est réservé au Plan Premium. Sélectionnez un modèle standard (Sauge Éditorial, Minimaliste ou Classique) ou passez au Plan Premium.'
          : 'PDF export using a JOBFOUNDS Pro template is reserved for the Premium Plan. Switch to a standard template or upgrade to Premium.'
      );
      return;
    }
    setProUpgradeNotice(null);
    setExportingPdf(true);
    try {
      const resolvedPhoto =
        currentCv.photoUrl || cloudPhotos[currentCv.id] || loadCvPhoto(currentCv.id);
      const exportDoc: CvDocument = previewTemplate
        ? {
            ...currentCv,
            photoUrl: resolvedPhoto,
            template: previewTemplate.id,
            accentColor: previewTemplate.defaultAccent,
            fontFamily: previewTemplate.defaultFont,
            layout: previewTemplate.defaultLayout,
          }
        : {
            ...currentCv,
            photoUrl: resolvedPhoto,
          };
      await exportCvAsPdf(exportDoc, lang, livePreviewRef.current);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportWord = async () => {
    if (!currentCv) return;
    const targetTemplateId = previewTemplate?.id ?? currentCv.template;
    if (isProCvTemplate(targetTemplateId) && !canUseProTemplates) {
      setProUpgradeNotice(
        isFr
          ? 'L’export Word avec un modèle professionnel JOBFOUNDS est réservé au Plan Premium. Sélectionnez un modèle standard ou passez au Plan Premium.'
          : 'Word export using a JOBFOUNDS Pro template is reserved for the Premium Plan. Switch to a standard template or upgrade to Premium.'
      );
      return;
    }
    setProUpgradeNotice(null);
    setExportingWord(true);
    try {
      const resolvedPhoto =
        currentCv.photoUrl || cloudPhotos[currentCv.id] || loadCvPhoto(currentCv.id);
      const exportDoc: CvDocument = previewTemplate
        ? {
            ...currentCv,
            photoUrl: resolvedPhoto,
            template: previewTemplate.id,
            accentColor: previewTemplate.defaultAccent,
            fontFamily: previewTemplate.defaultFont,
            layout: previewTemplate.defaultLayout,
          }
        : {
            ...currentCv,
            photoUrl: resolvedPhoto,
          };
      await exportCvAsWord(exportDoc, lang);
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
    { id: 'templates', labelFr: 'Modèles (13)', labelEn: 'Templates (13)', icon: <LayoutGrid className="h-4 w-4" /> },
    { id: 'import', labelFr: 'Importer un CV', labelEn: 'Import CV', icon: <FileUp className="h-4 w-4" /> },
  ];

  // MANDATORY IMPORT GATE: Nothing can be edited or styled until a real CV is imported
  const renderImportPanel = (isFirstImport: boolean) => (
    <div className="space-y-5">
      {isFirstImport && (
        <div className="space-y-1.5">
          <h1 className="font-display text-2xl sm:text-[30px] font-bold tracking-tight text-jf-navy">
            {isFr ? 'Importez votre CV pour commencer' : 'Import your CV to get started'}
          </h1>
          <p className="text-sm text-[#556E91] max-w-2xl">
            {isFr
              ? 'Déposez votre CV existant (PDF, DOC, DOCX, TXT, JPG ou PNG). JOBFOUNDS extrait automatiquement toutes vos informations dans votre profil et vous propose les meilleurs modèles pour le mettre en valeur.'
              : 'Upload your existing CV (PDF, DOC, DOCX, TXT, JPG, or PNG). JOBFOUNDS automatically extracts your details into your profile and suggests the best templates to elevate it.'}
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-[#D5E4F2] bg-white p-6 space-y-4">
          <div>
            <h3 className="text-base font-bold text-[#06132F]">
              {isFr ? 'Importer un fichier CV' : 'Import a CV file'}
            </h3>
            <p className="mt-1 text-xs text-[#556E91]">
              {isFr
                ? 'Formats pris en charge : PDF · DOC · DOCX · TXT · JPG · PNG · WEBP (max 10 Mo). Toutes vos informations seront extraites et enregistrées dans votre profil.'
                : 'Supported formats: PDF · DOC · DOCX · TXT · JPG · PNG · WEBP (max 10 MB). All your details will be extracted and saved to your profile.'}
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
              accept=".pdf,.doc,.docx,.txt,.png,.jpg,.jpeg,.webp,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,image/png,image/jpeg,image/webp"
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
                  {importStatusText ||
                    (isFr
                      ? 'Extraction de votre CV et mise à jour de votre profil…'
                      : 'Extracting your CV and updating your profile…')}
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <UploadCloud className="h-9 w-9 text-[#287BC7]" />
                <p className="text-sm font-bold text-[#06132F]">
                  {isFr ? 'Glissez-déposez votre CV ici ou cliquez pour choisir un fichier' : 'Drag & drop your CV here or click to browse'}
                </p>
                <p className="text-xs text-[#556E91]">
                  PDF · DOCX · DOC · TXT · JPG · PNG · {isFr ? 'jusqu’à 10 Mo' : 'up to 10 MB'}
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

          <div className="border-t border-[#E6EEF6] pt-3 text-xs text-[#556E91]">
            <span className="font-semibold text-[#06132F]">
              {isFr ? 'Enregistré automatiquement dans votre profil : ' : 'Automatically saved to your profile: '}
            </span>
            {isFr
              ? 'identité · coordonnées · titre · expériences · formations · compétences · langues · certifications'
              : 'identity · contact info · headline · experience · education · skills · languages · certifications'}
          </div>
        </div>

        {/* Paste text alternative */}
        <div className="rounded-2xl border border-[#D5E4F2] bg-white p-6 space-y-4">
          <div>
            <h3 className="text-base font-bold text-[#06132F]">
              {isFr ? 'Ou collez le contenu de votre CV' : 'Or paste your CV text'}
            </h3>
            <p className="mt-1 text-xs text-[#556E91]">
              {isFr
                ? 'Utile si votre CV est dans un document protégé ou sur votre profil professionnel.'
                : 'Useful if your resume comes from a protected file or professional profile.'}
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
            className="inline-flex items-center gap-2 rounded-xl bg-[#06132F] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#102B52] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
            {isFr ? 'Importer et ouvrir dans l’éditeur' : 'Import & open in editor'}
          </button>
        </div>
      </div>
    </div>
  );

  if (!hasRealCv) {
    return renderImportPanel(true);
  }

  if (view === 'library') {
    return (
      <div className="space-y-6">
        {/* Header */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-display text-2xl sm:text-[32px] font-bold tracking-tight text-jf-navy">
              {isFr ? 'Mes CV importés' : 'My Imported CVs'}
            </h1>
          </div>

          <button
            type="button"
            onClick={() => setView('import')}
            className="inline-flex items-center justify-center gap-2 self-start sm:self-auto px-5 py-3 rounded-2xl gop-grad-btn text-white text-sm font-semibold cursor-pointer whitespace-nowrap"
          >
            <FileUp className="w-4 h-4" />
            <span>{isFr ? 'Importer un CV' : 'Import CV'}</span>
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
                  ? 'bg-jf-navy text-white shadow-xs'
                  : 'bg-white border border-jf-border text-jf-dark hover:bg-jf-soft/60'
              }`}
            >
              <span>{isFr ? 'Tous' : 'All'}</span>
              <span
                className={`tabular-nums ${
                  statusFilter === 'all' ? 'text-white/75' : 'text-slate-400'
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
                      ? 'bg-jf-navy text-white shadow-xs'
                      : 'bg-white border border-jf-border text-jf-dark hover:bg-jf-soft/60'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${active ? 'bg-white' : st.dotClass}`} />
                  <span>{isFr ? st.labelFr : st.labelEn}</span>
                  <span
                    className={`tabular-nums ${active ? 'text-white/75' : 'text-slate-400'}`}
                  >
                    {statusCounts[st.id]}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-3 self-start lg:self-auto w-full lg:w-auto">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isFr ? 'Rechercher un poste, une entreprise…' : 'Search a role, company…'
                }
                className="w-full pl-9 pr-3.5 py-2 rounded-full bg-white border border-jf-border text-xs text-jf-navy placeholder:text-slate-400 focus:outline-none focus:border-jf-blue"
              />
            </div>

            <button
              type="button"
              onClick={() => setSortOrder((prev) => (prev === 'newest' ? 'oldest' : 'newest'))}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-jf-dark hover:text-jf-blue whitespace-nowrap cursor-pointer px-2 py-1.5"
            >
              <ArrowDownUp className="w-3.5 h-3.5 text-slate-500" />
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
          <p className="text-xs font-medium text-slate-500 tabular-nums">
            {filteredVersions.length} CV
          </p>
          <button
            type="button"
            onClick={() => setView('import')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-jf-blue cursor-pointer whitespace-nowrap"
          >
            <FileUp className="w-3.5 h-3.5" />
            <span>{isFr ? 'Importer un fichier CV (PDF, DOCX)' : 'Import a CV file (PDF, DOCX)'}</span>
          </button>
        </div>

        {/* CV Cards Grid */}
        {filteredVersions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-jf-sky bg-white/70 px-6 py-14 text-center space-y-4">
            <p className="text-sm text-slate-500">
              {isFr
                ? 'Aucun CV ne correspond à ce filtre.'
                : 'No CV matches this filter.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setSearchQuery('');
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-jf-border text-jf-navy hover:bg-jf-soft/60 text-xs font-semibold cursor-pointer"
              >
                <span>{isFr ? 'Réinitialiser le filtre' : 'Reset filter'}</span>
              </button>
              <button
                type="button"
                onClick={() => setView('import')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl gop-grad-btn text-white text-xs font-semibold cursor-pointer"
              >
                <FileUp className="w-3.5 h-3.5" />
                <span>{isFr ? 'Importer un CV' : 'Import CV'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredVersions.map((cv) => {
              const cvStatus: CvApplicationStatus = cv.applicationStatus || 'draft';
              const statusMeta =
                CV_STATUS_META.find((s) => s.id === cvStatus) ?? CV_STATUS_META[0];
              const cardTitle =
                cv.versionName?.trim() ||
                cv.headline?.trim() ||
                cv.fullName?.trim() ||
                'CV';
              const cardDate = formatCvCardDate(cv.updatedAt || cv.createdAt);

              return (
                <article
                  key={cv.id}
                  className="group rounded-2xl bg-white border border-jf-border shadow-[0_2px_8px_rgba(11,18,32,0.03)] hover:shadow-[0_12px_28px_-14px_rgba(37,99,235,0.22)] hover:border-jf-sky transition-all flex flex-col"
                >
                  {/* Visual Preview Area */}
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
                    className="relative flex h-64 items-center justify-center overflow-hidden rounded-t-2xl bg-jf-ice border-b border-jf-border p-3 cursor-pointer"
                  >
                    <div className="relative h-[228px] w-[166px] overflow-hidden rounded-[3px] border border-slate-200/80 bg-white shadow-xs">
                      <div
                        className="pointer-events-none select-none absolute left-0 top-0 origin-top-left bg-white"
                        style={{
                          width: '650px',
                          minHeight: '890px',
                          transform: 'scale(0.255)',
                        }}
                      >
                        <CvDocumentRenderer
                          cv={{ ...cv, photoUrl: cv.photoUrl || loadCvPhoto(cv.id) }}
                          lang={lang}
                          miniature
                        />
                      </div>
                    </div>
                    <div className="absolute inset-0 bg-gradient-to-t from-jf-navy/35 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                      <span className="px-3.5 py-2 rounded-xl bg-white/95 text-jf-navy text-xs font-semibold shadow-sm">
                        {isFr ? 'Ouvrir l’éditeur' : 'Open editor'}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDuplicateVersion(cv);
                        }}
                        title={isFr ? 'Dupliquer' : 'Duplicate'}
                        className="p-2 rounded-xl bg-white/95 text-jf-dark hover:text-jf-blue shadow-sm cursor-pointer"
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

                  {/* Card Footer */}
                  <div className="px-4 py-3.5 space-y-3 flex-1 flex flex-col justify-between">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectVersion(cv.id);
                        setView('editor');
                      }}
                      className="text-left text-sm font-bold text-jf-navy hover:text-jf-blue transition-colors truncate cursor-pointer"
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
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-jf-ice border border-jf-border hover:bg-jf-soft text-jf-dark text-xs font-medium transition-colors cursor-pointer"
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                          <span>{isFr ? statusMeta.labelFr : statusMeta.labelEn}</span>
                          <ChevronDown className="w-3 h-3 text-slate-500" />
                        </button>

                        {openStatusMenuId === cv.id && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="absolute left-0 bottom-full mb-1.5 z-30 w-40 rounded-xl bg-white border border-jf-border shadow-lg py-1"
                          >
                            {CV_STATUS_META.map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => handleUpdateCvStatus(cv.id, opt.id)}
                                className={`w-full px-3 py-1.5 text-left text-xs flex items-center gap-2 hover:bg-jf-soft/60 cursor-pointer ${
                                  cvStatus === opt.id
                                    ? 'font-semibold text-jf-navy'
                                    : 'text-slate-600'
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
                        <span className="text-[11px] font-medium text-slate-400 tabular-nums">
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

  const currentCvWithPhoto: CvDocument = {
    ...currentCv,
    photoUrl: currentCv.photoUrl || cloudPhotos[currentCv.id] || loadCvPhoto(currentCv.id),
  };

  const displayedTemplateDef = previewTemplate ?? activeTemplateDef;
  const displayedTemplateIndex = Math.max(
    0,
    CV_TEMPLATES.findIndex((t) => t.id === displayedTemplateDef.id)
  );
  const isPreviewingAlternate = Boolean(
    previewTemplate && previewTemplate.id !== activeTemplateDef.id
  );

  return (
    <div className="space-y-5">
      {/* Top Executive Header & Primary Action Bar */}
      <div className="rounded-2xl border border-jf-border bg-white p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            {realVersions.length > 1 && (
              <button
                type="button"
                onClick={() => setView('library')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-jf-blue cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{isFr ? 'Mes CV importés' : 'My Imported CVs'}</span>
              </button>
            )}
            <h2 className="text-xl font-bold text-jf-navy">
              {currentCv.versionName || currentCv.headline || currentCv.fullName || 'CV'}
            </h2>
            <p className="text-xs text-slate-600">
              {isFr
                ? 'Modifiez votre CV importé, choisissez un modèle professionnel et exportez en PDF ou DOCX.'
                : 'Edit your imported CV, choose a professional template, and export to PDF or DOCX.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={exportingPdf}
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 rounded-xl bg-jf-navy px-3.5 py-2 text-xs font-semibold text-white hover:bg-jf-dark whitespace-nowrap disabled:opacity-60 cursor-pointer"
            >
              {exportingPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              {isFr ? 'Exporter PDF' : 'Export PDF'}
            </button>
            <button
              type="button"
              disabled={exportingWord}
              onClick={handleExportWord}
              className="inline-flex items-center gap-1.5 rounded-xl border border-jf-border bg-white px-3.5 py-2 text-xs font-semibold text-jf-navy hover:bg-jf-ice whitespace-nowrap disabled:opacity-60 cursor-pointer"
            >
              {exportingWord ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
              {isFr ? 'Exporter DOCX' : 'Export DOCX'}
            </button>
          </div>
        </div>

        {/* Workspace Navigation & Version Switcher */}
        <div className="mt-4 flex flex-col gap-3 border-t border-jf-border pt-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {navItems.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setView(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  view === tab.id
                    ? 'bg-jf-blue text-white'
                    : 'bg-jf-ice border border-jf-border text-jf-navy hover:bg-jf-soft'
                }`}
              >
                {tab.icon}
                {isFr ? tab.labelFr : tab.labelEn}
              </button>
            ))}
          </div>

          {/* Multi-version management (only imported real CVs) */}
          <div className="flex flex-wrap items-center gap-2">
            {realVersions.length > 1 && (
              <select
                value={currentCv.id}
                onChange={(e) => onSelectVersion(e.target.value)}
                aria-label={isFr ? 'Version de CV' : 'CV Version'}
                className="rounded-xl border border-jf-border bg-jf-ice px-3 py-1.5 text-xs font-semibold text-jf-navy max-w-[210px]"
              >
                {realVersions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.versionName || v.headline || v.fullName || 'CV'}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => handleDuplicateVersion(currentCv)}
              title={isFr ? 'Dupliquer cette version' : 'Duplicate version'}
              className="inline-flex items-center gap-1 rounded-xl border border-jf-border bg-white px-2.5 py-1.5 text-xs font-semibold text-jf-navy hover:bg-jf-ice whitespace-nowrap cursor-pointer"
            >
              <CopyPlus className="h-3.5 w-3.5" />
              {isFr ? 'Dupliquer' : 'Duplicate'}
            </button>
            <button
              type="button"
              onClick={() => handleDeleteVersion(currentCv.id)}
              title={isFr ? 'Supprimer cette version' : 'Delete version'}
              className="rounded-xl border border-rose-200 bg-white p-1.5 text-rose-600 hover:bg-rose-50 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Inline Pro Template / Export Notice Banner */}
      {proUpgradeNotice && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5 text-xs text-amber-950">
            <AlertCircle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
            <p className="font-medium leading-relaxed">{proUpgradeNotice}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onUpgradePlan && (
              <button
                type="button"
                onClick={onUpgradePlan}
                className="rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap cursor-pointer"
              >
                {isFr ? 'Passer à Premium' : 'Upgrade to Premium'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setProUpgradeNotice(null)}
              className="rounded-lg p-1.5 text-amber-800 hover:bg-amber-100 cursor-pointer"
              aria-label={isFr ? 'Fermer' : 'Close'}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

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

      {/* VIEW 1: IMPORT ANOTHER CV */}
      {view === 'import' && renderImportPanel(false)}

      {/* VIEW 2: 13-TEMPLATE LIBRARY WITH REAL-TIME A4 PREVIEW */}
      {view === 'templates' && (
        <CvTemplatesLibrary
          lang={lang}
          currentCv={currentCvWithPhoto}
          previewTemplateId={previewTemplate?.id ?? null}
          onPreviewTemplate={setPreviewTemplate}
          onSelectTemplate={handleApplyTemplate}
          canUseProTemplates={canUseProTemplates}
          variant="full"
        />
      )}

      {/* VIEW 3 (DEFAULT): FULL STRUCTURED EDITOR + LIVE A4 TEMPLATE PREVIEW */}
      {view === 'editor' && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Left 6 cols: Full Structured Editor */}
          <div className="xl:col-span-6 space-y-4">
            {/* Template & Visual Style Bar + Quick Recommended Models */}
            <div className="rounded-2xl border border-[#D5E4F2] bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Palette className="h-4 w-4 text-[#287BC7]" />
                  <span className="text-xs font-bold text-[#06132F]">
                    {isFr ? `Modèle actif : ${activeTemplateDef.nameFr}` : `Active template: ${activeTemplateDef.nameEn}`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setStyleBarOpen((v) => !v)}
                    className="rounded-lg border border-[#D5E4F2] px-2.5 py-1 text-xs font-semibold text-[#1F385C] hover:bg-[#F5F9FD] whitespace-nowrap cursor-pointer"
                  >
                    {isFr ? 'Couleur & Style' : 'Color & Style'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setView('templates')}
                    className="rounded-lg bg-[#F0F7FF] px-2.5 py-1 text-xs font-semibold text-[#287BC7] hover:bg-[#E0EFFF] whitespace-nowrap cursor-pointer"
                  >
                    {isFr ? 'Tous les modèles (13)' : 'All templates (13)'}
                  </button>
                </div>
              </div>

              {/* Quick Suggested Models Strip */}
              <div className="border-t border-[#E6EEF6] pt-3 space-y-2">
                <div className="text-[11px] font-semibold text-[#556E91]">
                  {isFr ? 'Modèles recommandés pour votre CV' : 'Recommended templates for your CV'}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {recommendedTemplates.map((tpl) => {
                    const isActive = activeTemplateDef.id === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => handleApplyTemplate(tpl)}
                        className={`rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                          isActive
                            ? 'border-[#287BC7] bg-[#F0F7FF]'
                            : 'border-[#D5E4F2] bg-white hover:bg-[#F8FBFE]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#06132F]">
                            {isFr ? tpl.nameFr : tpl.nameEn}
                          </span>
                          {isActive && <Check className="h-3.5 w-3.5 text-[#287BC7] shrink-0" />}
                        </div>
                        <div className="mt-0.5 text-[10px] text-[#556E91]">
                          {isFr ? tpl.atsLabelFr : tpl.atsLabelEn}
                        </div>
                      </button>
                    );
                  })}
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
                            onClick={() => {
                              setPreviewTemplate(null);
                              patchCurrentCv({ accentColor: c.hex });
                            }}
                            title={isFr ? c.nameFr : c.nameEn}
                            className={`h-7 w-7 rounded-full border-2 transition-transform cursor-pointer ${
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
                        onChange={(e) => {
                          setPreviewTemplate(null);
                          patchCurrentCv({ fontFamily: e.target.value as CvFontFamily });
                        }}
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
                        onChange={(e) => {
                          setPreviewTemplate(null);
                          patchCurrentCv({ layout: e.target.value as CvLayoutMode });
                        }}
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

              {/* Portrait Photo Uploader for photo-enabled templates */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E6EEF6] bg-[#F8FBFE] px-3.5 py-2.5">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="h-12 w-12 rounded-full overflow-hidden border border-[#D5E4F2] bg-white flex items-center justify-center shrink-0">
                    {currentCvWithPhoto.photoUrl ? (
                      <img
                        src={currentCvWithPhoto.photoUrl}
                        alt={currentCv.fullName || 'Photo'}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Camera className="h-5 w-5 text-[#7EAEE0]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#06132F]">
                      {isFr ? 'Photo de profil' : 'Profile photo'}
                    </div>
                    <div className="text-[11px] text-[#556E91]">
                      {activeTemplateDef.hasPhoto
                        ? isFr
                          ? 'Affichée sur ce modèle (JPG, PNG ou WEBP).'
                          : 'Displayed on this template (JPG, PNG, or WEBP).'
                        : isFr
                        ? 'Ce modèle est sans photo (format ATS) ; votre photo sera conservée pour les autres modèles.'
                        : 'This template is photo-free (ATS); your photo is saved for photo-enabled models.'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handlePhotoUpload(file);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#D5E4F2] bg-white px-3 py-1.5 text-xs font-semibold text-[#06132F] hover:bg-[#F0F7FF] whitespace-nowrap cursor-pointer"
                  >
                    <Camera className="h-3.5 w-3.5 text-[#287BC7]" />
                    {currentCvWithPhoto.photoUrl
                      ? isFr
                        ? 'Changer'
                        : 'Change'
                      : isFr
                      ? 'Ajouter une photo'
                      : 'Add photo'}
                  </button>
                  {currentCvWithPhoto.photoUrl && (
                    <button
                      type="button"
                      onClick={handleRemovePhoto}
                      title={isFr ? 'Retirer la photo' : 'Remove photo'}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                      {isFr ? 'Retirer' : 'Remove'}
                    </button>
                  )}
                </div>
              </div>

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

          {/* Right 6 cols: Sticky Live A4 Document Preview + Instant 13-Template Switcher */}
          <div className="xl:col-span-6">
            <div className="sticky top-4 space-y-3">
              {/* Real-Time Preview Header & 13-Model Switcher Bar */}
              <div className="rounded-2xl border border-[#D5E4F2] bg-white p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {isPreviewingAlternate ? (
                      <Eye className="h-4 w-4 text-[#287BC7] shrink-0" />
                    ) : (
                      <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#06132F] truncate">
                        {isPreviewingAlternate
                          ? isFr
                            ? `Aperçu en direct : ${displayedTemplateDef.nameFr}`
                            : `Live Preview: ${displayedTemplateDef.nameEn}`
                          : isFr
                          ? `Aperçu A4 en temps réel · ${activeTemplateDef.nameFr}`
                          : `Live A4 Preview · ${activeTemplateDef.nameEn}`}
                      </div>
                    </div>
                  </div>

                  {/* Instant Prev / Next 13-Model Stepper + Filmstrip Toggle */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => stepPreviewTemplate(-1)}
                      aria-label={isFr ? 'Modèle précédent' : 'Previous template'}
                      className="rounded-lg border border-[#D5E4F2] bg-[#F8FBFE] p-1.5 text-[#1F385C] hover:bg-[#EAF2FA] cursor-pointer"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <span className="min-w-[44px] text-center text-[11px] font-semibold text-[#06132F] tabular-nums">
                      {displayedTemplateIndex + 1} / {CV_TEMPLATES.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => stepPreviewTemplate(1)}
                      aria-label={isFr ? 'Modèle suivant' : 'Next template'}
                      className="rounded-lg border border-[#D5E4F2] bg-[#F8FBFE] p-1.5 text-[#1F385C] hover:bg-[#EAF2FA] cursor-pointer"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setLiveStripOpen((v) => !v)}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        liveStripOpen
                          ? 'bg-[#06132F] text-white'
                          : 'border border-[#D5E4F2] bg-white text-[#1F385C] hover:bg-[#F5F9FD]'
                      }`}
                    >
                      <LayoutGrid className="h-3 w-3" />
                      {isFr ? '13 modèles' : '13 templates'}
                    </button>
                  </div>
                </div>

                {/* Confirmation Bar when Previewing a Different Template Before Finalizing */}
                {isPreviewingAlternate && previewTemplate && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#BFD8F5] bg-[#F0F7FF] px-3 py-2 text-xs">
                    <div className="flex items-center gap-2 text-[#06132F] min-w-0">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: previewTemplate.defaultAccent }}
                      />
                      <span className="truncate font-medium">
                        {isFr
                          ? `Prévisualisation non enregistrée — ${previewTemplate.nameFr}`
                          : `Unsaved preview — ${previewTemplate.nameEn}`}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewTemplate(null)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#C5D8EC] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1F385C] hover:bg-[#F8FBFE] whitespace-nowrap cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" />
                        {isFr ? 'Annuler' : 'Revert'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleApplyTemplate(previewTemplate)}
                        className={`inline-flex items-center gap-1 rounded-lg px-3 py-1 text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                          isProCvTemplate(previewTemplate.id) && !canUseProTemplates
                            ? 'bg-amber-600 text-white hover:bg-amber-700'
                            : 'bg-[#06132F] text-white hover:bg-[#102B52]'
                        }`}
                      >
                        <Check className="h-3 w-3" />
                        {isProCvTemplate(previewTemplate.id) && !canUseProTemplates
                          ? isFr
                            ? 'Débloquer (Premium)'
                            : 'Unlock (Premium)'
                          : isFr
                            ? 'Finaliser ce modèle'
                            : 'Finalize template'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Collapsible 13-Miniature Live Filmstrip */}
                {liveStripOpen && (
                  <div className="border-t border-[#E6EEF6] pt-2.5">
                    <CvTemplatesLibrary
                      lang={lang}
                      currentCv={currentCvWithPhoto}
                      previewTemplateId={displayedTemplateDef.id}
                      onPreviewTemplate={(tpl) =>
                        setPreviewTemplate(tpl && tpl.id !== activeTemplateDef.id ? tpl : null)
                      }
                      onSelectTemplate={handleApplyTemplate}
                      canUseProTemplates={canUseProTemplates}
                      variant="strip"
                    />
                  </div>
                )}
              </div>

              <ResponsiveA4Preview designWidth={650} captureRef={livePreviewRef}>
                <CvDocumentRenderer
                  cv={currentCvWithPhoto}
                  lang={lang}
                  templateOverride={previewTemplate ? previewTemplate.id : undefined}
                  accentOverride={previewTemplate ? previewTemplate.defaultAccent : undefined}
                  fontOverride={previewTemplate ? previewTemplate.defaultFont : undefined}
                  layoutOverride={previewTemplate ? previewTemplate.defaultLayout : undefined}
                />
              </ResponsiveA4Preview>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
