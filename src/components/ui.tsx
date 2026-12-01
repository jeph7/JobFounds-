import React, { useState } from 'react';

export const OFFICIAL_LOGO_URL = '/assets/jobfounds-logo.png';

/**
 * Displays the official JOBFOUNDS logo without altering its graphic proportions or colors.
 * Always sits on a pure white surface plate to preserve exact brand contrast.
 */
export function BrandLogo({
  size = 'md',
  className = '',
}: {
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  const heightClass =
    size === 'sm' ? 'h-7' : size === 'lg' ? 'h-12' : 'h-9';

  if (failed) {
    return (
      <span className={`font-display font-extrabold tracking-tight text-[#0B1220] whitespace-nowrap ${className}`}>
        JOB<span className="gop-grad-text">FOUNDS</span>
      </span>
    );
  }

  return (
    <img
      src={OFFICIAL_LOGO_URL}
      alt="JOBFOUNDS — Powered by VADIVAN"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${heightClass} w-auto object-contain select-none ${className}`}
    />
  );
}

/**
 * Standardized surface card following exact crisp white/pale-blue elevation & hairline borders.
 */
export function JfCard({
  children,
  className = '',
  tone = 'white',
}: {
  children: React.ReactNode;
  className?: string;
  tone?: 'white' | 'soft' | 'navy';
}) {
  const toneClass =
    tone === 'navy'
      ? 'bg-[#0B1220] text-white border border-white/10'
      : tone === 'soft'
        ? 'bg-[#F6F9FE] text-[#0B1220] border border-[#DCE7FF]'
        : 'bg-white text-[#0B1220] border border-[#E4E9F2] shadow-[var(--jf-card-sh)]';

  return <section className={`rounded-[20px] ${toneClass} ${className}`}>{children}</section>;
}

/**
 * Standardized horizontal progress / compatibility indicator in royal-blue to indigo-violet gradient.
 */
export function JfProgressBar({
  value,
  max = 100,
  emphasis = 'primary',
}: {
  value: number;
  max?: number;
  emphasis?: 'primary' | 'secondary' | 'muted';
}) {
  const pct = Math.min(100, Math.max(0, (value / max) * 100));
  const barClass =
    emphasis === 'primary'
      ? 'bg-gradient-to-r from-[#2563EB] to-[#4F46E5]'
      : emphasis === 'secondary'
        ? 'bg-[#1D4ED8]'
        : 'bg-[#93B4FD]';

  return (
    <div className="w-full h-1.5 bg-[#EEF4FF] rounded-full overflow-hidden">
      <div
        className={`h-full rounded-full transition-all duration-200 ${barClass}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

/**
 * Unified alert/notice callout calibrated to the pale-blue & royal-indigo visual system.
 */
export function JfNotice({
  children,
  tone = 'info',
  className = '',
}: {
  children: React.ReactNode;
  tone?: 'info' | 'alert';
  className?: string;
}) {
  const style =
    tone === 'alert'
      ? 'bg-[#EEF4FF] border-[#DCE7FF] text-[#0B1220] font-medium'
      : 'bg-[#F6F9FE] border-[#E4E9F2] text-[#4A5568]';

  return (
    <div role={tone === 'alert' ? 'alert' : 'status'} className={`p-4 border rounded-[14px] text-sm ${style} ${className}`}>
      {children}
    </div>
  );
}
