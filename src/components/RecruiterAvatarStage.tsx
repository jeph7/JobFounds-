import { useEffect, useMemo, useRef, useState } from 'react';
import recruiterRobotImg from '../assets/images/jobfounds_recruiter_robot_1797112990257.jpg';
import { L } from '../i18n';
import { Lang } from '../types';

export type AvatarState = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking';
export type AvatarExpression = 'welcoming' | 'attentive' | 'encouraging' | 'thinking' | 'probing';

interface RecruiterAvatarStageProps {
  lang: Lang;
  state: AvatarState;
  expression: AvatarExpression;
  /** Real-time normalized vocal amplitude (0..1) from Web Audio AnalyserNode */
  speechEnergy: number;
  /** Optional 5-band frequency snapshot (0..1 each) for nuanced lip articulation */
  speechBands?: number[];
  /** Candidate mic energy (0..1) so avatar subtly reacts while listening */
  candidateMicEnergy?: number;
  /** Role & company label displayed subtly in studio frame */
  roleLabel?: string;
  /** Current live caption spoken by the coach */
  liveCaption?: string;
  /** Whether rendered inside Immersive Full-Screen Video mode */
  immersive?: boolean;
  /** Optional children rendered as Picture-in-Picture (candidate webcam) */
  pipOverlay?: React.ReactNode;
}

