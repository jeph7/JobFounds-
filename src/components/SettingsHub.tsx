import React, { useEffect, useRef, useState } from 'react';
import { Camera, Check, Globe, Save, Trash2, User } from 'lucide-react';
import { CandidateProfile, Lang } from '../types';
import { L, SUPPORTED_LANGUAGES } from '../i18n';

interface SettingsHubProps {
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
  profile: CandidateProfile;
  userEmail: string;
  onSaveProfile: (next: CandidateProfile) => void;
  onNotify?: (msg: string) => void;
}

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_RAW_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB raw upload limit

function isSafeAvatarSrc(url?: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed.length <= 300_000;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function getInitials(name: string, email: string): string {
  const source = (name || email || '').trim();
  if (!source) return '';
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

async function resizeAvatarFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read_failed'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('invalid_image'));
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('canvas_unavailable'));
          return;
        }
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
        if (dataUrl.length > 260_000) {
          resolve(canvas.toDataURL('image/jpeg', 0.68));
          return;
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function SettingsHub({
  lang,
  onChangeLang,
  profile,
  userEmail,
  onSaveProfile,
  onNotify,
}: SettingsHubProps) {
  const isFr = lang === 'fr';
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [avatarUrl, setAvatarUrl] = useState(
    isSafeAvatarSrc(profile.avatarUrl) ? profile.avatarUrl || '' : ''
  );
  const [fullName, setFullName] = useState(profile.fullName || '');
  const [currentTitle, setCurrentTitle] = useState(profile.currentTitle || '');
  const [phone, setPhone] = useState(profile.phone || '');
  const [originCountry, setOriginCountry] = useState(profile.originCountry || '');
  const [city, setCity] = useState(profile.city || '');
  const [linkedin, setLinkedin] = useState(profile.linkedin || '');
  const [bio, setBio] = useState(profile.bio || '');
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setAvatarUrl(isSafeAvatarSrc(profile.avatarUrl) ? profile.avatarUrl || '' : '');
    setFullName(profile.fullName || '');
    setCurrentTitle(profile.currentTitle || '');
    setPhone(profile.phone || '');
    setOriginCountry(profile.originCountry || '');
    setCity(profile.city || '');
    setLinkedin(profile.linkedin || '');
    setBio(profile.bio || '');
  }, [profile]);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setPhotoError(null);
    if (!file) return;

    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setPhotoError(
        L(
          lang,
          'Format non pris en charge. Utilisez une image JPG, PNG ou WebP.',
          'Unsupported image format. Please upload a JPG, PNG, or WebP file.'
        )
      );
      return;
    }
    if (file.size > MAX_RAW_IMAGE_BYTES) {
      setPhotoError(
        L(
          lang,
          'Image trop volumineuse (maximum 5 Mo).',
          'Image is too large (maximum 5 MB).'
        )
      );
      return;
    }

    try {
      const dataUrl = await resizeAvatarFileToDataUrl(file);
      if (!isSafeAvatarSrc(dataUrl)) {
        throw new Error('unsafe_image');
      }
      setAvatarUrl(dataUrl);
      const updatedProfile: CandidateProfile = {
        ...profile,
        fullName: fullName.trim() || profile.fullName,
        avatarUrl: dataUrl,
      };
      onSaveProfile(updatedProfile);
      onNotify?.(
        L(lang, 'Photo de profil mise à jour.', 'Profile photo updated.')
      );
    } catch {
      setPhotoError(
        L(
          lang,
          'Impossible de traiter cette image. Essayez un autre fichier JPG ou PNG.',
          'Could not process this image. Please try another JPG or PNG file.'
        )
      );
    }
  };

  const handleRemovePhoto = () => {
    setPhotoError(null);
    setAvatarUrl('');
    onSaveProfile({
      ...profile,
      avatarUrl: '',
    });
    onNotify?.(L(lang, 'Photo de profil supprimée.', 'Profile photo removed.'));
  };

  const handleSavePersonalInfo = (e: React.FormEvent) => {
    e.preventDefault();
    const safeLinkedin = linkedin.trim();
    const cleanedLinkedin =
      safeLinkedin && /^https?:\/\//i.test(safeLinkedin)
        ? safeLinkedin
        : safeLinkedin
          ? `https://${safeLinkedin}`
          : '';

    const next: CandidateProfile = {
      ...profile,
      fullName: fullName.trim(),
      currentTitle: currentTitle.trim(),
      phone: phone.trim(),
      originCountry: originCountry.trim(),
      city: city.trim(),
      linkedin: cleanedLinkedin,
      bio: bio.trim(),
      avatarUrl,
    };
    onSaveProfile(next);
    setSavedNotice(true);
    onNotify?.(
      L(
        lang,
        'Vos informations personnelles ont été enregistrées.',
        'Your personal information has been saved.'
      )
    );
    window.setTimeout(() => setSavedNotice(false), 3000);
  };

  const initials = getInitials(fullName || profile.fullName, userEmail);

  return (
    <div className="space-y-6 max-w-4xl">
      <section className="bg-white border border-jf-border rounded-xl p-6 space-y-1.5">
        <h1 className="font-display text-2xl font-semibold text-jf-navy">
          {L(lang, 'Paramètres', 'Settings')}
        </h1>
        <p className="text-sm text-slate-600">
          {L(
            lang,
            'Gérez votre langue, votre photo de profil et vos informations personnelles.',
            'Manage your language, profile photo, and personal information.'
          )}
        </p>
      </section>

      {/* 1. Photo de profil */}
      <section className="bg-white border border-jf-border rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-jf-navy pb-3 border-b border-slate-100">
          <Camera className="w-4 h-4 text-jf-blue" />
          <span>{L(lang, 'Photo de profil', 'Profile Photo')}</span>
        </div>

        <div className="flex flex-wrap items-center gap-5">
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt={fullName || userEmail}
              className="w-20 h-20 rounded-full object-cover border-2 border-[#DCE7FF] shrink-0"
            />
          ) : (
            <div className="w-20 h-20 rounded-full bg-[#EEF4FF] border-2 border-[#DCE7FF] flex items-center justify-center shrink-0">
              {initials ? (
                <span className="font-display text-xl font-bold text-[#1D4ED8]">{initials}</span>
              ) : (
                <User className="w-8 h-8 text-[#2563EB]" />
              )}
            </div>
          )}

          <div className="space-y-2.5 flex-1 min-w-[220px]">
            <p className="text-xs text-slate-600">
              {L(
                lang,
                'Ajoutez ou modifiez votre photo de profil (JPG, PNG ou WebP, 5 Mo max). Aucune photo n’est imposée par défaut.',
                'Add or update your profile photo (JPG, PNG, or WebP, max 5 MB). No default person photo is assigned.'
              )}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => void handlePhotoUpload(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>
                  {avatarUrl
                    ? L(lang, 'Changer la photo', 'Change photo')
                    : L(lang, 'Ajouter une photo', 'Add photo')}
                </span>
              </button>
              {avatarUrl && (
                <button
                  type="button"
                  onClick={handleRemovePhoto}
                  className="px-3 py-2 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{L(lang, 'Supprimer', 'Remove')}</span>
                </button>
              )}
            </div>
            {photoError && <p className="text-xs text-rose-600">{photoError}</p>}
          </div>
        </div>
      </section>

      {/* 2. Langue de l'application */}
      <section className="bg-white border border-jf-border rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-jf-navy pb-3 border-b border-slate-100">
          <Globe className="w-4 h-4 text-jf-blue" />
          <span>{L(lang, 'Langue de l’application', 'Application Language')}</span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {SUPPORTED_LANGUAGES.map((item) => (
            <button
              key={item.code}
              type="button"
              onClick={() => {
                onChangeLang(item.code);
                onNotify?.(
                  item.code === 'fr'
                    ? 'Langue mise à jour : Français'
                    : `Language updated: ${item.native}`
                );
              }}
              className={`px-3.5 py-2.5 text-xs font-medium rounded-lg border transition-colors text-left cursor-pointer ${
                lang === item.code
                  ? 'bg-[#EEF4FF] border-[#2563EB] text-[#1D4ED8] font-semibold'
                  : 'bg-white border-jf-border text-slate-700 hover:bg-jf-ice'
              }`}
            >
              <span className="font-mono font-semibold mr-1.5">{item.label}</span>
              <span>{item.native}</span>
            </button>
          ))}
        </div>
      </section>

      {/* 3. Informations personnelles */}
      <section className="bg-white border border-jf-border rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2 text-sm font-semibold text-jf-navy">
            <User className="w-4 h-4 text-jf-blue" />
            <span>{L(lang, 'Informations personnelles', 'Personal Information')}</span>
          </div>
          {savedNotice && (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
              <Check className="w-3.5 h-3.5" />
              {L(lang, 'Enregistré', 'Saved')}
            </span>
          )}
        </div>

        <form onSubmit={handleSavePersonalInfo} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-jf-navy">
                {L(lang, 'Nom complet', 'Full Name')}
              </span>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                maxLength={120}
                placeholder={isFr ? 'Votre nom et prénom' : 'Your full name'}
                className="w-full px-3 py-2 text-sm bg-jf-ice border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-jf-navy">
                {L(lang, 'Adresse e-mail du compte', 'Account Email')}
              </span>
              <input
                type="email"
                value={userEmail}
                readOnly
                className="w-full px-3 py-2 text-sm bg-slate-100 text-slate-600 border border-jf-border rounded-lg cursor-not-allowed"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-jf-navy">
                {L(lang, 'Poste / Titre professionnel', 'Job Title / Profession')}
              </span>
              <input
                type="text"
                value={currentTitle}
                onChange={(e) => setCurrentTitle(e.target.value)}
                maxLength={140}
                placeholder={isFr ? 'Ex. Développeur Full Stack, Comptable…' : 'e.g. Full Stack Developer, Accountant…'}
                className="w-full px-3 py-2 text-sm bg-jf-ice border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-jf-navy">
                {L(lang, 'Téléphone', 'Phone Number')}
              </span>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                maxLength={40}
                placeholder={isFr ? 'Ex. +33 6 12 34 56 78' : 'e.g. +1 555 010 9988'}
                className="w-full px-3 py-2 text-sm bg-jf-ice border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-jf-navy">
                {L(lang, 'Pays', 'Country')}
              </span>
              <input
                type="text"
                value={originCountry}
                onChange={(e) => setOriginCountry(e.target.value)}
                maxLength={80}
                placeholder={isFr ? 'Ex. France, Canada, Haïti…' : 'e.g. France, Canada, United States…'}
                className="w-full px-3 py-2 text-sm bg-jf-ice border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-jf-navy">
                {L(lang, 'Ville', 'City')}
              </span>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                maxLength={80}
                placeholder={isFr ? 'Ex. Paris, Montréal, Lyon…' : 'e.g. Paris, Montreal, London…'}
                className="w-full px-3 py-2 text-sm bg-jf-ice border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-jf-navy">
              {L(lang, 'Lien LinkedIn ou portfolio (optionnel)', 'LinkedIn or Portfolio URL (optional)')}
            </span>
            <input
              type="text"
              value={linkedin}
              onChange={(e) => setLinkedin(e.target.value)}
              maxLength={240}
              placeholder="https://linkedin.com/in/..."
              className="w-full px-3 py-2 text-sm bg-jf-ice border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-jf-navy">
              {L(lang, 'Présentation courte (optionnel)', 'Short Bio (optional)')}
            </span>
            <textarea
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={600}
              rows={3}
              placeholder={
                isFr
                  ? 'Quelques lignes sur votre parcours et vos objectifs professionnels.'
                  : 'A few lines about your background and career goals.'
              }
              className="w-full px-3 py-2 text-sm bg-jf-ice border border-jf-border rounded-lg focus:outline-none focus:border-jf-blue resize-y"
            />
          </label>

          <div className="pt-2">
            <button
              type="submit"
              className="px-5 py-2.5 text-sm font-semibold text-white bg-jf-navy hover:bg-jf-dark rounded-lg inline-flex items-center gap-2 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{L(lang, 'Enregistrer les modifications', 'Save Changes')}</span>
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
