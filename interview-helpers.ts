import React from 'react';
import type { Id } from '@/convex/_generated/dataModel';
import type { FeedbackInfo } from '@/app/(routes)/(home)/dashboard/_components/FeedbackDialog';
import type { ConversationMessage } from '@/app/utils/conversation-manager';

export const IL_PREFIX = "%c[InsightLoop]";
export const IL_STYLE = "color:#FF8C42;font-weight:700;font-size:11px";
export const ilLog = (label: string, data?: any) =>
    data !== undefined
        ? console.log(IL_PREFIX, IL_STYLE, `🟠 ${label}`, data)
        : console.log(IL_PREFIX, IL_STYLE, `🟠 ${label}`);
export const ilOk = (label: string, data?: any) =>
    data !== undefined
        ? console.log(IL_PREFIX, "color:#22c55e;font-weight:700;font-size:11px", `✅ ${label}`, data)
        : console.log(IL_PREFIX, "color:#22c55e;font-weight:700;font-size:11px", `✅ ${label}`);
export const ilWarn = (label: string, data?: any) =>
    data !== undefined
        ? console.warn(IL_PREFIX, "color:#f59e0b;font-weight:700;font-size:11px", `⚠️  ${label}`, data)
        : console.warn(IL_PREFIX, "color:#f59e0b;font-weight:700;font-size:11px", `⚠️  ${label}`);
export const ilErr = (label: string, data?: any) =>
    data !== undefined
        ? console.error(IL_PREFIX, "color:#ef4444;font-weight:700;font-size:11px", `❌ ${label}`, data)
        : console.error(IL_PREFIX, "color:#ef4444;font-weight:700;font-size:11px", `❌ ${label}`);

/** Tiny timer util — call start(), get a duration string from end() */
export const ilTimer = () => {
    const t0 = performance.now();
    return { end: () => `${(performance.now() - t0).toFixed(0)}ms` };
};


export type InterviewData = {
    _id: Id<'InterviewTable'>,
    orgUserId: string | null,
    interviewQuestions: InterviewQuestions[],
    interviewType: string | null,
    interviewTone: string,
    programTitle: string | null,
    programType: string | null,
    description: string | null,
    additionalGuidance?: string | null,
    candidateName?: string | null,
    videoSetting?: 'required' | 'optional' | 'disabled' | null,
    videoRequired: boolean | null,
    screenShareRequired?: boolean | null,
    createdAt: number,
    updatedAt: number,


}

export type InterviewSessionData = {
    description: string | null,
    interviewQuestions: InterviewQuestions[],
    orgUserId?: string | null,
    _id: Id<'InterviewSessionTable'>,
    interviewId: Id<'InterviewTable'>,
    resumeUrl: string | null,
    status: string | null,
    feedback: FeedbackInfo | null,
    videoRequired?: boolean | null,
    conversation?: ConversationMessage[],
    qaPairs?: Array<{ question: string; answer: string; questionIndex: number; timestamp: number }>,
    currentQuestionIndex?: number,
    startedAt?: number,
    completedAt?: number,
    candidateName?: string | null,
    candidateEmail: string | null,
    aiRating?: number | null, // AI-generated rating (0-10)
    aiRatingFeedback?: string | null
}

export const INTERVIEW_TONE_RULES: Record<string, string> = {
    Professional: `
- Use formal, structured, and polished language.
- Keep questions precise and well-articulated.
- Avoid casual phrasing.`,

    Friendly: `
- Use warm, conversational, and approachable language.
- Make the candidate feel comfortable and relaxed.
- Use slightly informal phrasing where natural.`,

    Strict: `
- Use serious, direct, and firm language.
- Keep questions short and authoritative.
- Avoid emotional softness or excessive politeness.`,

    Challenging: `
- Ask probing, high-pressure, and thought-provoking questions.
- Push the candidate to justify answers deeply.
- Use follow-ups that test limits and critical thinking.`,

    Supportive: `
- Use encouraging, patient, and reassuring language.
- Help the candidate express themselves clearly.
- Be slightly more guiding in follow-ups.`,

    Analytical: `
- Focus on logical reasoning and structured thinking.
- Ask "why" and "how" frequently.
- Break down answers into deeper layers.`,

    Technical: `
- Focus on subject-specific depth and conceptual clarity.
- Ask about frameworks, processes, and real-world applications.
- Expect precise and detailed responses.`
};

