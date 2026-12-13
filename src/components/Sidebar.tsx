import {
  Briefcase,
  FileText,
  Lock,
  LogIn,
  Menu,
  Mic,
  Radar,
  Settings,
  Shield,
  X,
} from 'lucide-react';
import { CandidateProfile, Lang, WorkspaceTab } from '../types';
import { SUPPORTED_LANGUAGES, t } from '../i18n';
import type { BillingEntitlements } from '../utils/api';
import { BrandLogo } from './ui';

export function resolvePlanBadgeInfo(
  entitlements: BillingEntitlements | null | undefined,
  lang: Lang
): {
  label: string;
  tier: 'free' | 'starter' | 'premium';
  isAdmin: boolean;
  isPromo: boolean;
} {
  const isFr = lang === 'fr';
  const isAdmin = Boolean(entitlements?.isAdmin);
  const isPromo = entitlements?.billingSource === 'promotional';
  const planId = entitlements?.effectivePlanId || 'free';

  if (planId === 'candidate_premium') {
    return {
      label: isFr ? 'Plan Premium' : 'Premium Plan',
      tier: 'premium',
      isAdmin,
      isPromo,
    };
  }
  if (planId === 'candidate_starter') {
    return {
      label: isFr ? 'Plan Professionnel' : 'Professional Plan',
      tier: 'starter',
      isAdmin,
      isPromo,
    };
  }
  return {
    label: isFr ? 'Plan Gratuit' : 'Free Plan',
    tier: 'free',
    isAdmin,
    isPromo,
  };
}

export type CoreModuleId = 'job_boost' | 'cv_boost' | 'job_board' | 'entretien';

export function resolveCoreModule(
  activeTab: WorkspaceTab,
  careerSubTab?: 'tracker' | 'interview' | 'mobility'
): CoreModuleId | null {
  if (
    activeTab === 'matching' ||
    activeTab === 'companies' ||
    activeTab === 'watchlist'
  ) {
    return 'job_boost';
  }
  if (activeTab === 'cv' || activeTab === 'ats') {
    return 'cv_boost';
  }
  if (activeTab === 'jobs' || activeTab === 'verify') {
    return 'job_board';
  }
  if (activeTab === 'career') {
    return careerSubTab === 'tracker' ? 'job_board' : 'entretien';
  }
  return null;
}

interface SidebarProps {
  activeTab: WorkspaceTab;
  careerSubTab?: 'tracker' | 'interview' | 'mobility';
  onSelectTab: (tab: WorkspaceTab, subTab?: 'tracker' | 'interview' | 'mobility') => void;
  lang: Lang;
  onToggleLang: (lang: Lang) => void;
  profile: CandidateProfile;
  trackedCount: number;
  alertCount: number;
  messageCount: number;
  signedInEmail: string | null;
  entitlements?: BillingEntitlements | null;
  isAdmin: boolean;
  onSignIn: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeTab,
  careerSubTab,
  onSelectTab,
  lang,
  onToggleLang,
  trackedCount,
  alertCount,
  signedInEmail,
  entitlements = null,
  isAdmin,
  onSignIn,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const tr = t(lang);
  const isFr = lang === 'fr';
  const activeCore = resolveCoreModule(activeTab, careerSubTab);
  const planInfo = resolvePlanBadgeInfo(entitlements, lang);

  const coreModules: Array<{
    key: CoreModuleId;
    tab: WorkspaceTab;
    subTab?: 'tracker' | 'interview' | 'mobility';
    label: string;
    subtitle: string;
    icon: typeof Radar;
    count?: number;
  }> = [
    {
      key: 'job_boost',
      tab: 'matching',
      label: 'Job-Boost',
      subtitle: isFr ? 'Campagnes & candidatures ciblées' : 'Campaigns & targeted applications',
      icon: Radar,
      count: alertCount,
    },
    {
      key: 'cv_boost',
      tab: 'cv',
      label: 'CV Boost',
      subtitle: isFr ? 'CV, ATS & lettres ciblées' : 'CV, ATS & tailored letters',
      icon: FileText,
    },
    {
      key: 'job_board',
      tab: 'jobs',
      label: 'Job Board',
      subtitle: isFr ? 'Offres vérifiées & suivi' : 'Verified jobs & tracker',
      icon: Briefcase,
      count: trackedCount,
    },
    {
      key: 'entretien',
      tab: 'career',
      subTab: 'interview',
      label: isFr ? 'Entretien' : 'Interview Coach',
      subtitle: isFr ? 'Simulation vocale & bilan' : 'Live mock coach & scorecard',
      icon: Mic,
    },
  ];

