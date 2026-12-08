import React, { useMemo, useState } from 'react';
import { Check, Eye, Lock, ShieldCheck, X } from 'lucide-react';
import { CvDocument, CvTemplateId, Lang } from '../types';
import {
  CV_TEMPLATES,
  CvTemplateDefinition,
  getSamplePreviewCv,
  resolveCvTemplate,
} from '../data/cvTemplates';
import { CvDocumentRenderer } from './CvDocumentRenderer';

interface CvTemplateGalleryProps {
  lang: Lang;
  currentCv: CvDocument;
  onSelectTemplate: (template: CvTemplateDefinition) => void;
  canUseProTemplates?: boolean;
  onUpgradePlan?: () => void;
}

const CATEGORY_FILTERS: Array<{
  id: 'all' | CvTemplateDefinition['categoryGroup'];
  labelFr: string;
  labelEn: string;
}> = [
  { id: 'all', labelFr: 'Tous les modèles (13)', labelEn: 'All Templates (13)' },
  { id: 'general', labelFr: 'Polyvalents & Débutants', labelEn: 'General & Early Career' },
  { id: 'executive_finance', labelFr: 'Direction & Finance', labelEn: 'Executive & Finance' },
  { id: 'tech_engineering', labelFr: 'Tech & Ingénierie', labelEn: 'Tech & Engineering' },
  { id: 'business_creative', labelFr: 'Marketing, Vente & Créatif', labelEn: 'Marketing, Sales & Creative' },
  { id: 'academic_global', labelFr: 'Académique & International', labelEn: 'Academic & International' },
];

