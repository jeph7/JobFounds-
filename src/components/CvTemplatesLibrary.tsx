import React, { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Lock,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { CvDocument, CvTemplateId, Lang } from '../types';
import {
  CV_TEMPLATES,
  CvTemplateDefinition,
  getSamplePreviewCv,
  isProCvTemplate,
  resolveCvTemplate,
} from '../data/cvTemplates';
import { CvDocumentRenderer } from './CvDocumentRenderer';

export interface CvTemplatesLibraryProps {
  lang: Lang;
  currentCv: CvDocument;
  onSelectTemplate: (template: CvTemplateDefinition) => void;
  /** Optional real-time preview callback (hover or preview-before-apply) */
  onPreviewTemplate?: (template: CvTemplateDefinition | null) => void;
  /** Currently previewed template ID (when hovering or inspecting before finalizing) */
  previewTemplateId?: CvTemplateId | null;
  /** Whether the active plan allows applying & exporting Pro JOBFOUNDS templates (Premium) */
  canUseProTemplates?: boolean;
  /**
   * 'full' renders the complete 13-template library with filters and side-by-side live A4 preview.
   * 'strip' renders a compact horizontal filmstrip of all 13 live miniatures for instant switching inside CvBuilder.
   */
  variant?: 'full' | 'strip';
}

const CATEGORY_FILTERS: Array<{
  id: 'all' | CvTemplateDefinition['categoryGroup'];
  labelFr: string;
  labelEn: string;
}> = [
  { id: 'all', labelFr: 'Tous (13)', labelEn: 'All (13)' },
  { id: 'general', labelFr: 'Éditorial & ATS', labelEn: 'Editorial & ATS' },
  { id: 'executive_finance', labelFr: 'Exécutif', labelEn: 'Executive' },
  { id: 'tech_engineering', labelFr: 'Moderne & Tech', labelEn: 'Modern & Tech' },
  { id: 'business_creative', labelFr: 'Créatif', labelEn: 'Creative' },
  { id: 'academic_global', labelFr: 'Panoramique', labelEn: 'Panoramic' },
];

export interface ResponsiveA4PreviewProps {
  children: React.ReactNode;
  designWidth?: number;
  captureRef?: React.RefObject<HTMLDivElement | null>;
}

/**
 * Keeps full-size A4 CV templates crisp at any container width:
 * - Renders at 1:1 natural flow when container >= designWidth (650px).
 * - Scales down proportionally via CSS transform when narrower (e.g. side preview pane or mobile),
 *   matching exact visual height while preserving an unscaled inner DOM node for PDF capture.
 */
export const ResponsiveA4Preview: React.FC<ResponsiveA4PreviewProps> = ({
  children,
  designWidth = 650,
  captureRef,
}) => {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(designWidth);
  const [contentHeight, setContentHeight] = useState<number>(860);

  useEffect(() => {
    const outer = outerRef.current;
    if (!outer) return;

    const updateWidth = () => {
      const w = outer.clientWidth;
      if (w > 0) setContainerWidth(w);
    };
    updateWidth();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateWidth);
    ro.observe(outer);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const inner = innerRef.current;
    if (!inner || typeof ResizeObserver === 'undefined') return;

    const updateHeight = () => {
      const h = inner.scrollHeight || inner.offsetHeight;
      if (h > 0) setContentHeight(h);
    };
    updateHeight();

    const ro = new ResizeObserver(updateHeight);
    ro.observe(inner);
    return () => ro.disconnect();
  }, [children]);

  const scale = containerWidth < designWidth ? Math.max(0.4, containerWidth / designWidth) : 1;
  const isScaled = scale < 0.999;

  const setInnerAndCaptureRef = (node: HTMLDivElement | null) => {
    innerRef.current = node;
    if (captureRef) {
      captureRef.current = node;
    }
  };

  return (
    <div
      ref={outerRef}
      className="relative w-full overflow-hidden"
      style={isScaled ? { height: `${Math.ceil(contentHeight * scale)}px` } : undefined}
    >
      <div
        className={isScaled ? 'origin-top-left' : 'w-full'}
        style={
          isScaled
            ? {
                width: `${designWidth}px`,
                transform: `scale(${scale})`,
              }
            : undefined
        }
      >
        <div ref={setInnerAndCaptureRef} className="w-full">
          {children}
        </div>
      </div>
    </div>
  );
};

interface MiniatureCanvasProps {
  cv: CvDocument;
  lang: Lang;
  tpl: CvTemplateDefinition;
  scale: number;
  widthPx?: number;
  docHeightPx?: number;
}