export function RecruiterAvatarStage({
  lang,
  state,
  expression,
  speechEnergy,
  speechBands,
  candidateMicEnergy = 0,
  roleLabel = '',
  liveCaption = '',
  immersive = false,
  pipOverlay,
}: RecruiterAvatarStageProps) {
  const [blink, setBlink] = useState(false);
  const [motionTick, setMotionTick] = useState({ tx: 0, ty: 0, rot: 0, gazeX: 0, gazeY: 0 });
  const rafRef = useRef<number | null>(null);
  const energyRef = useRef(0);
  const stateRef = useRef<AvatarState>(state);
  const micRef = useRef(candidateMicEnergy);

  energyRef.current = speechEnergy;
  stateRef.current = state;
  micRef.current = candidateMicEnergy;

  // Natural blinking schedule (every 2.8s to 5.4s, with occasional natural double blink)
  useEffect(() => {
    let timeoutId: number;
    let closeId: number;

    const scheduleBlink = () => {
      const delay = 2600 + Math.random() * 2800;
      timeoutId = window.setTimeout(() => {
        setBlink(true);
        closeId = window.setTimeout(() => {
          setBlink(false);
          scheduleBlink();
        }, 135);
      }, delay);
    };

    scheduleBlink();
    return () => {
      window.clearTimeout(timeoutId);
      window.clearTimeout(closeId);
    };
  }, []);

  // Smooth 60fps micro-motion (breathing, attentive head tilt, subtle conversational nod, eye gaze)
  useEffect(() => {
    const start = performance.now();

    const animate = (now: number) => {
      const t = (now - start) / 1000;
      const st = stateRef.current;
      const speak = energyRef.current;
      const mic = micRef.current;

      // Gentle breathing vertical oscillation
      let ty = Math.sin(t * 1.35) * 1.8;
      let tx = Math.sin(t * 0.65) * 1.1;
      let rot = Math.sin(t * 0.75) * 0.55;
      let gazeX = Math.sin(t * 0.45) * 1.2;
      let gazeY = Math.cos(t * 0.35) * 0.6;

      if (st === 'speaking') {
        // Subtle natural conversational head emphasis driven by vocal cadence
        ty += -speak * 2.4 + Math.sin(t * 4.2) * speak * 1.3;
        rot += Math.sin(t * 2.6) * (0.6 + speak * 1.1);
        gazeX = Math.sin(t * 0.9) * 0.8;
        gazeY = -speak * 0.5;
      } else if (st === 'listening') {
        // Attentive slight head tilt + responsive micro-nod when candidate speaks
        rot += 0.9 + Math.sin(t * 1.9) * (mic * 0.9);
        ty += mic > 0.18 ? Math.sin(t * 3.4) * 1.6 : 0;
        gazeX = 0;
        gazeY = 0;
      } else if (st === 'thinking') {
        // Thoughtful slight upward-right gaze shift
        rot += -1.1;
        gazeX = 2.4 + Math.sin(t * 1.1) * 0.6;
        gazeY = -1.6;
      }

      setMotionTick({ tx, ty, rot, gazeX, gazeY });
      rafRef.current = window.requestAnimationFrame(animate);
    };

    rafRef.current = window.requestAnimationFrame(animate);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const clampedEnergy = Math.max(0, Math.min(1, speechEnergy));
  const mouthOpen = state === 'speaking' ? Math.min(1, Math.pow(clampedEnergy, 0.72) * 1.15) : 0;
  const bands = useMemo(() => {
    if (speechBands && speechBands.length >= 5) {
      return speechBands.slice(0, 7);
    }
    if (state !== 'speaking') {
      return [0.06, 0.08, 0.1, 0.08, 0.06, 0.08, 0.06];
    }
    return [
      Math.min(1, mouthOpen * 0.65),
      Math.min(1, mouthOpen * 0.92),
      Math.min(1, mouthOpen * 1.05),
      Math.min(1, mouthOpen * 0.88),
      Math.min(1, mouthOpen * 0.98),
      Math.min(1, mouthOpen * 0.74),
      Math.min(1, mouthOpen * 0.55),
    ];
  }, [speechBands, state, mouthOpen]);

  const statusMeta = useMemo(() => {
    switch (state) {
      case 'connecting':
        return {
          label: L(lang, 'Connexion au studio vocal…', 'Connecting to voice studio…'),
          accent: 'border-sky-400/50 text-sky-200 bg-slate-900/80',
        };
      case 'speaking':
        return {
          label: L(lang, 'Le recruteur IA vous parle', 'AI Recruiter is speaking'),
          accent: 'border-blue-400/60 text-blue-100 bg-blue-950/80',
        };
      case 'thinking':
        return {
          label: L(lang, 'Analyse de votre réponse…', 'Analyzing your response…'),
          accent: 'border-amber-300/60 text-amber-100 bg-slate-900/85',
        };
      case 'listening':
        return {
          label: L(lang, 'À l’écoute — répondez naturellement', 'Listening — speak naturally'),
          accent: 'border-emerald-400/60 text-emerald-100 bg-slate-900/85',
        };
      default:
        return {
          label: L(lang, 'Recruteur IA JOBFOUNDS prêt', 'JOBFOUNDS AI Recruiter ready'),
          accent: 'border-slate-500/50 text-slate-200 bg-slate-900/80',
        };
    }
  }, [lang, state]);

  const expressionLabel = useMemo(() => {
    switch (expression) {
      case 'encouraging':
        return L(lang, 'Expression : Encourageant', 'Expression: Encouraging');
      case 'probing':
        return L(lang, 'Expression : Approfondissement', 'Expression: Probing');
      case 'thinking':
        return L(lang, 'Expression : Réflexion', 'Expression: Thinking');
      case 'attentive':
        return L(lang, 'Expression : Écoute active', 'Expression: Active listening');
      default:
        return L(lang, 'Expression : Accueil', 'Expression: Welcoming');
    }
  }, [expression, lang]);

  const eyeGlowFilter =
    expression === 'encouraging'
      ? 'brightness(1.22) saturate(1.15)'
      : expression === 'probing'
        ? 'brightness(1.12) contrast(1.15)'
        : expression === 'thinking'
          ? 'brightness(0.95) saturate(0.9)'
          : 'brightness(1.06)';

  const trimmedCaption = liveCaption.trim();
  const displayCaption =
    trimmedCaption.length > 210 ? `…${trimmedCaption.slice(-205)}` : trimmedCaption;

  return (
    <div
      className={`relative w-full overflow-hidden bg-slate-950 select-none ${
        immersive
          ? 'h-full min-h-[420px] rounded-none sm:rounded-2xl border border-slate-800'
          : 'aspect-[16/10] sm:aspect-[16/9] max-h-[460px] rounded-xl border border-jf-border'
      }`}
    >
      {/* Ambient studio backdrop reflection */}
      <div
        className="absolute inset-0 pointer-events-none transition-opacity duration-500"
        style={{
          background:
            state === 'speaking'
              ? 'radial-gradient(circle at 50% 38%, rgba(59,130,246,0.22), rgba(2,6,23,0.92) 72%)'
              : state === 'listening'
                ? 'radial-gradient(circle at 50% 38%, rgba(16,185,129,0.14), rgba(2,6,23,0.92) 72%)'
                : 'radial-gradient(circle at 50% 38%, rgba(148,163,184,0.12), rgba(2,6,23,0.94) 72%)',
        }}
      />

      {/* Centered Animated Square Portrait Stage so facial overlays stay pixel-locked at any viewport ratio */}
      <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
        <div
          className="relative h-full aspect-square max-w-full will-change-transform"
          style={{
            transform: `translate3d(${motionTick.tx.toFixed(2)}px, ${motionTick.ty.toFixed(2)}px, 0) rotate(${motionTick.rot.toFixed(2)}deg) scale(${(1.03 + mouthOpen * 0.012).toFixed(4)})`,
            transition: 'transform 90ms linear',
          }}
        >
          <img
            src={recruiterRobotImg}
            alt={L(lang, 'Avatar Recruteur IA JOBFOUNDS', 'JOBFOUNDS AI Recruiter Avatar')}
            className="w-full h-full object-cover object-top"
            draggable={false}
          />

          {/* Subtle speaking energy rim illumination on visor */}
          <div
            className="absolute inset-x-[34%] top-[16%] h-[32%] rounded-[48%] pointer-events-none transition-opacity duration-150"
            style={{
              opacity: state === 'speaking' ? 0.16 + mouthOpen * 0.34 : state === 'thinking' ? 0.18 : 0.05,
              boxShadow:
                state === 'thinking'
                  ? 'inset 0 0 28px rgba(251,191,36,0.35)'
                  : 'inset 0 0 32px rgba(96,165,250,0.5)',
            }}
          />

          {/* Left Eye Gaze + Expression + Natural Blink Overlay */}
          <div
            className="absolute pointer-events-none"
            style={{
              left: '40.8%',
              top: '27.6%',
              width: '7.4%',
              height: '4.4%',
            }}
          >
            {/* Subtle glowing iris reflection shift for eye-contact tracking */}
            <div
              className="w-full h-full rounded-full transition-transform duration-150"
              style={{
                transform: `translate3d(${motionTick.gazeX.toFixed(2)}px, ${motionTick.gazeY.toFixed(2)}px, 0)`,
                filter: eyeGlowFilter,
                background:
                  'radial-gradient(circle, rgba(147,197,253,0.42) 0%, rgba(59,130,246,0.12) 55%, transparent 75%)',
              }}
            />
            {/* Eyelid blink shutter */}
            <div
              className="absolute inset-0 rounded-[45%] bg-slate-900/95 transition-transform duration-100 origin-top"
              style={{
                transform: blink ? 'scaleY(1)' : 'scaleY(0)',
              }}
            />
          </div>

          {/* Right Eye Gaze + Expression + Natural Blink Overlay */}
          <div
            className="absolute pointer-events-none"
            style={{
              left: '51.9%',
              top: '27.6%',
              width: '7.4%',
              height: '4.4%',
            }}
          >
            <div
              className="w-full h-full rounded-full transition-transform duration-150"
              style={{
                transform: `translate3d(${motionTick.gazeX.toFixed(2)}px, ${motionTick.gazeY.toFixed(2)}px, 0)`,
                filter: eyeGlowFilter,
                background:
                  'radial-gradient(circle, rgba(147,197,253,0.42) 0%, rgba(59,130,246,0.12) 55%, transparent 75%)',
              }}
            />
            <div
              className="absolute inset-0 rounded-[45%] bg-slate-900/95 transition-transform duration-100 origin-top"
              style={{
                transform: blink ? 'scaleY(1)' : 'scaleY(0)',
              }}
            />
          </div>

          {/* Real-Time Audio-Synchronized Lip Sync Articulation Aperture */}
          <div
            className="absolute left-1/2 -translate-x-1/2 pointer-events-none flex items-center justify-center"
            style={{
              top: '40.5%',
              width: '11.4%',
              height: '4.6%',
            }}
          >
            {/* Articulated dark vocal cavity opening smoothly with speech amplitude */}
            <div
              className="relative w-full h-full flex items-center justify-center rounded-full overflow-hidden transition-transform duration-75"
              style={{
                background:
                  mouthOpen > 0.04
                    ? 'radial-gradient(ellipse at center, rgba(15,23,42,0.96) 35%, rgba(30,41,59,0.78) 78%, transparent 100%)'
                    : 'transparent',
                transform: `scaleX(${(0.84 + mouthOpen * 0.28).toFixed(3)}) scaleY(${(0.18 + mouthOpen * 0.92).toFixed(3)})`,
                opacity: mouthOpen > 0.03 ? 0.94 : 0,
              }}
            >
              {/* Soft cobalt acoustic voice-sync line inside mouth visor */}
              <div
                className="flex items-center justify-center gap-[2px] w-[78%] h-[70%]"
                aria-hidden="true"
              >
                {bands.slice(0, 5).map((b, idx) => (
                  <span
                    key={idx}
                    className="w-[3px] rounded-full bg-sky-300/90 transition-transform duration-75"
                    style={{
                      height: '100%',
                      transform: `scaleY(${Math.max(0.15, Math.min(1, b * 1.1)).toFixed(2)})`,
                      boxShadow: '0 0 6px rgba(125,211,252,0.75)',
                    }}
                  />
                ))}
              </div>
            </div>

            {/* Subtle warm smile highlight when encouraging */}
            {expression === 'encouraging' && mouthOpen <= 0.05 && (
              <div
                className="absolute inset-x-[15%] bottom-[22%] h-[2px] rounded-full bg-sky-300/35"
                aria-hidden="true"
              />
            )}
          </div>
        </div>
      </div>

      {/* Subtle top & bottom gradient scrims for legible studio HUD */}
      <div className="absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-slate-950/85 via-slate-950/35 to-transparent pointer-events-none" />
      <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-slate-950/92 via-slate-950/55 to-transparent pointer-events-none" />

      {/* Top Studio Header Bar */}
      <div className="absolute top-3 inset-x-3 sm:top-4 sm:inset-x-4 flex flex-wrap items-center justify-between gap-2 z-10">
        <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-slate-950/75 backdrop-blur-md border border-white/10 text-white">
          <div className="text-xs font-semibold tracking-tight">
            JOBFOUNDS · {L(lang, 'Recruteur IA', 'AI Recruiter')}
          </div>
          {roleLabel && (
            <span className="hidden sm:inline text-[11px] text-slate-300 border-l border-white/15 pl-2.5 truncate max-w-[240px]">
              {roleLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div
            className={`px-3 py-1.5 rounded-lg border backdrop-blur-md text-[11px] font-medium ${statusMeta.accent}`}
          >
            {statusMeta.label}
          </div>
          <div className="hidden md:block px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-white/10 text-[11px] text-slate-300">
            {expressionLabel}
          </div>
        </div>
      </div>

      {/* Optional Candidate Camera Picture-in-Picture */}
      {pipOverlay && (
        <div className="absolute bottom-16 right-3 sm:bottom-20 sm:right-4 z-20">{pipOverlay}</div>
      )}

      {/* Bottom Live Audio Spectrum + Real-Time Coach Subtitle */}
      <div className="absolute bottom-3 inset-x-3 sm:bottom-4 sm:inset-x-5 z-10 flex flex-col items-center gap-2 pointer-events-none">
        {displayCaption && (
          <div className="max-w-2xl px-3.5 py-2 rounded-lg bg-slate-950/80 backdrop-blur-md border border-white/10 text-center text-xs sm:text-sm text-slate-100 leading-snug shadow-lg">
            {displayCaption}
          </div>
        )}

        {/* Real-time 7-bar vocal cadence visualizer */}
        <div className="flex items-end justify-center gap-1 h-4" aria-hidden="true">
          {bands.map((level, i) => {
            const activeLevel =
              state === 'speaking'
                ? Math.max(0.18, level)
                : state === 'listening'
                  ? Math.max(0.12, candidateMicEnergy * (0.6 + (i % 3) * 0.25))
                  : 0.14;
            return (
              <span
                key={i}
                className={`w-1 rounded-full transition-all duration-75 ${
                  state === 'speaking'
                    ? 'bg-sky-400'
                    : state === 'listening'
                      ? 'bg-emerald-400'
                      : 'bg-slate-500/70'
                }`}
                style={{
                  height: `${Math.round(Math.min(1, activeLevel) * 16)}px`,
                }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