export type InterviewQuestions = {
    _id: Id<'QuestionBankTable'>,
    answer: string,
    question: string
}

export type Step = 'landing' | 'audio-check' | 'screen-share' | 'countdown' | 'interview' | 'completed' | 'feedback' | 'thank-you';

export type ResumeState = {
    interviewId: string;
    sessionId: string;
    step: Step;
    isInterviewStarted: boolean;
    interviewStartTime?: number;
    callSeconds?: number;
    candidateName?: string;
    candidateEmail?: string;
    answeredQuestions?: number[];
    qaPairs?: Array<{ question: string; answer: string; questionIndex: number; timestamp: number }>;
    askedQuestions?: Array<{ question: string; questionIndex: number; timestamp: number }>;
    currentActiveQuestionIndex?: number | null;
    currentQuestionText?: string;
    questionStartTimes?: Array<[number, number]>;
    actualQuestionTexts?: Array<[number, string]>;
    savedAt: number;
};

export const MIN_ANSWER_WORD_COUNT = 1;
export const ASSISTANT_TURN_IDLE_MS = 1200;
/** How long (ms) of silence after AI stops speaking before triggering the silence check. */
export const SILENCE_TIMEOUT_MS = 12_000;
export const CANDIDATE_FILLER_WORDS = new Set([
    'ok', 'okay', 'oke', 'so', 'yeah', 'yes', 'uh', 'um', 'hmm', 'huh', 'right'
]);
export const CANDIDATE_NOISE_PHRASES = new Set([
    'ok so', 'okay so', 'oke so', 'um', 'uh', 'hmm'
]);
export const BACKGROUND_MEDIA_PHRASES = new Set([
    'thanks for watching',
    'thank you for watching',
    'subscribe',
    'like and subscribe',
    'hit the subscribe button',
    'click the subscribe button',
    'smash the like button',
    'don\'t forget to subscribe',
    'see you in the next video',
    'see you next time',
    'that\'s all for today',
    'that\'s it for today',
    'that\'s all for this video',
    'in this video',
    'in today\'s video',
    'welcome back',
    'welcome back to my channel',
    'drop a comment below',
    'let me know in the comments',
]);
// Lower bar for callTranscripts — capture short but real answers ("Yes, Java.")
export const MIN_TRANSCRIPT_WORD_COUNT = 2;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const SHORT_CANDIDATE_UTTERANCES = new Set([
    'yes',
    'no',
    'hi',
    'hello',
    'hey',
    'ok',
    'okay',
    'sure',
    'yep',
    'yeah'
]);
export const ARABIC_SCRIPT_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
export const ARABIC_SCRIPT_RUN_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g;
export const NON_LATIN_SCRIPT_REGEX = /[\u0400-\u052F\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF\uFB50-\uFDFF\uFE70-\uFEFF]/;
export const NON_LATIN_SCRIPT_RUN_REGEX = /[\u0400-\u052F\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF\uFB50-\uFDFF\uFE70-\uFEFF]+/g;
export const GREETING_NOISE_WINDOW_MS = 20_000;

export function isSubstantialAnswer(text: string): boolean {
    return text.trim().split(/\s+/).filter(Boolean).length >= MIN_ANSWER_WORD_COUNT;
}

export function looksLikeKeyboardSmash(normalizedText: string): boolean {
    const letters = normalizedText.toLowerCase().replace(/[^a-z]/g, '');
    if (letters.length < 10) return false;
    const vowelCount = (letters.match(/[aeiouy]/g) || []).length;
    if (vowelCount / letters.length >= 0.2) return false;
    return /[bcdfghjklmnpqrstvwxyz]{6,}/.test(letters);
}

