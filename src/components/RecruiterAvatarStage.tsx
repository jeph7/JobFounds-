import { useEffect, useId, useMemo, useRef, useState } from 'react';
import recruiterAiFemaleImg from '../assets/images/recruiter_ai_female.jpg';
import recruiterAiMaleImg from '../assets/images/recruiter_ai_male.jpg';
import { L } from '../i18n';
import { Lang } from '../types';

export type AvatarState = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking';
export type AvatarExpression = 'welcoming' | 'attentive' | 'encouraging' | 'thinking' | 'probing';
export type AvatarPersona = 'female' | 'male';

interface RecruiterAvatarStageProps {
  lang: Lang;
  persona?: AvatarPersona;
  state: AvatarState;
  expression: AvatarExpression;
  /** Real-time normalized vocal amplitude (0..1) from Web Audio AnalyserNode */
  speechEnergy: number;
  /** Optional 5-7 band frequency snapshot (0..1 each) for nuanced vowel/consonant shaping */
  speechBands?: number[];
  /** Candidate mic energy (0..1) so avatar subtly nods and reacts while listening */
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

interface NeuralPortraitCalibration {
  leftEye: { cx: number; cy: number; rx: number; ry: number };
  rightEye: { cx: number; cy: number; rx: number; ry: number };
  mouth: {
    cx: number;
    slitY: number;
    halfWidth: number;
    upperCurveDip: number;
    chinBottomY: number;
    jawWidth: number;
  };
  eyelidTopColor: string;
  eyelidBottomColor: string;
}

// Calibrated to the exact 1254x1254 front-facing AI portraits uploaded by the user
const NEURAL_CALIBRATION: Record<AvatarPersona, NeuralPortraitCalibration> = {
  female: {
    leftEye: { cx: 39.1, cy: 36.8, rx: 4.5, ry: 2.15 },
    rightEye: { cx: 60.9, cy: 36.8, rx: 4.5, ry: 2.15 },
    mouth: {
      cx: 50.0,
      slitY: 65.45,
      halfWidth: 8.6,
      upperCurveDip: 0.45,
      chinBottomY: 76.2,
      jawWidth: 13.8,
    },
    eyelidTopColor: '#0e365c',
    eyelidBottomColor: '#061a33',
  },
  male: {
    leftEye: { cx: 38.7, cy: 36.9, rx: 4.5, ry: 2.15 },
    rightEye: { cx: 61.3, cy: 36.9, rx: 4.5, ry: 2.15 },
    mouth: {
      cx: 50.0,
      slitY: 65.7,
      halfWidth: 9.0,
      upperCurveDip: 0.42,
      chinBottomY: 77.4,
      jawWidth: 14.6,
    },
    eyelidTopColor: '#0c3054',
    eyelidBottomColor: '#05162b',
  },
};

interface MotionState {
  tx: number;
  ty: number;
  rotZ: number;
  rotX: number;
  rotY: number;
  gazeX: number;
  gazeY: number;
  leftHandY: number;
  leftHandX: number;
  leftHandRot: number;
  rightHandY: number;
  rightHandX: number;
  rightHandRot: number;
  fingerSpread: number;
  gestureOpacity: number;
}

const INITIAL_MOTION: MotionState = {
  tx: 0,
  ty: 0,
  rotZ: 0,
  rotX: 0,
  rotY: 0,
  gazeX: 0,
  gazeY: 0,
  leftHandY: 16,
  leftHandX: 0,
  leftHandRot: -8,
  rightHandY: 16,
  rightHandX: 0,
  rightHandRot: 8,
  fingerSpread: 0,
  gestureOpacity: 0.35,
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
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const resolvedPersona: AvatarPersona = persona === 'male' ? 'male' : 'female';
  const [blink, setBlink] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [motion, setMotion] = useState<MotionState>(INITIAL_MOTION);

  const rafRef = useRef<number | null>(null);
  const energyRef = useRef(0);
  const stateRef = useRef<AvatarState>(state);
  const expressionRef = useRef<AvatarExpression>(expression);
  const micRef = useRef(candidateMicEnergy);

  energyRef.current = speechEnergy;
  stateRef.current = state;
  expressionRef.current = expression;
  micRef.current = candidateMicEnergy;

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedPersona]);

  // Natural blinking cadence (2.4s - 5.0s, occasional realistic double blink)
  useEffect(() => {
    let timeoutId: number;
    let closeId: number;
    let secondOpenId: number;
    let secondCloseId: number;

    const scheduleBlink = () => {
      const delay = 2400 + Math.random() * 2600;
      timeoutId = window.setTimeout(() => {
        setBlink(true);
        closeId = window.setTimeout(() => {
          setBlink(false);
          if (Math.random() < 0.22) {
            secondOpenId = window.setTimeout(() => {
              setBlink(true);
              secondCloseId = window.setTimeout(() => {
                setBlink(false);
                scheduleBlink();
              }, 115);
            }, 135);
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

  // 60fps Conversational Kinesics: Head nods, 3D tilt, breathing, gaze & expressive hand gestures
  useEffect(() => {
    const start = performance.now();

    const animate = (now: number) => {
      const t = (now - start) / 1000;
      const st = stateRef.current;
      const expr = expressionRef.current;
      const speak = Math.max(0, Math.min(1, energyRef.current));
      const mic = Math.max(0, Math.min(1, micRef.current));

      // Gentle baseline breathing & presence
      let ty = Math.sin(t * 1.35) * 1.8;
      let tx = Math.sin(t * 0.6) * 1.1;
      let rotZ = Math.sin(t * 0.72) * 0.55;
      let rotX = Math.sin(t * 1.1) * 0.8;
      let rotY = Math.sin(t * 0.48) * 1.2;
      let gazeX = Math.sin(t * 0.45) * 0.55;
      let gazeY = Math.cos(t * 0.32) * 0.3;

      // Default relaxed hand posture
      let leftHandY = 22 + Math.sin(t * 1.35) * 2.5;
      let leftHandX = Math.sin(t * 0.7) * 2;
      let leftHandRot = -10 + Math.sin(t * 0.9) * 2.5;
      let rightHandY = 22 + Math.cos(t * 1.35) * 2.5;
      let rightHandX = Math.cos(t * 0.7) * 2;
      let rightHandRot = 10 - Math.sin(t * 0.9) * 2.5;
      let fingerSpread = 0.25;
      let gestureOpacity = 0.42;

      if (st === 'speaking') {
        // Dynamic head emphasis nods & expressive leaning synced with spoken cadence
        const beat = Math.sin(t * 4.2);
        const phraseWave = Math.sin(t * 2.1);
        ty += -speak * 2.4 + beat * (0.9 + speak * 1.8);
        tx += Math.cos(t * 1.5) * (0.7 + speak * 1.3);
        rotZ += phraseWave * (0.9 + speak * 1.65);
        rotX += beat * (1.1 + speak * 2.4);
        rotY += Math.sin(t * 1.35) * (1.4 + speak * 2.6);
        gazeX = Math.sin(t * 0.9) * 0.4;
        gazeY = -speak * 0.25;

        // Expressive conversational hand & arm gestures driven by live voice energy + expression
        gestureOpacity = Math.min(0.95, 0.64 + speak * 0.32);
        fingerSpread = 0.45 + speak * 0.55;

        if (expr === 'probing') {
          // Precision right-hand emphasis + measured left support
          rightHandY = -10 - speak * 16 + Math.sin(t * 4.8) * (4 + speak * 5);
          rightHandX = -8 + Math.cos(t * 2.6) * 6;
          rightHandRot = -6 + Math.sin(t * 4.8) * (6 + speak * 8);
          leftHandY = 6 + Math.cos(t * 2.4) * 5;
          leftHandX = 4;
          leftHandRot = -14 + speak * 6;
        } else if (expr === 'encouraging' || expr === 'welcoming') {
          // Open welcoming dual-hand presenter gesture
          leftHandY = -8 - speak * 14 + Math.sin(t * 3.1) * (5 + speak * 6);
          leftHandX = 10 + Math.cos(t * 2.1) * 6;
          leftHandRot = 6 + Math.sin(t * 3.1) * (7 + speak * 7);
          rightHandY = -10 - speak * 15 + Math.cos(t * 3.1) * (5 + speak * 6);
          rightHandX = -10 - Math.cos(t * 2.1) * 6;
          rightHandRot = -6 - Math.cos(t * 3.1) * (7 + speak * 7);
        } else {
          // Natural alternating conversational beat gestures
          leftHandY = -4 - speak * 13 + Math.sin(t * 3.6) * (6 + speak * 6);
          leftHandX = 7 + Math.sin(t * 1.9) * 5;
          leftHandRot = 4 + Math.sin(t * 3.6) * (8 + speak * 7);
          rightHandY = -6 - speak * 14 + Math.sin(t * 3.6 + 1.4) * (6 + speak * 6);
          rightHandX = -7 + Math.cos(t * 1.9) * 5;
          rightHandRot = -4 - Math.sin(t * 3.6 + 1.4) * (8 + speak * 7);
        }
      } else if (st === 'listening') {
        // Attentive nod & slight forward lean when candidate is speaking
        const ackNod = mic > 0.14 ? Math.sin(t * 3.4) * (1.2 + mic * 2.2) : 0;
        rotZ += 1.15 + Math.sin(t * 1.6) * (mic * 1.1);
        rotX += 1.8 + ackNod;
        ty += mic > 0.14 ? Math.sin(t * 3.4) * 1.6 : 0;
        gazeX = 0;
        gazeY = 0;
        gestureOpacity = 0.52 + mic * 0.2;
        leftHandY = 14 + Math.sin(t * 1.6) * 2.5;
        rightHandY = 14 + Math.cos(t * 1.6) * 2.5;
        leftHandRot = -6;
        rightHandRot = 6;
        fingerSpread = 0.35;
      } else if (st === 'thinking') {
        // Reflective head tilt + poised contemplative hand gesture
        rotZ += -1.8;
        rotY += 3.2;
        rotX += -1.4;
        gazeX = 1.15 + Math.sin(t * 1.1) * 0.35;
        gazeY = -0.85;
        gestureOpacity = 0.78;
        rightHandY = -14 + Math.sin(t * 1.8) * 3.5;
        rightHandX = -14;
        rightHandRot = -18 + Math.sin(t * 1.8) * 4;
        leftHandY = 16;
        leftHandRot = -8;
        fingerSpread = 0.3;
      } else if (st === 'connecting') {
        rotY += Math.sin(t * 2.2) * 2.0;
        gestureOpacity = 0.6;
        leftHandY = 8 + Math.sin(t * 2.6) * 4;
        rightHandY = 8 + Math.cos(t * 2.6) * 4;
      }

      setMotion({
        tx,
        ty,
        rotZ,
        rotX,
        rotY,
        gazeX,
        gazeY,
        leftHandY,
        leftHandX,
        leftHandRot,
        rightHandY,
        rightHandX,
        rightHandRot,
        fingerSpread,
        gestureOpacity,
      });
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
  // Nonlinear perceptual curve so both soft syllables and full vowels visibly open the mouth
  const mouthOpen =
    state === 'speaking' && clampedEnergy > 0.025
      ? Math.min(1, Math.pow(clampedEnergy, 0.68) * 1.18)
      : 0;

  const bands = useMemo(() => {
    if (speechBands && speechBands.length >= 5) {
      return speechBands.slice(0, 7);
    }
    if (state !== 'speaking') {
      return [0.06, 0.08, 0.1, 0.08, 0.06, 0.08, 0.06];
    }
    return [
      Math.min(1, mouthOpen * 0.68),
      Math.min(1, mouthOpen * 0.96),
      Math.min(1, mouthOpen * 1.08),
      Math.min(1, mouthOpen * 0.9),
      Math.min(1, mouthOpen * 1.0),
      Math.min(1, mouthOpen * 0.76),
      Math.min(1, mouthOpen * 0.56),
    ];
  }, [speechBands, state, mouthOpen]);

  // Vowel vs consonant aperture dynamics
  const lowVowelEnergy = bands[1] ?? mouthOpen;
  const midFormantEnergy = bands[3] ?? mouthOpen;
  const jawDrop = mouthOpen * 2.55 + lowVowelEnergy * 0.55; // in SVG 0..100 portrait units (up to ~3.1% height)
  const upperLipLift = mouthOpen * 0.36;
  const cornerSpread = 0.86 + Math.min(0.24, midFormantEnergy * 0.18 + mouthOpen * 0.08);

  const cal = NEURAL_CALIBRATION[resolvedPersona];
  const portraitSrc = resolvedPersona === 'male' ? recruiterAiMaleImg : recruiterAiFemaleImg;

  // Dynamic SVG mouth paths in 0..100 portrait coordinates
  const mCx = cal.mouth.cx;
  const mY = cal.mouth.slitY;
  const mHalfW = cal.mouth.halfWidth * cornerSpread;
  const upperLipY = mY - upperLipLift;
  const lowerLipY = mY + jawDrop;
  const cavityPath = `M ${mCx - mHalfW} ${mY + 0.1} Q ${mCx} ${upperLipY - cal.mouth.upperCurveDip} ${mCx + mHalfW} ${mY + 0.1} Q ${mCx} ${lowerLipY + 0.85} ${mCx - mHalfW} ${mY + 0.1} Z`;

  // Feathered lower-jaw mask curve starting exactly along the parting lip slit
  const jawLeft = mCx - cal.mouth.jawWidth;
  const jawRight = mCx + cal.mouth.jawWidth;
  const jawTopCurve = `M ${jawLeft} ${mY + 0.15} Q ${mCx - mHalfW * 0.55} ${mY + 0.4} ${mCx} ${mY + 0.25} Q ${mCx + mHalfW * 0.55} ${mY + 0.4} ${jawRight} ${mY + 0.15} L ${jawRight + 2.5} ${cal.mouth.chinBottomY} Q ${mCx} ${cal.mouth.chinBottomY + 2.8} ${jawLeft - 2.5} ${cal.mouth.chinBottomY} Z`;

  const personaTitle =
    resolvedPersona === 'male'
      ? L(lang, 'IA Masculine (Recruteur)', 'Male AI Recruiter')
      : L(lang, 'IA Féminine (Recruteuse)', 'Female AI Recruiter');

  const statusMeta = useMemo(() => {
    switch (state) {
      case 'connecting':
        return {
          label: L(lang, 'Connexion au studio vocal…', 'Connecting to voice studio…'),
          accent: 'border-sky-400/50 text-sky-200 bg-slate-950/80',
        };
      case 'speaking':
        return {
          label:
            resolvedPersona === 'female'
              ? L(lang, 'L’IA féminine vous parle', 'Female AI is speaking')
              : L(lang, 'L’IA masculine vous parle', 'Male AI is speaking'),
          accent: 'border-sky-400/60 text-sky-100 bg-sky-950/80',
        };
      case 'thinking':
        return {
          label: L(lang, 'Analyse de votre réponse…', 'Analyzing your response…'),
          accent: 'border-amber-300/60 text-amber-100 bg-slate-950/85',
        };
      case 'listening':
        return {
          label: L(lang, 'À l’écoute — répondez naturellement', 'Listening — speak naturally'),
          accent: 'border-emerald-400/60 text-emerald-100 bg-slate-950/85',
        };
      default:
        return {
          label:
            resolvedPersona === 'female'
              ? L(lang, 'IA Féminine JOBFOUNDS prête', 'JOBFOUNDS Female AI ready')
              : L(lang, 'IA Masculine JOBFOUNDS prête', 'JOBFOUNDS Male AI ready'),
          accent: 'border-slate-500/50 text-slate-200 bg-slate-950/80',
        };
    }
  }, [lang, resolvedPersona, state]);

  const expressionLabel = useMemo(() => {
    switch (expression) {
      case 'encouraging':
        return L(lang, 'Geste : Ouverture & accueil', 'Gesture: Open & welcoming');
      case 'probing':
        return L(lang, 'Geste : Précision & analyse', 'Gesture: Precision & probing');
      case 'thinking':
        return L(lang, 'Geste : Réflexion active', 'Gesture: Active thinking');
      case 'attentive':
        return L(lang, 'Geste : Écoute attentive', 'Gesture: Attentive listening');
      default:
        return L(lang, 'Geste : Posture entretien', 'Gesture: Interview poise');
    }
  }, [expression, lang]);

  const trimmedCaption = liveCaption.trim();
  const displayCaption =
    trimmedCaption.length > 210 ? `…${trimmedCaption.slice(-205)}` : trimmedCaption;

  const jawMaskId = `jaw-mask-${uid}`;
  const mouthClipId = `mouth-clip-${uid}`;
  const cavityGradId = `cavity-grad-${uid}`;
  const jawFeatherId = `jaw-feather-${uid}`;
  const eyeLeftClipId = `eye-l-${uid}`;
  const eyeRightClipId = `eye-r-${uid}`;

  return (
    <div
      className={`relative w-full overflow-hidden bg-[#020917] select-none ${
        immersive
          ? 'h-full min-h-[420px] rounded-none sm:rounded-2xl border border-slate-800'
          : 'aspect-[16/10] sm:aspect-[16/9] max-h-[470px] rounded-xl border border-jf-border'
      }`}
    >
      {/* Ambient Deep-Blue Neural Studio Backdrop */}
      <div
        className="absolute inset-0 pointer-events-none transition-opacity duration-300"
        style={{
          background:
            state === 'speaking'
              ? 'radial-gradient(circle at 50% 42%, rgba(56,189,248,0.28), rgba(14,116,144,0.16) 44%, rgba(2,9,23,0.96) 78%)'
              : state === 'listening'
                ? 'radial-gradient(circle at 50% 42%, rgba(16,185,129,0.18), rgba(2,9,23,0.96) 76%)'
                : 'radial-gradient(circle at 50% 42%, rgba(56,189,248,0.14), rgba(2,9,23,0.96) 76%)',
        }}
      />

      {/* Centered Animated Square Neural Portrait Stage with 3D Head Kinesics */}
      <div
        className="absolute inset-0 flex items-center justify-center overflow-hidden"
        style={{ perspective: '900px' }}
      >
        <div
          className="relative h-full aspect-square max-w-full will-change-transform"
          style={{
            transform: `translate3d(${motion.tx.toFixed(2)}px, ${motion.ty.toFixed(2)}px, 0) rotateX(${motion.rotX.toFixed(2)}deg) rotateY(${motion.rotY.toFixed(2)}deg) rotateZ(${motion.rotZ.toFixed(2)}deg) scale(${(1.03 + mouthOpen * 0.015).toFixed(4)})`,
            transition: 'transform 70ms linear',
          }}
        >
          {!imgFailed ? (
            <img
              src={portraitSrc}
              alt={`${L(lang, 'Modèle IA JOBFOUNDS', 'JOBFOUNDS AI Avatar')} · ${personaTitle}`}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover object-top"
              draggable={false}
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center bg-[#031024] text-sky-200 text-xs font-medium">
              <span>JOBFOUNDS · {personaTitle}</span>
            </div>
          )}

          {/* Soft Forehead & Throat Neural Speaking Luminescence */}
          {!imgFailed && (
            <>
              <div
                className="absolute inset-0 pointer-events-none transition-opacity duration-75"
                style={{
                  opacity: state === 'speaking' ? 0.14 + mouthOpen * 0.42 : 0.04,
                  background:
                    'radial-gradient(circle at 50% 23%, rgba(125,211,252,0.42), transparent 24%), radial-gradient(circle at 50% 82%, rgba(56,189,248,0.34), transparent 26%)',
                  mixBlendMode: 'screen',
                }}
              />

              {/* Exact 0..100 Coordinate SVG Rig: Articulated Jaw, Oral Opening, Teeth Glint & Eye Blinks */}
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="xMidYMin slice"
                className="absolute inset-0 w-full h-full pointer-events-none"
                aria-hidden="true"
              >
                <defs>
                  <radialGradient id={cavityGradId} cx="50%" cy="40%" r="60%">
                    <stop offset="0%" stopColor="#01050d" stopOpacity="0.98" />
                    <stop offset="55%" stopColor="#041329" stopOpacity="0.96" />
                    <stop offset="100%" stopColor="#0c4a6e" stopOpacity="0.88" />
                  </radialGradient>

                  <filter id={jawFeatherId} x="-15%" y="-15%" width="130%" height="130%">
                    <feGaussianBlur stdDeviation="0.55" />
                  </filter>

                  <mask id={jawMaskId}>
                    <rect x="0" y="0" width="100" height="100" fill="black" />
                    <path d={jawTopCurve} fill="white" filter={`url(#${jawFeatherId})`} />
                    {/* Crisp upper boundary right at the parting lip slit */}
                    <rect x="0" y="0" width="100" height={mY - 0.15} fill="black" />
                  </mask>

                  <clipPath id={mouthClipId}>
                    <path d={cavityPath} />
                  </clipPath>

                  <clipPath id={eyeLeftClipId}>
                    <ellipse
                      cx={cal.leftEye.cx}
                      cy={cal.leftEye.cy}
                      rx={cal.leftEye.rx}
                      ry={cal.leftEye.ry}
                    />
                  </clipPath>

                  <clipPath id={eyeRightClipId}>
                    <ellipse
                      cx={cal.rightEye.cx}
                      cy={cal.rightEye.cy}
                      rx={cal.rightEye.rx}
                      ry={cal.rightEye.ry}
                    />
                  </clipPath>
                </defs>

                {/* Subtle Eye Gaze Catchlights + Realistic Eyelid Blinks */}
                <g clipPath={`url(#${eyeLeftClipId})`}>
                  <circle
                    cx={cal.leftEye.cx + motion.gazeX * 0.45}
                    cy={cal.leftEye.cy + motion.gazeY * 0.35}
                    r={1.15}
                    fill="rgba(224,242,254,0.28)"
                  />
                  <rect
                    x={cal.leftEye.cx - cal.leftEye.rx - 0.5}
                    y={cal.leftEye.cy - cal.leftEye.ry - 0.2}
                    width={cal.leftEye.rx * 2 + 1}
                    height={blink ? cal.leftEye.ry * 2.2 : 0}
                    fill={cal.eyelidTopColor}
                    stroke={cal.eyelidBottomColor}
                    strokeWidth="0.3"
                    style={{ transition: 'height 95ms ease-out' }}
                  />
                </g>

                <g clipPath={`url(#${eyeRightClipId})`}>
                  <circle
                    cx={cal.rightEye.cx + motion.gazeX * 0.45}
                    cy={cal.rightEye.cy + motion.gazeY * 0.35}
                    r={1.15}
                    fill="rgba(224,242,254,0.28)"
                  />
                  <rect
                    x={cal.rightEye.cx - cal.rightEye.rx - 0.5}
                    y={cal.rightEye.cy - cal.rightEye.ry - 0.2}
                    width={cal.rightEye.rx * 2 + 1}
                    height={blink ? cal.rightEye.ry * 2.2 : 0}
                    fill={cal.eyelidTopColor}
                    stroke={cal.eyelidBottomColor}
                    strokeWidth="0.3"
                    style={{ transition: 'height 95ms ease-out' }}
                  />
                </g>

                {/* Articulated Open Mouth Cavity & Moving Lower Jaw (visible whenever speaking) */}
                {mouthOpen > 0.015 && (
                  <>
                    {/* Deep Oral Cavity Revealed Behind Moving Lips */}
                    <path
                      d={cavityPath}
                      fill={`url(#${cavityGradId})`}
                      stroke="rgba(56,189,248,0.45)"
                      strokeWidth="0.22"
                    />

                    {/* Upper Teeth Ridge + Holographic Vocal Tongue Resonance Inside Cavity */}
                    <g clipPath={`url(#${mouthClipId})`}>
                      <rect
                        x={mCx - mHalfW * 0.72}
                        y={upperLipY - 0.1}
                        width={mHalfW * 1.44}
                        height={0.95}
                        rx="0.4"
                        fill="rgba(224, 242, 254, 0.78)"
                        opacity={mouthOpen > 0.18 ? Math.min(0.85, (mouthOpen - 0.12) * 1.1) : 0}
                      />
                      <ellipse
                        cx={mCx}
                        cy={lowerLipY - 0.2}
                        rx={mHalfW * 0.58}
                        ry={0.85 + mouthOpen * 0.55}
                        fill="rgba(56, 189, 248, 0.48)"
                        opacity={0.35 + mouthOpen * 0.55}
                      />
                    </g>

                    {/* Articulated Lower Lip & Chin Layer Physically Dropping Downward */}
                    <g
                      transform={`translate(0, ${jawDrop.toFixed(3)})`}
                      mask={`url(#${jawMaskId})`}
                    >
                      <image
                        href={portraitSrc}
                        x="0"
                        y="0"
                        width="100"
                        height="100"
                        preserveAspectRatio="xMidYMin slice"
                      />
                    </g>
                  </>
                )}
              </svg>
            </>
          )}
        </div>
      </div>

      {/* Articulated Holographic Neural Hand & Forearm Gestures (Foreground Left & Right Gesture Zones) */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        {/* Left AI Hand & Forearm Gesture Rig */}
        <svg
          viewBox="0 0 180 220"
          className="absolute bottom-[-8px] left-[2%] sm:left-[7%] w-[26%] max-w-[165px] h-auto will-change-transform"
          style={{
            opacity: motion.gestureOpacity,
            transform: `translate3d(${motion.leftHandX.toFixed(2)}px, ${motion.leftHandY.toFixed(2)}px, 0) rotate(${motion.leftHandRot.toFixed(2)}deg)`,
            transition: 'transform 90ms linear, opacity 180ms ease-out',
            filter: 'drop-shadow(0 0 10px rgba(56,189,248,0.45))',
          }}
        >
          <defs>
            <linearGradient id={`hand-l-${uid}`} x1="0%" y1="100%" x2="80%" y2="0%">
              <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.15" />
              <stop offset="55%" stopColor="#38bdf8" stopOpacity="0.62" />
              <stop offset="100%" stopColor="#e0f2fe" stopOpacity="0.92" />
            </linearGradient>
          </defs>
          {/* Forearm neural streams */}
          <path
            d="M 28 220 C 38 175 56 142 74 114"
            fill="none"
            stroke={`url(#hand-l-${uid})`}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M 48 220 C 56 180 72 146 88 118"
            fill="none"
            stroke={`url(#hand-l-${uid})`}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          {/* Palm & Wrist Joint Nodes */}
          <path
            d="M 68 118 C 72 95 92 84 110 92 C 122 98 124 116 106 126 C 92 134 72 132 68 118 Z"
            fill="rgba(14,165,233,0.14)"
            stroke="#7dd3fc"
            strokeWidth="1.6"
          />
          {/* Expressive Articulated Fingers */}
          <g
            transform={`rotate(${(-motion.fingerSpread * 8).toFixed(2)} 84 96)`}
            stroke="#bae6fd"
            strokeWidth="1.7"
            strokeLinecap="round"
            fill="none"
          >
            {/* Thumb */}
            <path d="M 110 108 Q 132 96 144 82" />
            {/* Index */}
            <path d={`M 106 90 Q 120 62 ${(130 + motion.fingerSpread * 6).toFixed(1)} 40`} />
            {/* Middle */}
            <path d={`M 96 86 Q 104 54 ${(110 + motion.fingerSpread * 3).toFixed(1)} 30`} />
            {/* Ring */}
            <path d="M 85 88 Q 88 60 90 38" />
            {/* Pinky */}
            <path d={`M 75 94 Q 72 70 ${(68 - motion.fingerSpread * 4).toFixed(1)} 52`} />
          </g>
          {/* Neural Circuit Joint Spark Nodes */}
          <circle cx="88" cy="112" r="2.6" fill="#e0f2fe" />
          <circle cx="106" cy="90" r="2" fill="#38bdf8" />
          <circle cx="96" cy="86" r="2" fill="#38bdf8" />
          <circle cx="130" cy="40" r="2.2" fill="#e0f2fe" />
          <circle cx="110" cy="30" r="2.4" fill="#e0f2fe" />
        </svg>

        {/* Right AI Hand & Forearm Gesture Rig */}
        <svg
          viewBox="0 0 180 220"
          className="absolute bottom-[-8px] right-[2%] sm:right-[7%] w-[26%] max-w-[165px] h-auto will-change-transform"
          style={{
            opacity: motion.gestureOpacity,
            transform: `translate3d(${motion.rightHandX.toFixed(2)}px, ${motion.rightHandY.toFixed(2)}px, 0) rotate(${motion.rightHandRot.toFixed(2)}deg) scaleX(-1)`,
            transition: 'transform 90ms linear, opacity 180ms ease-out',
            filter: 'drop-shadow(0 0 10px rgba(56,189,248,0.45))',
          }}
        >
          <defs>
            <linearGradient id={`hand-r-${uid}`} x1="0%" y1="100%" x2="80%" y2="0%">
              <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.15" />
              <stop offset="55%" stopColor="#38bdf8" stopOpacity="0.62" />
              <stop offset="100%" stopColor="#e0f2fe" stopOpacity="0.92" />
            </linearGradient>
          </defs>
          <path
            d="M 28 220 C 38 175 56 142 74 114"
            fill="none"
            stroke={`url(#hand-r-${uid})`}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M 48 220 C 56 180 72 146 88 118"
            fill="none"
            stroke={`url(#hand-r-${uid})`}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path
            d="M 68 118 C 72 95 92 84 110 92 C 122 98 124 116 106 126 C 92 134 72 132 68 118 Z"
            fill="rgba(14,165,233,0.14)"
            stroke="#7dd3fc"
            strokeWidth="1.6"
          />
          <g
            transform={`rotate(${(-motion.fingerSpread * 8).toFixed(2)} 84 96)`}
            stroke="#bae6fd"
            strokeWidth="1.7"
            strokeLinecap="round"
            fill="none"
          >
            <path d="M 110 108 Q 132 96 144 82" />
            <path d={`M 106 90 Q 120 62 ${(130 + motion.fingerSpread * 6).toFixed(1)} 40`} />
            <path d={`M 96 86 Q 104 54 ${(110 + motion.fingerSpread * 3).toFixed(1)} 30`} />
            <path d="M 85 88 Q 88 60 90 38" />
            <path d={`M 75 94 Q 72 70 ${(68 - motion.fingerSpread * 4).toFixed(1)} 52`} />
          </g>
          <circle cx="88" cy="112" r="2.6" fill="#e0f2fe" />
          <circle cx="106" cy="90" r="2" fill="#38bdf8" />
          <circle cx="96" cy="86" r="2" fill="#38bdf8" />
          <circle cx="130" cy="40" r="2.2" fill="#e0f2fe" />
          <circle cx="110" cy="30" r="2.4" fill="#e0f2fe" />
        </svg>
      </div>

      {/* Measured Studio Contrast Scrims */}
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
