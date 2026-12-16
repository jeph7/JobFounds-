import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Check,
  Clock,
  Copy,
  Eye,
  FileCheck2,
  Loader2,
  Maximize2,
  MessageSquareText,
  Mic,
  MicOff,
  Minimize2,
  PhoneCall,
  PhoneOff,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  SkipForward,
  Square,
  Video,
  Volume2,
} from 'lucide-react';
import recruiterAiFemaleImg from '../assets/images/recruiter_ai_female.jpg';
import recruiterAiMaleImg from '../assets/images/recruiter_ai_male.jpg';
import { auth } from '../firebase';
import {
  type BehavioralObservationSnapshot,
  useBehavioralMonitor,
} from '../hooks/useBehavioralMonitor';
import { L } from '../i18n';
import { CandidateProfile, Lang } from '../types';
import {
  type AvatarExpression,
  type AvatarPersona,
  type AvatarState,
  RecruiterAvatarStage,
} from './RecruiterAvatarStage';

interface LiveVoiceCoachProps {
  lang: Lang;
  profile: CandidateProfile;
  role: string;
  company: string;
  details?: string;
  onGenerateReport?: (
    transcript: Array<{ speaker: 'interviewer' | 'candidate'; text: string }>,
    behavioralMetrics?: BehavioralObservationSnapshot | null
  ) => Promise<void>;
  reportGenerating?: boolean;
}

interface TranscriptEntry {
  id: string;
  speaker: 'candidate' | 'coach';
  text: string;
}

type InterviewFocusType = 'general' | 'behavioral' | 'technical' | 'hr_motivation' | 'executive';
type InterviewDifficulty = 'standard' | 'challenging';
type VoiceName = 'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir';

const MAX_SESSION_SECONDS = 30 * 60;

const INTERVIEW_FOCUSES: Array<{ id: InterviewFocusType; labelFr: string; labelEn: string }> = [
  { id: 'general', labelFr: 'Complet (Mixte)', labelEn: 'Full Balanced' },
  { id: 'behavioral', labelFr: 'Comportemental (STAR)', labelEn: 'Behavioral (STAR)' },
  { id: 'technical', labelFr: 'Technique / Métier', labelEn: 'Technical / Role' },
  { id: 'hr_motivation', labelFr: 'RH & Motivation', labelEn: 'HR & Motivation' },
  { id: 'executive', labelFr: 'Direction & Salaire', labelEn: 'Leadership & Salary' },
];

const VOICES: Array<{
  id: VoiceName;
  gender: 'female' | 'male';
  labelFr: string;
  labelEn: string;
}> = [
  {
    id: 'Zephyr',
    gender: 'female',
    labelFr: 'Zephyr · Voix féminine (Claire & posée)',
    labelEn: 'Zephyr · Female voice (Clear & calm)',
  },
  {
    id: 'Kore',
    gender: 'female',
    labelFr: 'Kore · Voix féminine (Professionnelle)',
    labelEn: 'Kore · Female voice (Professional)',
  },
  {
    id: 'Charon',
    gender: 'male',
    labelFr: 'Charon · Voix masculine (Direction)',
    labelEn: 'Charon · Male voice (Executive)',
  },
  {
    id: 'Fenrir',
    gender: 'male',
    labelFr: 'Fenrir · Voix masculine (Directe)',
    labelEn: 'Fenrir · Male voice (Direct)',
  },
  {
    id: 'Puck',
    gender: 'male',
    labelFr: 'Puck · Voix masculine (Dynamique)',
    labelEn: 'Puck · Male voice (Energetic)',
  },
];

