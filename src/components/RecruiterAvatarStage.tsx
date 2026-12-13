import { useEffect, useMemo, useRef, useState } from 'react';
import recruiterRobotImg from '../assets/images/jobfounds_recruiter_robot_1797112990257.jpg';
import recruiterFemaleImg from '../assets/images/recruiter_avatar_female_1797176316297.jpg';
import recruiterMaleImg from '../assets/images/recruiter_avatar_male_1797176315069.jpg';
import { L } from '../i18n';
import { Lang } from '../types';

export type AvatarState = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking';
export type AvatarExpression = 'welcoming' | 'attentive' | 'encouraging' | 'thinking' | 'probing';
export type AvatarPersona = 'female' | 'male' | 'robot';

interface RecruiterAvatarStageProps {
  lang: Lang;
  persona?: AvatarPersona;
  state: AvatarState;
  expression: AvatarExpression;
  /** Real-time normalized vocal amplitude (0..1) from Web Audio AnalyserNode */
  speechEnergy: number;
  /** Optional 5-7 band frequency snapshot (0..1 each) for nuanced lip articulation */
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

interface PortraitFaceAnchors {
  leftEye: { left: string; top: string; width: string; height: string };
  rightEye: { left: string; top: string; width: string; height: string };
  mouth: { left: string; top: string; width: string; height: string };
  eyelidTop: string;
  eyelidBottom: string;
  lipOuterTint: string;
}

const HUMAN_ANCHORS: Record<'female' | 'male', PortraitFaceAnchors> = {
  female: {
    leftEye: { left: '42.4%', top: '26.2%', width: '6.1%', height: '2.9%' },
    rightEye: { left: '53.0%', top: '26.0%', width: '6.1%', height: '2.9%' },
    mouth: { left: '50.8%', top: '38.3%', width: '10.0%', height: '3.4%' },
    eyelidTop: 'rgba(198, 155, 132, 0.96)',
    eyelidBottom: 'rgba(164, 120, 99, 0.95)',
    lipOuterTint: 'rgba(155, 84, 82, 0.42)',
  },
  male: {
    leftEye: { left: '41.9%', top: '27.4%', width: '5.9%', height: '2.8%' },
    rightEye: { left: '52.4%', top: '27.2%', width: '5.9%', height: '2.8%' },
    mouth: { left: '50.3%', top: '39.6%', width: '10.2%', height: '3.3%' },
    eyelidTop: 'rgba(184, 137, 111, 0.96)',
    eyelidBottom: 'rgba(148, 102, 79, 0.95)',
    lipOuterTint: 'rgba(134, 78, 72, 0.40)',
  },
};

export function RecruiterAvatarStage({
  lang,
  persona = 'female',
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
  const [imgFailed, setImgFailed] = useState(false);
  const [motionTick, setMotionTick] = useState({ tx: 0, ty: 0, rot: 0, gazeX: 0, gazeY: 0 });
  const rafRef = useRef<number | null>(null);
  const energyRef = useRef(0);
  const stateRef = useRef<AvatarState>(state);
  const micRef = useRef(candidateMicEnergy);

  energyRef.current = speechEnergy;
  stateRef.current = state;
  micRef.current = candidateMicEnergy;

  useEffect(() => {
    setImgFailed(false);
  }, [persona]);

  // Natural blinking cadence (2.5s - 5.2s, occasional realistic double blink)
  useEffect(() => {
    let timeoutId: number;
    let closeId: number;
    let secondOpenId: number;
    let secondCloseId: number;

    const scheduleBlink = () => {
      const delay = 2500 + Math.random() * 2700;
      timeoutId = window.setTimeout(() => {
        setBlink(true);
        closeId = window.setTimeout(() => {
          setBlink(false);
          if (Math.random() < 0.2) {
            secondOpenId = window.setTimeout(() => {
              setBlink(true);
              secondCloseId = window.setTimeout(() => {
                setBlink(false);
                scheduleBlink();
              }, 110);
            }, 130);
          } else {
            scheduleBlink();
          }
        }, 125);
      }, delay);
    };

    scheduleBlink();
    return () => {
      window.clearTimeout(timeoutId);
      window.clearTimeout(closeId);
      window.clearTimeout(secondOpenId);
      window.clearTimeout(secondCloseId);
    };
  }, []);

  // Smooth 60fps micro-motion (breathing, attentive head tilt, conversational nod, subtle eye saccades)
  useEffect(() => {
    const start = performance.now();

    const animate = (now: number) => {
      const t = (now - start) / 1000;
      const st = stateRef.current;
      const speak = energyRef.current;
      const mic = micRef.current;

      // Subtle natural breathing & idle presence
      let ty = Math.sin(t * 1.25) * 1.5;
      let tx = Math.sin(t * 0.55) * 0.9;
      let rot = Math.sin(t * 0.65) * 0.45;
      let gazeX = Math.sin(t * 0.42) * 0.9;
      let gazeY = Math.cos(t * 0.31) * 0.45;

      if (st === 'speaking') {
        ty += -speak * 2.1 + Math.sin(t * 3.9) * speak * 1.25;
        tx += Math.cos(t * 1.4) * (0.4 + speak * 0.7);
        rot += Math.sin(t * 2.3) * (0.55 + speak * 1.05);
        gazeX = Math.sin(t * 0.85) * 0.65;
        gazeY = -speak * 0.35;
      } else if (st === 'listening') {
        rot += 0.75 + Math.sin(t * 1.8) * (mic * 0.85);
        ty += mic > 0.16 ? Math.sin(t * 3.2) * 1.45 : 0;
        gazeX = 0;
        gazeY = 0;
      } else if (st === 'thinking') {
        rot += -0.95;
        gazeX = 1.9 + Math.sin(t * 1.0) * 0.45;
        gazeY = -1.2;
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
  const mouthOpen = state === 'speaking' ? Math.min(1, Math.pow(clampedEnergy, 0.72) * 1.12) : 0;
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

  // Formant width vs height modulation for more natural vowel vs consonant mouth shaping
  const lowBand = bands[1] ?? mouthOpen;
  const midBand = bands[3] ?? mouthOpen;
  const mouthWidthScale = 0.72 + Math.min(0.45, midBand * 0.34 + mouthOpen * 0.16);
  const mouthHeightScale = 0.12 + Math.min(1.05, lowBand * 0.42 + mouthOpen * 0.68);

  const portraitSrc =
    persona === 'male'
      ? recruiterMaleImg
      : persona === 'robot'
        ? recruiterRobotImg
        : recruiterFemaleImg;

  const personaTitle = useMemo(() => {
    if (persona === 'male') {
      return L(lang, 'Recruteur IA', 'AI Recruiter');
    }
    if (persona === 'robot') {
      return L(lang, 'Robot Recruteur IA', 'AI Robot Recruiter');
    }
    return L(lang, 'Recruteuse IA', 'AI Recruiter');
  }, [lang, persona]);

  const statusMeta = useMemo(() => {
    switch (state) {
      case 'connecting':
        return {
          label: L(lang, 'Connexion au studio vocal…', 'Connecting to voice studio…'),
          accent: 'border-sky-400/50 text-sky-200 bg-slate-900/80',
        };
      case 'speaking':
        return {
          label:
            persona === 'female'
              ? L(lang, 'La recruteuse IA vous parle', 'AI Recruiter is speaking')
              : L(lang, 'Le recruteur IA vous parle', 'AI Recruiter is speaking'),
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
          label:
            persona === 'female'
              ? L(lang, 'Recruteuse IA JOBFOUNDS prête', 'JOBFOUNDS AI Recruiter ready')
              : L(lang, 'Recruteur IA JOBFOUNDS prêt', 'JOBFOUNDS AI Recruiter ready'),
          accent: 'border-slate-500/50 text-slate-200 bg-slate-900/80',
        };
    }
  }, [lang, persona, state]);

  const expressionLabel = useMemo(() => {
    switch (expression) {
      case 'encouraging':
        return L(lang, 'Expression : Encourageante', 'Expression: Encouraging');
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

  const isHuman = persona === 'female' || persona === 'male';
  const anchors = isHuman ? HUMAN_ANCHORS[persona] : null;

  const trimmedCaption = liveCaption.trim();
  const displayCaption =
    trimmedCaption.length > 210 ? `…${trimmedCaption.slice(-205)}` : trimmedCaption;

  const humanToneFilter =
    expression === 'encouraging'
      ? 'brightness(1.04) saturate(1.05)'
      : expression === 'probing'
        ? 'contrast(1.04)'
        : expression === 'thinking'
          ? 'brightness(0.98)'
          : 'none';

  return (
    <div
      className={`relative w-full overflow-hidden bg-slate-950 select-none ${
        immersive
          ? 'h-full min-h-[420px] rounded-none sm:rounded-2xl border border-slate-800'
          : 'aspect-[16/10] sm:aspect-[16/9] max-h-[460px] rounded-xl border border-jf-border'
      }`}
    >
      {/* Ambient studio backdrop lighting tied to live audio energy */}
      <div
        className="absolute inset-0 pointer-events-none transition-opacity duration-500"
        style={{
          background:
            state === 'speaking'
              ? isHuman
                ? 'radial-gradient(circle at 50% 34%, rgba(251,191,36,0.16), rgba(30,58,138,0.22) 45%, rgba(2,6,23,0.94) 76%)'
                : 'radial-gradient(circle at 50% 38%, rgba(59,130,246,0.22), rgba(2,6,23,0.92) 72%)'
              : state === 'listening'
                ? 'radial-gradient(circle at 50% 38%, rgba(16,185,129,0.14), rgba(2,6,23,0.92) 72%)'
                : 'radial-gradient(circle at 50% 38%, rgba(148,163,184,0.12), rgba(2,6,23,0.94) 72%)',
        }}
      />

      {/* Centered Animated Square Portrait Stage so facial overlays stay locked at any viewport ratio */}
      <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
        <div
          className="relative h-full aspect-square max-w-full will-change-transform"
          style={{
            transform: `translate3d(${motionTick.tx.toFixed(2)}px, ${motionTick.ty.toFixed(2)}px, 0) rotate(${motionTick.rot.toFixed(2)}deg) scale(${(1.035 + mouthOpen * 0.011).toFixed(4)})`,
            transition: 'transform 85ms linear',
          }}
        >
          {!imgFailed ? (
            <img
              src={portraitSrc}
              alt={`${L(lang, 'Avatar', 'Avatar')} JOBFOUNDS · ${personaTitle}`}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover object-top transition-[filter] duration-300"
              style={{ filter: isHuman ? humanToneFilter : 'none' }}
              draggable={false}
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center bg-slate-900 text-slate-300 text-xs font-medium">
              <span>JOBFOUNDS · {personaTitle}</span>
            </div>
          )}

          {/* Subtle speaking key-light bloom */}
          <div
            className="absolute inset-0 pointer-events-none transition-opacity duration-150"
            style={{
              opacity: state === 'speaking' ? 0.08 + mouthOpen * 0.16 : 0,
              background: isHuman
                ? 'radial-gradient(circle at 50% 32%, rgba(255,244,229,0.28), transparent 58%)'
                : 'radial-gradient(circle at 50% 32%, rgba(96,165,250,0.34), transparent 58%)',
            }}
          />

          {/* HUMAN STUDIO PORTRAIT ANIMATION (Female / Male — natural eyelids + organic lip-sync, NO robot bars) */}
          {isHuman && anchors && !imgFailed && (
            <>
              {/* Left Eye subtle catchlight gaze shift + soft skin-toned eyelid blink */}
              <div
                className="absolute pointer-events-none overflow-hidden rounded-[48%]"
                style={anchors.leftEye}
              >
                <div
                  className="w-full h-full transition-transform duration-150"
                  style={{
                    transform: `translate3d(${motionTick.gazeX.toFixed(2)}px, ${motionTick.gazeY.toFixed(2)}px, 0)`,
                    background:
                      'radial-gradient(circle at 54% 44%, rgba(255,255,255,0.22) 0%, transparent 45%)',
                  }}
                />
                <div
                  className="absolute inset-0 rounded-[48%] transition-transform duration-100 origin-top"
                  style={{
                    transform: blink ? 'scaleY(1.08)' : 'scaleY(0)',
                    background: `linear-gradient(180deg, ${anchors.eyelidTop} 0%, ${anchors.eyelidBottom} 82%, rgba(45,28,22,0.78) 100%)`,
                    filter: 'blur(0.5px)',
                  }}
                />
              </div>

              {/* Right Eye subtle catchlight gaze shift + soft skin-toned eyelid blink */}
              <div
                className="absolute pointer-events-none overflow-hidden rounded-[48%]"
                style={anchors.rightEye}
              >
                <div
                  className="w-full h-full transition-transform duration-150"
                  style={{
                    transform: `translate3d(${motionTick.gazeX.toFixed(2)}px, ${motionTick.gazeY.toFixed(2)}px, 0)`,
                    background:
                      'radial-gradient(circle at 54% 44%, rgba(255,255,255,0.22) 0%, transparent 45%)',
                  }}
                />
                <div
                  className="absolute inset-0 rounded-[48%] transition-transform duration-100 origin-top"
                  style={{
                    transform: blink ? 'scaleY(1.08)' : 'scaleY(0)',
                    background: `linear-gradient(180deg, ${anchors.eyelidTop} 0%, ${anchors.eyelidBottom} 82%, rgba(45,28,22,0.78) 100%)`,
                    filter: 'blur(0.5px)',
                  }}
                />
              </div>

              {/* Organic Audio-Driven Lip Sync Articulation (soft blended oral cavity + upper teeth hint + chin shadow) */}
              <div
                className="absolute -translate-x-1/2 pointer-events-none flex items-center justify-center"
                style={{
                  left: anchors.mouth.left,
                  top: anchors.mouth.top,
                  width: anchors.mouth.width,
                  height: anchors.mouth.height,
                }}
              >
                {/* Soft outer lip-contour motion shadow */}
                <div
                  className="absolute inset-0 rounded-[50%] transition-transform duration-75"
                  style={{
                    background: `radial-gradient(ellipse at center, ${anchors.lipOuterTint} 0%, transparent 78%)`,
                    transform: `scaleX(${(0.95 + mouthOpen * 0.16).toFixed(3)}) scaleY(${(0.45 + mouthOpen * 0.85).toFixed(3)})`,
                    opacity: mouthOpen > 0.04 ? 0.72 : 0,
                    filter: 'blur(1.4px)',
                  }}
                />

                {/* Inner natural oral aperture synced to vocal FFT energy */}
                <div
                  className="relative w-[78%] h-[78%] rounded-[48%] overflow-hidden transition-transform duration-75"
                  style={{
                    background:
                      'radial-gradient(ellipse at 50% 42%, rgba(56, 20, 24, 0.92) 0%, rgba(92, 34, 38, 0.78) 65%, rgba(130, 62, 62, 0.25) 100%)',
                    transform: `scaleX(${mouthWidthScale.toFixed(3)}) scaleY(${mouthHeightScale.toFixed(3)})`,
                    opacity: mouthOpen > 0.04 ? Math.min(0.9, 0.22 + mouthOpen * 0.78) : 0,
                    boxShadow: 'inset 0 2px 3px rgba(24, 8, 10, 0.55)',
                    filter: 'blur(0.45px)',
                  }}
                >
                  {/* Subtle upper teeth glint on open vowels */}
                  <div
                    className="absolute inset-x-[16%] top-[4%] h-[28%] rounded-b-[45%] transition-opacity duration-75"
                    style={{
                      background:
                        'linear-gradient(180deg, rgba(246, 241, 236, 0.82) 0%, rgba(226, 214, 205, 0.45) 100%)',
                      opacity: mouthOpen > 0.3 ? Math.min(0.68, (mouthOpen - 0.24) * 1.1) : 0,
                    }}
                  />
                  {/* Soft warm lower lip specular */}
                  <div
                    className="absolute inset-x-[22%] bottom-[2%] h-[22%] rounded-t-[50%]"
                    style={{
                      background: 'rgba(176, 104, 98, 0.48)',
                    }}
                  />
                </div>
              </div>
            </>
          )}

          {/* ROBOT STUDIO ANIMATION (Strictly when persona === 'robot') */}
          {persona === 'robot' && !imgFailed && (
            <>
              <div
                className="absolute inset-x-[34%] top-[16%] h-[32%] rounded-[48%] pointer-events-none transition-opacity duration-150"
                style={{
                  opacity:
                    state === 'speaking'
                      ? 0.16 + mouthOpen * 0.34
                      : state === 'thinking'
                        ? 0.18
                        : 0.05,
                  boxShadow:
                    state === 'thinking'
                      ? 'inset 0 0 28px rgba(251,191,36,0.35)'
                      : 'inset 0 0 32px rgba(96,165,250,0.5)',
                }}
              />

              <div
                className="absolute pointer-events-none"
                style={{ left: '40.8%', top: '27.6%', width: '7.4%', height: '4.4%' }}
              >
                <div
                  className="w-full h-full rounded-full transition-transform duration-150"
                  style={{
                    transform: `translate3d(${motionTick.gazeX.toFixed(2)}px, ${motionTick.gazeY.toFixed(2)}px, 0)`,
                    background:
                      'radial-gradient(circle, rgba(147,197,253,0.42) 0%, rgba(59,130,246,0.12) 55%, transparent 75%)',
                  }}
                />
                <div
                  className="absolute inset-0 rounded-[45%] bg-slate-900/95 transition-transform duration-100 origin-top"
                  style={{ transform: blink ? 'scaleY(1)' : 'scaleY(0)' }}
                />
              </div>

              <div
                className="absolute pointer-events-none"
                style={{ left: '51.9%', top: '27.6%', width: '7.4%', height: '4.4%' }}
              >
                <div
                  className="w-full h-full rounded-full transition-transform duration-150"
                  style={{
                    transform: `translate3d(${motionTick.gazeX.toFixed(2)}px, ${motionTick.gazeY.toFixed(2)}px, 0)`,
                    background:
                      'radial-gradient(circle, rgba(147,197,253,0.42) 0%, rgba(59,130,246,0.12) 55%, transparent 75%)',
                  }}
                />
                <div
                  className="absolute inset-0 rounded-[45%] bg-slate-900/95 transition-transform duration-100 origin-top"
                  style={{ transform: blink ? 'scaleY(1)' : 'scaleY(0)' }}
                />
              </div>

              <div
                className="absolute left-1/2 -translate-x-1/2 pointer-events-none flex items-center justify-center"
                style={{ top: '40.5%', width: '11.4%', height: '4.6%' }}
              >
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
              </div>
            </>
          )}
        </div>
      </div>

      {/* Subtle top & bottom gradient scrims for legible studio HUD */}
      <div className="absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-slate-950/85 via-slate-950/35 to-transparent pointer-events-none" />
      <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-slate-950/92 via-slate-950/55 to-transparent pointer-events-none" />

      {/* Top Studio Header Bar */}
      <div className="absolute top-3 inset-x-3 sm:top-4 sm:inset-x-4 flex flex-wrap items-center justify-between gap-2 z-10">
        <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-slate-950/75 backdrop-blur-md border border-white/10 text-white">
          <div className="text-xs font-semibold tracking-tight whitespace-nowrap">
            JOBFOUNDS · {personaTitle}
          </div>
          {roleLabel && (
            <span className="hidden sm:inline text-[11px] text-slate-300 border-l border-white/15 pl-2.5 truncate max-w-[240px]">
              {roleLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div
            className={`px-3 py-1.5 rounded-lg border backdrop-blur-md text-[11px] font-medium whitespace-nowrap ${statusMeta.accent}`}
          >
            {statusMeta.label}
          </div>
          <div className="hidden md:block px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-white/10 text-[11px] text-slate-300 whitespace-nowrap">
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