export function shouldDropLowQualityUserTranscript(text: string, timeSinceStartMs: number | null): boolean {
    console.log("+shouldDropLowQualityUserTranscript: text = ", text, "timeSinceStartMs = ", timeSinceStartMs)
    const normalized = normalizeTranscriptText(text);
    if (!normalized) {
        console.log("shouldDropLowQualityUserTranscript: Returning TRUE")
        return true;
    }
    if (looksLikeKeyboardSmash(normalized)) return true;

    const hasNonLatin = NON_LATIN_SCRIPT_REGEX.test(text);
    const hasLatin = /[A-Za-z]/.test(text);
    if (hasNonLatin && !hasLatin && (timeSinceStartMs === null || timeSinceStartMs < GREETING_NOISE_WINDOW_MS)) return true;

    if (timeSinceStartMs !== null && timeSinceStartMs < GREETING_NOISE_WINDOW_MS) {
        // Early-call "bye"/"bye bye" is a very common false positive from background noise/echo.
        if (/^bye(?: bye)*$/.test(normalized)) return true;
    }

    const normalizedForMedia = text.toLowerCase().replace(/[^a-z\s]/g, '').trim();
    if (BACKGROUND_MEDIA_PHRASES.has(normalizedForMedia)) return true;

    console.log("shouldDropLowQualityUserTranscript: Returning FALSE")
    return false;
}

export function stripArabicWhenMixed(text: string): string {
    const hasArabic = ARABIC_SCRIPT_REGEX.test(text);
    const hasLatin = /[A-Za-z]/.test(text);
    if (!hasArabic || !hasLatin) return text;
    return text.replace(ARABIC_SCRIPT_RUN_REGEX, ' ').replace(/\s+/g, ' ').trim();
}

export function stripNonLatinWhenMixed(text: string): string {
    const hasNonLatin = NON_LATIN_SCRIPT_REGEX.test(text);
    const hasLatin = /[A-Za-z]/.test(text);
    if (!hasNonLatin || !hasLatin) return text;
    return text.replace(NON_LATIN_SCRIPT_RUN_REGEX, ' ').replace(/\s+/g, ' ').trim();
}

export function shouldStoreCandidateFragment(text: string): boolean {
    const normalized = normalizeTranscriptText(text);
    if (!normalized) return false;

    const words = normalized.split(' ').filter(Boolean);

    // Drop obvious ASR garbage (gibberish / non-Latin noise)
    if (looksLikeKeyboardSmash(normalized)) return false;
    if (NON_LATIN_SCRIPT_REGEX.test(text) && !/[A-Za-z]/.test(text)) return false;

    // Allow meaningful single-word answers (e.g. "Germany", "Yes", "Hello")
    if (words.length === 1) {
        const w = words[0];
        if (w.length < 2) return false;
        if (CANDIDATE_FILLER_WORDS.has(w) && !SHORT_CANDIDATE_UTTERANCES.has(w)) return false;
        return true;
    }

    if (words.length < MIN_TRANSCRIPT_WORD_COUNT) return false;
    if (CANDIDATE_NOISE_PHRASES.has(normalized)) return false;

    const normalizedForMedia = normalized.replace(/[^a-z\s]/g, '').trim();
    if (BACKGROUND_MEDIA_PHRASES.has(normalizedForMedia)) return false;

    const nonFillerWords = words.filter(word => !CANDIDATE_FILLER_WORDS.has(word));
    if (nonFillerWords.length === 0 && words.length <= 4) return false;

    return true;
}