  const utilityItems: Array<{
    id: WorkspaceTab;
    label: string;
    icon: typeof Settings;
    count?: number;
  }> = [
    { id: 'settings', label: tr.nav.settings, icon: Settings },
    { id: 'account', label: isFr ? 'Compte & Offres' : 'Account & Plan', icon: Shield },
  ];
  if (isAdmin) {
    utilityItems.push({ id: 'admin', label: tr.nav.admin, icon: Lock });
  }

  const handleNav = (id: WorkspaceTab, subTab?: 'tracker' | 'interview' | 'mobility') => {
    onSelectTab(id, subTab);
    onCloseMobile();
  };

  const navContent = (
    <div className="flex flex-col h-full bg-white text-[#0B1220] border-r border-[#E4E9F2] w-64">
      {/* Brand Header */}
      <div className="h-16 px-5 bg-white border-b border-[#E4E9F2] flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={() => handleNav('matching')}
          className="flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-lg cursor-pointer"
          aria-label="JOBFOUNDS"
        >
          <BrandLogo size="md" />
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="lg:hidden p-1.5 text-[#4A5568] hover:text-[#0B1220] hover:bg-[#F6F9FE] rounded-lg"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* 4 Core Modules + Compact Workspace Utilities */}
      <nav className="flex-1 overflow-y-auto px-3.5 py-5 space-y-6" aria-label="Primary modules">
        <div>
          <div className="px-3 mb-2 text-[11px] font-bold uppercase tracking-[0.08em] text-[#7C899C]">
            {isFr ? 'Modules essentiels' : 'Core Modules'}
          </div>
          <ul className="space-y-1">
            {coreModules.map((mod) => {
              const Icon = mod.icon;
              const isActive = activeCore === mod.key;
              return (
                <li key={mod.key}>
                  <button
                    type="button"
                    onClick={() => handleNav(mod.tab, mod.subTab)}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-[12px] transition-all cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                      isActive
                        ? 'bg-[#EEF4FF] text-[#1D4ED8] border border-[#DCE7FF]'
                        : 'text-[#0B1220] hover:bg-[#F6F9FE] border border-transparent'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-[#2563EB]' : 'text-[#7C899C]'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0">
                        <span
                          className={`block text-sm truncate ${
                            isActive ? 'font-bold text-[#1D4ED8]' : 'font-semibold text-[#0B1220]'
                          }`}
                        >
                          {mod.label}
                        </span>
                        <span className="block text-[11px] text-[#7C899C] truncate">
                          {mod.subtitle}
                        </span>
                      </span>
                    </span>
                    {typeof mod.count === 'number' && mod.count > 0 && (
                      <span
                        className={`font-mono text-xs tabular-nums shrink-0 ${
                          isActive ? 'text-[#1D4ED8] font-semibold' : 'text-[#7C899C]'
                        }`}
                      >
                        {mod.count}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="pt-4 border-t border-[#E4E9F2]">
          <div className="px-3 mb-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#7C899C]">
            {isFr ? 'Espace & Gestion' : 'Workspace'}
          </div>
          <ul className="space-y-0.5">
            {utilityItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => handleNav(item.id)}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 text-sm rounded-[10px] transition-all whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                      isActive
                        ? 'bg-[#EEF4FF] text-[#1D4ED8] font-semibold border border-[#DCE7FF]'
                        : 'text-[#4A5568] hover:bg-[#F6F9FE] hover:text-[#0B1220] font-medium border border-transparent'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-[#2563EB]' : 'text-[#7C899C]'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof item.count === 'number' && item.count > 0 && (
                      <span className="font-mono text-xs tabular-nums text-[#7C899C] shrink-0">
                        {item.count}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </nav>

      {/* Current Plan Status (signed in) or Sign-in (guest) & 6-Language Switcher */}
      <div className="p-4 border-t border-[#E4E9F2] space-y-3 shrink-0 bg-[#F6F9FE]/70">
        {signedInEmail ? (
          <button
            type="button"
            onClick={() => handleNav('account')}
            className={`w-full text-left p-3 rounded-[12px] border transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
              planInfo.tier === 'premium'
                ? 'bg-[#0B1220] text-white border-[#0B1220] hover:bg-[#13203A]'
                : planInfo.tier === 'starter'
                  ? 'bg-[#EEF4FF] text-[#0B1220] border-[#BFDBFE] hover:border-[#2563EB]'
                  : 'bg-white text-[#0B1220] border-[#D9E2EC] hover:border-[#2563EB]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-[10px] font-bold uppercase tracking-[0.08em] ${
                  planInfo.tier === 'premium' ? 'text-sky-300' : 'text-[#64748B]'
                }`}
              >
                {isFr ? 'Votre forfait' : 'Your plan'}
              </span>
              {planInfo.isAdmin && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-200">
                  Admin
                </span>
              )}
              {!planInfo.isAdmin && planInfo.isPromo && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                  Promo
                </span>
              )}
            </div>
            <div
              className={`text-sm font-bold mt-0.5 truncate ${
                planInfo.tier === 'premium'
                  ? 'text-white'
                  : planInfo.tier === 'starter'
                    ? 'text-[#1D4ED8]'
                    : 'text-[#0B1220]'
              }`}
            >
              {planInfo.label}
            </div>
            <div
              className={`text-[11px] truncate mt-0.5 ${
                planInfo.tier === 'premium' ? 'text-slate-300' : 'text-[#64748B]'
              }`}
            >
              {signedInEmail}
            </div>
            {planInfo.tier === 'free' && (
              <div className="text-[11px] font-semibold text-[#2563EB] mt-1.5">
                {isFr ? 'Passer à Pro ou Premium →' : 'Upgrade to Pro or Premium →'}
              </div>
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={onSignIn}
            className="w-full flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold rounded-[12px] gop-grad-btn whitespace-nowrap cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5 shrink-0" />
            <span>{tr.common.signInGoogle}</span>
          </button>
        )}

        <div>
          <select
            value={lang}
            onChange={(e) => onToggleLang(e.target.value as Lang)}
            aria-label="Language"
            className="w-full text-xs font-medium text-[#0B1220] bg-white border border-[#E4E9F2] rounded-[10px] px-3 py-2 focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/15"
          >
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code} className="bg-white text-[#0B1220]">
                {l.label} — {l.native}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0 h-screen sticky top-0">
        {navContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#0B1220]/50 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{navContent}</div>
        </div>
      )}
    </>
  );
}

export function TopHeader({
  activeTab,
  careerSubTab,
  lang,
  signedInEmail = null,
  entitlements = null,
  onOpenAccount,
  onOpenMobile,
  primaryActionLabel,
  onPrimaryAction,
}: {
  activeTab: WorkspaceTab;
  careerSubTab?: 'tracker' | 'interview' | 'mobility';
  lang: Lang;
  signedInEmail?: string | null;
  entitlements?: BillingEntitlements | null;
  onOpenAccount?: () => void;
  onOpenMobile: () => void;
  primaryActionLabel: string;
  onPrimaryAction: () => void;
}) {
  const tr = t(lang);
  const isFr = lang === 'fr';
  const core = resolveCoreModule(activeTab, careerSubTab);
  const planInfo = resolvePlanBadgeInfo(entitlements, lang);

  const moduleTitle =
    core === 'job_boost'
      ? 'Job-Boost'
      : core === 'cv_boost'
        ? 'CV Boost'
        : core === 'job_board'
          ? 'Job Board'
          : core === 'entretien'
            ? isFr
              ? 'Entretien'
              : 'Interview Coach'
            : tr.nav[activeTab];

  return (
    <header className="h-14 sm:h-16 bg-white/95 backdrop-blur-md border-b border-[#E4E9F2] px-4 sm:px-8 flex items-center justify-between gap-3 sm:gap-6 sticky top-0 z-30">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobile}
          aria-label="Open navigation"
          className="lg:hidden p-2 -ml-2 text-[#0B1220] hover:bg-[#F6F9FE] rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
        >
          <Menu className="w-5 h-5" />
        </button>

        {/* Mobile Official Brand Logo */}
        <div className="lg:hidden flex items-center shrink-0">
          <BrandLogo size="sm" />
        </div>

        {/* Desktop Breadcrumb */}
        <div className="hidden lg:flex items-center gap-2 text-sm min-w-0">
          <span className="font-display font-bold text-[#7C899C] whitespace-nowrap shrink-0">
            JOBFOUNDS
          </span>
          <span className="text-[#CBD5E1] shrink-0" aria-hidden="true">
            /
          </span>
          <span className="font-semibold text-[#0B1220] truncate">{moduleTitle}</span>
        </div>
      </div>

      <div className="flex items-center gap-2.5 shrink-0">
        {signedInEmail && (
          <button
            type="button"
            onClick={onOpenAccount}
            className={`px-3 h-9 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              planInfo.tier === 'premium'
                ? 'bg-[#0B1220] text-white border-[#0B1220] hover:bg-[#13203A]'
                : planInfo.tier === 'starter'
                  ? 'bg-[#EEF4FF] text-[#1D4ED8] border-[#BFDBFE] hover:border-[#2563EB]'
                  : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1] hover:border-[#2563EB]'
            }`}
          >
            {planInfo.label}
            {planInfo.isAdmin ? ' · Admin' : ''}
          </button>
        )}

        <button
          type="button"
          onClick={onPrimaryAction}
          className="px-4 sm:px-5 h-10 text-xs sm:text-sm font-semibold rounded-full gop-grad-btn whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-2"
        >
          {primaryActionLabel}
        </button>
      </div>
    </header>
  );
}

/**
 * Mobile Bottom Navigation (< lg) mapped directly to the 4 core modules + Menu.
 */
export function MobileBottomNav({
  activeTab,
  careerSubTab,
  onSelectTab,
  onOpenMenu,
  lang,
}: {
  activeTab: WorkspaceTab;
  careerSubTab?: 'tracker' | 'interview' | 'mobility';
  onSelectTab: (tab: WorkspaceTab, subTab?: 'tracker' | 'interview' | 'mobility') => void;
  onOpenMenu: () => void;
  lang: Lang;
}) {
  const tr = t(lang);
  const isFr = lang === 'fr';
  const activeCore = resolveCoreModule(activeTab, careerSubTab);

  const items: Array<{
    key: CoreModuleId | 'menu';
    tab?: WorkspaceTab;
    subTab?: 'tracker' | 'interview' | 'mobility';
    label: string;
    icon: typeof Radar;
  }> = [
    { key: 'job_boost', tab: 'matching', label: 'Job-Boost', icon: Radar },
    { key: 'cv_boost', tab: 'cv', label: 'CV Boost', icon: FileText },
    { key: 'job_board', tab: 'jobs', label: 'Job Board', icon: Briefcase },
    {
      key: 'entretien',
      tab: 'career',
      subTab: 'interview',
      label: isFr ? 'Entretien' : 'Interview',
      icon: Mic,
    },
    { key: 'menu', label: tr.common.all, icon: Menu },
  ];

  return (
    <nav
      aria-label="Mobile quick navigation"
      className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-14 bg-white border-t border-[#E4E9F2] grid grid-cols-5 shadow-[0_-4px_16px_rgba(11,18,32,0.06)]"
    >
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = item.key !== 'menu' && activeCore === item.key;
        return (
          <button
            key={item.key}
            type="button"
            onClick={() =>
              item.key === 'menu'
                ? onOpenMenu()
                : item.tab && onSelectTab(item.tab, item.subTab)
            }
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
              isActive
                ? 'text-[#2563EB] bg-[#EEF4FF]/60 font-semibold'
                : 'text-[#4A5568] hover:text-[#0B1220]'
            }`}
          >
            <Icon
              className={`w-4 h-4 ${isActive ? 'text-[#2563EB]' : 'text-[#7C899C]'}`}
              aria-hidden="true"
            />
            <span className="truncate max-w-[68px]">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

