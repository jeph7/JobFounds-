import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Loader2, Lock, Plus, Sparkles, Trash2 } from 'lucide-react';
import {
  CvCertification,
  CvDocument,
  CvEducation,
  CvExperience,
  CvProject,
  CvTemplateId,
  Lang,
} from '../types';
import { CV_TEMPLATES } from '../data/cvTemplates';
import { createGuidedCvDraft } from '../utils/api';

interface CvGuidedWizardProps {
  lang: Lang;
  onComplete: (cv: CvDocument) => void;
  onCancel: () => void;
  canUseProTemplates?: boolean;
  onUpgradePlan?: () => void;
}

export const CvGuidedWizard: React.FC<CvGuidedWizardProps> = ({
  lang,
  onComplete,
  onCancel,
  canUseProTemplates = true,
  onUpgradePlan,
}) => {
  const isFr = lang === 'fr';
  const [step, setStep] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');

  const [versionName, setVersionName] = useState(isFr ? 'Nouveau CV guidé' : 'New Guided CV');
  const [fullName, setFullName] = useState('');
  const [headline, setHeadline] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [linkedin, setLinkedin] = useState('');
  const [summary, setSummary] = useState('');

  const [experiences, setExperiences] = useState<CvExperience[]>([
    { id: 'exp_1', role: '', company: '', location: '', period: '', highlights: [''] },
  ]);
  const [education, setEducation] = useState<CvEducation[]>([
    { id: 'edu_1', degree: '', institution: '', year: '' },
  ]);
  const [skillsText, setSkillsText] = useState('');
  const [softSkillsText, setSoftSkillsText] = useState('');
  const [languagesText, setLanguagesText] = useState(isFr ? 'Français (Natif), Anglais (B2)' : 'English (Native)');
  const [certifications, setCertifications] = useState<CvCertification[]>([]);
  const [projects, setProjects] = useState<CvProject[]>([]);
  const [otherInfo, setOtherInfo] = useState('');
  const [template, setTemplate] = useState<CvTemplateId>('classic');

  const steps = isFr
    ? [
        '1. Identité & poste visé',
        '2. Expériences réelles',
        '3. Formations & diplômes',
        '4. Compétences & langues',
        '5. Certifications & projets',
        '6. Modèle & génération',
      ]
    : [
        '1. Identity & Target Role',
        '2. Real Experience',
        '3. Education & Degrees',
        '4. Skills & Languages',
        '5. Certifications & Projects',
        '6. Template & Generate',
      ];

  const splitCsv = (raw: string) =>
    raw
      .split(/[,;\n]/)
      .map((s) => s.trim())
      .filter(Boolean);

  const handleFinish = async (useAiPolish: boolean) => {
    setError('');
    if (!fullName.trim() || !headline.trim()) {
      setError(
        isFr
          ? 'Veuillez renseigner votre nom complet et votre titre / poste visé.'
          : 'Please enter your full name and target job title.'
      );
      setStep(0);
      return;
    }

    const cleanExps = experiences
      .filter((e) => e.role.trim() || e.company.trim())
      .map((e, i) => ({
        ...e,
        id: `exp_${Date.now()}_${i}`,
        highlights: e.highlights.map((h) => h.trim()).filter(Boolean),
      }));

    const cleanEdu = education
      .filter((ed) => ed.degree.trim() || ed.institution.trim())
      .map((ed, i) => ({ ...ed, id: `edu_${Date.now()}_${i}` }));

    const draftPayload = {
      fullName: fullName.trim(),
      headline: headline.trim(),
      email: email.trim(),
      phone: phone.trim(),
      location: location.trim(),
      linkedin: linkedin.trim(),
      summary: summary.trim(),
      experiences: cleanExps,
      education: cleanEdu,
      skills: splitCsv(skillsText),
      softSkills: splitCsv(softSkillsText),
      languages: splitCsv(languagesText),
      certifications: certifications.filter((c) => c.name.trim()),
      projects: projects.filter((p) => p.name.trim() || p.description.trim()),
      otherInfo: otherInfo.trim(),
    };

    const chosenTpl = CV_TEMPLATES.find((t) => t.id === template) || CV_TEMPLATES[0];

    if (!useAiPolish) {
      onComplete({
        id: `cv_${Date.now()}`,
        versionName: versionName.trim() || headline.trim(),
        updatedAt: new Date().toISOString().slice(0, 10),
        template: chosenTpl.id,
        accentColor: chosenTpl.defaultAccent,
        fontFamily: chosenTpl.defaultFont,
        layout: chosenTpl.defaultLayout,
        ...draftPayload,
      });
      return;
    }

    setGenerating(true);
    try {
      const data = await createGuidedCvDraft({ draft: draftPayload, lang });
      const polished = data.cv || {};
      onComplete({
        ...draftPayload,
        ...polished,
        id: `cv_${Date.now()}`,
        versionName: versionName.trim() || headline.trim(),
        updatedAt: new Date().toISOString().slice(0, 10),
        template: chosenTpl.id,
        accentColor: chosenTpl.defaultAccent,
        fontFamily: chosenTpl.defaultFont,
        layout: chosenTpl.defaultLayout,
        fullName: polished.fullName || draftPayload.fullName,
        headline: polished.headline || draftPayload.headline,
        email: polished.email || draftPayload.email,
        phone: polished.phone || draftPayload.phone,
        location: polished.location || draftPayload.location,
        summary: polished.summary || draftPayload.summary,
        experiences: polished.experiences?.length ? polished.experiences : draftPayload.experiences,
        education: polished.education?.length ? polished.education : draftPayload.education,
        skills: polished.skills?.length ? polished.skills : draftPayload.skills,
        languages: polished.languages?.length ? polished.languages : draftPayload.languages,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur de génération.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="rounded-2xl border border-[#D5E4F2] bg-white p-5 sm:p-6 shadow-sm space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6EEF6] pb-4">
        <div>
          <h3 className="text-lg font-bold text-[#06132F]">
            {isFr ? 'Créer un CV de zéro — Assistant guidé' : 'Build a CV from Scratch — Guided Assistant'}
          </h3>
          <p className="text-xs text-[#556E91]">
            {isFr
              ? 'Répondez étape par étape avec vos vraies informations. L’IA structure et formule votre CV sans jamais inventer de faits.'
              : 'Answer step by step with your real background. AI structures and polishes your CV without ever inventing facts.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-[#D5E4F2] px-3 py-1.5 text-xs font-semibold text-[#556E91] hover:bg-[#F5F9FD]"
        >
          {isFr ? 'Fermer' : 'Close'}
        </button>
      </div>

      {/* Stepper */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {steps.map((label, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => setStep(idx)}
            className={`rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition-colors ${
              step === idx
                ? 'bg-[#06132F] text-white'
                : idx < step
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'bg-[#F5F9FD] text-[#556E91] hover:bg-[#EAF2FA]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800">
          {error}
        </div>
      )}

      {/* Step 0: Identity */}
      {step === 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#1F385C]">
              {isFr ? 'Nom de cette version de CV' : 'CV Version Name'}
            </label>
            <input
              value={versionName}
              onChange={(e) => setVersionName(e.target.value)}
              placeholder={isFr ? 'Ex: CV Chef de Projet Senior' : 'e.g. Senior Project Manager CV'}
              className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-sm text-[#06132F] focus:border-[#287BC7] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#1F385C]">
              {isFr ? 'Nom et prénom *' : 'Full Name *'}
            </label>
            <input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Ex: Marie Dupont"
              className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-sm text-[#06132F] focus:border-[#287BC7] focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-[#1F385C]">
              {isFr ? 'Titre professionnel / poste visé *' : 'Professional Headline / Target Role *'}
            </label>
            <input
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              placeholder={isFr ? 'Votre titre professionnel ou poste visé…' : 'Your professional headline or target role…'}
              className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-sm text-[#06132F] focus:border-[#287BC7] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#1F385C]">Email</label>
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nom@email.com"
              className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-sm text-[#06132F] focus:border-[#287BC7] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#1F385C]">
              {isFr ? 'Téléphone' : 'Phone'}
            </label>
            <input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+33 6 00 00 00 00"
              className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-sm text-[#06132F] focus:border-[#287BC7] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#1F385C]">
              {isFr ? 'Ville & pays' : 'City & Country'}
            </label>
            <input
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Ex: Montréal, Canada"
              className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-sm text-[#06132F] focus:border-[#287BC7] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#1F385C]">LinkedIn / Portfolio</label>
            <input
              value={linkedin}
              onChange={(e) => setLinkedin(e.target.value)}
              placeholder="linkedin.com/in/..."
              className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-sm text-[#06132F] focus:border-[#287BC7] focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-[#1F385C]">
              {isFr ? 'Résumé / objectif professionnel (optionnel — l’IA peut le rédiger à partir de vos réponses)' : 'Professional summary (optional — AI can draft it from your real answers)'}
            </label>
            <textarea
              rows={3}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder={isFr ? 'Décrivez en 2-3 phrases votre parcours réel et ce que vous recherchez...' : 'Briefly describe your real background and target goals...'}
              className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-sm text-[#06132F] focus:border-[#287BC7] focus:outline-none"
            />
          </div>
        </div>
      )}

      {/* Step 1: Experiences */}
      {step === 1 && (
        <div className="space-y-4">
          {experiences.map((exp, idx) => (
            <div key={exp.id} className="rounded-xl border border-[#D5E4F2] bg-[#F8FBFE] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#06132F]">
                  {isFr ? `Expérience #${idx + 1}` : `Experience #${idx + 1}`}
                </span>
                {experiences.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setExperiences(experiences.filter((_, i) => i !== idx))}
                    className="text-xs text-rose-600 hover:underline inline-flex items-center gap-1"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {isFr ? 'Retirer' : 'Remove'}
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  value={exp.role}
                  onChange={(e) => {
                    const next = [...experiences];
                    next[idx] = { ...exp, role: e.target.value };
                    setExperiences(next);
                  }}
                  placeholder={isFr ? 'Poste occupé (ex: Comptable Senior)' : 'Job Title'}
                  className="rounded-lg border border-[#D5E4F2] bg-white px-3 py-2 text-sm"
                />
                <input
                  value={exp.company}
                  onChange={(e) => {
                    const next = [...experiences];
                    next[idx] = { ...exp, company: e.target.value };
                    setExperiences(next);
                  }}
                  placeholder={isFr ? 'Entreprise' : 'Company'}
                  className="rounded-lg border border-[#D5E4F2] bg-white px-3 py-2 text-sm"
                />
                <input
                  value={exp.location}
                  onChange={(e) => {
                    const next = [...experiences];
                    next[idx] = { ...exp, location: e.target.value };
                    setExperiences(next);
                  }}
                  placeholder={isFr ? 'Lieu (ex: Lyon, France)' : 'Location'}
                  className="rounded-lg border border-[#D5E4F2] bg-white px-3 py-2 text-sm"
                />
                <input
                  value={exp.period}
                  onChange={(e) => {
                    const next = [...experiences];
                    next[idx] = { ...exp, period: e.target.value };
                    setExperiences(next);
                  }}
                  placeholder={isFr ? 'Période (ex: 2021 – 2025)' : 'Period (e.g. 2021 – 2025)'}
                  className="rounded-lg border border-[#D5E4F2] bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#556E91]">
                  {isFr ? 'Missions & réalisations (1 par ligne)' : 'Key achievements (1 per line)'}
                </label>
                <textarea
                  rows={3}
                  value={exp.highlights.join('\n')}
                  onChange={(e) => {
                    const next = [...experiences];
                    next[idx] = { ...exp, highlights: e.target.value.split('\n') };
                    setExperiences(next);
                  }}
                  placeholder={isFr ? 'Ex: Gestion d’un portefeuille de 45 clients PME...' : 'e.g. Managed a portfolio of 45 SMB clients...'}
                  className="w-full rounded-lg border border-[#D5E4F2] bg-white px-3 py-2 text-sm"
                />
              </div>
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              setExperiences([
                ...experiences,
                { id: `exp_${Date.now()}`, role: '', company: '', location: '', period: '', highlights: [''] },
              ])
            }
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#D5E4F2] bg-white px-3.5 py-2 text-xs font-semibold text-[#1F385C] hover:bg-[#F5F9FD]"
          >
            <Plus className="h-3.5 w-3.5" />
            {isFr ? 'Ajouter une expérience' : 'Add experience'}
          </button>
        </div>
      )}

      {/* Step 2: Education */}
      {step === 2 && (
        <div className="space-y-4">
          {education.map((edu, idx) => (
            <div key={edu.id} className="grid grid-cols-1 gap-3 rounded-xl border border-[#D5E4F2] bg-[#F8FBFE] p-4 sm:grid-cols-3">
              <input
                value={edu.degree}
                onChange={(e) => {
                  const next = [...education];
                  next[idx] = { ...edu, degree: e.target.value };
                  setEducation(next);
                }}
                placeholder={isFr ? 'Diplôme / Formation' : 'Degree / Program'}
                className="rounded-lg border border-[#D5E4F2] bg-white px-3 py-2 text-sm"
              />
              <input
                value={edu.institution}
                onChange={(e) => {
                  const next = [...education];
                  next[idx] = { ...edu, institution: e.target.value };
                  setEducation(next);
                }}
                placeholder={isFr ? 'Établissement / Université' : 'Institution'}
                className="rounded-lg border border-[#D5E4F2] bg-white px-3 py-2 text-sm"
              />
              <div className="flex gap-2">
                <input
                  value={edu.year}
                  onChange={(e) => {
                    const next = [...education];
                    next[idx] = { ...edu, year: e.target.value };
                    setEducation(next);
                  }}
                  placeholder={isFr ? 'Année (ex: 2022)' : 'Year (e.g. 2022)'}
                  className="flex-1 rounded-lg border border-[#D5E4F2] bg-white px-3 py-2 text-sm"
                />
                {education.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setEducation(education.filter((_, i) => i !== idx))}
                    className="rounded-lg border border-rose-200 px-2.5 text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              setEducation([...education, { id: `edu_${Date.now()}`, degree: '', institution: '', year: '' }])
            }
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#D5E4F2] bg-white px-3.5 py-2 text-xs font-semibold text-[#1F385C] hover:bg-[#F5F9FD]"
          >
            <Plus className="h-3.5 w-3.5" />
            {isFr ? 'Ajouter une formation' : 'Add education'}
          </button>
        </div>
      )}

      {/* Step 3: Skills & Languages */}
      {step === 3 && (
        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#1F385C]">
              {isFr ? 'Compétences techniques / métier (séparées par des virgules)' : 'Technical / domain skills (comma-separated)'}
            </label>
            <textarea
              rows={3}
              value={skillsText}
              onChange={(e) => setSkillsText(e.target.value)}
              placeholder={isFr ? 'Vos compétences clés (séparées par des virgules)…' : 'Your key skills (comma-separated)…'}
              className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#1F385C]">
              {isFr ? 'Compétences personnelles / savoir-être (séparées par des virgules)' : 'Soft skills (comma-separated)'}
            </label>
            <input
              value={softSkillsText}
              onChange={(e) => setSoftSkillsText(e.target.value)}
              placeholder={isFr ? 'Ex: Rigueur, Leadership, Négociation, Esprit d’équipe' : 'e.g. Leadership, Analytical thinking, Communication'}
              className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#1F385C]">
              {isFr ? 'Langues maîtrisées (séparées par des virgules)' : 'Languages (comma-separated)'}
            </label>
            <input
              value={languagesText}
              onChange={(e) => setLanguagesText(e.target.value)}
              placeholder={isFr ? 'Ex: Français (Natif), Anglais (C1), Espagnol (B1)' : 'e.g. English (Native), French (C1)'}
              className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-sm"
            />
          </div>
        </div>
      )}

      {/* Step 4: Certifications & Projects */}
      {step === 4 && (
        <div className="space-y-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#06132F]">
                {isFr ? 'Certifications (optionnel)' : 'Certifications (optional)'}
              </span>
              <button
                type="button"
                onClick={() =>
                  setCertifications([
                    ...certifications,
                    { id: `cert_${Date.now()}`, name: '', issuer: '', year: '' },
                  ])
                }
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#287BC7] hover:underline"
              >
                <Plus className="h-3.5 w-3.5" />
                {isFr ? 'Ajouter' : 'Add'}
              </button>
            </div>
            {certifications.map((c, i) => (
              <div key={c.id} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  value={c.name}
                  onChange={(e) => {
                    const next = [...certifications];
                    next[i] = { ...c, name: e.target.value };
                    setCertifications(next);
                  }}
                  placeholder={isFr ? 'Nom certification' : 'Certification name'}
                  className="rounded-lg border border-[#D5E4F2] px-3 py-1.5 text-sm"
                />
                <input
                  value={c.issuer}
                  onChange={(e) => {
                    const next = [...certifications];
                    next[i] = { ...c, issuer: e.target.value };
                    setCertifications(next);
                  }}
                  placeholder={isFr ? 'Organisme' : 'Issuer'}
                  className="rounded-lg border border-[#D5E4F2] px-3 py-1.5 text-sm"
                />
                <input
                  value={c.year}
                  onChange={(e) => {
                    const next = [...certifications];
                    next[i] = { ...c, year: e.target.value };
                    setCertifications(next);
                  }}
                  placeholder={isFr ? 'Année' : 'Year'}
                  className="rounded-lg border border-[#D5E4F2] px-3 py-1.5 text-sm"
                />
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#06132F]">
                {isFr ? 'Projets clés (optionnel)' : 'Key Projects (optional)'}
              </span>
              <button
                type="button"
                onClick={() =>
                  setProjects([
                    ...projects,
                    { id: `proj_${Date.now()}`, name: '', period: '', description: '' },
                  ])
                }
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#287BC7] hover:underline"
              >
                <Plus className="h-3.5 w-3.5" />
                {isFr ? 'Ajouter' : 'Add'}
              </button>
            </div>
            {projects.map((p, i) => (
              <div key={p.id} className="grid grid-cols-1 gap-2 rounded-xl border border-[#D5E4F2] p-3 sm:grid-cols-2">
                <input
                  value={p.name}
                  onChange={(e) => {
                    const next = [...projects];
                    next[i] = { ...p, name: e.target.value };
                    setProjects(next);
                  }}
                  placeholder={isFr ? 'Nom du projet' : 'Project name'}
                  className="rounded-lg border border-[#D5E4F2] px-3 py-1.5 text-sm"
                />
                <input
                  value={p.period || ''}
                  onChange={(e) => {
                    const next = [...projects];
                    next[i] = { ...p, period: e.target.value };
                    setProjects(next);
                  }}
                  placeholder={isFr ? 'Année / Période' : 'Year / Period'}
                  className="rounded-lg border border-[#D5E4F2] px-3 py-1.5 text-sm"
                />
                <textarea
                  rows={2}
                  value={p.description}
                  onChange={(e) => {
                    const next = [...projects];
                    next[i] = { ...p, description: e.target.value };
                    setProjects(next);
                  }}
                  placeholder={isFr ? 'Résultats concrets du projet...' : 'Concrete outcomes...'}
                  className="sm:col-span-2 rounded-lg border border-[#D5E4F2] px-3 py-1.5 text-sm"
                />
              </div>
            ))}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#1F385C]">
              {isFr ? 'Autres informations pertinentes (permis, bénévolat, publications…)' : 'Other relevant info (licenses, volunteering, publications...)'}
            </label>
            <textarea
              rows={2}
              value={otherInfo}
              onChange={(e) => setOtherInfo(e.target.value)}
              className="w-full rounded-xl border border-[#D5E4F2] px-3 py-2 text-sm"
            />
          </div>
        </div>
      )}

      {/* Step 5: Template & Finish */}
      {step === 5 && (
        <div className="space-y-4">
          <p className="text-xs text-[#556E91]">
            {isFr
              ? 'Choisissez le modèle initial de votre CV (vous pourrez en changer à tout moment dans l’éditeur) :'
              : 'Pick your starting CV template (you can switch anytime in the editor):'}
          </p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {CV_TEMPLATES.map((tpl) => {
              const locked = tpl.categoryGroup !== 'general' && !canUseProTemplates;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    if (locked) {
                      onUpgradePlan?.();
                      return;
                    }
                    setTemplate(tpl.id);
                  }}
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    template === tpl.id
                      ? 'border-[#287BC7] bg-[#F0F7FF]'
                      : locked
                      ? 'border-[#E6EEF6] bg-[#F8FBFE] opacity-85 hover:border-[#C5D8EC]'
                      : 'border-[#D5E4F2] bg-white hover:bg-[#F8FBFE]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#06132F]">
                      {isFr ? tpl.nameFr : tpl.nameEn}
                    </span>
                    {template === tpl.id ? (
                      <Check className="h-3.5 w-3.5 text-[#287BC7]" />
                    ) : locked ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#1F385C]">
                        <Lock className="h-3 w-3" />
                        Premium
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1 text-[11px] text-[#556E91]">
                    {isFr ? tpl.atsLabelFr : tpl.atsLabelEn}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E6EEF6] pt-4">
        <button
          type="button"
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          disabled={step === 0}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#D5E4F2] px-4 py-2 text-xs font-semibold text-[#1F385C] disabled:opacity-40"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {isFr ? 'Précédent' : 'Back'}
        </button>

        {step < steps.length - 1 ? (
          <button
            type="button"
            onClick={() => setStep((s) => Math.min(steps.length - 1, s + 1))}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#06132F] px-5 py-2 text-xs font-semibold text-white hover:bg-[#102B52]"
          >
            {isFr ? 'Étape suivante' : 'Next step'}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={generating}
              onClick={() => handleFinish(false)}
              className="rounded-xl border border-[#D5E4F2] bg-white px-4 py-2 text-xs font-semibold text-[#1F385C] hover:bg-[#F5F9FD]"
            >
              {isFr ? 'Créer tel quel' : 'Create as entered'}
            </button>
            <button
              type="button"
              disabled={generating}
              onClick={() => handleFinish(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#287BC7] px-5 py-2 text-xs font-semibold text-white hover:bg-[#1F69AC] disabled:opacity-60"
            >
              {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              {isFr ? 'Structurer & polir avec l’IA (sans invention)' : 'Structure & Polish with AI (Truthful)'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