function getVoiceGender(voice: VoiceName): 'female' | 'male' {
  return VOICES.find((v) => v.id === voice)?.gender ?? 'female';
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function float32ToPcm16Base64(float32: Float32Array): string {
  const pcm16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i += 1) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const count = Math.floor(bytes.byteLength / 2);
  const samples = new Float32Array(new ArrayBuffer(count * 4));
  for (let i = 0; i < count; i += 1) {
    samples[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return samples;
}

function inferExpression(
  status: 'idle' | 'connecting' | 'live',
  coachSpeaking: boolean,
  coachThinking: boolean,
  lastCoachText: string
): AvatarExpression {
  if (status !== 'live') return 'welcoming';
  if (coachThinking) return 'thinking';
  if (!coachSpeaking) return 'attentive';
  const lower = lastCoachText.toLowerCase();
  if (/excellent|très bien|bravo|bien structuré|great|well done|strong|impressive/.test(lower)) {
    return 'encouraging';
  }
  if (/précis|chiffre|exemple|pourquoi|clarifi|concrètement|metric|specific|clarify/.test(lower)) {
    return 'probing';
  }
  return 'welcoming';
}

export function LiveVoiceCoach({
  lang,
  profile,
  role,
  company,
  details = '',
  onGenerateReport,
  reportGenerating = false,
}: LiveVoiceCoachProps) {
  const [coachMode, setCoachMode] = useState<'interview' | 'career_coach'>('interview');
  const [interviewType, setInterviewType] = useState<InterviewFocusType>('general');
  const [difficulty, setDifficulty] = useState<InterviewDifficulty>('standard');
  const [voiceName, setVoiceName] = useState<VoiceName>('Zephyr');
  const [avatarPersona, setAvatarPersona] = useState<AvatarPersona>('female');
  const [sessionMode, setSessionMode] = useState<'video_immersive' | 'classic_audio'>('video_immersive');

  // Explicit opt-in consent toggles (OFF by default — zero hidden activation)
  const [consentBehavioral, setConsentBehavioral] = useState(false);
  const [consentIntegrity, setConsentIntegrity] = useState(false);

  // Studio live states
  const [status, setStatus] = useState<'idle' | 'connecting' | 'live'>('idle');
  const [reconnecting, setReconnecting] = useState(false);
  const [immersiveFullscreen, setImmersiveFullscreen] = useState(false);
  const [showTranscriptDrawer, setShowTranscriptDrawer] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [copiedTranscript, setCopiedTranscript] = useState(false);
  const [muted, setMuted] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [coachSpeaking, setCoachSpeaking] = useState(false);
  const [coachThinking, setCoachThinking] = useState(false);
  const [speechEnergy, setSpeechEnergy] = useState(0);
  const [speechBands, setSpeechBands] = useState<number[]>([0, 0, 0, 0, 0, 0, 0]);
  const [previewSpeaking, setPreviewSpeaking] = useState(false);
  const [previewEnergy, setPreviewEnergy] = useState(0);
  const [previewBands, setPreviewBands] = useState<number[]>([0, 0, 0, 0, 0, 0, 0]);
  const [previewCaption, setPreviewCaption] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [textFollowUp, setTextFollowUp] = useState('');

  // Audio, WebSocket, Camera & Fullscreen Refs
  const studioContainerRef = useRef<HTMLDivElement | null>(null);
  const candidateVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);
  const lipSyncRafRef = useRef<number | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const mutedRef = useRef(false);
  const activeRef = useRef(false);
  const manualStopRef = useRef(false);
  const autoReconnectCountRef = useRef(0);
  const elapsedSecondsRef = useRef(0);
  const transcriptRef = useRef<TranscriptEntry[]>([]);
  const coachSpeakingRef = useRef(false);
  const previewSpeakingRef = useRef(false);
  const previewRafRef = useRef<number | null>(null);
  const previewTimeoutRef = useRef<number | null>(null);
  const wordBoundaryBoostRef = useRef(0);
  const nextStartTimeRef = useRef(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  mutedRef.current = muted;
  coachSpeakingRef.current = coachSpeaking;
  previewSpeakingRef.current = previewSpeaking;
  elapsedSecondsRef.current = elapsedSeconds;
  transcriptRef.current = transcript;

  const stopAvatarPreview = useCallback(() => {
    if (previewRafRef.current !== null) {
      window.cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = null;
    }
    if (previewTimeoutRef.current !== null) {
      window.clearTimeout(previewTimeoutRef.current);
      previewTimeoutRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore synthesis cancellation errors
      }
    }
    wordBoundaryBoostRef.current = 0;
    setPreviewSpeaking(false);
    setPreviewEnergy(0);
    setPreviewBands([0, 0, 0, 0, 0, 0, 0]);
    setPreviewCaption('');
  }, []);

  const startAvatarPreview = useCallback(
    (targetPersona?: AvatarPersona) => {
      if (status !== 'idle') return;
      const personaChoice: AvatarPersona = targetPersona ?? avatarPersona;
      stopAvatarPreview();

      const sampleText =
        personaChoice === 'female'
          ? L(
              lang,
              'Bonjour, je suis votre recruteuse IA JOBFOUNDS. Présentez-moi votre parcours et vos réalisations marquantes.',
              'Hello, I am your JOBFOUNDS AI recruiter. Tell me about your background and key achievements.'
            )
          : L(
              lang,
              'Bonjour, je suis votre recruteur IA JOBFOUNDS. Expliquez-moi comment vous avez mené votre dernier projet clé.',
              'Hello, I am your JOBFOUNDS AI recruiter. Walk me through how you led your latest key project.'
            );

      setPreviewSpeaking(true);
      setPreviewCaption(sampleText);

      const startedAt = performance.now();
      const words = sampleText.split(/\s+/).filter(Boolean);
      const estimatedMs = Math.max(4200, Math.min(7800, words.length * 420));

      const animateSyllables = (now: number) => {
        const elapsed = now - startedAt;
        const t = elapsed / 1000;
        const wordIdx = Math.min(words.length - 1, Math.floor(elapsed / 340));
        const wordLenFactor = Math.min(1.15, 0.72 + ((words[wordIdx]?.length ?? 5) % 6) * 0.08);
        // Sharp inter-word gaps + syllable pulses so mouth physically closes & opens on each word
        const syllableWave = Math.max(
          0,
          Math.sin(t * 14.2) * 0.55 + Math.sin(t * 7.4 + 0.6) * 0.45
        );
        const pauseGate = Math.sin(t * 2.9) > -0.62 ? 1 : 0.08;
        wordBoundaryBoostRef.current *= 0.84;
        const energy = Math.min(
          1,
          Math.max(0.02, (syllableWave * wordLenFactor * pauseGate + wordBoundaryBoostRef.current) * 0.92)
        );

        setPreviewEnergy(energy);
        setPreviewBands([
          Math.min(1, energy * 0.75),
          Math.min(1, energy * 1.05),
          Math.min(1, energy * 1.1),
          Math.min(1, energy * 0.92),
          Math.min(1, energy * 1.0),
          Math.min(1, energy * 0.78),
          Math.min(1, energy * 0.6),
        ]);

        if (elapsed < estimatedMs + 1500) {
          previewRafRef.current = window.requestAnimationFrame(animateSyllables);
        }
      };

      previewRafRef.current = window.requestAnimationFrame(animateSyllables);

      let usingSpeechApi = false;
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          const utterance = new SpeechSynthesisUtterance(sampleText);
          utterance.lang = lang === 'fr' ? 'fr-FR' : 'en-US';
          const availableVoices = window.speechSynthesis.getVoices();
          const langPrefix = lang === 'fr' ? 'fr' : 'en';
          const langVoices = availableVoices.filter((v) =>
            v.lang.toLowerCase().startsWith(langPrefix)
          );
          const matchingVoice = langVoices.find((v) =>
            personaChoice === 'female'
              ? /female|femme|amelie|audrey|thomas.*no|denise|julie|samantha|victoria|karen|zira|hortense/i.test(
                  v.name
                )
              : /male|homme|thomas|paul|henri|daniel|alex|david|mark|george|nicolas/i.test(v.name)
          );
          if (matchingVoice) {
            utterance.voice = matchingVoice;
          } else if (langVoices.length > 0) {
            utterance.voice = langVoices[0];
          }
          utterance.pitch = personaChoice === 'female' ? 1.1 : 0.86;
          utterance.rate = 0.98;
          utterance.onboundary = () => {
            wordBoundaryBoostRef.current = 0.45;
          };
          utterance.onend = () => {
            stopAvatarPreview();
          };
          utterance.onerror = () => {
            stopAvatarPreview();
          };
          window.speechSynthesis.speak(utterance);
          usingSpeechApi = true;
        } catch {
          usingSpeechApi = false;
        }
      }

      previewTimeoutRef.current = window.setTimeout(
        () => {
          stopAvatarPreview();
        },
        usingSpeechApi ? estimatedMs + 1600 : estimatedMs
      );
    },
    [avatarPersona, lang, status, stopAvatarPreview]
  );

  // Bidirectional Gender Sync: Avatar <-> Voice always match cleanly
  const handleSelectAvatarPersona = (nextPersona: AvatarPersona) => {
    stopAvatarPreview();
    setAvatarPersona(nextPersona);
    if (nextPersona === 'female' && getVoiceGender(voiceName) !== 'female') {
      setVoiceName('Zephyr');
    } else if (nextPersona === 'male' && getVoiceGender(voiceName) !== 'male') {
      setVoiceName('Charon');
    }
  };

  const handleSelectVoice = (nextVoice: VoiceName) => {
    stopAvatarPreview();
    setVoiceName(nextVoice);
    setAvatarPersona(getVoiceGender(nextVoice));
  };

  const recruiterLabel =
    avatarPersona === 'female'
      ? L(lang, 'IA Féminine (Recruteuse)', 'Female AI Recruiter')
      : L(lang, 'IA Masculine (Recruteur)', 'Male AI Recruiter');

  const candidateTranscriptText = useMemo(
    () =>
      transcript
        .filter((t) => t.speaker === 'candidate')
        .map((t) => t.text)
        .join(' '),
    [transcript]
  );

  const lastCoachCaption = useMemo(() => {
    for (let i = transcript.length - 1; i >= 0; i -= 1) {
      if (transcript[i].speaker === 'coach') {
        return transcript[i].text;
      }
    }
    return '';
  }, [transcript]);

  const monitor = useBehavioralMonitor({
    active: status === 'live',
    consentBehavioral,
    consentIntegrity,
    cameraEnabled,
    videoElementRef: candidateVideoRef,
    candidateTranscriptText,
    micEnergy: muted ? 0 : micLevel / 100,
    coachSpeaking,
  });

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript]);

  useEffect(() => {
    if (status !== 'live') return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [status]);

  // Keep native Fullscreen state synced when user presses Escape
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement && immersiveFullscreen) {
        setImmersiveFullscreen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && immersiveFullscreen) {
        setImmersiveFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [immersiveFullscreen]);

  // Attach live camera stream whenever video element mounts or switches between normal/fullscreen
  useEffect(() => {
    const videoEl = candidateVideoRef.current;
    if (!videoEl) return;
    if (cameraEnabled && cameraStreamRef.current) {
      videoEl.srcObject = cameraStreamRef.current;
      void videoEl.play().catch(() => {});
    } else {
      videoEl.srcObject = null;
    }
  }, [cameraEnabled, immersiveFullscreen, status]);

  // Real-time 60fps AnalyserNode Lip Sync loop driving word-by-word jaw opening & vocal bands
  useEffect(() => {
    const freqData = new Uint8Array(32);
    let smoothedEnergy = 0;

    const sampleAudio = () => {
      const analyser = outputAnalyserRef.current;
      if (analyser && coachSpeakingRef.current) {
        analyser.getByteFrequencyData(freqData);
        let energySum = 0;
        for (let i = 1; i < 16; i += 1) {
          energySum += freqData[i];
        }
        const raw = energySum / (15 * 255);
        // Noise-floor gate + nonlinear speech envelope so the mouth closes between words and opens crisply on syllables
        const gated = raw > 0.04 ? Math.min(1, Math.pow((raw - 0.04) * 2.45, 0.84)) : 0;
        smoothedEnergy = smoothedEnergy * 0.34 + gated * 0.66;
        setSpeechEnergy(smoothedEnergy);
        setSpeechBands([
          Math.min(1, Math.max(0, (freqData[1] / 255 - 0.04) * 1.7)),
          Math.min(1, Math.max(0, (freqData[3] / 255 - 0.04) * 1.95)),
          Math.min(1, Math.max(0, (freqData[5] / 255 - 0.04) * 2.05)),
          Math.min(1, Math.max(0, (freqData[7] / 255 - 0.04) * 1.95)),
          Math.min(1, Math.max(0, (freqData[9] / 255 - 0.04) * 1.85)),
          Math.min(1, Math.max(0, (freqData[12] / 255 - 0.04) * 1.7)),
          Math.min(1, Math.max(0, (freqData[15] / 255 - 0.04) * 1.55)),
        ]);
      } else if (!previewSpeakingRef.current) {
        smoothedEnergy = smoothedEnergy > 0.02 ? smoothedEnergy * 0.72 : 0;
        setSpeechEnergy(smoothedEnergy);
      }
      lipSyncRafRef.current = window.requestAnimationFrame(sampleAudio);
    };

    lipSyncRafRef.current = window.requestAnimationFrame(sampleAudio);
    return () => {
      if (lipSyncRafRef.current !== null) {
        window.cancelAnimationFrame(lipSyncRafRef.current);
      }
    };
  }, []);

  const stopCameraStream = useCallback(() => {
    if (cameraStreamRef.current) {
      for (const track of cameraStreamRef.current.getTracks()) {
        track.stop();
      }
      cameraStreamRef.current = null;
    }
    if (candidateVideoRef.current) {
      candidateVideoRef.current.srcObject = null;
    }
    setCameraEnabled(false);
  }, []);

  const startCameraStream = useCallback(async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        L(
          lang,
          'Votre navigateur ne permet pas l’accès caméra. Vous pouvez continuer en mode audio classique.',
          'Your browser does not support camera access. You can continue in classic audio mode.'
        )
      );
      return false;
    }
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      cameraStreamRef.current = camStream;
      setCameraEnabled(true);
      return true;
    } catch {
      setCameraError(
        L(
          lang,
          'Accès caméra refusé ou indisponible. L’entretien continue normalement sans vidéo candidat.',
          'Camera permission denied or unavailable. Interview continues normally without candidate video.'
        )
      );
      return false;
    }
  }, [lang]);

  const toggleCamera = useCallback(async () => {
    if (cameraEnabled) {
      stopCameraStream();
    } else {
      await startCameraStream();
    }
  }, [cameraEnabled, startCameraStream, stopCameraStream]);

  const enterImmersiveFullscreen = useCallback(async () => {
    setSessionMode('video_immersive');
    setImmersiveFullscreen(true);
    if (studioContainerRef.current?.requestFullscreen) {
      try {
        await studioContainerRef.current.requestFullscreen();
      } catch {
        // Fixed full-viewport overlay fallback already active
      }
    }
    if (!cameraEnabled && !cameraStreamRef.current) {
      void startCameraStream();
    }
  }, [cameraEnabled, startCameraStream]);

  const exitImmersiveFullscreen = useCallback(async () => {
    setImmersiveFullscreen(false);
    if (document.fullscreenElement && document.exitFullscreen) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
    }
  }, []);

  const stopQueuedPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // already stopped
      }
    }
    activeSourcesRef.current = [];
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
    setCoachSpeaking(false);
  }, []);

  const schedulePcm24kPlayback = useCallback((base64Audio: string) => {
    const ctx = outputCtxRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const floatSamples = base64Pcm16ToFloat32(base64Audio);
    if (floatSamples.length === 0) return;

    const audioBuffer = ctx.createBuffer(1, floatSamples.length, 24000);
    audioBuffer.copyToChannel(floatSamples, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;

    if (outputAnalyserRef.current) {
      source.connect(outputAnalyserRef.current);
    } else {
      source.connect(ctx.destination);
    }

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, nextStartTimeRef.current);
    source.start(startAt);
    nextStartTimeRef.current = startAt + audioBuffer.duration;
    setCoachThinking(false);
    setCoachSpeaking(true);

    activeSourcesRef.current.push(source);
    source.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
      if (activeSourcesRef.current.length === 0) {
        setCoachSpeaking(false);
      }
    };
  }, []);

  const appendTranscript = useCallback((speaker: 'candidate' | 'coach', chunk: string) => {
    if (!chunk || !chunk.trim()) return;
    if (speaker === 'candidate') {
      setCoachThinking(true);
    } else {
      setCoachThinking(false);
    }
    setTranscript((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.speaker === speaker) {
        const needsSpace =
          !last.text.endsWith(' ') &&
          !last.text.endsWith("'") &&
          !last.text.endsWith('’') &&
          !chunk.startsWith(' ') &&
          !/^[.,!?;:)'’]/.test(chunk);
        const merged = `${last.text}${needsSpace ? ' ' : ''}${chunk.trimStart()}`
          .replace(/\s+([.,!?;:])/g, '$1')
          .replace(/(['’])\s+/g, '$1');
        const updated = [...prev];
        updated[updated.length - 1] = {
          ...last,
          text: merged,
        };
        return updated;
      }
      return [
        ...prev,
        {
          id: `${speaker}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          speaker,
          text: chunk.trim().replace(/\s+([.,!?;:])/g, '$1'),
        },
      ];
    });
  }, []);

  const teardownSession = useCallback(
    (keepCamera = false) => {
      manualStopRef.current = true;
      activeRef.current = false;
      setReconnecting(false);
      stopAvatarPreview();
      stopQueuedPlayback();

      if (processorRef.current) {
        try {
          processorRef.current.disconnect();
        } catch {
          // ignore
        }
        processorRef.current.onaudioprocess = null;
        processorRef.current = null;
      }

      if (mediaStreamRef.current) {
        for (const track of mediaStreamRef.current.getTracks()) {
          track.stop();
        }
        mediaStreamRef.current = null;
      }

      if (!keepCamera) {
        stopCameraStream();
      }

      if (inputCtxRef.current) {
        void inputCtxRef.current.close().catch(() => {});
        inputCtxRef.current = null;
      }

      if (outputCtxRef.current) {
        void outputCtxRef.current.close().catch(() => {});
        outputCtxRef.current = null;
      }
      outputAnalyserRef.current = null;

      if (wsRef.current) {
        const ws = wsRef.current;
        wsRef.current = null;
        try {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'stop' }));
          }
          ws.close();
        } catch {
          // ignore
        }
      }

      setMicLevel(0);
      setSpeechEnergy(0);
      setCoachSpeaking(false);
      setCoachThinking(false);
      setStatus('idle');
    },
    [stopAvatarPreview, stopCameraStream, stopQueuedPlayback]
  );

  useEffect(() => {
    return () => {
      teardownSession(false);
    };
  }, [teardownSession]);

  const handleStartVoiceSession = async (launchImmersive = false) => {
    stopAvatarPreview();
    manualStopRef.current = false;
    autoReconnectCountRef.current = 0;
    setReconnecting(false);
    setError(null);
    setCameraError(null);
    setTranscript([]);
    setElapsedSeconds(0);
    setCopiedTranscript(false);
    monitor.resetMonitor();
    setStatus('connecting');

    const useImmersive = launchImmersive || sessionMode === 'video_immersive';
    if (useImmersive) {
      setSessionMode('video_immersive');
      if (launchImmersive) {
        void enterImmersiveFullscreen();
      } else if (!cameraEnabled) {
        void startCameraStream();
      }
    } else {
      stopCameraStream();
    }

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error(
          L(
            lang,
            'Votre navigateur ne supporte pas la capture microphone requise pour le coaching vocal en direct.',
            'Your browser does not support microphone capture required for live voice coaching.'
          )
        );
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      const analyser = outputCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.55;
      analyser.connect(outputCtx.destination);

      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;
      outputAnalyserRef.current = analyser;
      nextStartTimeRef.current = outputCtx.currentTime;

      // Wire mic capture pipeline once; audio frames stream to whichever active wsRef is open
      const source = inputCtx.createMediaStreamSource(stream);
      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      const silentGain = inputCtx.createGain();
      silentGain.gain.value = 0;

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(inputCtx.destination);

      processor.onaudioprocess = (ev) => {
        if (!activeRef.current || mutedRef.current) {
          setMicLevel(0);
          return;
        }
        const socket = wsRef.current;
        if (!socket || socket.readyState !== WebSocket.OPEN) return;

        const channel = ev.inputBuffer.getChannelData(0);
        let sumSq = 0;
        for (let i = 0; i < channel.length; i += 1) {
          sumSq += channel[i] * channel[i];
        }
        const rms = Math.sqrt(sumSq / channel.length);
        setMicLevel(Math.min(100, Math.round(rms * 320)));

        const base64 = float32ToPcm16Base64(channel);
        socket.send(JSON.stringify({ audio: base64 }));
      };

      const candidateSummary = [
        profile.fullName,
        profile.currentTitle,
        `${profile.yearsExperience} yrs`,
        profile.skills.slice(0, 10).join(', '),
        profile.languages.join(', '),
      ]
        .filter(Boolean)
        .join(' · ');

      const resolvedGender: 'female' | 'male' = avatarPersona === 'male' ? 'male' : 'female';

      const openLiveSocket = async (resumeContext?: string) => {
        if (manualStopRef.current) return;
        const idToken = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => '') : '';
        const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${wsProtocol}//${window.location.host}/api/live/interview`;
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        const attemptSeamlessContinuation = () => {
          if (
            manualStopRef.current ||
            elapsedSecondsRef.current >= MAX_SESSION_SECONDS - 60 ||
            autoReconnectCountRef.current >= 3
          ) {
            teardownSession(false);
            return;
          }
          autoReconnectCountRef.current += 1;
          setReconnecting(true);
          const recentExcerpt = transcriptRef.current
            .slice(-8)
            .map((entry) => `${entry.speaker === 'coach' ? 'Recruiter' : 'Candidate'}: ${entry.text}`)
            .join('\n')
            .slice(-2200);
          window.setTimeout(() => {
            if (!manualStopRef.current) {
              void openLiveSocket(recentExcerpt || 'Continue the ongoing interview naturally.');
            }
          }, 500);
        };

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              type: 'start',
              mode: coachMode,
              interviewType,
              difficulty,
              sessionMode: useImmersive ? 'video_immersive' : 'classic_audio',
              recruiterGender: resolvedGender,
              resumeContext: resumeContext || undefined,
              role: role || profile.currentTitle,
              company: company.trim(),
              details,
              candidateSummary,
              lang,
              voiceName,
              token: idToken || undefined,
            })
          );
        };

        ws.onmessage = (event) => {
          let msg: any;
          try {
            msg = JSON.parse(String(event.data));
          } catch {
            return;
          }

          if (msg.ready) {
            activeRef.current = true;
            setReconnecting(false);
            setStatus('live');
            return;
          }

          if (msg.audio) {
            schedulePcm24kPlayback(msg.audio);
          }
          if (msg.interrupted) {
            stopQueuedPlayback();
          }
          if (msg.turnComplete) {
            setCoachThinking(false);
          }
          if (msg.inputTranscript) {
            appendTranscript('candidate', msg.inputTranscript);
          }
          if (msg.outputTranscript) {
            appendTranscript('coach', msg.outputTranscript);
          }
          if (msg.error) {
            setError(String(msg.error));
            teardownSession(false);
          }
          if (msg.ended) {
            if (wsRef.current === ws) {
              wsRef.current = null;
              attemptSeamlessContinuation();
            }
          }
        };

        ws.onerror = () => {
          if (wsRef.current === ws && !manualStopRef.current && activeRef.current) {
            wsRef.current = null;
            attemptSeamlessContinuation();
          } else if (wsRef.current === ws) {
            setError(
              L(
                lang,
                'La connexion audio en temps réel a été interrompue. Vérifiez votre connexion et réessayez.',
                'Real-time voice connection failed. Check your network and try again.'
              )
            );
            teardownSession(false);
          }
        };

        ws.onclose = () => {
          if (wsRef.current === ws && activeRef.current && !manualStopRef.current) {
            wsRef.current = null;
            attemptSeamlessContinuation();
          }
        };
      };

      await openLiveSocket();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : L(
              lang,
              'Impossible de démarrer la session vocale en direct.',
              'Unable to start live voice session.'
            );
      setError(msg);
      teardownSession(false);
    }
  };

  const sendLiveAction = (action: 'repeat' | 'rephrase' | 'next_topic' | 'easier' | 'harder') => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    setCoachThinking(true);
    wsRef.current.send(JSON.stringify({ type: 'action', action }));
  };

  const handleSendTextNudge = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = textFollowUp.trim();
    if (!trimmed || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    setCoachThinking(true);
    wsRef.current.send(JSON.stringify({ text: trimmed }));
    appendTranscript('candidate', trimmed);
    setTextFollowUp('');
  };

  const triggerGenerateReport = () => {
    if (!onGenerateReport) return;
    const mapped = transcript.map((entry) => ({
      speaker: (entry.speaker === 'coach' ? 'interviewer' : 'candidate') as
        | 'interviewer'
        | 'candidate',
      text: entry.text,
    }));
    const behavioralSnapshot =
      consentBehavioral || consentIntegrity ? monitor.buildSnapshot() : null;
    if (immersiveFullscreen) {
      void exitImmersiveFullscreen();
    }
    if (status !== 'idle') {
      teardownSession(false);
    }
    void onGenerateReport(mapped, behavioralSnapshot);
  };

  const isPreviewActive = status === 'idle' && previewSpeaking;
  const avatarState: AvatarState =
    status === 'connecting'
      ? 'connecting'
      : status === 'idle'
        ? isPreviewActive
          ? 'speaking'
          : 'idle'
        : coachSpeaking
          ? 'speaking'
          : coachThinking
            ? 'thinking'
            : 'listening';

  const avatarExpression: AvatarExpression = isPreviewActive
    ? 'welcoming'
    : inferExpression(status, coachSpeaking, coachThinking, lastCoachCaption);
  const effectiveSpeechEnergy = isPreviewActive ? previewEnergy : speechEnergy;
  const effectiveSpeechBands = isPreviewActive ? previewBands : speechBands;
  const effectiveCaption = isPreviewActive ? previewCaption : lastCoachCaption;
  const roleLabel = `${role || profile.currentTitle || L(lang, 'Entretien simulé', 'Mock Interview')}${company.trim() ? ` · ${company.trim()}` : ''}`;

  const candidatePipNode = cameraEnabled ? (
    <div className="relative w-32 sm:w-44 aspect-[4/3] rounded-xl overflow-hidden border-2 border-white/25 bg-slate-900 shadow-2xl">
      <video
        ref={candidateVideoRef}
        autoPlay
        playsInline
        muted
        className="w-full h-full object-cover -scale-x-100"
      />
      <div className="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded bg-slate-950/75 text-[10px] font-medium text-white">
        {profile.fullName || L(lang, 'Vous', 'You')}
      </div>
      <button
        type="button"
        onClick={() => void toggleCamera()}
        title={L(lang, 'Couper la caméra', 'Turn off camera')}
        className="absolute top-1.5 right-1.5 p-1 rounded-md bg-slate-950/70 hover:bg-slate-900 text-white cursor-pointer"
      >
        <CameraOff className="w-3.5 h-3.5" />
      </button>
    </div>
  ) : sessionMode === 'video_immersive' && status !== 'idle' ? (
    <button
      type="button"
      onClick={() => void toggleCamera()}
      className="px-3 py-2 rounded-xl bg-slate-900/85 hover:bg-slate-800 border border-white/15 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 shadow-lg cursor-pointer"
    >
      <Camera className="w-3.5 h-3.5 text-sky-400" />
      <span>{L(lang, 'Activer ma caméra', 'Enable my camera')}</span>
    </button>
  ) : null;

  return (
    <div
      ref={studioContainerRef}
      className={
        immersiveFullscreen
          ? 'fixed inset-0 z-50 bg-slate-950 text-white flex flex-col p-3 sm:p-5 gap-3 overflow-hidden'
          : ''
      }
    >
      <section
        className={
          immersiveFullscreen
            ? 'flex-1 min-h-0 flex flex-col gap-3'
            : 'bg-white border border-jf-border rounded-xl p-5 sm:p-6 space-y-5'
        }
      >
        {/* Top Studio Bar */}
        <div
          className={`flex flex-wrap items-center justify-between gap-3 ${
            immersiveFullscreen ? 'pb-2 border-b border-slate-800' : 'pb-4 border-b border-jf-border'
          }`}
        >
          <div className="space-y-0.5 min-w-0">
            <h3
              className={`font-display text-base sm:text-lg font-semibold flex items-center gap-2 ${
                immersiveFullscreen ? 'text-white' : 'text-jf-navy'
              }`}
            >
              <Video className={`w-5 h-5 shrink-0 ${immersiveFullscreen ? 'text-sky-400' : 'text-jf-blue'}`} />
              <span className="truncate">
                {L(
                  lang,
                  'JOBFOUNDS — Studio d’Entretien Vidéo & Vocal IA',
                  'JOBFOUNDS — Live AI Video & Voice Interview Studio'
                )}
              </span>
            </h3>
            {!immersiveFullscreen && (
              <p className="text-xs text-slate-600 max-w-2xl">
                {L(
                  lang,
                  'Passez un entretien immersif face au recruteur IA animé (Lip Sync en temps réel, écoute active, questions adaptatives) en mode vidéo plein écran ou en mode audio classique sans caméra.',
                  'Practice face-to-face with the animated AI recruiter (real-time Lip Sync, active listening, adaptive follow-ups) in full-screen video mode or classic camera-free audio mode.'
                )}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {status !== 'idle' && (
              <div
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-mono tabular-nums border whitespace-nowrap ${
                  immersiveFullscreen
                    ? 'bg-slate-900 border-slate-700 text-sky-300'
                    : 'bg-jf-ice border-jf-border text-jf-navy'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>
                  {formatDuration(elapsedSeconds)} / 30:00
                  {reconnecting ? ` · ${L(lang, 'Reconnexion…', 'Reconnecting…')}` : ''}
                </span>
              </div>
            )}

            {immersiveFullscreen ? (
              <>
                <button
                  type="button"
                  onClick={() => setShowTranscriptDrawer((prev) => !prev)}
                  className="px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <MessageSquareText className="w-4 h-4 text-sky-400" />
                  <span>{L(lang, 'Transcription', 'Transcript')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void exitImmersiveFullscreen()}
                  className="px-3 py-2 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-white border border-slate-600 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Minimize2 className="w-4 h-4" />
                  <span>{L(lang, 'Quitter le plein écran', 'Exit Fullscreen')}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void enterImmersiveFullscreen()}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-jf-ice hover:bg-jf-soft text-jf-navy border border-jf-border inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Maximize2 className="w-4 h-4 text-jf-blue" />
                <span>{L(lang, 'Mode Vidéo Immersif', 'Immersive Video Mode')}</span>
              </button>
            )}

            {status === 'idle' ? (
              <button
                type="button"
                onClick={() => void handleStartVoiceSession(sessionMode === 'video_immersive' && immersiveFullscreen)}
                className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover rounded-lg inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <PhoneCall className="w-4 h-4" />
                <span>{L(lang, 'Démarrer l’entretien', 'Start Interview')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => teardownSession(false)}
                className="px-3.5 py-2 text-xs sm:text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <PhoneOff className="w-4 h-4" />
                <span>{L(lang, 'Terminer', 'End')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Main Visual Stage: Animated AI Recruiter Avatar + Optional Candidate PiP */}
        <div
          className={
            immersiveFullscreen
              ? 'flex-1 min-h-0 flex gap-3 overflow-hidden'
              : 'space-y-4'
          }
        >
          <div className={immersiveFullscreen ? 'flex-1 min-w-0 h-full' : ''}>
            <RecruiterAvatarStage
              lang={lang}
              persona={avatarPersona}
              state={reconnecting ? 'connecting' : avatarState}
              expression={avatarExpression}
              speechEnergy={effectiveSpeechEnergy}
              speechBands={effectiveSpeechBands}
              candidateMicEnergy={muted ? 0 : micLevel / 100}
              roleLabel={roleLabel}
              liveCaption={effectiveCaption}
              immersive={immersiveFullscreen}
              pipOverlay={candidatePipNode}
            />
          </div>

          {/* Optional Slide-in Transcript Drawer inside Immersive Fullscreen */}
          {immersiveFullscreen && showTranscriptDrawer && (
            <aside className="w-full sm:w-96 shrink-0 bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col gap-3 overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <span className="text-xs font-semibold text-slate-200">
                  {L(lang, 'Transcription en temps réel', 'Live Transcript')}
                </span>
                <button
                  type="button"
                  onClick={() => setShowTranscriptDrawer(false)}
                  className="text-xs text-slate-400 hover:text-white cursor-pointer"
                >
                  {L(lang, 'Fermer', 'Close')}
                </button>
              </div>
              <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
                {transcript.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    {L(
                      lang,
                      'La conversation s’affichera ici en direct dès le début de l’entretien.',
                      'The conversation will appear here live as soon as speaking begins.'
                    )}
                  </p>
                ) : (
                  transcript.map((entry) => (
                    <div
                      key={entry.id}
                      className={`p-2.5 rounded-lg text-xs leading-relaxed ${
                        entry.speaker === 'coach'
                          ? 'bg-slate-800/90 text-slate-100 border border-slate-700'
                          : 'bg-blue-950/70 text-blue-50 border border-blue-800/60 ml-4'
                      }`}
                    >
                      <div className="font-semibold text-[11px] text-sky-300 mb-0.5">
                        {entry.speaker === 'coach'
                          ? `JOBFOUNDS · ${recruiterLabel}`
                          : profile.fullName || L(lang, 'Vous', 'You')}
                      </div>
                      <p className="whitespace-pre-line">{entry.text}</p>
                    </div>
                  ))
                )}
                <div ref={transcriptEndRef} />
              </div>
            </aside>
          )}
        </div>

        {/* Live Interactive Studio Control Dock (accessible in both Fullscreen & Standard modes) */}
        <div
          className={`flex flex-wrap items-center justify-between gap-2.5 p-3 rounded-xl border ${
            immersiveFullscreen
              ? 'bg-slate-900/95 border-slate-800'
              : 'bg-jf-navy text-white border-jf-dark'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            {/* Mic Toggle + Real-time Level */}
            <button
              type="button"
              disabled={status !== 'live'}
              onClick={() => setMuted((prev) => !prev)}
              className={`px-3 py-2 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer ${
                muted
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-slate-800 hover:bg-slate-700 text-white border border-white/15'
              }`}
            >
              {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4 text-emerald-400" />}
              <span>
                {muted ? L(lang, 'Micro coupé', 'Muted') : L(lang, 'Micro actif', 'Mic On')}
              </span>
            </button>

            {/* Camera Toggle */}
            <button
              type="button"
              onClick={() => void toggleCamera()}
              className={`px-3 py-2 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                cameraEnabled
                  ? 'bg-slate-800 hover:bg-slate-700 text-white border border-sky-400/40'
                  : 'bg-slate-800/70 hover:bg-slate-700 text-slate-300 border border-white/10'
              }`}
            >
              {cameraEnabled ? (
                <Camera className="w-4 h-4 text-sky-400" />
              ) : (
                <CameraOff className="w-4 h-4 text-slate-400" />
              )}
              <span>
                {cameraEnabled
                  ? L(lang, 'Caméra active', 'Camera On')
                  : L(lang, 'Caméra coupée', 'Camera Off')}
              </span>
            </button>

            {/* Mic Level Meter */}
            {status === 'live' && (
              <div className="hidden sm:flex items-center gap-1.5 px-2">
                <Volume2 className="w-3.5 h-3.5 text-slate-400" />
                <div className="w-16 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-75"
                    style={{ width: `${muted ? 0 : Math.max(4, micLevel)}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Adaptive Conversation Controls: Repeat / Rephrase / Next / Report */}
          <div className="flex flex-wrap items-center gap-2">
            {status === 'live' && (
              <>
                <button
                  type="button"
                  onClick={() => sendLiveAction('repeat')}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-white/10 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-sky-300" />
                  <span>{L(lang, 'Répéter', 'Repeat')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => sendLiveAction('rephrase')}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-white/10 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-sky-300" />
                  <span>{L(lang, 'Reformuler', 'Rephrase')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => sendLiveAction('next_topic')}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-white/10 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <SkipForward className="w-3.5 h-3.5 text-sky-300" />
                  <span>{L(lang, 'Question suivante', 'Next Question')}</span>
                </button>
              </>
            )}

            {onGenerateReport && transcript.some((t) => t.speaker === 'candidate') && (
              <button
                type="button"
                disabled={reportGenerating}
                onClick={triggerGenerateReport}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-jf-blue hover:bg-jf-blue-hover disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                {reportGenerating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileCheck2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {L(lang, 'Terminer & Rapport', 'Finish & Report')}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Live Text Fallback / Nudge Input inside Fullscreen & Normal when live */}
        {status === 'live' && (
          <form onSubmit={handleSendTextNudge} className="flex gap-2">
            <input
              type="text"
              value={textFollowUp}
              onChange={(e) => setTextFollowUp(e.target.value)}
              onPaste={() => monitor.recordPasteEvent()}
              placeholder={L(
                lang,
                'Répondre par écrit ou guider le recruteur (ex. « Peux-tu reformuler ? » ou « Passe à un cas technique »)…',
                'Reply in text or guide the recruiter (e.g. "Can you rephrase?" or "Ask a technical case")…'
              )}
              className={`flex-1 px-3 py-2 text-xs rounded-lg border ${
                immersiveFullscreen
                  ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-400'
                  : 'bg-white border-jf-border text-jf-navy'
              }`}
            />
            <button
              type="submit"
              disabled={!textFollowUp.trim()}
              className="px-3.5 py-2 text-xs font-medium text-white bg-jf-blue hover:bg-jf-blue-hover disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{L(lang, 'Envoyer', 'Send')}</span>
            </button>
          </form>
        )}

        {/* Errors / Camera Notices */}
        {(error || cameraError) && (
          <div
            role="alert"
            className={`p-3 rounded-lg text-xs font-medium border ${
              immersiveFullscreen
                ? 'bg-amber-950/60 border-amber-700/70 text-amber-100'
                : 'bg-jf-soft/75 border-jf-dark/30 text-jf-navy'
            }`}
          >
            {error || cameraError}
          </div>
        )}

        {/* Settings, Format Selection, Explicit Consent & Full Transcript (hidden while in fullscreen stage) */}
        {!immersiveFullscreen && (
          <>
            {/* Recruiter Avatar & Voice Gender Sync Bar (Female / Male AI Models + Voice & Lip-Sync Preview) */}
            <div className="p-3.5 rounded-xl bg-jf-ice/60 border border-jf-border flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-jf-navy">
                  {L(lang, 'Choisissez votre interlocuteur IA', 'Choose Your AI Interviewer')}
                </div>
                <p className="text-[11px] text-slate-600">
                  {L(
                    lang,
                    'Sélectionnez le modèle féminin ou masculin : la voix, le mouvement des lèvres et les gestes s’adaptent instantanément.',
                    'Select the female or male AI model: voice, lip-sync articulation, and gestures adapt automatically.'
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={status !== 'idle'}
                  onClick={() => handleSelectAvatarPersona('female')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer ${
                    avatarPersona === 'female'
                      ? 'bg-jf-navy text-white border-jf-navy'
                      : 'bg-white text-jf-navy border-jf-border hover:bg-jf-soft'
                  }`}
                >
                  <img
                    src={recruiterAiFemaleImg}
                    alt={L(lang, 'IA Féminine', 'Female AI')}
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 rounded-full object-cover object-top border border-sky-400/50 shrink-0"
                  />
                  <span>{L(lang, 'IA Féminine (Femme)', 'Female AI')}</span>
                </button>
                <button
                  type="button"
                  disabled={status !== 'idle'}
                  onClick={() => handleSelectAvatarPersona('male')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer ${
                    avatarPersona === 'male'
                      ? 'bg-jf-navy text-white border-jf-navy'
                      : 'bg-white text-jf-navy border-jf-border hover:bg-jf-soft'
                  }`}
                >
                  <img
                    src={recruiterAiMaleImg}
                    alt={L(lang, 'IA Masculine', 'Male AI')}
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 rounded-full object-cover object-top border border-sky-400/50 shrink-0"
                  />
                  <span>{L(lang, 'IA Masculine (Homme)', 'Male AI')}</span>
                </button>
                <button
                  type="button"
                  disabled={status !== 'idle'}
                  onClick={() => (isPreviewActive ? stopAvatarPreview() : startAvatarPreview())}
                  className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer ${
                    isPreviewActive
                      ? 'bg-sky-600 text-white border-sky-700 hover:bg-sky-700'
                      : 'bg-white text-jf-blue border-jf-blue/35 hover:bg-jf-soft'
                  }`}
                >
                  {isPreviewActive ? (
                    <Square className="w-3.5 h-3.5 fill-current" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current" />
                  )}
                  <span>
                    {isPreviewActive
                      ? L(lang, 'Stopper l’aperçu', 'Stop Preview')
                      : L(lang, 'Tester l’avatar', 'Preview Avatar')}
                  </span>
                </button>
              </div>
            </div>

            {/* Format Mode Switch: Immersive Video vs Classic Audio-Only */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-slate-600">
                  {L(lang, 'Format de session', 'Session Format')}
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={status !== 'idle'}
                    onClick={() => setSessionMode('video_immersive')}
                    className={`px-3 py-2 text-xs font-medium rounded-lg border text-left transition-colors disabled:opacity-60 cursor-pointer ${
                      sessionMode === 'video_immersive'
                        ? 'bg-jf-navy text-white border-jf-navy'
                        : 'bg-jf-ice text-jf-navy border-jf-border hover:bg-jf-soft'
                    }`}
                  >
                    {L(lang, 'Vidéo immersif', 'Immersive Video')}
                  </button>
                  <button
                    type="button"
                    disabled={status !== 'idle'}
                    onClick={() => {
                      setSessionMode('classic_audio');
                      stopCameraStream();
                    }}
                    className={`px-3 py-2 text-xs font-medium rounded-lg border text-left transition-colors disabled:opacity-60 cursor-pointer ${
                      sessionMode === 'classic_audio'
                        ? 'bg-jf-navy text-white border-jf-navy'
                        : 'bg-jf-ice text-jf-navy border-jf-border hover:bg-jf-soft'
                    }`}
                  >
                    {L(lang, 'Classique (sans caméra)', 'Classic (No Camera)')}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-xs font-medium text-slate-600">
                  {L(lang, 'Type de séance', 'Coaching Mode')}
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={status !== 'idle'}
                    onClick={() => setCoachMode('interview')}
                    className={`px-3 py-2 text-xs font-medium rounded-lg border text-left transition-colors disabled:opacity-60 cursor-pointer ${
                      coachMode === 'interview'
                        ? 'bg-jf-navy text-white border-jf-navy'
                        : 'bg-jf-ice text-jf-navy border-jf-border hover:bg-jf-soft'
                    }`}
                  >
                    {L(lang, 'Entretien simulé', 'Mock Interview')}
                  </button>
                  <button
                    type="button"
                    disabled={status !== 'idle'}
                    onClick={() => setCoachMode('career_coach')}
                    className={`px-3 py-2 text-xs font-medium rounded-lg border text-left transition-colors disabled:opacity-60 cursor-pointer ${
                      coachMode === 'career_coach'
                        ? 'bg-jf-navy text-white border-jf-navy'
                        : 'bg-jf-ice text-jf-navy border-jf-border hover:bg-jf-soft'
                    }`}
                  >
                    {L(lang, 'Coach carrière', 'Career Coach')}
                  </button>
                </div>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-slate-600">
                  {L(lang, 'Voix du recruteur IA', 'AI Recruiter Voice')}
                </span>
                <select
                  value={voiceName}
                  disabled={status !== 'idle'}
                  onChange={(e) => handleSelectVoice(e.target.value as VoiceName)}
                  className="w-full px-3 py-2 text-sm bg-white border border-jf-border rounded-lg disabled:opacity-60"
                >
                  {VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {lang === 'fr' ? v.labelFr : v.labelEn}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {coachMode === 'interview' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-600">
                    {L(lang, 'Thème de l’entretien', 'Interview Focus')}
                  </span>
                  <select
                    value={interviewType}
                    disabled={status !== 'idle'}
                    onChange={(e) => setInterviewType(e.target.value as InterviewFocusType)}
                    className="w-full px-3 py-2 text-sm bg-white border border-jf-border rounded-lg disabled:opacity-60"
                  >
                    {INTERVIEW_FOCUSES.map((item) => (
                      <option key={item.id} value={item.id}>
                        {lang === 'fr' ? item.labelFr : item.labelEn}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-600">
                    {L(lang, 'Niveau d’exigence adaptatif', 'Adaptive Difficulty')}
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={status !== 'idle'}
                      onClick={() => setDifficulty('standard')}
                      className={`px-3 py-2 text-xs font-medium rounded-lg border text-left transition-colors disabled:opacity-60 cursor-pointer ${
                        difficulty === 'standard'
                          ? 'bg-jf-navy text-white border-jf-navy'
                          : 'bg-jf-ice text-jf-navy border-jf-border hover:bg-jf-soft'
                      }`}
                    >
                      {L(lang, 'Standard (Progressif)', 'Standard (Progressive)')}
                    </button>
                    <button
                      type="button"
                      disabled={status !== 'idle'}
                      onClick={() => setDifficulty('challenging')}
                      className={`px-3 py-2 text-xs font-medium rounded-lg border text-left transition-colors disabled:opacity-60 cursor-pointer ${
                        difficulty === 'challenging'
                          ? 'bg-jf-navy text-white border-jf-navy'
                          : 'bg-jf-ice text-jf-navy border-jf-border hover:bg-jf-soft'
                      }`}
                    >
                      {L(lang, 'Exigeant (Senior)', 'Challenging (Senior)')}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Explicit Opt-in Consent & Transparency Panel (Behavioral & Vigilance Modules) */}
            <div className="p-4 rounded-xl bg-jf-ice/70 border border-jf-border space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-jf-navy">
                <ShieldCheck className="w-4 h-4 text-jf-blue shrink-0" />
                <span>
                  {L(
                    lang,
                    'Options d’analyse facultatives & confidentialité (consentement explicite)',
                    'Optional Analysis & Privacy Controls (Explicit Consent Required)'
                  )}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="flex items-start gap-2.5 p-3 rounded-lg bg-white border border-jf-border cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={status !== 'idle'}
                    checked={consentBehavioral}
                    onChange={(e) => setConsentBehavioral(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-jf-blue focus:ring-jf-blue"
                  />
                  <span className="text-xs leading-relaxed text-slate-700">
                    <strong className="block text-jf-navy">
                      {L(
                        lang,
                        'Activer l’analyse comportementale (facultative)',
                        'Enable behavioral indicators (optional)'
                      )}
                    </strong>
                    {L(
                      lang,
                      'Observe le débit de parole, les pauses, les hésitations et (si caméra active) la stabilité du cadrage localement dans votre navigateur. Ces indices sont incertains et ne constituent jamais un diagnostic de stress ou de personnalité.',
                      'Observes speech pace, pauses, hesitations, and (when camera is on) local in-browser framing stability. Indicators are uncertain and never a diagnosis of stress or personality.'
                    )}
                  </span>
                </label>

                <label className="flex items-start gap-2.5 p-3 rounded-lg bg-white border border-jf-border cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={status !== 'idle'}
                    checked={consentIntegrity}
                    onChange={(e) => setConsentIntegrity(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-jf-blue focus:ring-jf-blue"
                  />
                  <span className="text-xs leading-relaxed text-slate-700">
                    <strong className="block text-jf-navy">
                      {L(
                        lang,
                        'Activer les indicateurs de vigilance (facultatif)',
                        'Enable vigilance indicators (optional)'
                      )}
                    </strong>
                    {L(
                      lang,
                      'Enregistre uniquement les changements d’onglet, pertes de focus et copier-coller comme indicateurs de vigilance — jamais comme accusations ni détection certaine d’une IA externe.',
                      'Logs only tab switches, focus losses, and paste events as vigilance indicators — never as accusations or proof of external-device AI.'
                    )}
                  </span>
                </label>
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                {L(
                  lang,
                  'Vie privée garantie : aucune vidéo ni aucun enregistrement audio brut n’est stocké sur nos serveurs. La caméra et le micro ne sont jamais activés sans votre action et se coupent immédiatement à la fin. Vous pouvez supprimer vos rapports à tout moment dans « Mes entretiens ».',
                  'Privacy guaranteed: no raw video or audio recordings are stored on our servers. Camera and microphone never activate silently and stop immediately on exit. You can delete any saved report anytime in "My Interviews".'
                )}
              </p>

              {/* Live non-intrusive opt-in counters during active session */}
              {status === 'live' && (consentBehavioral || consentIntegrity) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 border-t border-jf-border text-[11px] font-mono tabular-nums text-slate-600">
                  <span className="inline-flex items-center gap-1 text-jf-navy font-sans font-medium">
                    <Eye className="w-3.5 h-3.5 text-jf-blue" />
                    {L(lang, 'Observation active :', 'Active observation:')}
                  </span>
                  {consentBehavioral && (
                    <>
                      <span>
                        {L(lang, 'Pauses longues', 'Long pauses')}: {monitor.longPauseCount}
                      </span>
                      {cameraEnabled && monitor.gazeOffCenterRatio !== null && (
                        <span>
                          {L(lang, 'Hors-axe caméra', 'Off-axis gaze')}: {monitor.gazeOffCenterRatio}%
                        </span>
                      )}
                      {cameraEnabled && monitor.faceDetectedRatio !== null && (
                        <span>
                          {L(lang, 'Visage suivi', 'Face tracked')}: {monitor.faceDetectedRatio}%
                        </span>
                      )}
                    </>
                  )}
                  {consentIntegrity && (
                    <>
                      <span>
                        {L(lang, 'Onglets', 'Tabs')}: {monitor.tabSwitchCount}
                      </span>
                      <span>
                        {L(lang, 'Focus', 'Blur')}: {monitor.windowBlurCount}
                      </span>
                      <span>
                        {L(lang, 'Collages', 'Pastes')}: {monitor.pasteEventCount}
                      </span>
                      {monitor.windowResizeCount > 0 && (
                        <span>
                          {L(lang, 'Écran scindé', 'Split-screen')}: {monitor.windowResizeCount}
                        </span>
                      )}
                      {cameraEnabled && monitor.lookAwayBurstCount > 0 && (
                        <span>
                          {L(lang, 'Détours prolongés', 'Look-away bursts')}: {monitor.lookAwayBurstCount}
                        </span>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Live Transcript Section */}
            <div className="border border-jf-border rounded-xl bg-jf-ice/50 p-4 space-y-3 min-h-[170px] max-h-[320px] overflow-y-auto">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-jf-navy">
                  {L(lang, 'Transcription complète de l’entretien', 'Full Interview Transcript')}
                </div>
                {transcript.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const text = transcript
                        .map(
                          (entry) =>
                            `${entry.speaker === 'coach' ? `JOBFOUNDS — ${recruiterLabel}` : profile.fullName}: ${entry.text}`
                        )
                        .join('\n\n');
                      void navigator.clipboard?.writeText(text).then(() => {
                        setCopiedTranscript(true);
                        window.setTimeout(() => setCopiedTranscript(false), 2000);
                      });
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-jf-border bg-white text-[11px] font-medium text-slate-700 hover:text-jf-blue cursor-pointer"
                  >
                    {copiedTranscript ? (
                      <Check className="w-3 h-3 text-emerald-600" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>
                      {copiedTranscript
                        ? L(lang, 'Copié', 'Copied')
                        : L(lang, 'Copier la transcription', 'Copy transcript')}
                    </span>
                  </button>
                )}
              </div>
              {transcript.length === 0 ? (
                <p className="text-xs text-slate-500 leading-relaxed">
                  {status === 'idle'
                    ? L(
                        lang,
                        'Cliquez sur « Démarrer l’entretien » (ou « Mode Vidéo Immersif ») pour lancer la conversation en direct avec le Recruteur IA JOBFOUNDS.',
                        'Click "Start Interview" (or "Immersive Video Mode") to begin your real-time conversation with the JOBFOUNDS AI Recruiter.'
                      )
                    : L(
                        lang,
                        'La transcription en temps réel apparaîtra ici dès les premiers mots.',
                        'Live speech transcription will appear here as soon as speaking starts.'
                      )}
                </p>
              ) : (
                <div className="space-y-2.5">
                  {transcript.map((entry) => (
                    <div
                      key={entry.id}
                      className={`p-3 rounded-lg text-xs leading-relaxed border ${
                        entry.speaker === 'coach'
                          ? 'bg-white border-jf-border text-jf-navy'
                          : 'bg-jf-soft/65 border-jf-sky/60 text-jf-navy ml-6'
                      }`}
                    >
                      <div className="font-semibold text-[11px] text-jf-blue mb-0.5">
                        {entry.speaker === 'coach'
                          ? `JOBFOUNDS — ${recruiterLabel}`
                          : profile.fullName}
                      </div>
                      <p className="whitespace-pre-line">{entry.text}</p>
                    </div>
                  ))}
                  <div ref={transcriptEndRef} />
                </div>
              )}
            </div>

            {/* Generate Smart Report & Save CTA */}
            {onGenerateReport && transcript.some((t) => t.speaker === 'candidate') && (
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-jf-soft/60 border border-jf-sky/70">
                <p className="text-xs text-jf-navy max-w-xl">
                  {L(
                    lang,
                    'Générez votre rapport intelligent complet (Score global, qualité des réponses, communication orale, gestion des hésitations, réponses améliorées, exercices personnalisés et indices optionnels) et sauvegardez-le dans « Mes entretiens ».',
                    'Generate your complete smart interview report (Overall score, answer quality, oral communication, hesitation management, improved answers, exercises, and optional indicators) and save it to "My Interviews".'
                  )}
                </p>
                <button
                  type="button"
                  disabled={reportGenerating}
                  onClick={triggerGenerateReport}
                  className="px-4 py-2 text-xs font-semibold text-white bg-jf-navy hover:bg-jf-dark disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {reportGenerating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileCheck2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {status !== 'idle'
                      ? L(lang, 'Terminer & générer le rapport', 'Finish & Generate Report')
                      : L(lang, 'Générer le rapport & sauvegarder', 'Generate Report & Save')}
                  </span>
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