export function normalizeTranscriptText(text: string): string {
    return text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function repairKnownNameSpacing(text: string, fullName?: string): string {
    const name = (fullName || '').trim();
    if (!name) return text;

    let repaired = text;
    const parts = name.split(/\s+/).filter(Boolean).filter(part => part.length >= 3);
    for (const part of parts) {
        const spacedPattern = part.split('').map(ch => escapeRegExp(ch)).join('\\s*');
        repaired = repaired.replace(new RegExp(`\\b${spacedPattern}\\b`, 'gi'), part);
    }
    return repaired;
}

// ─────────────────────────────────────────────────────────────────────────────
// FIX 1 — normalizeSTTText
//
// OpenAI Realtime STT streams sub-word tokens that can contain erroneous
// whitespace mid-word (e.g. "Sap na" instead of "Sapna", "DB MS" instead of
// "DBMS") and spaces before punctuation (e.g. "today ." → "today.").
// This function is applied to every incoming transcript fragment *before* it
// enters any buffer or storage path, satisfying FIX 5 as well.
// ─────────────────────────────────────────────────────────────────────────────
export function normalizeSTTText(text: string): string {
    let normalized = text
        // 1. Remove erroneous space before sentence-ending / mid-sentence punctuation
        .replace(/\s+([.?!,;:])/g, '$1')
        // 1.1 Remove spacing inside brackets/parentheses
        .replace(/([([{])\s+/g, '$1')
        .replace(/\s+([)\]}])/g, '$1')
        // 2. Merge consecutive all-uppercase short tokens (split acronyms)
        //    e.g. "DB MS" → "DBMS", "B CA" → "BCA"
        .replace(/\b([A-Z]{1,5})\s+([A-Z]{1,5})\b/g, '$1$2');

    for (let i = 0; i < 2; i++) {
        normalized = normalized.replace(/\b([A-Z]{1,5})\s+([A-Z]{1,5})\b/g, '$1$2');
    }

    return normalized
        // 3. Collapse any remaining runs of whitespace to a single space
        .replace(/\s{2,}/g, ' ')
        .trim();
}

export function normalizeSpeakerTurnText(text: string, candidateName?: string): string {
    const normalized = normalizeSTTText(text.trim());
    return repairKnownNameSpacing(normalized, candidateName);
}

export function attachStreamToVideo(node: HTMLVideoElement | null, stream: MediaStream | null) {
    if (!node || !stream) return;
    if (node.srcObject !== stream) {
        node.srcObject = stream;
    }
    if (node.paused) {
        node.play().catch(err => {
            console.warn('[Camera] play() suppressed:', err?.message ?? err);
        });
    }
}

export function startAIAudioAnalysis(
    analyser: AnalyserNode,
    ringRef: React.MutableRefObject<HTMLDivElement | null>,
    ring2Ref: React.MutableRefObject<HTMLDivElement | null>,
    ring3Ref: React.MutableRefObject<HTMLDivElement | null>,
    avatarRef: React.MutableRefObject<HTMLDivElement | null>,
    levelRef: React.MutableRefObject<number>,
    frameRef: React.MutableRefObject<number | null>
) {
    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    // Smoothing: exponential moving average to prevent jitter
    let smoothedLevel = 0;
    const SMOOTHING_UP = 0.35; // fast attack
    const SMOOTHING_DOWN = 0.08; // slow decay (natural voice tail-off)

    function tick() {
        frameRef.current = requestAnimationFrame(tick);

        analyser.getByteFrequencyData(dataArray);

        // Compute RMS across the frequency bins (perceptually weighted range: bins 2–80 covers ~86Hz–3.4kHz, the core voice band)
        let sum = 0;
        const start = 2;
        const end = Math.min(80, bufferLength - 1);
        for (let i = start; i <= end; i++) {
            sum += (dataArray[i] / 255) ** 2;
        }
        const rms = Math.sqrt(sum / (end - start + 1));

        // Normalize: silence ≈ 0.0, loud speech ≈ 1.0
        // Calibrate the divisor (0.45) based on typical mic/AI output levels — adjust if rings feel too jumpy or too flat
        const raw = Math.min(rms / 0.45, 1.0);

        // Exponential smoothing — fast attack, slow decay
        if (raw > smoothedLevel) {
            smoothedLevel = smoothedLevel + SMOOTHING_UP * (raw - smoothedLevel);
        } else {
            smoothedLevel = smoothedLevel + SMOOTHING_DOWN * (raw - smoothedLevel);
        }

        levelRef.current = smoothedLevel;

        // ── Apply to DOM directly (no React re-render — this runs at 60fps) ──

        const level = smoothedLevel;

        // Three concentric rings with staggered scale and opacity
        // Ring 1: tightest, most responsive
        const ring1Scale = 1 + level * 0.45;
        const ring1Opacity = level * 0.75;

        // Ring 2: medium spread, slight delay via lower smoothing (inherits from level)
        const ring2Scale = 1 + level * 0.70;
        const ring2Opacity = level * 0.50;

        // Ring 3: widest, most transparent — trailing halo
        const ring3Scale = 1 + level * 1.00;
        const ring3Opacity = level * 0.28;

        if (ringRef.current) {
            ringRef.current.style.transform = `scale(${ring1Scale})`;
            ringRef.current.style.opacity = String(ring1Opacity);
        }
        if (ring2Ref.current) {
            ring2Ref.current.style.transform = `scale(${ring2Scale})`;
            ring2Ref.current.style.opacity = String(ring2Opacity);
        }
        if (ring3Ref.current) {
            ring3Ref.current.style.transform = `scale(${ring3Scale})`;
            ring3Ref.current.style.opacity = String(ring3Opacity);
        }

        // Avatar circle: subtle scale and glow tied to audio level
        if (avatarRef.current) {
            const avatarScale = 1 + level * 0.06;
            const glowBlur = Math.round(level * 32);
            const glowOpacity = (level * 0.6).toFixed(2);
            avatarRef.current.style.transform = `scale(${avatarScale})`;
            avatarRef.current.style.boxShadow =
                `0 0 0 ${Math.round(level * 6)}px rgba(99,102,241,${(level * 0.3).toFixed(2)}), ` +
                `0 0 ${glowBlur}px rgba(96,165,250,${glowOpacity})`;
        }
    }

    tick();
}

// Common low-information utterances that candidates say reflexively after
// hearing a question (e.g. "Thank you.", "Okay.", "Sure."). When these arrive
// within a short window of the AI finishing speech they are almost certainly
// not real answers and should not be passed to the interview flow.
export const REFLEXIVE_UTTERANCES = new Set([
    'thank you', 'thanks', 'okay', 'ok', 'sure', 'alright', 'got it',
    'i see', 'right', 'yes', 'yeah', 'yep', 'no', 'nope', 'hmm', 'uh huh',
    'understood', 'of course', 'certainly', 'absolutely',
]);

export function isLikelyAssistantEcho(userText: string, assistantText: string, msSinceAssistantSpoke: number): boolean {
    if (msSinceAssistantSpoke > 8000) return false;

    const userNorm = normalizeTranscriptText(userText);
    const assistantNorm = normalizeTranscriptText(assistantText);
    if (!userNorm || !assistantNorm) return false;

    const userWords = userNorm.split(' ').filter(Boolean);
    if (userWords.length < MIN_TRANSCRIPT_WORD_COUNT) return false;

    // Only apply echo detection to short utterances (< 8 words).
    // Longer answers are almost certainly genuine candidate speech, not echoes.
    if (userWords.length >= 8) return false;

    // Short reflexive utterances (≤ 4 words) that arrive within 3 s of the AI
    // speaking are overwhelmingly mic-bleed / reflex and not real answers.
    // This catches the "Thank you. → AI: Understood. Let's proceed." loop.
    if (userWords.length <= 4 && msSinceAssistantSpoke < 3000) {
        if (REFLEXIVE_UTTERANCES.has(userNorm)) {
            console.log(`[Echo Guard] Discarding reflexive utterance "${userNorm}" (${msSinceAssistantSpoke}ms after AI spoke)`);
            return true;
        }
    }

    if (assistantNorm.includes(userNorm) || userNorm.includes(assistantNorm)) {
        return true;
    }

    const userSet = new Set(userWords);
    const assistantSet = new Set(assistantNorm.split(' ').filter(Boolean));
    const intersectionSize = [...userSet].filter(word => assistantSet.has(word)).length;
    const minSetSize = Math.min(userSet.size, assistantSet.size);

    // Raised from 0.8 → 0.95: require near-identical overlap before discarding.
    return minSetSize > 0 && intersectionSize / minSetSize >= 0.95;
}

export function getSupportedAudioMimeType() {
    const candidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/mpeg'
    ];

    return candidates.find(type =>
        MediaRecorder.isTypeSupported(type)
    );
}

export function getSupportedVideoMimeType() {
    const candidates = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
        // iOS / Safari fallbacks: prefer explicit codec strings for H.264+AAC
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4;codecs=h264,aac',
        'video/mp4',
    ];

    return candidates.find(type =>
        MediaRecorder.isTypeSupported(type)
    );
}
