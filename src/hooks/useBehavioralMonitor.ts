import { useCallback, useEffect, useRef, useState } from 'react';

export interface BehavioralObservationSnapshot {
  consentBehavioral: boolean;
  consentIntegrity: boolean;
  cameraEnabled: boolean;
  durationSeconds: number;
  candidateWordCount: number;
  wordsPerMinute: number;
  hesitationCount: number;
  longPauseCount: number;
  avgPauseSeconds: number;
  vocalEnergyStability: 'stable' | 'variable' | 'insufficient_data';
  gazeOffCenterRatio: number | null;
  postureStabilityNote: string | null;
  tabSwitchCount: number;
  windowBlurCount: number;
  pasteEventCount: number;
  recentEvents: Array<{ kind: string; timestamp: string }>;
}

interface UseBehavioralMonitorParams {
  active: boolean;
  consentBehavioral: boolean;
  consentIntegrity: boolean;
  cameraEnabled: boolean;
  videoElementRef: React.RefObject<HTMLVideoElement | null>;
  candidateTranscriptText: string;
  micEnergy: number;
  coachSpeaking: boolean;
}

const HESITATION_REGEX =
  /\b(euh+|hum+|hmm+|ben|bah|voil[àa]|genre|du coup|en fait|um+|uh+|er+|like|you know|basically)\b/gi;