const MiniatureCanvas = memo(function MiniatureCanvas({
  cv,
  lang,
  tpl,
  scale,
  widthPx = 650,
  docHeightPx = 900,
}: MiniatureCanvasProps) {
  const scaledWidth = Math.round(widthPx * scale);
  const scaledHeight = Math.round(docHeightPx * scale);

  return (
    <div
      className="relative shrink-0 overflow-hidden bg-white shadow-xs rounded-[3px] border border-slate-200/80"
      style={{
        width: `${scaledWidth}px`,
        height: `${scaledHeight}px`,
      }}
    >
      <div
        className="pointer-events-none select-none absolute left-0 top-0 origin-top-left bg-white"
        style={{
          width: `${widthPx}px`,
          minHeight: `${docHeightPx}px`,
          transform: `scale(${scale})`,
        }}
      >
        <CvDocumentRenderer
          cv={cv}
          lang={lang}
          templateOverride={tpl.id as CvTemplateId}
          accentOverride={tpl.defaultAccent}
          fontOverride={tpl.defaultFont}
          layoutOverride={tpl.defaultLayout}
          miniature
        />
      </div>
    </div>
  );
});

export const CvTemplatesLibrary: React.FC<CvTemplatesLibraryProps> = ({
  lang,
  currentCv,
  onSelectTemplate,
  onPreviewTemplate,
  previewTemplateId = null,
  canUseProTemplates = true,
  variant = 'full',
}) => {
  const isFr = lang === 'fr';
  const [filter, setFilter] = useState<'all' | CvTemplateDefinition['categoryGroup']>('all');
  const [photoFilter, setPhotoFilter] = useState<'all' | 'photo' | 'no-photo'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [inspectedTemplate, setInspectedTemplate] = useState<CvTemplateDefinition | null>(null);
  const [zoomedTemplate, setZoomedTemplate] = useState<CvTemplateDefinition | null>(null);

  const activeTemplateDef = resolveCvTemplate(currentCv.template);

  // Use user's real CV data when present so every miniature faithfully previews their content
  const basePreviewDoc = useMemo(() => {
    const hasRealContent =
      Boolean(currentCv.fullName?.trim()) &&
      (currentCv.experiences.length > 0 ||
        currentCv.skills.length > 0 ||
        Boolean(currentCv.summary?.trim()));
    return hasRealContent ? currentCv : getSamplePreviewCv(lang);
  }, [currentCv, lang]);

  // Defer miniature re-renders while typing in editor fields for zero-lag responsiveness
  const deferredPreviewDoc = useDeferredValue(basePreviewDoc);

  const filteredTemplates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return CV_TEMPLATES.filter((tpl) => {
      if (filter !== 'all' && tpl.categoryGroup !== filter) return false;
      if (photoFilter === 'photo' && !tpl.hasPhoto) return false;
      if (photoFilter === 'no-photo' && tpl.hasPhoto) return false;
      if (!q) return true;
      const hay = [
        tpl.nameFr,
        tpl.nameEn,
        tpl.descriptionFr,
        tpl.descriptionEn,
        ...tpl.sectorsFr,
        ...tpl.sectorsEn,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [filter, photoFilter, searchQuery]);

  // Compact horizontal 13-miniature strip for real-time switching inside CvBuilder
  if (variant === 'strip') {
    const activePreviewId = previewTemplateId ?? activeTemplateDef.id;
    return (
      <div className="space-y-2">
        <div
          className="flex gap-2.5 overflow-x-auto pb-2 pt-0.5 scroll-smooth"
          role="listbox"
          aria-label={
            isFr ? '13 modèles de CV professionnels' : '13 professional CV templates'
          }
        >
          {CV_TEMPLATES.map((tpl, idx) => {
            const isCommitted = activeTemplateDef.id === tpl.id;
            const isPreviewed = activePreviewId === tpl.id;
            return (
              <div
                key={tpl.id}
                role="option"
                aria-selected={isCommitted}
                className={`group relative flex w-[126px] shrink-0 flex-col overflow-hidden rounded-xl border bg-white transition-all duration-150 ${
                  isPreviewed
                    ? 'border-[#287BC7] ring-2 ring-[#287BC7]/25 shadow-sm'
                    : isCommitted
                    ? 'border-[#06132F]'
                    : 'border-[#D5E4F2] hover:border-[#7EAEE0]'
                }`}
              >
                {/* Clicking the miniature triggers instant real-time preview */}
                <button
                  type="button"
                  onClick={() => {
                    if (onPreviewTemplate) {
                      onPreviewTemplate(tpl);
                    } else {
                      onSelectTemplate(tpl);
                    }
                  }}
                  onDoubleClick={() => onSelectTemplate(tpl)}
                  className="relative flex h-[168px] w-full items-center justify-center overflow-hidden bg-[#EEF3F8] p-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#287BC7] cursor-pointer"
                  title={
                    isFr
                      ? `Prévisualiser ${tpl.nameFr} (double-clic pour appliquer)`
                      : `Preview ${tpl.nameEn} (double-click to apply)`
                  }
                >
                  <MiniatureCanvas
                    cv={deferredPreviewDoc}
                    lang={lang}
                    tpl={tpl}
                    scale={0.172}
                    widthPx={650}
                    docHeightPx={900}
                  />
                  {isCommitted && (
                    <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 rounded bg-[#06132F] px-1.5 py-0.5 text-[9px] font-semibold text-white">
                      <Check className="h-2.5 w-2.5" />
                      {isFr ? 'Actif' : 'Active'}
                    </span>
                  )}
                  {!isCommitted && isPreviewed && (
                    <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 rounded bg-[#287BC7] px-1.5 py-0.5 text-[9px] font-semibold text-white">
                      <Eye className="h-2.5 w-2.5" />
                      {isFr ? 'Aperçu' : 'Preview'}
                    </span>
                  )}
                  {isProCvTemplate(tpl.id) && !canUseProTemplates && (
                    <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded bg-amber-600 px-1.5 py-0.5 text-[9px] font-bold text-white">
                      <Lock className="h-2.5 w-2.5" />
                      Premium
                    </span>
                  )}
                </button>

                {/* Title + quick direct apply button */}
                <div className="flex flex-col gap-1 border-t border-[#E6EEF6] bg-white px-2 py-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="h-2 w-2 rounded-full shrink-0 border border-black/10"
                      style={{ backgroundColor: tpl.defaultAccent }}
                    />
                    <span className="truncate text-[10px] font-bold text-[#06132F]">
                      {idx + 1}. {isFr ? tpl.nameFr : tpl.nameEn}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectTemplate(tpl)}
                    className={`w-full rounded-md px-1.5 py-1 text-[10px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      isCommitted
                        ? 'bg-emerald-50 text-emerald-700'
                        : isProCvTemplate(tpl.id) && !canUseProTemplates
                          ? 'bg-amber-50 text-amber-800 hover:bg-amber-600 hover:text-white'
                          : 'bg-[#F0F7FF] text-[#1F385C] hover:bg-[#06132F] hover:text-white'
                    }`}
                  >
                    {isCommitted
                      ? isFr
                        ? 'Sélectionné'
                        : 'Selected'
                      : isProCvTemplate(tpl.id) && !canUseProTemplates
                        ? 'Premium'
                        : isFr
                          ? 'Appliquer'
                          : 'Apply'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  // Full Library Mode with side-by-side real-time A4 preview pane
  const liveStageTemplate =
    inspectedTemplate ??
    (previewTemplateId ? resolveCvTemplate(previewTemplateId) : activeTemplateDef);
  const liveStageIndex = Math.max(
    0,
    CV_TEMPLATES.findIndex((t) => t.id === liveStageTemplate.id)
  );
  const isStageDifferentFromActive = liveStageTemplate.id !== activeTemplateDef.id;

  const stepStageTemplate = (delta: number) => {
    const nextIdx = (liveStageIndex + delta + CV_TEMPLATES.length) % CV_TEMPLATES.length;
    const nextTpl = CV_TEMPLATES[nextIdx];
    setInspectedTemplate(nextTpl);
    onPreviewTemplate?.(nextTpl);
  };

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#D5E4F2] bg-white p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h3 className="text-lg font-bold tracking-tight text-[#06132F]">
              {isFr
                ? 'Bibliothèque de modèles professionnels (13 modèles)'
                : 'Professional CV Templates Library (13 Templates)'}
            </h3>
            <p className="mt-0.5 text-xs text-[#556E91]">
              {isFr
                ? 'Cliquez sur une miniature pour transformer la mise en page de votre CV actif, ou utilisez l’aperçu en temps réel à droite avant de valider.'
                : 'Click any miniature to transform your active CV layout immediately, or inspect the live A4 preview on the right before confirming.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#556E91]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isFr ? 'Filtrer par style ou secteur…' : 'Filter by style or sector…'}
                className="w-full rounded-lg border border-[#D5E4F2] bg-[#F8FBFE] py-1.5 pl-8 pr-3 text-xs text-[#06132F] placeholder:text-[#7A91B0] focus:border-[#287BC7] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="inline-flex items-center rounded-lg border border-[#D5E4F2] bg-[#F8FBFE] p-0.5">
              {(
                [
                  { id: 'all', fr: 'Tous', en: 'All' },
                  { id: 'photo', fr: 'Avec photo', en: 'Photo' },
                  { id: 'no-photo', fr: 'Sans photo', en: 'No photo' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPhotoFilter(opt.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    photoFilter === opt.id
                      ? 'bg-white text-[#06132F] shadow-xs'
                      : 'text-[#556E91] hover:text-[#06132F]'
                  }`}
                >
                  {isFr ? opt.fr : opt.en}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Category Filter Bar */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[#E6EEF6] pt-3">
          {CATEGORY_FILTERS.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setFilter(cat.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                filter === cat.id
                  ? 'bg-[#06132F] text-white'
                  : 'border border-[#D5E4F2] bg-white text-[#1F385C] hover:bg-[#F5F9FD]'
              }`}
            >
              {isFr ? cat.labelFr : cat.labelEn}
            </button>
          ))}
        </div>
      </div>

      {/* Main Split Workspace: Left 13 Faithful Miniatures + Right Live A4 Real-Time Preview */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 items-start">
        {/* Left 7 Cols: 13 Faithful Selectable Miniatures */}
        <div className="xl:col-span-7">
          {filteredTemplates.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#C5D8EC] bg-white p-10 text-center space-y-3">
              <p className="text-sm text-[#556E91]">
                {isFr
                  ? 'Aucun modèle ne correspond à ce filtre.'
                  : 'No template matches this filter.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setPhotoFilter('all');
                  setSearchQuery('');
                }}
                className="rounded-lg border border-[#D5E4F2] bg-white px-4 py-2 text-xs font-semibold text-[#06132F] hover:bg-[#F5F9FD] cursor-pointer"
              >
                {isFr ? 'Afficher les 13 modèles' : 'Show all 13 templates'}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {filteredTemplates.map((tpl) => {
                const isCommitted = activeTemplateDef.id === tpl.id;
                const isInStage = liveStageTemplate.id === tpl.id;
                return (
                  <article
                    key={tpl.id}
                    className={`flex flex-col overflow-hidden rounded-2xl border bg-white transition-all duration-150 ${
                      isCommitted
                        ? 'border-[#06132F] ring-2 ring-[#06132F]/15 shadow-sm'
                        : isInStage
                        ? 'border-[#287BC7] ring-2 ring-[#287BC7]/20 shadow-sm'
                        : 'border-[#D5E4F2] hover:border-[#7EAEE0]'
                    }`}
                  >
                    {/* Clickable Faithful Live Miniature — Clicking selects & transforms active CvDocument */}
                    <div
                      role="button"
                      tabIndex={0}
                      onMouseEnter={() => {
                        setInspectedTemplate(tpl);
                        onPreviewTemplate?.(tpl);
                      }}
                      onFocus={() => {
                        setInspectedTemplate(tpl);
                        onPreviewTemplate?.(tpl);
                      }}
                      onClick={() => {
                        setInspectedTemplate(tpl);
                        onPreviewTemplate?.(null);
                        onSelectTemplate(tpl);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setInspectedTemplate(tpl);
                          onPreviewTemplate?.(null);
                          onSelectTemplate(tpl);
                        }
                      }}
                      className="relative flex h-[328px] w-full items-center justify-center overflow-hidden border-b border-[#E6EEF6] bg-[#EEF3F8] p-3 cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#287BC7]"
                    >
                      <MiniatureCanvas
                        cv={deferredPreviewDoc}
                        lang={lang}
                        tpl={tpl}
                        scale={0.338}
                        widthPx={650}
                        docHeightPx={900}
                      />

                      <div className="absolute inset-0 flex items-center justify-center bg-[#06132F]/0 transition-colors duration-150 group-hover:bg-[#06132F]/22">
                        <span className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#06132F] opacity-0 shadow transition-opacity duration-150 group-hover:opacity-100">
                          <Check className="h-3.5 w-3.5 text-[#287BC7]" />
                          {isCommitted
                            ? isFr
                              ? 'Modèle actif · Ouvrir l’éditeur'
                              : 'Active · Open editor'
                            : isFr
                            ? 'Cliquer pour appliquer'
                            : 'Click to apply'}
                        </span>
                      </div>

                      {isCommitted && (
                        <span className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-md bg-[#06132F] px-2 py-0.5 text-[11px] font-semibold text-white">
                          <Check className="h-3 w-3" />
                          {isFr ? 'Actif' : 'Active'}
                        </span>
                      )}
                    </div>

                    {/* Clean Unboxed Metadata & Controls */}
                    <div className="flex flex-1 flex-col p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0 border border-black/10"
                            style={{ backgroundColor: tpl.defaultAccent }}
                          />
                          <h4 className="truncate text-sm font-bold text-[#06132F]">
                            {isFr ? tpl.nameFr : tpl.nameEn}
                          </h4>
                        </div>
                        <span className="shrink-0 text-[11px] font-semibold text-[#35537A] tabular-nums">
                          {tpl.hasPhoto
                            ? isFr
                              ? 'Avec photo'
                              : 'Photo'
                            : isFr
                            ? 'Sans photo · ATS'
                            : 'No photo · ATS'}
                        </span>
                      </div>

                      <p className="mt-1.5 text-xs leading-relaxed text-[#556E91]">
                        {isFr ? tpl.descriptionFr : tpl.descriptionEn}
                      </p>

                      <div className="mt-2 text-[11px] text-[#556E91]">
                        {(isFr ? tpl.sectorsFr : tpl.sectorsEn).join(' · ')}
                      </div>

                      <div className="mt-auto flex items-center gap-2 pt-3.5">
                        <button
                          type="button"
                          onClick={() => {
                            setInspectedTemplate(tpl);
                            onPreviewTemplate?.(tpl);
                            setZoomedTemplate(tpl);
                          }}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#D5E4F2] bg-white px-3 py-2 text-xs font-semibold text-[#1F385C] hover:bg-[#F5F9FD] whitespace-nowrap cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          {isFr ? 'Aperçu' : 'Preview'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setInspectedTemplate(tpl);
                            onPreviewTemplate?.(null);
                            onSelectTemplate(tpl);
                          }}
                          className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                            isCommitted
                              ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                              : isProCvTemplate(tpl.id) && !canUseProTemplates
                                ? 'bg-amber-600 text-white hover:bg-amber-700'
                                : 'bg-[#06132F] text-white hover:bg-[#102B52]'
                          }`}
                        >
                          {isCommitted ? (
                            <>
                              <Check className="h-3.5 w-3.5" />
                              {isFr ? 'Modifier ce modèle' : 'Edit this template'}
                            </>
                          ) : isProCvTemplate(tpl.id) && !canUseProTemplates ? (
                            <>
                              <Lock className="h-3.5 w-3.5" />
                              {isFr ? 'Débloquer (Premium)' : 'Unlock (Premium)'}
                            </>
                          ) : isFr ? (
                            'Appliquer ce modèle'
                          ) : (
                            'Apply template'
                          )}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Right 5 Cols: Sticky Real-Time A4 Preview Stage */}
        <aside className="xl:col-span-5 xl:sticky xl:top-4 space-y-3">
          <div className="rounded-2xl border border-[#D5E4F2] bg-white p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-[#556E91]">
                  {isFr ? 'Prévisualisation en temps réel' : 'Real-Time Live Preview'}
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: liveStageTemplate.defaultAccent }}
                  />
                  <h4 className="truncate text-sm font-bold text-[#06132F]">
                    {isFr ? liveStageTemplate.nameFr : liveStageTemplate.nameEn}
                  </h4>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => stepStageTemplate(-1)}
                  aria-label={isFr ? 'Modèle précédent' : 'Previous template'}
                  className="rounded-lg border border-[#D5E4F2] p-1.5 text-[#1F385C] hover:bg-[#F5F9FD] cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[44px] text-center text-xs font-semibold text-[#06132F] tabular-nums">
                  {liveStageIndex + 1} / {CV_TEMPLATES.length}
                </span>
                <button
                  type="button"
                  onClick={() => stepStageTemplate(1)}
                  aria-label={isFr ? 'Modèle suivant' : 'Next template'}
                  className="rounded-lg border border-[#D5E4F2] p-1.5 text-[#1F385C] hover:bg-[#F5F9FD] cursor-pointer"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-[#E6EEF6] pt-2.5 text-[11px] text-[#556E91]">
              <span className="inline-flex items-center gap-1.5">
                {liveStageTemplate.hasPhoto ? (
                  <Camera className="h-3.5 w-3.5 text-[#287BC7]" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                )}
                {isFr ? liveStageTemplate.atsLabelFr : liveStageTemplate.atsLabelEn}
              </span>
              <div className="flex items-center gap-2">
                {isStageDifferentFromActive && (
                  <button
                    type="button"
                    onClick={() => {
                      setInspectedTemplate(activeTemplateDef);
                      onPreviewTemplate?.(null);
                    }}
                    className="rounded-lg border border-[#D5E4F2] px-2.5 py-1.5 text-[11px] font-semibold text-[#556E91] hover:bg-[#F5F9FD] whitespace-nowrap cursor-pointer"
                  >
                    {isFr ? 'Annuler' : 'Reset'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onPreviewTemplate?.(null);
                    onSelectTemplate(liveStageTemplate);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold text-white whitespace-nowrap cursor-pointer ${
                    isProCvTemplate(liveStageTemplate.id) && !canUseProTemplates
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-[#06132F] hover:bg-[#102B52]'
                  }`}
                >
                  {isProCvTemplate(liveStageTemplate.id) && !canUseProTemplates ? (
                    <>
                      <Lock className="h-3.5 w-3.5" />
                      {isFr ? 'Débloquer (Premium)' : 'Unlock (Premium)'}
                    </>
                  ) : (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      {isStageDifferentFromActive
                        ? isFr
                          ? 'Appliquer ce style'
                          : 'Apply this style'
                        : isFr
                        ? 'Ouvrir l’éditeur'
                        : 'Open editor'}
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-[#D5E4F2] bg-[#EEF3F8] p-3">
            <div className="max-h-[82vh] overflow-y-auto rounded-lg">
              <ResponsiveA4Preview designWidth={650}>
                <CvDocumentRenderer
                  cv={basePreviewDoc}
                  lang={lang}
                  templateOverride={liveStageTemplate.id as CvTemplateId}
                  accentOverride={liveStageTemplate.defaultAccent}
                  fontOverride={liveStageTemplate.defaultFont}
                  layoutOverride={liveStageTemplate.defaultLayout}
                />
              </ResponsiveA4Preview>
            </div>
          </div>
        </aside>
      </div>

      {/* Fullscreen Zoom Modal */}
      {zoomedTemplate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#06132F]/60 p-4 backdrop-blur-xs"
          onClick={() => setZoomedTemplate(null)}
        >
          <div
            className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#D5E4F2] bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6EEF6] px-5 py-4">
              <div>
                <h4 className="text-base font-bold text-[#06132F]">
                  {isFr ? zoomedTemplate.nameFr : zoomedTemplate.nameEn}
                </h4>
                <p className="text-xs text-[#556E91]">
                  {isFr ? zoomedTemplate.atsLabelFr : zoomedTemplate.atsLabelEn} ·{' '}
                  {(isFr ? zoomedTemplate.sectorsFr : zoomedTemplate.sectorsEn).join(', ')}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onPreviewTemplate?.(null);
                    onSelectTemplate(zoomedTemplate);
                    setZoomedTemplate(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white whitespace-nowrap cursor-pointer ${
                    isProCvTemplate(zoomedTemplate.id) && !canUseProTemplates
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-[#06132F] hover:bg-[#102B52]'
                  }`}
                >
                  {isProCvTemplate(zoomedTemplate.id) && !canUseProTemplates ? (
                    <>
                      <Lock className="h-3.5 w-3.5" />
                      {isFr ? 'Débloquer avec Premium' : 'Unlock with Premium'}
                    </>
                  ) : (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      {isFr ? 'Appliquer et modifier' : 'Apply & edit'}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setZoomedTemplate(null)}
                  className="rounded-lg border border-[#D5E4F2] p-2 text-[#556E91] hover:bg-[#F5F9FD] cursor-pointer"
                  aria-label={isFr ? 'Fermer' : 'Close'}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto bg-[#EEF3F8] p-5 sm:p-8">
              <div className="mx-auto max-w-[760px]">
                <CvDocumentRenderer
                  cv={basePreviewDoc}
                  lang={lang}
                  templateOverride={zoomedTemplate.id as CvTemplateId}
                  accentOverride={zoomedTemplate.defaultAccent}
                  fontOverride={zoomedTemplate.defaultFont}
                  layoutOverride={zoomedTemplate.defaultLayout}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
