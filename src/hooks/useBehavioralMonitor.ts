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
  faceDetectedRatio: number | null;
  lookAwayBurstCount: number;
  postureStabilityNote: string | null;
  tabSwitchCount: number;
  windowBlurCount: number;
  pasteEventCount: number;
  copyEventCount: number;
  windowResizeCount: number;
  visionEngine: 'face_detector' | 'local_cv_skin_box' | 'none';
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

interface DetectedFaceMetrics {
  detected: boolean;
  cx: number;
  cy: number;
  yawAsymmetry: number;
  shoulderTilt: number;
}

type BrowserFaceDetector = {
  detect: (
    image: CanvasImageSource
  ) => Promise<Array<{ boundingBox: { x: number; y: number; width: number; height: number } }>>;
};

const HESITATION_REGEX =
  /\b(euh+|hum+|hmm+|ben|bah|voil[àa]|genre|du coup|en fait|um+|uh+|er+|like|you know|basically)\b/gi;

/**
 * 100% local in-browser YCbCr skin-chrominance face box + eye-band yaw symmetry + shoulder slope estimator.
 * Zero video frames are ever transmitted outside the user's device.
 */
function analyzeFrameSkinCv(data: Uint8ClampedArray, w: number, h: number): DetectedFaceMetrics {
  let skinCount = 0;
  let sumX = 0;
  let sumY = 0;
  let minX = w;
  let maxX = 0;
  let minY = h;
  let maxY = 0;

  // Focus on upper 78% of frame where face appears in standard webcam framing
  const yMax = Math.floor(h * 0.78);
  for (let y = 4; y < yMax; y += 1) {
    for (let x = 6; x < w - 6; x += 1) {
      const idx = (y * w + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      // Standard YCbCr skin-tone chrominance range (works across broad skin tones under normal lighting)
      const yVal = 0.299 * r + 0.587 * g + 0.114 * b;
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;

      if (yVal > 48 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 175) {
        skinCount += 1;
        sumX += x;
        sumY += y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  // Fallback to foreground upper-center brightness centroid if lighting washes out chrominance
  if (skinCount < 35) {
    let weightSum = 0;
    let wx = 0;
    let wy = 0;
    for (let y = 6; y < yMax; y += 1) {
      for (let x = 12; x < w - 12; x += 1) {
        const idx = (y * w + x) * 4;
        const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        if (lum > 45) {
          weightSum += lum;
          wx += x * lum;
          wy += y * lum;
        }
      }
    }
    if (weightSum <= 0) {
      return { detected: false, cx: 0.5, cy: 0.5, yawAsymmetry: 0, shoulderTilt: 0 };
    }
    return {
      detected: false,
      cx: wx / weightSum / w,
      cy: wy / weightSum / h,
      yawAsymmetry: 0,
      shoulderTilt: 0,
    };
  }

  const cx = sumX / skinCount / w;
  const cy = sumY / skinCount / h;

  // Estimate head yaw asymmetry by comparing left vs right skin density inside the face box
  const boxCenterX = (minX + maxX) / 2;
  let leftEyeBand = 0;
  let rightEyeBand = 0;
  const eyeTop = Math.max(0, Math.floor(minY + (maxY - minY) * 0.22));
  const eyeBottom = Math.min(h - 1, Math.floor(minY + (maxY - minY) * 0.52));
  for (let y = eyeTop; y <= eyeBottom; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const idx = (y * w + x) * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      if (x < boxCenterX) leftEyeBand += lum;
      else rightEyeBand += lum;
    }
  }
  const eyeSum = leftEyeBand + rightEyeBand;
  const yawAsymmetry = eyeSum > 0 ? Math.abs(leftEyeBand - rightEyeBand) / eyeSum : 0;

  // Estimate lower-frame shoulder balance (left vs right upper-torso silhouette luminance)
  let leftShoulderY = 0;
  let leftShoulderW = 0;
  let rightShoulderY = 0;
  let rightShoulderW = 0;
  const shTop = Math.floor(h * 0.68);
  for (let y = shTop; y < h - 2; y += 1) {
    for (let x = 6; x < w - 6; x += 1) {
      const idx = (y * w + x) * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      if (lum > 35) {
        if (x < w / 2) {
          leftShoulderY += y * lum;
          leftShoulderW += lum;
        } else {
          rightShoulderY += y * lum;
          rightShoulderW += lum;
        }
      }
    }
  }
  const shoulderTilt =
    leftShoulderW > 0 && rightShoulderW > 0
      ? Math.abs(leftShoulderY / leftShoulderW - rightShoulderY / rightShoulderW) / h
      : 0;

  return { detected: true, cx, cy, yawAsymmetry, shoulderTilt };
}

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
  const [copyEventCount, setCopyEventCount] = useState(0);
  const [windowResizeCount, setWindowResizeCount] = useState(0);
  const [longPauseCount, setLongPauseCount] = useState(0);
  const [lookAwayBurstCount, setLookAwayBurstCount] = useState(0);
  const [gazeOffCenterRatio, setGazeOffCenterRatio] = useState<number | null>(null);
  const [faceDetectedRatio, setFaceDetectedRatio] = useState<number | null>(null);
  const [postureStabilityNote, setPostureStabilityNote] = useState<string | null>(null);
  const [visionEngine, setVisionEngine] = useState<'face_detector' | 'local_cv_skin_box' | 'none'>(
    'none'
  );

  const startedAtRef = useRef<number>(0);
  const speakingSecondsRef = useRef<number>(0);
  const silenceStartRef = useRef<number | null>(null);
  const pauseDurationsRef = useRef<number[]>([]);
  const energySamplesRef = useRef<number[]>([]);
  const eventsRef = useRef<Array<{ kind: string; timestamp: string }>>([]);
  const lastPasteAtRef = useRef<number>(0);
  const coachSpeakingRef = useRef(coachSpeaking);
  const consentIntegrityRef = useRef(consentIntegrity);
  coachSpeakingRef.current = coachSpeaking;
  consentIntegrityRef.current = consentIntegrity;

  // Local-only computer-vision canvas & tracking refs (NEVER transmitted to any server)
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const faceDetectorRef = useRef<BrowserFaceDetector | null>(null);
  const prevFrameCenterRef = useRef<{ cx: number; cy: number } | null>(null);
  const consecutiveOffCenterRef = useRef<number>(0);
  const burstLoggedForCurrentAwayRef = useRef<boolean>(false);
  const cameraSamplesRef = useRef<{
    total: number;
    faceDetected: number;
    offCenter: number;
    highMotion: number;
    tiltedPosture: number;
  }>({
    total: 0,
    faceDetected: 0,
    offCenter: 0,
    highMotion: 0,
    tiltedPosture: 0,
  });

  const resetMonitor = useCallback(() => {
    startedAtRef.current = Date.now();
    speakingSecondsRef.current = 0;
    silenceStartRef.current = null;
    pauseDurationsRef.current = [];
    energySamplesRef.current = [];
    eventsRef.current = [];
    prevFrameCenterRef.current = null;
    consecutiveOffCenterRef.current = 0;
    burstLoggedForCurrentAwayRef.current = false;
    cameraSamplesRef.current = {
      total: 0,
      faceDetected: 0,
      offCenter: 0,
      highMotion: 0,
      tiltedPosture: 0,
    };
    setTabSwitchCount(0);
    setWindowBlurCount(0);
    setPasteEventCount(0);
    setCopyEventCount(0);
    setWindowResizeCount(0);
    setLongPauseCount(0);
    setLookAwayBurstCount(0);
    setGazeOffCenterRatio(null);
    setFaceDetectedRatio(null);
    setPostureStabilityNote(null);
    setVisionEngine('none');
  }, []);

  useEffect(() => {
    if (active) {
      startedAtRef.current = Date.now();
    }
  }, [active]);

  const recordPasteEvent = useCallback(() => {
    if (!active || !consentIntegrity) return;
    const now = Date.now();
    if (now - lastPasteAtRef.current < 150) return; // deduplicate input onPaste + document paste
    lastPasteAtRef.current = now;
    setPasteEventCount((prev) => prev + 1);
    eventsRef.current.push({ kind: 'text_paste', timestamp: new Date().toISOString() });
  }, [active, consentIntegrity]);

  // Integrity vigilance listeners (ONLY active when user explicitly consented)
  useEffect(() => {
    if (!active || !consentIntegrity) return;

    let lastW = window.innerWidth;
    let lastH = window.innerHeight;
    let resizeTimer: number | null = null;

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

    const handleGlobalPaste = () => {
      recordPasteEvent();
    };

    const handleGlobalCopy = () => {
      setCopyEventCount((prev) => prev + 1);
      eventsRef.current.push({ kind: 'text_copy', timestamp: new Date().toISOString() });
    };

    const handleResize = () => {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        const dw = Math.abs(window.innerWidth - lastW);
        const dh = Math.abs(window.innerHeight - lastH);
        // Ignore fullscreen transitions and tiny scrollbar shifts; flag clear split-screen resizes
        if (!document.fullscreenElement && (dw >= 110 || dh >= 110)) {
          setWindowResizeCount((prev) => prev + 1);
          eventsRef.current.push({ kind: 'window_resize', timestamp: new Date().toISOString() });
        }
        lastW = window.innerWidth;
        lastH = window.innerHeight;
      }, 650);
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('paste', handleGlobalPaste);
    document.addEventListener('copy', handleGlobalCopy);
    window.addEventListener('resize', handleResize);
    return () => {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('paste', handleGlobalPaste);
      document.removeEventListener('copy', handleGlobalCopy);
      window.removeEventListener('resize', handleResize);
    };
  }, [active, consentIntegrity, recordPasteEvent]);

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
        if (energySamplesRef.current.length > 600) {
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

  // 100% local in-browser computer-vision face centering, gaze-offset, look-away burst & posture tracker
  useEffect(() => {
    if (!active || (!consentBehavioral && !consentIntegrity) || !cameraEnabled) return;

    if (!canvasRef.current) {
      const c = document.createElement('canvas');
      c.width = 96;
      c.height = 72;
      canvasRef.current = c;
    }

    // Use native Shape Detection FaceDetector API when browser provides it, else local YCbCr CV tracker
    const winAny = window as unknown as {
      FaceDetector?: new (opts?: { fastMode?: boolean; maxDetectedFaces?: number }) => BrowserFaceDetector;
    };
    if (!faceDetectorRef.current && typeof winAny.FaceDetector === 'function') {
      try {
        faceDetectorRef.current = new winAny.FaceDetector({ fastMode: true, maxDetectedFaces: 1 });
        setVisionEngine('face_detector');
      } catch {
        faceDetectorRef.current = null;
        setVisionEngine('local_cv_skin_box');
      }
    } else if (!faceDetectorRef.current) {
      setVisionEngine('local_cv_skin_box');
    }

    let cancelled = false;
    let busy = false;

    const sampleFrame = async () => {
      if (cancelled || busy) return;
      const video = videoElementRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2 || video.videoWidth === 0) return;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      busy = true;
      try {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const frameData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const cvMetrics = analyzeFrameSkinCv(frameData, canvas.width, canvas.height);

        let faceDetected = cvMetrics.detected;
        let cx = cvMetrics.cx;
        let cy = cvMetrics.cy;

        if (faceDetectorRef.current) {
          try {
            const faces = await faceDetectorRef.current.detect(canvas);
            if (faces && faces.length > 0) {
              const box = faces[0].boundingBox;
              faceDetected = true;
              cx = (box.x + box.width / 2) / canvas.width;
              cy = (box.y + box.height / 2) / canvas.height;
            }
          } catch {
            // Gracefully fall back to local YCbCr skin-box CV
            faceDetectorRef.current = null;
            setVisionEngine('local_cv_skin_box');
          }
        }

        if (cancelled) return;

        cameraSamplesRef.current.total += 1;
        if (faceDetected) {
          cameraSamplesRef.current.faceDetected += 1;
        }

        const horizOffset = Math.abs(cx - 0.5);
        const vertDownOffset = Math.max(0, cy - 0.58); // looking noticeably downward (e.g. phone/notes)
        const isOffCenter =
          !faceDetected ||
          horizOffset > 0.14 ||
          vertDownOffset > 0.13 ||
          cvMetrics.yawAsymmetry > 0.24;

        if (isOffCenter) {
          cameraSamplesRef.current.offCenter += 1;
          if (!coachSpeakingRef.current) {
            consecutiveOffCenterRef.current += 1;
            // 4 consecutive samples at 600ms = ~2.4s sustained look-away while candidate is answering
            if (consecutiveOffCenterRef.current >= 4 && !burstLoggedForCurrentAwayRef.current) {
              burstLoggedForCurrentAwayRef.current = true;
              setLookAwayBurstCount((prev) => prev + 1);
              if (consentIntegrityRef.current) {
                eventsRef.current.push({
                  kind: 'sustained_look_away',
                  timestamp: new Date().toISOString(),
                });
              }
            }
          }
        } else {
          consecutiveOffCenterRef.current = 0;
          burstLoggedForCurrentAwayRef.current = false;
        }

        if (cvMetrics.shoulderTilt > 0.085) {
          cameraSamplesRef.current.tiltedPosture += 1;
        }

        if (prevFrameCenterRef.current) {
          const shift = Math.hypot(
            cx - prevFrameCenterRef.current.cx,
            cy - prevFrameCenterRef.current.cy
          );
          if (shift > 0.042) {
            cameraSamplesRef.current.highMotion += 1;
          }
        }
        prevFrameCenterRef.current = { cx, cy };

        const { total, faceDetected: faceCount, offCenter, highMotion, tiltedPosture } =
          cameraSamplesRef.current;

        if (total >= 5) {
          const offRatio = Math.round((offCenter / total) * 100);
          const faceRatio = Math.round((faceCount / total) * 100);
          setGazeOffCenterRatio(offRatio);
          setFaceDetectedRatio(faceRatio);

          const motionRatio = highMotion / total;
          const tiltRatio = tiltedPosture / total;
          if (faceRatio < 55) {
            setPostureStabilityNote(
              'Visage partiellement hors cadre ou éclairage insuffisant sur une partie de la session.'
            );
          } else if (motionRatio > 0.34) {
            setPostureStabilityNote(
              'Mouvements fréquents du buste ou de la tête observés (indice approximatif de posture).'
            );
          } else if (offRatio > 32) {
            setPostureStabilityNote(
              'Orientation du visage régulièrement décalée hors de l’axe caméra (indice non concluant).'
            );
          } else if (tiltRatio > 0.4) {
            setPostureStabilityNote(
              'Inclinaison d’épaules ou posture asymétrique fréquente face à la caméra.'
            );
          } else {
            setPostureStabilityNote(
              'Visage bien centré, contact caméra régulier et posture globalement stable.'
            );
          }
        }
      } catch {
        // Ignore transient frame read errors
      } finally {
        busy = false;
      }
    };

    const interval = window.setInterval(() => {
      void sampleFrame();
    }, 600);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [active, consentBehavioral, consentIntegrity, cameraEnabled, videoElementRef]);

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
      gazeOffCenterRatio:
        (consentBehavioral || consentIntegrity) && cameraEnabled ? gazeOffCenterRatio : null,
      faceDetectedRatio:
        (consentBehavioral || consentIntegrity) && cameraEnabled ? faceDetectedRatio : null,
      lookAwayBurstCount:
        (consentBehavioral || consentIntegrity) && cameraEnabled ? lookAwayBurstCount : 0,
      postureStabilityNote: consentBehavioral && cameraEnabled ? postureStabilityNote : null,
      tabSwitchCount: consentIntegrity ? tabSwitchCount : 0,
      windowBlurCount: consentIntegrity ? windowBlurCount : 0,
      pasteEventCount: consentIntegrity ? pasteEventCount : 0,
      copyEventCount: consentIntegrity ? copyEventCount : 0,
      windowResizeCount: consentIntegrity ? windowResizeCount : 0,
      visionEngine: cameraEnabled ? visionEngine : 'none',
      recentEvents: consentIntegrity ? eventsRef.current.slice(-30) : [],
    };
  }, [
    cameraEnabled,
    candidateTranscriptText,
    consentBehavioral,
    consentIntegrity,
    copyEventCount,
    faceDetectedRatio,
    gazeOffCenterRatio,
    longPauseCount,
    lookAwayBurstCount,
    pasteEventCount,
    postureStabilityNote,
    tabSwitchCount,
    visionEngine,
    windowBlurCount,
    windowResizeCount,
  ]);

  return {
    tabSwitchCount,
    windowBlurCount,
    pasteEventCount,
    copyEventCount,
    windowResizeCount,
    longPauseCount,
    lookAwayBurstCount,
    gazeOffCenterRatio,
    faceDetectedRatio,
    postureStabilityNote,
    visionEngine,
    recordPasteEvent,
    resetMonitor,
    buildSnapshot,
  };
}