export function useBehavioralMonitor({
  active,
  consentBehavioral,
  consentIntegrity,
  cameraEnabled,
  videoElementRef,
  candidateTranscriptText,
  micEnergy,
  coachSpeaking,
}: UseBehavioralMonitorParams) {
  const [tabSwitchCount, setTabSwitchCount] = useState(0);
  const [windowBlurCount, setWindowBlurCount] = useState(0);
  const [pasteEventCount, setPasteEventCount] = useState(0);
  const [longPauseCount, setLongPauseCount] = useState(0);
  const [gazeOffCenterRatio, setGazeOffCenterRatio] = useState<number | null>(null);
  const [postureStabilityNote, setPostureStabilityNote] = useState<string | null>(null);

  const startedAtRef = useRef<number>(0);
  const speakingSecondsRef = useRef<number>(0);
  const silenceStartRef = useRef<number | null>(null);
  const pauseDurationsRef = useRef<number[]>([]);
  const energySamplesRef = useRef<number[]>([]);
  const eventsRef = useRef<Array<{ kind: string; timestamp: string }>>([]);

  // Local-only lightweight camera frame analysis refs (NEVER transmitted to any server)
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevFrameCenterRef = useRef<{ cx: number; cy: number } | null>(null);
  const cameraSamplesRef = useRef<{ total: number; offCenter: number; highMotion: number }>({
    total: 0,
    offCenter: 0,
    highMotion: 0,
  });

  const resetMonitor = useCallback(() => {
    startedAtRef.current = Date.now();
    speakingSecondsRef.current = 0;
    silenceStartRef.current = null;
    pauseDurationsRef.current = [];
    energySamplesRef.current = [];
    eventsRef.current = [];
    prevFrameCenterRef.current = null;
    cameraSamplesRef.current = { total: 0, offCenter: 0, highMotion: 0 };
    setTabSwitchCount(0);
    setWindowBlurCount(0);
    setPasteEventCount(0);
    setLongPauseCount(0);
    setGazeOffCenterRatio(null);
    setPostureStabilityNote(null);
  }, []);

  useEffect(() => {
    if (active) {
      startedAtRef.current = Date.now();
    }
  }, [active]);

  // Integrity vigilance listeners (ONLY active when user explicitly consented)
  useEffect(() => {
    if (!active || !consentIntegrity) return;

    const handleVisibility = () => {
      if (document.hidden) {
        setTabSwitchCount((prev) => prev + 1);
        eventsRef.current.push({ kind: 'tab_hidden', timestamp: new Date().toISOString() });
      }
    };

    const handleBlur = () => {
      setWindowBlurCount((prev) => prev + 1);
      eventsRef.current.push({ kind: 'window_blur', timestamp: new Date().toISOString() });
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleBlur);
    };
  }, [active, consentIntegrity]);

  const recordPasteEvent = useCallback(() => {
    if (!active || !consentIntegrity) return;
    setPasteEventCount((prev) => prev + 1);
    eventsRef.current.push({ kind: 'text_paste', timestamp: new Date().toISOString() });
  }, [active, consentIntegrity]);

  // Speech pause & vocal energy rhythm sampling (ONLY when behavioral analysis consented)
  useEffect(() => {
    if (!active || !consentBehavioral) return;

    const interval = window.setInterval(() => {
      if (coachSpeaking) {
        silenceStartRef.current = null;
        return;
      }

      if (micEnergy > 0.08) {
        speakingSecondsRef.current += 0.25;
        energySamplesRef.current.push(micEnergy);
        if (energySamplesRef.current.length > 400) {
          energySamplesRef.current.shift();
        }
        if (silenceStartRef.current !== null) {
          const pauseSec = (Date.now() - silenceStartRef.current) / 1000;
          if (pauseSec >= 2.6) {
            pauseDurationsRef.current.push(pauseSec);
            setLongPauseCount(pauseDurationsRef.current.length);
          }
          silenceStartRef.current = null;
        }
      } else if (speakingSecondsRef.current > 1.5 && silenceStartRef.current === null) {
        silenceStartRef.current = Date.now();
      }
    }, 250);

    return () => window.clearInterval(interval);
  }, [active, consentBehavioral, coachSpeaking, micEnergy]);

  // 100% local in-browser framing / head-position stability observer (ONLY when camera + behavioral consent are ON)
  useEffect(() => {
    if (!active || !consentBehavioral || !cameraEnabled) return;

    if (!canvasRef.current) {
      const c = document.createElement('canvas');
      c.width = 48;
      c.height = 36;
      canvasRef.current = c;
    }

    const interval = window.setInterval(() => {
      const video = videoElementRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2 || video.videoWidth === 0) return;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      try {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const frame = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

        // Compute brightness-weighted center of upper-middle subject silhouette (proxy for camera framing & stability)
        let weightSum = 0;
        let wx = 0;
        let wy = 0;
        for (let y = 4; y < 30; y += 1) {
          for (let x = 6; x < 42; x += 1) {
            const idx = (y * canvas.width + x) * 4;
            const lum = 0.299 * frame[idx] + 0.587 * frame[idx + 1] + 0.114 * frame[idx + 2];
            if (lum > 45) {
              weightSum += lum;
              wx += x * lum;
              wy += y * lum;
            }
          }
        }

        if (weightSum <= 0) return;
        const cx = wx / weightSum / canvas.width; // 0..1 (center ~ 0.5)
        const cy = wy / weightSum / canvas.height; // 0..1

        cameraSamplesRef.current.total += 1;
        const distFromCenter = Math.abs(cx - 0.5);
        if (distFromCenter > 0.13) {
          cameraSamplesRef.current.offCenter += 1;
        }

        if (prevFrameCenterRef.current) {
          const shift = Math.hypot(
            cx - prevFrameCenterRef.current.cx,
            cy - prevFrameCenterRef.current.cy
          );
          if (shift > 0.045) {
            cameraSamplesRef.current.highMotion += 1;
          }
        }
        prevFrameCenterRef.current = { cx, cy };

        const { total, offCenter, highMotion } = cameraSamplesRef.current;
        if (total >= 4) {
          const offRatio = Math.round((offCenter / total) * 100);
          setGazeOffCenterRatio(offRatio);
          const motionRatio = highMotion / total;
          if (motionRatio > 0.35) {
            setPostureStabilityNote('Mouvements fréquents du buste ou du cadrage observés.');
          } else if (offRatio > 35) {
            setPostureStabilityNote('Cadrage ou orientation fréquemment décalés par rapport au centre caméra.');
          } else {
            setPostureStabilityNote('Cadrage et posture globalement stables face à la caméra.');
          }
        }
      } catch {
        // Ignore transient canvas frame read errors
      }
    }, 1500);

    return () => window.clearInterval(interval);
  }, [active, consentBehavioral, cameraEnabled, videoElementRef]);

  const buildSnapshot = useCallback((): BehavioralObservationSnapshot => {
    const durationSeconds = startedAtRef.current
      ? Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000))
      : 0;
    const words = candidateTranscriptText
      .trim()
      .split(/\s+/)
      .filter((w) => w.length > 0);
    const candidateWordCount = words.length;
    const activeSpeakMins = Math.max(speakingSecondsRef.current / 60, durationSeconds / 120, 0.25);
    const wordsPerMinute =
      candidateWordCount > 0 ? Math.min(260, Math.round(candidateWordCount / activeSpeakMins)) : 0;

    const hesitationMatches = candidateTranscriptText.match(HESITATION_REGEX);
    const hesitationCount = hesitationMatches ? hesitationMatches.length : 0;

    const pauses = pauseDurationsRef.current;
    const avgPauseSeconds =
      pauses.length > 0
        ? Number((pauses.reduce((acc, p) => acc + p, 0) / pauses.length).toFixed(1))
        : 0;

    let vocalEnergyStability: 'stable' | 'variable' | 'insufficient_data' = 'insufficient_data';
    if (energySamplesRef.current.length >= 12) {
      const mean =
        energySamplesRef.current.reduce((a, b) => a + b, 0) / energySamplesRef.current.length;
      const variance =
        energySamplesRef.current.reduce((acc, v) => acc + (v - mean) ** 2, 0) /
        energySamplesRef.current.length;
      const stdDev = Math.sqrt(variance);
      vocalEnergyStability = stdDev > 0.14 ? 'variable' : 'stable';
    }

    return {
      consentBehavioral,
      consentIntegrity,
      cameraEnabled,
      durationSeconds,
      candidateWordCount,
      wordsPerMinute,
      hesitationCount,
      longPauseCount,
      avgPauseSeconds,
      vocalEnergyStability,
      gazeOffCenterRatio: consentBehavioral && cameraEnabled ? gazeOffCenterRatio : null,
      postureStabilityNote: consentBehavioral && cameraEnabled ? postureStabilityNote : null,
      tabSwitchCount: consentIntegrity ? tabSwitchCount : 0,
      windowBlurCount: consentIntegrity ? windowBlurCount : 0,
      pasteEventCount: consentIntegrity ? pasteEventCount : 0,
      recentEvents: consentIntegrity ? eventsRef.current.slice(-25) : [],
    };
  }, [
    cameraEnabled,
    candidateTranscriptText,
    consentBehavioral,
    consentIntegrity,
    gazeOffCenterRatio,
    longPauseCount,
    pasteEventCount,
    postureStabilityNote,
    tabSwitchCount,
    windowBlurCount,
  ]);

  return {
    tabSwitchCount,
    windowBlurCount,
    pasteEventCount,
    longPauseCount,
    gazeOffCenterRatio,
    postureStabilityNote,
    recordPasteEvent,
    resetMonitor,
    buildSnapshot,
  };
}
