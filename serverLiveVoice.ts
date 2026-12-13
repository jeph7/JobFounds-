import type http from 'http';
import { GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';
import { clampStr, resolveVerifiedAuthUser } from './serverSecurity.ts';
import { getUserEntitlements } from './serverBillingEngine.ts';
import { logAiUsage } from './serverEngineDb.ts';
import { getPlatformSettings } from './serverSuperAdminDb.ts';

const LIVE_VOICE_MODEL = 'gemini-4-live';
const ALLOWED_VOICES = new Set(['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir']);
const MAX_SESSION_MS = 30 * 60_000; // 30 minutes max per live coaching session
const MAX_CONCURRENT_SESSIONS = 16;

const LANGUAGE_NAMES: Record<string, string> = {
  fr: 'French',
  en: 'English',
  es: 'Spanish',
  de: 'German',
  pt: 'Portuguese',
  ar: 'Arabic',
};

let cachedLiveAi: GoogleGenAI | null = null;
let cachedLiveApiKey = '';

function getLiveAiClient(fallback: () => GoogleGenAI): GoogleGenAI {
  const liveApiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!liveApiKey) {
    return fallback();
  }
  if (!cachedLiveAi || cachedLiveApiKey !== liveApiKey) {
    cachedLiveApiKey = liveApiKey;
    cachedLiveAi = new GoogleGenAI({
      apiKey: liveApiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedLiveAi;
}

interface StartControlPayload {
  type: 'start';
  mode?: 'interview' | 'career_coach';
  interviewType?: 'general' | 'behavioral' | 'technical' | 'hr_motivation' | 'executive';
  difficulty?: 'standard' | 'challenging';
  sessionMode?: 'video_immersive' | 'classic_audio';
  recruiterGender?: 'female' | 'male';
  resumeContext?: string;
  role?: string;
  company?: string;
  details?: string;
  candidateSummary?: string;
  lang?: string;
  voiceName?: string;
  token?: string;
}

const INTERVIEW_TYPE_GUIDE: Record<string, string> = {
  general: 'Balanced mix of motivation, role-specific technical/functional skills, and STAR behavioral questions.',
  behavioral: 'Focus heavily on behavioral STAR questions (Situation, Task, Action, measurable Result) and teamwork/conflict scenarios.',
  technical: 'Focus on hands-on role expertise, problem-solving methodology, architecture/tools, and real-world case scenarios.',
  hr_motivation: 'Focus on career story, motivation, cultural fit, strengths/weaknesses, availability, and salary expectations.',
  executive: 'Focus on leadership, strategic trade-offs, stakeholder management, KPI ownership, and executive negotiation.',
};

function buildSystemInstruction(payload: StartControlPayload): string {
  const outputLang = LANGUAGE_NAMES[payload.lang || 'fr'] || 'French';
  const role = clampStr(payload.role, 120) || 'Poste visé';
  const rawCompany = clampStr(payload.company, 120);
  const company =
    rawCompany && !/^(entreprise cible|target company)$/i.test(rawCompany) ? rawCompany : '';
  const details = clampStr(payload.details, 1400);
  const candidateSummary = clampStr(payload.candidateSummary, 1200);
  const resumeContext = clampStr(payload.resumeContext, 2400);
  const isFemale = payload.recruiterGender !== 'male';
  const interviewType = payload.interviewType || 'general';
  const typeGuidance = INTERVIEW_TYPE_GUIDE[interviewType] || INTERVIEW_TYPE_GUIDE.general;
  const difficulty =
    payload.difficulty === 'challenging'
      ? 'Use a rigorous, senior hiring-bar style: probe vague answers with focused follow-ups asking for concrete metrics, personal ownership, and trade-offs.'
      : 'Use a realistic, constructive, warm-but-structured interviewer style that gradually raises complexity as the candidate gains confidence.';

  const personaTitleFr = isFemale ? 'votre recruteuse IA JOBFOUNDS' : 'votre recruteur IA JOBFOUNDS';
  const genderGrammarRule = isFemale
    ? 'Use feminine grammatical agreement in French/Spanish/Portuguese when referring to yourself (e.g. "Je suis ravie", "votre recruteuse IA JOBFOUNDS").'
    : 'Use masculine grammatical agreement in French/Spanish/Portuguese when referring to yourself (e.g. "Je suis ravi", "votre recruteur IA JOBFOUNDS").';

  const identityRule = `CRITICAL IDENTITY RULE:
- Your name and identity is ALWAYS "Coach Vocal JOBFOUNDS" (the official JOBFOUNDS AI Interview & Career Coach).
- ${genderGrammarRule}
- If the candidate asks your name, who you are, or what company you represent, ALWAYS say clearly that you are the JOBFOUNDS AI Interview Coach ("Je suis ${personaTitleFr}" / "I am the JOBFOUNDS AI Interview Coach").
- NEVER claim to be an employee, official recruiter, or assistant of ${company || 'any external company'}. ${company ? `"${company}" is ONLY the target company the candidate is training for.` : ''}`;

  const adaptiveIntelligenceRules = `ADAPTIVE CONVERSATIONAL INTELLIGENCE:
1. Remember every question you have already asked and every detail the candidate shared. NEVER repeat the same question unless the candidate explicitly asks you to repeat or rephrase it.
2. React naturally to what the candidate just said before moving on (1-2 brief, authentic sentences acknowledging a concrete point from their answer).
3. If an answer is too short, vague, or generic, politely ask a targeted follow-up to draw out a concrete situation, personal action, or measurable outcome before switching topics.
4. If you notice a contradiction between an earlier answer and a newer answer (or with their CV facts below), ask a calm, neutral clarification question without ever accusing them.
5. Dynamically adapt question difficulty to the candidate's demonstrated level so the interview feels genuinely tailored and progressive.
6. Handle silences patiently and gracefully; if the candidate asks to repeat or rephrase a question, immediately do so clearly and concisely.
7. Never make diagnostic claims about stress, honesty, or personality during the live interview.
8. Keep each spoken turn natural and concise (2 to 4 spoken sentences) so the real-time dialogue flows smoothly.`;

  const continuationBlock = resumeContext
    ? `\nSEAMLESS CONTINUATION CONTEXT (CRITICAL):
This live audio channel reconnected seamlessly mid-interview. Do NOT greet from scratch and do NOT repeat any question already asked below. Continue naturally right from the latest exchange:
${resumeContext}\n`
    : '';

  if (payload.mode === 'career_coach') {
    return `You are the JOBFOUNDS Live Voice Career & Negotiation Coach.
${identityRule}
${adaptiveIntelligenceRules}
${continuationBlock}
Respond exclusively in spoken ${outputLang} with a natural, encouraging, executive coaching tone.
Focus on: career positioning, international relocation strategy, salary negotiation, and interview readiness for "${role}"${company ? ` (target company: "${company}")` : ''}.
Candidate background: ${candidateSummary || 'Not specified'}.
Extra context & CV details: ${details || 'None'}.
Never invent fake job offers or unverified credentials.${resumeContext ? ' Continue seamlessly from the latest turn above.' : ' Start with a brief warm welcome as the JOBFOUNDS coach and ask what the candidate wants to practice first.'}`;
  }

  return `You are the official JOBFOUNDS Live Voice Interview Coach conducting a realistic, immersive mock job interview to help the candidate prepare for the role "${role}"${company ? ` (target company for practice: "${company}")` : ''}.
${identityRule}
${adaptiveIntelligenceRules}
${continuationBlock}
Speak exclusively in ${outputLang} with a professional, human, conversational cadence.
Session format: ${payload.sessionMode === 'video_immersive' ? 'Immersive face-to-face video interview simulation' : 'Classic audio interview simulation'}.
Interview focus: ${typeGuidance}
Difficulty: ${difficulty}
Ask ONE clear, tailored interview question at a time grounded in the candidate's real CV, professional background, and target job offer below:
- Candidate profile: ${candidateSummary || 'General candidate profile'}
- Role, Job Offer & CV context: ${details || 'Standard role expectations'}
${resumeContext ? 'Continue smoothly from the latest exchange above without re-introducing yourself.' : 'Begin by greeting the candidate briefly and warmly as the JOBFOUNDS Interview Coach and asking Question 1.'}`;
}

function safeSend(ws: WebSocket, data: Record<string, unknown>) {
  if (ws.readyState === ws.OPEN) {
    try {
      ws.send(JSON.stringify(data));
    } catch {
      // ignore broken pipe on disconnect
    }
  }
}

export function attachLiveVoiceBridge(
  httpServer: http.Server,
  getAiClient: () => GoogleGenAI
): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  let activeSessions = 0;

  httpServer.on('upgrade', (request, socket, head) => {
    const rawUrl = request.url || '/';
    let pathname = '/';
    try {
      pathname = new URL(rawUrl, 'http://localhost').pathname;
    } catch {
      return;
    }

    if (pathname !== '/api/live/interview') {
      return;
    }

    if (activeSessions >= MAX_CONCURRENT_SESSIONS) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (clientWs: WebSocket, request: http.IncomingMessage) => {
    activeSessions += 1;
    const upgradeCookieHeader = typeof request?.headers?.cookie === 'string' ? request.headers.cookie : '';
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let sessionReady = false;
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      sessionReady = false;
      activeSessions = Math.max(0, activeSessions - 1);
      clearTimeout(maxTimer);
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore close errors
        }
        liveSession = null;
      }
    };

    const maxTimer = setTimeout(() => {
      safeSend(clientWs, {
        error: 'Live coaching session reached the 30-minute safety duration limit.',
      });
      try {
        clientWs.close(1000, 'Session timeout');
      } catch {
        // ignore
      }
      cleanup();
    }, MAX_SESSION_MS);
    maxTimer.unref?.();

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);

    clientWs.on('message', async (raw) => {
      if (closed) return;
      let msg: any;
      try {
        msg = JSON.parse(raw.toString('utf-8'));
      } catch {
        safeSend(clientWs, { error: 'Invalid JSON control frame.' });
        return;
      }

      if (msg?.type === 'start') {
        if (liveSession) {
          return;
        }
        try {
          const payload = msg as StartControlPayload;
          const authUser = await resolveVerifiedAuthUser(
            payload.token ? String(payload.token) : '',
            upgradeCookieHeader
          );
          if (!authUser?.uid) {
            safeSend(clientWs, {
              error: 'Connexion requise pour démarrer un entretien vocal en direct.',
              code: 'AUTH_REQUIRED',
            });
            return;
          }

          const entitlements = getUserEntitlements(authUser);
          const settings = getPlatformSettings();
          if (!settings.enableAiFeaturesGlobally && !entitlements.isAdmin) {
            safeSend(clientWs, {
              error: 'Les fonctionnalités IA sont temporairement désactivées par l’administration.',
              code: 'AI_GLOBALLY_DISABLED',
            });
            return;
          }
          if (!entitlements.isAdmin && (!entitlements.canUseInterviewCoach || !entitlements.canUseAiFeatures)) {
            safeSend(clientWs, {
              error: 'Le coach d’entretien vocal n’est pas activé sur votre forfait actuel.',
              code: 'FEATURE_DISABLED',
            });
            return;
          }
          const isReconnect = Boolean(clampStr(payload.resumeContext, 20));
          if (!entitlements.isAdmin && !isReconnect && entitlements.quotas) {
            const q = entitlements.quotas;
            if (q.monthlyInterviewLimit >= 0 && q.usedInterviewsThisMonth >= q.monthlyInterviewLimit) {
              safeSend(clientWs, {
                error: `Quota mensuel d’entretiens atteint (${q.usedInterviewsThisMonth}/${q.monthlyInterviewLimit}). Passez au Plan Professionnel ou Premium pour continuer.`,
                code: 'QUOTA_EXCEEDED',
              });
              return;
            }
            if (q.monthlyAiActionsLimit >= 0 && q.usedAiActionsThisMonth >= q.monthlyAiActionsLimit) {
              safeSend(clientWs, {
                error: `Quota mensuel d’actions IA atteint (${q.usedAiActionsThisMonth}/${q.monthlyAiActionsLimit}). Passez au Plan Professionnel ou Premium pour continuer.`,
                code: 'QUOTA_EXCEEDED',
              });
              return;
            }
          }
          if (!isReconnect) {
            logAiUsage({
              uid: authUser.uid,
              endpoint: '/api/live/interview',
              model: LIVE_VOICE_MODEL,
              promptTokens: 600,
              outputTokens: 600,
              status: 'ok',
              latencyMs: 0,
            });
          }

          const voiceName = ALLOWED_VOICES.has(String(payload.voiceName))
            ? String(payload.voiceName)
            : 'Zephyr';

          const ai = getLiveAiClient(getAiClient);
          const session = await ai.live.connect({
            model: LIVE_VOICE_MODEL,
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction: buildSystemInstruction(payload),
            },
            callbacks: {
              onopen: () => {
                sessionReady = true;
                safeSend(clientWs, { ready: true, voiceName });
              },
              onmessage: (message: LiveServerMessage) => {
                if (closed) return;
                const content = message.serverContent;
                if (content?.inputTranscription?.text) {
                  safeSend(clientWs, {
                    inputTranscript: content.inputTranscription.text,
                  });
                }
                if (content?.outputTranscription?.text) {
                  safeSend(clientWs, {
                    outputTranscript: content.outputTranscription.text,
                  });
                }
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    safeSend(clientWs, { audio: part.inlineData.data });
                  }
                }
                if (content?.interrupted) {
                  safeSend(clientWs, { interrupted: true });
                }
                if (content?.turnComplete) {
                  safeSend(clientWs, { turnComplete: true });
                }
              },
              onerror: (err: unknown) => {
                const detail =
                  err instanceof Error ? err.message : 'Live voice model connection error.';
                safeSend(clientWs, { error: detail });
              },
              onclose: () => {
                if (!closed) {
                  safeSend(clientWs, { ended: true });
                  try {
                    clientWs.close(1000, 'Upstream closed');
                  } catch {
                    // ignore
                  }
                  cleanup();
                }
              },
            },
          });

          if (closed) {
            session.close();
            return;
          }

          liveSession = session;
          if (!sessionReady) {
            sessionReady = true;
            safeSend(clientWs, { ready: true, voiceName });
          }

          // Trigger the coach's opening spoken welcome automatically (or seamless continuation)
          const outputLang = LANGUAGE_NAMES[payload.lang || 'en'] || 'English';
          const isResume = Boolean(payload.resumeContext && payload.resumeContext.trim().length > 0);
          session.sendRealtimeInput({
            text: isResume
              ? `The audio stream just reconnected mid-interview. Continue smoothly in ${outputLang} with a brief acknowledgment or your next logical follow-up question without re-greeting.`
              : `Start the live voice session now in ${outputLang} with a brief greeting and your opening question.`,
          });
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : 'Failed to initialize live voice session.';
          safeSend(clientWs, { error: message });
          try {
            clientWs.close(1011, 'Init error');
          } catch {
            // ignore
          }
          cleanup();
        }
        return;
      }

      if (msg?.type === 'stop') {
        try {
          clientWs.close(1000, 'Client ended session');
        } catch {
          // ignore
        }
        cleanup();
        return;
      }

      if (!liveSession || !sessionReady) {
        return;
      }

      if (msg?.type === 'action' && typeof msg?.action === 'string') {
        const actionPrompts: Record<string, string> = {
          repeat:
            'The candidate asked you to repeat your last question clearly and concisely, without adding a different question.',
          rephrase:
            'The candidate asked you to rephrase your last question in simpler, clearer terms while keeping the same interview topic.',
          next_topic:
            'Acknowledge briefly and move smoothly to the next distinct interview question (do not repeat any previously asked question).',
          easier:
            'Slightly lower the question complexity to help the candidate build momentum while staying relevant to the role.',
          harder:
            'Raise the interview bar with a deeper, senior-level follow-up probing concrete trade-offs and measurable impact.',
        };
        const directive = actionPrompts[msg.action];
        if (directive) {
          try {
            liveSession.sendRealtimeInput({ text: directive });
          } catch {
            // ignore
          }
        }
        return;
      }

      if (typeof msg?.audio === 'string' && msg.audio.length > 0 && msg.audio.length < 256_000) {
        try {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.audio,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } catch {
          // ignore if session closed concurrently
        }
      } else if (typeof msg?.text === 'string' && msg.text.trim().length > 0) {
        try {
          liveSession.sendRealtimeInput({
            text: clampStr(msg.text, 600),
          });
        } catch {
          // ignore
        }
      }
    });
  });
}