export const CvTemplateGallery: React.FC<CvTemplateGalleryProps> = ({
  lang,
  currentCv,
  onSelectTemplate,
  canUseProTemplates = true,
  onUpgradePlan,
}) => {
  const isFr = lang === 'fr';
  const [filter, setFilter] = useState<'all' | CvTemplateDefinition['categoryGroup']>('all');
  const [previewTemplate, setPreviewTemplate] = useState<CvTemplateDefinition | null>(null);

  const activeTemplateDef = resolveCvTemplate(currentCv.template);

  // Use user's real CV for miniature & full preview if it has content; otherwise realistic sample
  const previewDoc = useMemo(() => {
    const hasRealContent =
      Boolean(currentCv.fullName?.trim()) &&
      (currentCv.experiences.length > 0 || currentCv.skills.length > 0 || Boolean(currentCv.summary?.trim()));
    return hasRealContent ? currentCv : getSamplePreviewCv(lang);
  }, [currentCv, lang]);

  const filteredTemplates = useMemo(() => {
    if (filter === 'all') return CV_TEMPLATES;
    return CV_TEMPLATES.filter((t) => t.categoryGroup === filter);
  }, [filter]);

  const isProTemplate = (tpl: CvTemplateDefinition) => tpl.categoryGroup !== 'general';
  const isTemplateLocked = (tpl: CvTemplateDefinition) => isProTemplate(tpl) && !canUseProTemplates;

  const handleUseTemplate = (tpl: CvTemplateDefinition) => {
    if (isTemplateLocked(tpl)) {
      onUpgradePlan?.();
      return;
    }
    onSelectTemplate(tpl);
  };

  return (
    <div className="space-y-5">
      {/* Header & Category Filters */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h3 className="text-lg font-bold text-[#06132F]">
            {isFr ? 'Bibliothèque de modèles professionnels (13 catégories)' : 'Professional CV Template Library (13 Categories)'}
          </h3>
          <p className="text-sm text-[#556E91]">
            {isFr
              ? 'Changez de modèle à tout moment sans perdre aucune donnée. Tous nos modèles sont structurés pour passer les filtres ATS.'
              : 'Switch templates anytime without losing any data. Every template is engineered for ATS readability.'}
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {CATEGORY_FILTERS.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setFilter(cat.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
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

      {/* Template Grid */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {filteredTemplates.map((tpl) => {
          const isSelected = activeTemplateDef.id === tpl.id;
          const locked = isTemplateLocked(tpl);
          return (
            <div
              key={tpl.id}
              className={`flex flex-col overflow-hidden rounded-2xl border bg-white transition-all ${
                isSelected
                  ? 'border-[#287BC7] ring-2 ring-[#287BC7]/20 shadow-md'
                  : 'border-[#D5E4F2] hover:border-[#7EAEE0] hover:shadow-sm'
              }`}
            >
              {/* Realistic Scaled Miniature */}
              <div
                className="relative h-[220px] w-full overflow-hidden border-b border-[#E6EEF6] bg-[#F5F9FD] cursor-pointer group"
                onClick={() => setPreviewTemplate(tpl)}
              >
                <div
                  className="origin-top-left w-[640px] shadow-sm"
                  style={{ transform: 'scale(0.46)', transformOrigin: 'top left', marginLeft: '14px', marginTop: '12px' }}
                >
                  <CvDocumentRenderer
                    cv={previewDoc}
                    lang={lang}
                    templateOverride={tpl.id as CvTemplateId}
                    accentOverride={tpl.defaultAccent}
                    fontOverride={tpl.defaultFont}
                    layoutOverride={tpl.defaultLayout}
                    miniature
                  />
                </div>
                <div className="absolute inset-0 bg-[#06132F]/0 group-hover:bg-[#06132F]/25 transition-colors flex items-center justify-center">
                  <span className="opacity-0 group-hover:opacity-100 transition-opacity inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#06132F] shadow">
                    <Eye className="h-3.5 w-3.5" />
                    {isFr ? 'Aperçu complet' : 'Full preview'}
                  </span>
                </div>
                {isSelected ? (
                  <div className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-md bg-[#06132F] px-2 py-1 text-[11px] font-semibold text-white shadow">
                    <Check className="h-3 w-3" />
                    {isFr ? 'Actif' : 'Active'}
                  </div>
                ) : locked ? (
                  <div className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-md bg-[#06132F]/90 px-2 py-1 text-[11px] font-semibold text-white shadow">
                    <Lock className="h-3 w-3" />
                    Premium
                  </div>
                ) : null}
              </div>

              {/* Metadata & Actions */}
              <div className="flex flex-1 flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-sm font-bold text-[#06132F]">
                    {isFr ? tpl.nameFr : tpl.nameEn}
                  </h4>
                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-emerald-700 tabular-nums">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {isFr ? tpl.atsLabelFr : tpl.atsLabelEn}
                  </span>
                </div>

                <p className="mt-1.5 text-xs leading-relaxed text-[#556E91]">
                  {isFr ? tpl.descriptionFr : tpl.descriptionEn}
                </p>

                <div className="mt-3 text-[11px] text-[#35537A]">
                  <span className="font-semibold text-[#06132F]">
                    {isFr ? 'Secteurs : ' : 'Sectors: '}
                  </span>
                  {(isFr ? tpl.sectorsFr : tpl.sectorsEn).join(' · ')}
                </div>

                <div className="mt-auto pt-4 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewTemplate(tpl)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#D5E4F2] bg-white px-3 py-2 text-xs font-semibold text-[#1F385C] hover:bg-[#F5F9FD] whitespace-nowrap"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    {isFr ? 'Aperçu' : 'Preview'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUseTemplate(tpl)}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                      isSelected
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : locked
                        ? 'border border-[#D5E4F2] bg-[#F5F9FD] text-[#06132F] hover:bg-[#EAF2FA]'
                        : 'bg-[#06132F] text-white hover:bg-[#102B52]'
                    }`}
                  >
                    {isSelected ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        {isFr ? 'Modèle sélectionné' : 'Selected'}
                      </>
                    ) : locked ? (
                      <>
                        <Lock className="h-3.5 w-3.5" />
                        {isFr ? 'Plan Premium' : 'Premium Plan'}
                      </>
                    ) : isFr ? (
                      'Utiliser ce modèle'
                    ) : (
                      'Use this template'
                    )}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Full Preview Modal */}
      {previewTemplate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#06132F]/60 p-4 backdrop-blur-xs"
          onClick={() => setPreviewTemplate(null)}
        >
          <div
            className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#D5E4F2] bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6EEF6] px-5 py-4">
              <div>
                <h4 className="text-base font-bold text-[#06132F]">
                  {isFr ? previewTemplate.nameFr : previewTemplate.nameEn}
                </h4>
                <p className="text-xs text-[#556E91]">
                  {isFr ? previewTemplate.atsLabelFr : previewTemplate.atsLabelEn} ·{' '}
                  {(isFr ? previewTemplate.sectorsFr : previewTemplate.sectorsEn).join(', ')}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    handleUseTemplate(previewTemplate);
                    setPreviewTemplate(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#06132F] px-4 py-2 text-xs font-semibold text-white hover:bg-[#102B52] whitespace-nowrap"
                >
                  {isTemplateLocked(previewTemplate) ? (
                    <>
                      <Lock className="h-3.5 w-3.5" />
                      {isFr ? 'Passer à Premium' : 'Upgrade to Premium'}
                    </>
                  ) : (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      {isFr ? 'Utiliser ce modèle' : 'Use this template'}
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewTemplate(null)}
                  className="rounded-lg border border-[#D5E4F2] p-2 text-[#556E91] hover:bg-[#F5F9FD]"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto bg-[#F5F9FD] p-5 sm:p-8">
              <div className="mx-auto max-w-[760px]">
                <CvDocumentRenderer
                  cv={previewDoc}
                  lang={lang}
                  templateOverride={previewTemplate.id as CvTemplateId}
                  accentOverride={previewTemplate.defaultAccent}
                  fontOverride={previewTemplate.defaultFont}
                  layoutOverride={previewTemplate.defaultLayout}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
