"use client"
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import axios from 'axios';
import { useConvex, useMutation } from 'convex/react';
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { Mic, Video, LogOut, Check, ChevronRight, Loader2, Sparkles, MicOff, VideoOff, Monitor } from 'lucide-react';
import { toast } from 'sonner';
import { FeedbackInfo } from '@/app/(routes)/(home)/dashboard/_components/FeedbackDialog';
import { ConversationManager, ConversationMessage } from '@/app/utils/conversation-manager';
import { AudioRecorder } from '@/app/utils/audio-recorder';
import { RealtimeVoice } from '@/app/components/RealtimeVoice';
import { useUser } from '@clerk/nextjs';
import Link from 'next/link';
import { saveInterviewQuestion, saveAnswerWithTiming, completeInterview as completeInterviewSupabase } from '@/lib/db';
import { useIsClient } from '@/lib/useIsClient';
import { useNetworkQueue } from '@/app/utils/network-queue';
import ysFixWebmDuration from "fix-webm-duration";
import { uploadToBackblaze } from '@/lib/uploadToBackblaze';
import { sessionLogger } from '@/app/utils/session-logger';
import { InterviewSetupWizard } from './_components/InterviewSetupWizard';
import { InterviewPostFlow } from './_components/InterviewPostFlow';
import { InterviewSession } from './_components/InterviewSession';
import { ExitConfirmationModal } from './_components/ExitConfirmationModal';
import {
    ilLog, ilOk, ilWarn,
    INTERVIEW_TONE_RULES,
    MIN_ANSWER_WORD_COUNT, ASSISTANT_TURN_IDLE_MS, SILENCE_TIMEOUT_MS,
    EMAIL_REGEX,
    isSubstantialAnswer, shouldDropLowQualityUserTranscript,
    stripArabicWhenMixed, stripNonLatinWhenMixed, shouldStoreCandidateFragment,
    normalizeTranscriptText, normalizeSTTText,
    normalizeSpeakerTurnText, attachStreamToVideo, startAIAudioAnalysis,
    isLikelyAssistantEcho, getSupportedAudioMimeType, getSupportedVideoMimeType,
} from './_utils/interview-helpers';
import type { InterviewData, InterviewSessionData, Step, ResumeState } from './_utils/interview-helpers';
export type { InterviewData, InterviewSessionData } from './_utils/interview-helpers';

function StartInterview() {
    const { interviewId } = useParams();
    const { user } = useUser();
    const convex = useConvex();
    const router = useRouter();
    const searchParams = useSearchParams();
    const resumeKey = `prospective.interview.resume.${String(interviewId ?? '')}`;
    const resumeStateRef = useRef<ResumeState | null>(null);

    const { isOnline, queuedCount, runOrQueue } = useNetworkQueue();
    const offlineToastShownRef = useRef(false);
    const isClient = useIsClient();

    // State
    const [step, setStep] = useState<Step>('landing');
    const [interviewData, setInterviewData] = useState<InterviewData | null>(null);
    const [templateInterview, setTemplateInterview] = useState<InterviewData | null>(null);
    const [loading, setLoading] = useState(true);
    const [candidateName, setCandidateName] = useState('');
    const [candidateEmail, setCandidateEmail] = useState('');
    const [candidateNameError, setCandidateNameError] = useState('');
    const [candidateEmailError, setCandidateEmailError] = useState('');
    const [selectedMic, setSelectedMic] = useState<string>('');
    const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
    const [countdown, setCountdown] = useState(3);
    const [isInterviewStarted, setIsInterviewStarted] = useState(false);

    const [autoStartError, setAutoStartError] = useState<string | null>(null);
    const [autoStarting, setAutoStarting] = useState(false);
    const [autoStartValidated, setAutoStartValidated] = useState(false);
    const [failureLogs, setFailureLogs] = useState<Array<{ id: string; ts: number; msg: string }>>([]);

    // Media Controls State
    const [isMicOn, setIsMicOn] = useState(true);
    const [isVideoOn, setIsVideoOn] = useState(true);
    const [callSeconds, setCallSeconds] = useState(0);
    const [answeredQuestions, setAnsweredQuestions] = useState<number[]>([]);
    const [feedbackLoading, setFeedbackLoading] = useState(false);
    const [userFeedbackRating, setUserFeedbackRating] = useState<number>(0);
    const [userFeedbackText, setUserFeedbackText] = useState<string>('');
    const [toneRules, setToneRules] = useState<string>('');
    const [showExitConfirm, setShowExitConfirm] = useState(false);
    const [isAISpeaking, setIsAISpeaking] = useState(false);
    const [isAIThinking, setIsAIThinking] = useState(false);
    const [isUserSpeaking, setIsUserSpeaking] = useState(false);
    const [screenShareGranted, setScreenShareGranted] = useState(false);
    const [screenShareNeedsResume, setScreenShareNeedsResume] = useState(false);
    const [isBlurEnabled, setIsBlurEnabled] = useState(false);
    const screenShareRequired = interviewData?.screenShareRequired ?? false;
    const videoSetting = interviewData?.videoSetting ?? (interviewData?.videoRequired === false ? 'optional' : 'required');
    const isVideoRequired = videoSetting === 'required';
    const isVideoDisabled = videoSetting === 'disabled';
    const universityInterviewContext = [
        interviewData?.description?.trim(),
        interviewData?.additionalGuidance?.trim(),
    ].filter(Boolean).join('\n\n');


    // Video refs
    const videoRef = useRef<HTMLVideoElement>(null);

    const [videoStream, setVideoStream] = useState<MediaStream | null>(null);
    const [audioLevel, setAudioLevel] = useState(0);
    const [showTranscript, setShowTranscript] = useState(false);

    // Existing Logic State
    const [conversationManager, setConversationManager] = useState<ConversationManager | null>(null);
    const [currentQuestion, setCurrentQuestion] = useState<string>('');
    const [audioRecorder] = useState(() => new AudioRecorder());

    // Mutations
    const SaveInterview = useMutation(api.Interview.SaveInterview);
    const SaveInterviewSession = useMutation(api.Interview.SaveInterviewSession);
    const updateFeedback = useMutation(api.Interview.UpdateFeedback);
    const startInterview = useMutation(api.Interview.StartInterview);
    const updateConversation = useMutation(api.Interview.UpdateConversation);
    const completeInterview = useMutation(api.Interview.CompleteInterview);
    const saveQAPair = useMutation(api.Interview.SaveQAPair);
    const saveAIRating = useMutation(api.Interview.SaveAIRating);
    const appendTranscript = useMutation(api.Interview.AppendTranscript);
    const appendDebugLogs = useMutation(api.Interview.AppendDebugLogs);
    const isEndingInterviewRef = useRef(false);
    const [sessionId, setSessionId] = useState<Id<"InterviewSessionTable"> | null>(null);

    const logInterviewState = (event: string) => {
      console.log("[InterviewFSM]", {
        event,
        // interviewState: interviewStateRef.current,
        silenceState: silenceStateRef.current,
        activeQuestionIndex: currentActiveQuestionIndexRef.current,
        isAISpeaking,
        isUserSpeaking,
      });
    };

    /** Drain buffered console logs and persist them to the session record. */
    const flushLogs = useCallback(async () => {
        if (!sessionId || !sessionLogger.isActive()) return;
        const logs = sessionLogger.drain();
        if (logs.length === 0) return;
        try {
            await appendDebugLogs({ sessionId, logs });
        } catch {
            // Non-critical — do not re-add drained logs to avoid infinite growth
        }
    }, [sessionId, appendDebugLogs]);
    const localTranscriptRef = useRef<{
        role: "candidate" | "interviewer";
        text: string;
        timestamp: number;
    }[]>([]);

    useEffect(() => {
        if (step === 'interview') {
            setIsAIThinking(true);
            setIsAISpeaking(false);
            setIsUserSpeaking(false);
        }
    }, [step]);


    const [sessionData, setSessionData] = useState<InterviewSessionData | null>(null);

    // Stop the logger on component unmount (handles tab close / navigation away)
    useEffect(() => {
        return () => { sessionLogger.stop(); };
    }, []);



    // Q&A Pairs State
    const [qaPairs, setQAPairs] = useState<Array<{ question: string; answer: string; questionIndex: number; timestamp: number }>>([]);
    // Track actual AI-generated question text for each question index
    const [actualQuestionTexts, setActualQuestionTexts] = useState<Map<number, string>>(new Map());
    const [currentQuestionText, setCurrentQuestionText] = useState<string>('');
    const [resumeContext, setResumeContext] = useState<string>('');

    // Track all asked questions (even without answers yet)
    const [askedQuestions, setAskedQuestions] = useState<Array<{ question: string; questionIndex: number; timestamp: number }>>([]);


    // Track the currently active question index (the one the user should be answering)
    const [currentActiveQuestionIndex, setCurrentActiveQuestionIndex] = useState<number | null>(null);

    useEffect(() => {
      logInterviewFSM("CURRENT_ACTIVE_QUESTION_INDEX_CHANGED", {
        currentActiveQuestionIndex,
      });
    }, [currentActiveQuestionIndex]);

    // Track interview start time for greeting phase (first 20 seconds)
    const [interviewStartTime, setInterviewStartTime] = useState<number | null>(null);
    const [greetingPhaseEnded, setGreetingPhaseEnded] = useState<boolean>(false);

    const [questionStartTimes, setQuestionStartTimes] = useState<Map<number, number>>(new Map());
    const [currentQuestionStartTime, setCurrentQuestionStartTime] = useState<number | null>(null);
    const [savedQuestionIds, setSavedQuestionIds] = useState<Map<number, boolean>>(new Map());
    const endingInterviewRef = useRef(false);

    const getInterviewDurationSeconds = useCallback(() => {
        const elapsed = interviewStartTime ? Math.floor((Date.now() - interviewStartTime) / 1000) : callSeconds;
        return Math.max(callSeconds, elapsed);
    }, [callSeconds, interviewStartTime]);


    const tokenParam = searchParams.get('token');
    const shouldAutoStart = searchParams.get('autostart') === '1';

    const runOrQueueMutation = useCallback(

        async (label: string, fn: (args: any) => Promise<any>, args: any) => {
            ilLog(`runOrQueueMutation: queuing "${label}"`, { isOnline, queuedCount });

            return await runOrQueue(label, () => fn(args));
        },
        [runOrQueue]
    );

    const runOrQueueTask = useCallback(
        async (label: string, task: () => Promise<void>) => {
            ilLog(`runOrQueueTask: queuing "${label}"`, { isOnline, queuedCount });

            return await runOrQueue(label, task);
        },
        [runOrQueue]
    );

    // Refs
    const realtimeClientRef = useRef<any>(null);
    const userTranscriptBuffer = useRef<string>('');
    const assistantTranscriptBuffer = useRef<string>('');
    const candidateTranscriptBuffer = useRef<string>('');
    const lastCandidateFragmentNormRef = useRef<string>('');
    const lastStoredCandidateNormRef = useRef<string>('');
    const interviewerFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastConversationLengthRef = useRef<number>(0);
    const activeQuestionIndexRef = useRef<number | null>(null); // Use ref to track active question reliably
    const answeredQuestionsCountRef = useRef<number>(0); // Track how many questions have been answered


    // Add near your other refs
    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const recordingStartTimeRef = useRef<number | null>(null);
    const audioMimeTypeRef = useRef<string>('');
    const audioChunksRef = useRef<Blob[]>([]);

    const cameraRecorderRef = useRef<MediaRecorder | null>(null);
    const cameraChunksRef = useRef<Blob[]>([]);
    const cameraVideoUploadedRef = useRef(false);
    const traceIdRef = useRef<string>('');
    const traceHealthTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    /** Guard against double-invocation of beginInterview() (e.g. rapid double-click, concurrent calls) */
    const beginInterviewCalledRef = useRef(false);

    const audioContextRef = useRef<AudioContext | null>(null);
    const audioDestinationRef = useRef<MediaStreamAudioDestinationNode | null>(null);
    /** Keeps a hard JS reference to the AI remote source node to prevent GC.
     * Chromium has a bug where MediaStreamSourceNode can be collected even when
     * connected to an active AudioContext, causing AI audio to silently drop. */
    const remoteAudioSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
    /** Stores the remote stream if it arrives before the AudioContext is ready,
     * so it can be connected retroactively once the context is set up. */
    const pendingRemoteStreamRef = useRef<MediaStream | null>(null);
    const aiAnalyserRef = useRef<AnalyserNode | null>(null);
    const aiAnalyserCtxRef = useRef<AudioContext | null>(null); // AudioContext for AI audio analyser — must be closed on cleanup
    const aiAudioLevelRef = useRef<number>(0); // 0.0 → 1.0 normalized
    const aiAnimFrameRef = useRef<number | null>(null);
    const aiRingRef = useRef<HTMLDivElement | null>(null);
    const aiRing2Ref = useRef<HTMLDivElement | null>(null);
    const aiRing3Ref = useRef<HTMLDivElement | null>(null);
    const aiAvatarCircleRef = useRef<HTMLDivElement | null>(null);
    const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

    const screenRecorderRef = useRef<MediaRecorder | null>(null);
    const screenChunksRef = useRef<Blob[]>([]);
    const screenStopResolveRef = useRef<(() => void) | null>(null);
    const screenMimeTypeRef = useRef<string>('video/webm');
    const screenStreamRef = useRef<MediaStream | null>(null);
    const screenCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const screenCanvasCtxRef = useRef<CanvasRenderingContext2D | null>(null);
    const screenCanvasStreamRef = useRef<MediaStream | null>(null);
    const screenSourceVideoRef = useRef<HTMLVideoElement | null>(null);
    const screenDrawFrameRef = useRef<number | null>(null);
    const screenUploadedRef = useRef(false);
    const stepRef = useRef<Step>('landing');

    // Background blur refs
    const bgBlurCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const bgBlurVideoElRef = useRef<HTMLVideoElement | null>(null);
    const bgBlurFrameRef = useRef<number | null>(null);
    const bgBlurOriginalStreamRef = useRef<MediaStream | null>(null);
    const selfieSegRef = useRef<any>(null);          // MediaPipe SelfieSegmentation instance
    const blurTmpCanvasRef = useRef<HTMLCanvasElement | null>(null); // compositing scratch canvas
    const blurRunningRef = useRef(false);             // controls the per-frame loop

    const isGreetingPhaseRef = useRef(true);

    // Valid response received from the candidate
    const hasValidCandidateResponseRef = useRef(false);

    useEffect(() => {
        stepRef.current = step;
    }, [step]);

    // Silence detection refs
    const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    /**
     * State machine for silence handling (per question, resets when candidate speaks substantively).
     * 'idle'                   — normal state; silence timer fires → ask confirmation
     * 'greeting_retry_1'       — AI asked "Shall we begin?"; candidate is silent
     * 'greeting_retry_2'       — AI asked again; candidate is silent
     * 'asked_confirmation'     — AI asked "do you want to move on?"; waiting for yes/no/answer
     * 'waiting_second_silence' — candidate said "no"; AI re-asked; next silence → move on
     */
    type SilenceState = 'idle' | 'greeting_retry_1' | 'greeting_retry_2' | 'asked_confirmation' | 'waiting_second_silence' | 'ending_interview';
    const silenceStateRef = useRef<SilenceState>('idle');

    // Count the number of silences detected for the current question (resets when a new question is asked)
    const silenceCountRef = useRef(0);
    const lastSilenceReminderRef = useRef(0);

    const greetingPhaseEndedRef = useRef(false);
    useEffect(() => { greetingPhaseEndedRef.current = greetingPhaseEnded; }, [greetingPhaseEnded]);
    const currentActiveQuestionIndexRef = useRef<number | null>(null);
    useEffect(() => { currentActiveQuestionIndexRef.current = currentActiveQuestionIndex; }, [currentActiveQuestionIndex]);

    // Interview State Refs
    type InterviewState = 'waiting_for_readiness' | 'asking_question' | 'waiting_for_answer' | 'candidate_requested_end' | 'interview_complete';
    const interviewStateRef = useRef<InterviewState>('waiting_for_readiness');

    // Add mutations
    const generateAudioUploadUrl = useMutation(api.Interview.generateAudioUploadUrl);
    const saveAudioRecording = useMutation(api.Interview.saveAudioRecording);

    const generateScreenUploadUrl = useMutation(api.Interview.generateScreenUploadUrl);
    const saveScreenRecording = useMutation(api.Interview.saveScreenRecording);
    const saveRecordingUrlsMutation = useMutation(
        api.Interview.saveRecordingUrls
    );

    const videoStreamRef = useRef<MediaStream | null>(null);

    // Track the timestamp of the last assistant (AI) speech event.
    // If a user transcript arrives very shortly after the AI was speaking AND
    // it is very short, it is almost certainly an echo and should be discarded.
    // Threshold: 1500 ms after the AI finishes a sentence.
    const lastAssistantSpeakTimeRef = useRef<number>(0);
    const lastAssistantUtteranceRef = useRef<string>('');

    const aiCompletionDetectedRef = useRef(false);
    const evaluationRequestedRef = useRef(false);
    const audioUploadedRef = useRef(false);
    const transcriptUploadedRef = useRef<boolean>(false);
    const pendingExitConfirmationRef = useRef(false);

    const setSilenceState = (
      nextState: typeof silenceStateRef.current,
      reason: string,
    ) => {
      logInterviewFSM("SILENCE_STATE_CHANGED", {
        from: silenceStateRef.current,
        to: nextState,
        reason,
      });

      silenceStateRef.current = nextState;
    };


    const requestCompleteInterviewSession = useCallback(
        async (mode: "beacon" | "fetch" = "fetch", completionStatus?: string) => {
            if (!sessionId) return false;

            const url = "/api/complete-interview-session";
            const payload = JSON.stringify({ sessionId, completionStatus });

            if (mode === "beacon") {
                try {
                    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
                        const blob = new Blob([payload], { type: "application/json" });
                        if (navigator.sendBeacon(url, blob)) {
                            return true;
                        }
                    }
                } catch (err) {
                    console.warn("[complete-interview-session] sendBeacon failed:", err);
                }
            }

            try {
                const response = await fetch(url, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: payload,
                    keepalive: true,
                });
                return response.ok;
            } catch (err) {
                console.error("[complete-interview-session] fetch failed:", err);
                return false;
            }
        },
        [sessionId]
    );

    // ── Refs to fix stale closure (Bug 4) ──────────────────────────────────────
    const qaPairsRef = useRef<typeof qaPairs>([]);
    useEffect(() => { qaPairsRef.current = qaPairs; }, [qaPairs]);

    const questionStartTimesRef = useRef<typeof questionStartTimes>(new Map());
    useEffect(() => { questionStartTimesRef.current = questionStartTimes; }, [questionStartTimes]);

    const actualQuestionTextsRef = useRef<typeof actualQuestionTexts>(new Map());
    useEffect(() => { actualQuestionTextsRef.current = actualQuestionTexts; }, [actualQuestionTexts]);

    // ── Single source of truth for evaluation (fixes Bug 1, 2, 3) ──────────────
    const evaluationInFlightRef = useRef(false); // separate from "requested" guard

    const requestConvexEvaluationOnce = useCallback(() => {
        if (evaluationRequestedRef.current) return;
        if (evaluationInFlightRef.current) return;
        if (!sessionId || !interviewData?._id) return;

        // Bug 3 fix: do NOT set evaluationRequestedRef here for short interviews,
        // just bail silently. Let it stay false so a resumed session can evaluate.
        if (getInterviewDurationSeconds() < 30) {
            console.log("[evaluate] Skipping — session too short");
            return;
        }

        const totalQuestions = interviewData?.interviewQuestions?.length || 0;
        if (totalQuestions <= 0) return;

        // Bug 4 fix: read from refs, not from stale closure state
        const currentQAPairs = qaPairsRef.current;
        const currentQuestionStartTimes = questionStartTimesRef.current;
        const currentActualQuestionTexts = actualQuestionTextsRef.current;

        const finalQAPairs = [...currentQAPairs];
        if (interviewData?.interviewQuestions) {
            const answeredIndices = new Set(finalQAPairs.map(qa => qa.questionIndex));
            for (let i = 0; i < totalQuestions; i++) {
                if (!answeredIndices.has(i)) {
                    finalQAPairs.push({
                        question: currentActualQuestionTexts.get(i) ||
                            interviewData.interviewQuestions[i]?.question || "Question",
                        answer: "",
                        questionIndex: i,
                        timestamp: Date.now(),
                    });
                }
            }
        }

        if (finalQAPairs.length === 0) return;

        const timingData: Record<number, number> = {};
        currentQuestionStartTimes.forEach((duration, index) => { timingData[index] = duration; });
        finalQAPairs.forEach(qa => {
            if (!timingData[qa.questionIndex]) timingData[qa.questionIndex] = 30000;
        });

        // Bug 2 fix: set guard only after we're committed (not on failure)
        evaluationRequestedRef.current = true;
        evaluationInFlightRef.current = true;

        // Bug 5 fix: omit clientTranscript from the keepalive payload;
        // the server reads it from Backblaze instead.
        const payload = {
            interviewId: interviewData._id,
            sessionId,                          // Bug 7: included always
            qaPairs: finalQAPairs.map(qa => ({
                question: qa.question,
                answer: qa.answer,
                questionIndex: qa.questionIndex,
            })),
            questionStartTimes: timingData,
            totalQuestions,
            interviewQuestions: interviewData?.interviewQuestions?.map(q => q.question) ?? [],
            // No clientTranscript here — avoids keepalive 64KB limit
        };

        fetch("/api/evaluate-interview-convex", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            keepalive: true,
        })
            .then(async response => {
                if (!response.ok) {
                    const text = await response.text().catch(() => "");
                    throw new Error(`Eval ${response.status}: ${text}`);
                }
            })
            .catch(err => {
                console.error("[evaluate] Request failed:", err);
                // Bug 2 fix: reset guard on failure so a retry is possible
                evaluationRequestedRef.current = false;
            })
            .finally(() => {
                evaluationInFlightRef.current = false;
            });
    }, [getInterviewDurationSeconds, interviewData, sessionId]);

    useEffect(() => {
        if (typeof window === "undefined" || typeof document === "undefined") return;

        const handleHidden = () => {
            if (!aiCompletionDetectedRef.current) return;
            void requestCompleteInterviewSession("beacon", 'completed');
            requestConvexEvaluationOnce();
        };

        const handleVisibilityChange = () => {
            if (document.visibilityState === "hidden") {
                handleHidden();
            }
        };

        window.addEventListener("pagehide", handleHidden);
        document.addEventListener("visibilitychange", handleVisibilityChange);

        return () => {
            window.removeEventListener("pagehide", handleHidden);
            document.removeEventListener("visibilitychange", handleVisibilityChange);
        };
    }, [requestCompleteInterviewSession, requestConvexEvaluationOnce]);

    // Push a guard history entry whenever the user enters a protected step
    useEffect(() => {
        if (typeof window === 'undefined') return;
        if (step === 'countdown' || step === 'interview') {
            window.history.pushState({ interviewGuard: true }, '');
        }
    }, [step]);

    // Intercept the browser/mobile back gesture during protected steps
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const handlePopState = () => {
            if (step === 'countdown' || step === 'interview') {
                // Re-push so the NEXT back gesture is also caught
                window.history.pushState({ interviewGuard: true }, '');
                setShowExitConfirm(true);
            }
        };
        window.addEventListener('popstate', handlePopState);
        return () => window.removeEventListener('popstate', handlePopState);
    }, [step]);

    useEffect(() => {
        if (!isOnline) {
            if (!offlineToastShownRef.current) {
                toast.error('Connection lost. We will keep your interview and sync when you are back online.');
                offlineToastShownRef.current = true;
            }
            return;
        }

        if (offlineToastShownRef.current) {
            offlineToastShownRef.current = false;
            if (queuedCount > 0) {
                toast.success('Back online. Syncing your interview updates.');
            }
        }
    }, [isOnline, queuedCount]);

    //     const videoRefCallback = useCallback((node: HTMLVideoElement | null) => {
    //     if (node) {
    //         (videoRef as React.MutableRefObject<HTMLVideoElement | null>).current = node;
    //         const stream = videoStreamRef.current;
    //         if (stream) {
    //             node.srcObject = stream;
    //             node.play().catch(() => { });
    //         }
    //     }
    // }, []);

    const videoRefCallback = useCallback((node: HTMLVideoElement | null) => {
        (videoRef as React.MutableRefObject<HTMLVideoElement | null>).current = node;
        if (node) {
            attachStreamToVideo(node, videoStreamRef.current);
            console.log('[Camera] Stream attached via callback ref', node, videoStreamRef.current);
        }
    }, []);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        try {
            const raw = sessionStorage.getItem(resumeKey);
            if (!raw) return;
            const parsed = JSON.parse(raw) as ResumeState;
            if (
                parsed &&
                parsed.interviewId === String(interviewId ?? '') &&
                parsed.sessionId &&
                parsed.isInterviewStarted
            ) {
                resumeStateRef.current = parsed;
                if (!candidateName && parsed.candidateName) {
                    setCandidateName(parsed.candidateName);
                }
                if (!candidateEmail && parsed.candidateEmail) {
                    setCandidateEmail(parsed.candidateEmail);
                }
            }
        } catch (err) {
            console.log('[Resume] Failed to parse resume state', err);
        }
    }, [candidateEmail, candidateName, interviewId, resumeKey]);

    // Load Data
    useEffect(() => {
        const loadData = async () => {
            try {
                setLoading(true);
                const result = await convex.query(api.Interview.GetInterviewWithQuestions, {
                    interviewId: interviewId as Id<'InterviewTable'>
                });
                // const result = {
                //   _id: "k17b8c1f0p0gnpwa78tq3g4x890k9a6",
                //   interviewTone: "Professional",
                //   videoRequired: true,
                //   videoSetting: "required", // 'optional',
                //   screenShareRequired: false,
                //   description: "This is a sample interview description.",
                //   additionalGuidance:
                //     "Please answer the questions to the best of your ability.",
                //   interviewLanguage: "English",
                //   interviewQuestions: [
                //     { question: "Tell me about yourself." },
                //     { question: "What are your strengths and weaknesses?" },
                //     { question: "Why do you want to work here?" },
                //   ],
                //   questionIds: [
                //     [
                //       "k175256frmx3acgjeze0w7ps59891x5t",
                //       "k174z8nqk2emznh0j11hcj1a1h890kw0",
                //       "k17268c840p0gnpwa78tpcre4x890kda",
                //       "k17anzys1snazr8keh72eb6gx5890cd8",
                //       "k1778ba87p8p9ehepx7nx81889890dwf",
                //     ],
                //   ],
                // };

                // @ts-ignore
                setInterviewData(result);
                if (result?.interviewTone) {
                    setToneRules(INTERVIEW_TONE_RULES[result.interviewTone] || INTERVIEW_TONE_RULES['Professional']);
                }
                // Preserve the template separately so each visitor can get a fresh session
                // without mutating the original interview record.
                // @ts-ignore
                setTemplateInterview(result);
// Load existing Q&A pairs if any
                if (result?.interviewQuestions && Array.isArray(result.interviewQuestions)) {
                    const interviewQuestions = (result?.interviewQuestions || []).map((q: any, idx) => ({
                        question: q.question,
                        answer: "",
                        questionIndex: idx,
                        timestamp: Date.now()
                    }))

                    setQAPairs(interviewQuestions)
// Reconstruct asked questions from existing Q&A pairs and populate actual question texts
                    const newActualQuestionTexts = new Map<number, string>();
                    const reconstructedQuestions = interviewQuestions.map((qa: any) => {
                        // Store the actual question text from saved Q&A pairs
                        if (qa.question) {
                            newActualQuestionTexts.set(qa.questionIndex, qa.question);

                        }

                        return {
                            question: qa.question,
                            questionIndex: qa.questionIndex,
                            timestamp: qa.timestamp || Date.now()
                        };
                    });
                    setActualQuestionTexts(newActualQuestionTexts);
                    setAskedQuestions(reconstructedQuestions);
                }

                if (result?.videoSetting === 'disabled') {
                    setIsVideoOn(false);
                } else if (result?.videoSetting === 'optional') {
                    setIsVideoOn(true);
                } else if (result?.videoSetting === 'required') {
                    setIsVideoOn(true);
                } else if (typeof result?.videoRequired === 'boolean') {
                    setIsVideoOn(result.videoRequired);
                }

                if (user?.firstName && !candidateName) {
                    setCandidateName(user.firstName);
                }
            } catch (err) {
                console.error('Failed to load interview data', err);
                toast.error('Failed to load interview data');
            } finally {
                setLoading(false);
            }
        };
        loadData();
    }, [interviewId, user, convex]);

    useEffect(() => {
        if (loading || !interviewData) return;
        const resume = resumeStateRef.current;
        if (!resume || !resume.isInterviewStarted) return;

        ilLog("Resume: restoring in-progress session", {
            sessionId: resume.sessionId,
            candidateName: resume.candidateName,
            step: resume.step,
            answeredQuestions: resume.answeredQuestions,
            currentActiveQuestionIndex: resume.currentActiveQuestionIndex,
            callSeconds: resume.callSeconds,
            savedAt: new Date(resume.savedAt).toISOString(),
        });

        resumeStateRef.current = null;

        const answered = resume.answeredQuestions ?? [];
        const answeredSet = new Set(answered);
        let nextIndex = 0;
        while (answeredSet.has(nextIndex)) {
            nextIndex += 1;
        }

        if (answered.length > 0) {
            const ordered = [...answered].sort((a, b) => a - b);
            const answeredLabels = ordered.map((idx) => `Q${idx + 1}`).join(', ');
            const totalQuestions = interviewData?.interviewQuestions?.length ?? 0;
            const nextQuestionNumber = Math.min(nextIndex + 1, Math.max(totalQuestions, nextIndex + 1));
            setResumeContext(
                `The interview was interrupted. The candidate already answered ${answeredLabels}. ` +
                `Continue from Q${nextQuestionNumber} and do not repeat answered questions.`
            );
        } else {
            setResumeContext('');
        }

        const restoredActiveIndex =
            resume.currentActiveQuestionIndex !== undefined && resume.currentActiveQuestionIndex !== null
                ? resume.currentActiveQuestionIndex
                : nextIndex;

        const fallbackQuestion =
            interviewData?.interviewQuestions?.[restoredActiveIndex]?.question ||
            resume.currentQuestionText ||
            '';

        setSessionId(resume.sessionId as Id<'InterviewSessionTable'>);
        setStep('interview');
        setIsInterviewStarted(true);
        setGreetingPhaseEnded(true);
        setInterviewStartTime(resume.interviewStartTime ?? Date.now());
        setCallSeconds(
            resume.callSeconds ??
            (resume.interviewStartTime ? Math.floor((Date.now() - resume.interviewStartTime) / 1000) : 0)
        );
        setAnsweredQuestions(answered);
        setAskedQuestions(resume.askedQuestions ?? []);
        setQAPairs(resume.qaPairs ?? []);

        logInterviewFSM("ACTIVE_QUESTION_CHANGED", {
          source: "useEffect: line 769",
          nextQuestionIndex: restoredActiveIndex,
        });
        setCurrentActiveQuestionIndex(restoredActiveIndex);
        silenceCountRef.current = 0;

        logInterviewFSM("SILENCE_COUNTER_RESET", {
            reason: "question_changed",
        });

        logInterviewFSM("ACTIVE_QUESTION_REF_CHANGED", {
          source: "useEffect: line 774",
          nextQuestionIndex: restoredActiveIndex,
        });
        activeQuestionIndexRef.current = restoredActiveIndex;
        answeredQuestionsCountRef.current = answered.length;
        setCurrentQuestionText(resume.currentQuestionText ?? fallbackQuestion);
        setCurrentQuestion(fallbackQuestion || 'Resume');
        if (restoredActiveIndex !== null && restoredActiveIndex !== undefined) {
            setCurrentQuestionStartTime(Date.now());
        }

        if (resume.questionStartTimes) {
            setQuestionStartTimes(new Map(resume.questionStartTimes));
        }
        if (resume.actualQuestionTexts) {
            setActualQuestionTexts(new Map(resume.actualQuestionTexts));
        }

        if (resume.candidateName) {
            setCandidateName(resume.candidateName);
        }
        if (resume.candidateEmail) {
            setCandidateEmail(resume.candidateEmail);
        }

        ilOk("Resume: state fully restored", {
            sessionId,
            restoredActiveIndex,
            answeredQuestionsCount: answered.length,
            resumeContext,
        });

        toast.success('We restored your interview after refresh.');
    }, [interviewData, loading]);

    // Initialize Conversation Manager
    useEffect(() => {
        if (interviewData?.interviewQuestions) {
            const questions = interviewData.interviewQuestions.map(q => q.question);
            const manager = new ConversationManager(questions);
            setConversationManager(manager);
        }
    }, [interviewData]);

    // Monitor conversation manager to track questions sequentially
    // Use answered questions count to determine which question is currently being asked
    // useEffect(() => {
    //     if (!conversationManager || !interviewData?.interviewQuestions) return;

    //     const checkForNewQuestions = () => {
    //         // The current question index is based on how many questions have been answered
    //         // When 0 questions answered, we're on question 0 (first question)
    //         // When 1 question answered, we're on question 1 (second question)
    //         // etc.

    //         logInterviewFSM("QUESTION_TRACKING_TICK", {
    //           answeredQuestionsCount: answeredQuestionsCountRef.current,
    //         });

    //         if (stepRef.current !== "interview") {
    //             logInterviewFSM("QUESTION_TRACKING_SKIPPED", {
    //                 source: "checkForNewQuestions",
    //                 reason: "not_in_interview",
    //                 step: stepRef.current,
    //                 isInterviewStarted,
    //                 answeredQuestionsCount: answeredQuestionsCountRef.current,
    //             });
    //             return;
    //         }

    //         const currentQuestionIndex = answeredQuestionsCountRef.current;

    //         logInterviewFSM("QUESTION_TRACKING_RUNNING", {
    //           currentQuestionIndex,
    //           answeredQuestionsCount: answeredQuestionsCountRef.current,
    //           activeQuestionIndex: activeQuestionIndexRef.current,
    //           step: stepRef.current,
    //         });

    //         if (currentQuestionIndex < interviewData.interviewQuestions.length) {
    //             const predefinedQ = interviewData.interviewQuestions[currentQuestionIndex];

    //             // Check if this question was already tracked
    //             setAskedQuestions(prev => {
    //                 const exists = prev.some(q => q.questionIndex === currentQuestionIndex);
    //                 const previousActiveIndex = activeQuestionIndexRef.current;

    //                 if (exists) {
    //                     // Update current active question if it changed
    //                     if (previousActiveIndex !== currentQuestionIndex) {
    //                         // console.log(`[Question Tracking] Updating active question from ${previousActiveIndex} to ${currentQuestionIndex}`);
    //                         logInterviewFSM("ACTIVE_QUESTION_CHANGED", {
    //                             source: "question tracking (existing): line 843",
    //                             nextQuestionIndex: currentQuestionIndex,
    //                         });
    //                         setCurrentActiveQuestionIndex(currentQuestionIndex);

    //                         logInterviewFSM("ACTIVE_QUESTION_REF_CHANGED", {
    //                             source: "question tracking (existing): line 852",
    //                             nextQuestionIndex: currentQuestionIndex,
    //                         });

    //                         activeQuestionIndexRef.current = currentQuestionIndex;

    //                         // CRITICAL: Clear both transcript buffers when question changes
    //                         // This prevents answers from being mixed between questions
    //                         userTranscriptBuffer.current = '';
    //                         candidateTranscriptBuffer.current = '';
    //                         lastCandidateFragmentNormRef.current = '';
    //                         console.log(`[Question Tracking] Cleared user transcript buffer - question changed from ${previousActiveIndex} to ${currentQuestionIndex}`);

    //                         // Start timing for this new question
    //                         setCurrentQuestionStartTime(Date.now());
    //                     }
    //                     return prev;
    //                 }

    //                 // New question detected - track it
    //                 console.log(`[Question Tracking] Question ${currentQuestionIndex + 1} detected: ${predefinedQ.question.substring(0, 50)}...`);

    //                 // CRITICAL: Clear both transcript buffers when new question is detected
    //                 // This prevents previous answer from being mixed with new question
    //                 if (previousActiveIndex !== null && previousActiveIndex !== currentQuestionIndex) {
    //                     userTranscriptBuffer.current = '';
    //                     candidateTranscriptBuffer.current = '';
    //                     lastCandidateFragmentNormRef.current = '';
    //                     console.log(`[Question Tracking] Cleared user transcript buffer - new question ${currentQuestionIndex + 1} (was ${previousActiveIndex + 1})`);
    //                 }

    //                 setCurrentQuestionText(predefinedQ.question);
    //                 logInterviewFSM('ACTIVE_QUESTION_CHANGED', {
    //                     nextQuestionIndex: currentQuestionIndex,
    //                     source: 'question tracking (existing): line 884'
    //                 });
    //                 setCurrentActiveQuestionIndex(currentQuestionIndex);

    //                 logInterviewFSM('ACTIVE_QUESTION_REF_CHANGED', {
    //                     nextQuestionIndex: currentQuestionIndex,
    //                     source: 'question tracking (existing): line 890'
    //                 });
    //                 activeQuestionIndexRef.current = currentQuestionIndex;

    //                 // Start timing for this question
    //                 setCurrentQuestionStartTime(Date.now());

    //                 return [...prev, {
    //                     question: predefinedQ.question,
    //                     questionIndex: currentQuestionIndex,
    //                     timestamp: Date.now()
    //                 }];
    //             });
    //         }
    //     };

    //     // Check periodically for new questions
    //     const interval = setInterval(checkForNewQuestions, 50000);

    //     return () => clearInterval(interval);
    // }, [conversationManager, interviewData]);


    // Auto-end greeting phase after 5 seconds
    useEffect(() => {
        if (!interviewStartTime || greetingPhaseEnded) return;

        const timeout = setTimeout(() => {
            console.log('[Greeting Phase] Auto-ending greeting phase after 5 seconds');
            setGreetingPhaseEnded(true);
        }, 5000);

        return () => clearTimeout(timeout);
    }, [interviewStartTime, greetingPhaseEnded]);


    // Audio/Video Setup
    useEffect(() => {
        const getDevices = async () => {
            try {
                const devs = await navigator.mediaDevices.enumerateDevices();
                const audioInputs = devs.filter(d => d.kind === 'audioinput');
                setDevices(audioInputs);
                if (audioInputs.length > 0) {
                    setSelectedMic(prev => prev || audioInputs[0].deviceId);
                }
            } catch (err) {
                console.error('Error fetching devices', err);
            }
        };
        getDevices();
    }, []);


    const ensureInterviewSession = useCallback(async () => {

        ilLog("ensureInterviewSession: called", {
            hasSessionId: !!sessionId,
            hasSessionData: !!sessionData,
            templateInterviewId: templateInterview?._id,
        });

        if (sessionId && sessionData) {
            return sessionData;
        }
        if (sessionId && !sessionData) {
            const fallbackSession: any = {
                _id: sessionId,
                interviewId: (templateInterview?._id ?? (interviewId as Id<'InterviewTable'>)),
                candidateName: candidateName.trim(),
                candidateEmail,
                status: 'in_progress',
                conversation: [],
                qaPairs: [],
                currentQuestionIndex: currentActiveQuestionIndex ?? 0,
                startedAt: interviewStartTime ?? Date.now(),
            };
            setSessionData(fallbackSession);
            return fallbackSession;
        }

        if (!templateInterview?._id) {
            toast.error('This interview link is not valid.');
            return null;
        }

        try {
            const createdSessionId = await SaveInterviewSession({
                interviewId: templateInterview._id,
                candidateName,
                candidateEmail,
                resumeUrl: null,
            });

            const newSessionId = createdSessionId as Id<'InterviewSessionTable'>;

            setSessionId(newSessionId);

            const newSession: any = {
                _id: newSessionId,
                interviewId: templateInterview._id,
                candidateName: candidateName.trim(),
                candidateEmail,
                status: 'in_progress',
                conversation: [],
                qaPairs: [],
                currentQuestionIndex: 0,
                startedAt: Date.now(),
            };

            setSessionData(newSession);
            return newSession;
        } catch (err) {
            console.error(err);
            toast.error('Could not start interview session');
            return null;
        }
    }, [
        SaveInterviewSession,
        templateInterview,
        candidateName,
        candidateEmail,
        currentActiveQuestionIndex,
        interviewId,
        interviewStartTime,
        sessionId,
        sessionData,
    ]);

    const clearResumeState = useCallback(() => {
        if (typeof window === 'undefined') return;
        sessionStorage.removeItem(resumeKey);
    }, [resumeKey]);

    const persistResumeState = useCallback(() => {
        if (typeof window === 'undefined') return;
        if (!sessionId || !isInterviewStarted) return;

        const payload: ResumeState = {
            interviewId: String(interviewId ?? ''),
            sessionId: String(sessionId),
            step,
            isInterviewStarted,
            interviewStartTime: interviewStartTime ?? undefined,
            callSeconds,
            candidateName,
            candidateEmail,
            answeredQuestions,
            qaPairs,
            askedQuestions,
            currentActiveQuestionIndex: currentActiveQuestionIndex ?? null,
            currentQuestionText,
            questionStartTimes: Array.from(questionStartTimes.entries()),
            actualQuestionTexts: Array.from(actualQuestionTexts.entries()),
            savedAt: Date.now(),
        };

        ilLog("persistResumeState: saving to sessionStorage", {
            sessionId,
            step,
            answeredQuestionsCount: answeredQuestions.length,
            qaPairsCount: qaPairs.length,
            currentActiveQuestionIndex,
            callSeconds,
        });


        try {
            sessionStorage.setItem(resumeKey, JSON.stringify(payload));
        } catch (err) {
            console.error('[Resume] Failed to persist resume state', err);
        }
    }, [
        actualQuestionTexts,
        answeredQuestions,
        askedQuestions,
        // callSeconds, // No need to update sessionStorage on every callSeconds change
        candidateEmail,
        candidateName,
        currentActiveQuestionIndex,
        currentQuestionText,
        interviewId,
        interviewStartTime,
        isInterviewStarted,
        qaPairs,
        questionStartTimes,
        resumeKey,
        sessionId,
        step,
    ]);

    useEffect(() => {
        persistResumeState();
    }, [persistResumeState]);

    useEffect(() => {
        if (step === 'completed' || step === 'feedback' || step === 'thank-you') {
            clearResumeState();
        }
    }, [clearResumeState, step]);


    useEffect(() => {
        if (step === 'audio-check') {
            startCamera();
        } else if (step === 'interview') {
            if (!videoStreamRef.current) {
                console.warn('[Camera] Stream was lost before interview step — restarting');
                startCamera();
            } else {

                attachStreamToVideo(videoRef.current, videoStreamRef.current);
            }
        }

        return () => {
            if (step === 'interview') {
                console.log('[Camera] Stopping tracks after interview ended');
                videoStreamRef.current?.getTracks().forEach(track => track.stop());
                videoStreamRef.current = null;
                setVideoStream(null);
                // Stop blur processing if it was running
                blurRunningRef.current = false;
                if (bgBlurFrameRef.current !== null) {
                    cancelAnimationFrame(bgBlurFrameRef.current);
                    bgBlurFrameRef.current = null;
                }
                if (selfieSegRef.current) {
                    try { selfieSegRef.current.close(); } catch { /* ignore */ }
                    selfieSegRef.current = null;
                }
                if (bgBlurVideoElRef.current) {
                    bgBlurVideoElRef.current.pause();
                    bgBlurVideoElRef.current.srcObject = null;
                    bgBlurVideoElRef.current = null;
                }
                bgBlurCanvasRef.current = null;
                blurTmpCanvasRef.current = null;
                bgBlurOriginalStreamRef.current = null;
            }
        };
    }, [step]);

    useEffect(() => {
        if (!videoStream) return;
        videoStreamRef.current = videoStream;
        attachStreamToVideo(videoRef.current, videoStream);
    }, [videoStream]);

    // ── Background blur helpers (MediaPipe Selfie Segmentation) ─────────────────
    const stopBlurProcessing = useCallback(() => {
        blurRunningRef.current = false;
        if (bgBlurFrameRef.current !== null) {
            cancelAnimationFrame(bgBlurFrameRef.current);
            bgBlurFrameRef.current = null;
        }
        if (selfieSegRef.current) {
            try { selfieSegRef.current.close(); } catch { /* ignore */ }
            selfieSegRef.current = null;
        }
        if (bgBlurVideoElRef.current) {
            bgBlurVideoElRef.current.pause();
            bgBlurVideoElRef.current.srcObject = null;
            bgBlurVideoElRef.current = null;
        }
        bgBlurCanvasRef.current = null;
        blurTmpCanvasRef.current = null;
    }, []);

    const startBlurProcessing = useCallback((originalStream: MediaStream): MediaStream => {
        // Tear down any previous instance
        blurRunningRef.current = false;
        if (bgBlurFrameRef.current !== null) {
            cancelAnimationFrame(bgBlurFrameRef.current);
            bgBlurFrameRef.current = null;
        }
        if (selfieSegRef.current) {
            try { selfieSegRef.current.close(); } catch { /* ignore */ }
            selfieSegRef.current = null;
        }
        if (bgBlurVideoElRef.current) {
            bgBlurVideoElRef.current.pause();
            bgBlurVideoElRef.current.srcObject = null;
            bgBlurVideoElRef.current = null;
        }

        const videoTrack = originalStream.getVideoTracks()[0];
        const settings = videoTrack?.getSettings?.() ?? {};
        const width = settings.width || 640;
        const height = settings.height || 480;

        // Output canvas — captured as the processed stream
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        bgBlurCanvasRef.current = canvas;
        const ctx = canvas.getContext('2d')!;

        // Scratch canvas for compositing the sharp person layer
        const tmpCanvas = document.createElement('canvas');
        tmpCanvas.width = width;
        tmpCanvas.height = height;
        blurTmpCanvasRef.current = tmpCanvas;
        const tmpCtx = tmpCanvas.getContext('2d')!;

        // Hidden video element driving the per-frame loop
        const videoEl = document.createElement('video');
        videoEl.srcObject = originalStream;
        videoEl.muted = true;
        videoEl.playsInline = true;
        videoEl.autoplay = true;
        bgBlurVideoElRef.current = videoEl;

        blurRunningRef.current = true;

        // Fallback: show raw video while model loads
        let modelReady = false;
        const fallbackDraw = () => {
            if (!blurRunningRef.current || modelReady) return;
            bgBlurFrameRef.current = requestAnimationFrame(fallbackDraw);
            if (videoEl.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
            ctx.drawImage(videoEl, 0, 0, width, height);
        };

        // MediaPipe result handler: blurred background + sharp person composite
        const onResults = (results: any) => {
            if (!blurRunningRef.current) return;
            if (videoEl.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;

            // 1. Blurred full frame as background (overdraw to hide edge artifacts)
            ctx.filter = 'blur(14px)';
            ctx.drawImage(videoEl, -24, -24, width + 48, height + 48);
            ctx.filter = 'none';

            // 2. Extract sharp person: draw video, mask with segmentation mask
            tmpCtx.clearRect(0, 0, width, height);
            tmpCtx.drawImage(videoEl, 0, 0, width, height);
            tmpCtx.globalCompositeOperation = 'destination-in';
            tmpCtx.drawImage(results.segmentationMask, 0, 0, width, height);
            tmpCtx.globalCompositeOperation = 'source-over';

            // 3. Composite sharp person on top of blurred background
            ctx.drawImage(tmpCanvas, 0, 0);
        };

        // Load MediaPipe from CDN and start segmentation loop
        const loadMediaPipe = async () => {
            try {
                const scriptId = 'mediapipe-selfie-seg';
                if (!document.getElementById(scriptId)) {
                    await new Promise<void>((resolve, reject) => {
                        const script = document.createElement('script');
                        script.id = scriptId;
                        script.src = 'https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation@0.1.1675465747/selfie_segmentation.js';
                        script.crossOrigin = 'anonymous';
                        script.onload = () => resolve();
                        script.onerror = () => reject(new Error('MediaPipe CDN load failed'));
                        document.head.appendChild(script);
                    });
                }

                if (!blurRunningRef.current) return;

                const SelfieSegmentation = (window as any).SelfieSegmentation;
                const seg = new SelfieSegmentation({
                    locateFile: (file: string) =>
                        `https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation@0.1.1675465747/${file}`,
                });
                seg.setOptions({ modelSelection: 1, selfieMode: false });
                seg.onResults(onResults);
                await seg.initialize();

                if (!blurRunningRef.current) {
                    try { seg.close(); } catch { /* ignore */ }
                    return;
                }

                selfieSegRef.current = seg;
                modelReady = true;

                // Switch from fallback loop to segmentation loop
                if (bgBlurFrameRef.current !== null) {
                    cancelAnimationFrame(bgBlurFrameRef.current);
                    bgBlurFrameRef.current = null;
                }

                const segLoop = async () => {
                    if (!blurRunningRef.current || !selfieSegRef.current) return;
                    if (videoEl.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
                        await selfieSegRef.current.send({ image: videoEl });
                    }
                    bgBlurFrameRef.current = requestAnimationFrame(() => { void segLoop(); });
                };
                void segLoop();
            } catch (err) {
                console.warn('[BgBlur] MediaPipe failed to load, keeping fallback', err);
                // Fallback loop keeps running with raw (unblurred) video
            }
        };

        void videoEl.play().catch(() => {});
        fallbackDraw();
        void loadMediaPipe();

        const canvasStream = canvas.captureStream(30);
        return new MediaStream([
            ...canvasStream.getVideoTracks(),
            ...originalStream.getAudioTracks(),
        ]);
    }, []);
    // ─────────────────────────────────────────────────────────────────────────────

    // Start Camera
    const startCamera = async () => {
        try {
            const shouldRequestVideo = !isVideoDisabled;
            const stream = await navigator.mediaDevices.getUserMedia({
                video: shouldRequestVideo,
                audio: {
                    deviceId: selectedMic ? { exact: selectedMic } : undefined,
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true,
                }
            });
            // Store the raw camera stream so blur can be toggled against it
            bgBlurOriginalStreamRef.current = stream;

            // If blur was already enabled when camera loads, apply it immediately
            const activeStream: MediaStream =
                isBlurEnabled && shouldRequestVideo && stream.getVideoTracks().length > 0
                    ? startBlurProcessing(stream)
                    : stream;

            setVideoStream(activeStream);
            videoStreamRef.current = activeStream;
            if (shouldRequestVideo && videoRef.current) {
                videoRef.current.srcObject = activeStream;
                videoRef.current.play().catch(() => { });
            }

            const [audioTrack] = stream.getAudioTracks();
            const audioSettings = audioTrack?.getSettings();
            if (audioSettings?.deviceId) {
                setSelectedMic(audioSettings.deviceId);
            }

            try {
                const devs = await navigator.mediaDevices.enumerateDevices();
                const audioInputs = devs.filter(d => d.kind === 'audioinput');
                setDevices(audioInputs);
            } catch (deviceErr) {
                console.error('Failed to refresh audio devices after permission grant', deviceErr);
            }

            // Audio level visualizer for the check step
            const audioContext = new AudioContext();
            const analyser = audioContext.createAnalyser();
            const microphone = audioContext.createMediaStreamSource(stream);
            microphone.connect(analyser);
            analyser.fftSize = 256;
            const bufferLength = analyser.frequencyBinCount;
            const dataArray = new Uint8Array(bufferLength);

            const updateLevel = () => {
                analyser.getByteFrequencyData(dataArray);
                let sum = 0;
                for (let i = 0; i < bufferLength; i++) sum += dataArray[i];
                setAudioLevel(sum / bufferLength);
                requestAnimationFrame(updateLevel);
            };
            updateLevel();

        } catch (err) {
            console.error('Error starting camera', err);
            toast.error('Could not access camera/microphone');
        }
    };


    // Blur toggle effect — handles changes AFTER startCamera has already run
    useEffect(() => {
        if (step !== 'audio-check') return;
        const orig = bgBlurOriginalStreamRef.current;
        if (!orig || !orig.getVideoTracks().length) return;

        if (isBlurEnabled) {
            const processed = startBlurProcessing(orig);
            setVideoStream(processed);
            videoStreamRef.current = processed;
        } else {
            stopBlurProcessing();
            setVideoStream(orig);
            videoStreamRef.current = orig;
        }
    }, [isBlurEnabled, step, startBlurProcessing, stopBlurProcessing]);

    // Media Control Handlers
    const toggleMic = () => {
        const newState = !isMicOn;
        setIsMicOn(newState);

        // Toggle local stream audio track (if exists)
        if (videoStream) {
            videoStream.getAudioTracks().forEach(track => {
                track.enabled = newState;
            });
        }
    };

    const toggleVideo = () => {
        if (isVideoDisabled) return;
        if (isVideoRequired && isVideoOn) {
            toast.warning('Video is required for this interview.');
            return;
        }
        const newState = !isVideoOn;
        setIsVideoOn(newState);

        // Toggle local stream video track
        if (videoStream) {
            videoStream.getVideoTracks().forEach(track => {
                track.enabled = newState;
            });
        }
    };

    const handleRemoteAudioStream = useCallback((remoteStream: MediaStream) => {
        ilLog("handleRemoteAudioStream: AI audio stream received", {
            trackCount: remoteStream.getTracks().length,
            audioContextReady: !!audioContextRef.current,
            destinationReady: !!audioDestinationRef.current,
        });

        // Always store the stream so beginInterview can connect it retroactively
        // if the AudioContext wasn't ready yet (race condition defence).
        pendingRemoteStreamRef.current = remoteStream;

        // ── Connect to recorder destination ──
        if (audioContextRef.current && audioDestinationRef.current) {
            try {
                // Disconnect any previous source node before creating a new one
                // (handles re-negotiation / ontrack firing more than once).
                if (remoteAudioSourceRef.current) {
                    try { remoteAudioSourceRef.current.disconnect(); } catch { /* ignore */ }
                    remoteAudioSourceRef.current = null;
                }
                const remoteSource = audioContextRef.current.createMediaStreamSource(remoteStream);
                remoteSource.connect(audioDestinationRef.current);
                // ⚠️  Store in a ref — Chromium can GC MediaStreamSourceNode instances
                // even while they are connected, causing AI audio to silently vanish.
                remoteAudioSourceRef.current = remoteSource;
                console.log('[Audio] ✅ AI remote audio connected to recorder destination');
            } catch (err) {
                console.error('[Audio] Failed to connect remote audio stream', err);
            }
        } else {
            console.warn('[Audio] AudioContext not ready when remote stream arrived — will connect once ready');
        }

        // ── NEW: Tap the same stream for real-time audio level analysis ──
        try {

            // Use a separate AudioContext so the analyser is independent of the recorder.
            // Store in ref so it can be closed during cleanup (prevents CPU leak for the
            // full interview duration).
            if (aiAnalyserCtxRef.current) {
                aiAnalyserCtxRef.current.close().catch(() => { });
            }
            const analyserCtx = new AudioContext();
            aiAnalyserCtxRef.current = analyserCtx;
            const analyser = analyserCtx.createAnalyser();

            // fftSize 256 → 128 frequency bins; low enough for 60fps analysis, high enough for voice detail
            analyser.fftSize = 256;
            analyser.smoothingTimeConstant = 0.0; // We do our own smoothing above

            const src = analyserCtx.createMediaStreamSource(remoteStream);
            src.connect(analyser);
            // Do NOT connect analyser to destination — we only read, never output

            aiAnalyserRef.current = analyser;

            startAIAudioAnalysis(
                analyser,
                aiRingRef,
                aiRing2Ref,
                aiRing3Ref,
                aiAvatarCircleRef,
                aiAudioLevelRef,
                aiAnimFrameRef
            );

            console.log('[AI Audio] ✅ Real-time audio level analysis started');
        } catch (err) {
            console.error('[AI Audio] Failed to start audio analysis', err);
        }
    }, []);

    // Log interview FSM state for debugging
    const logInterviewFSM = useCallback(
      (event: string, extra?: Record<string, unknown>) => {
        console.log("[InterviewFSM]", {
          event,

          interviewState: interviewStateRef.current,
          silenceState: silenceStateRef.current,

          activeQuestionIndex: currentActiveQuestionIndexRef.current,

          currentActiveQuestionIndex,
          currentActiveQuestionIndexRef: currentActiveQuestionIndexRef.current,

          step: stepRef.current,
          source: extra?.source,

          isAISpeaking,
          isUserSpeaking,

          ...extra,
        });
      },
      [currentActiveQuestionIndex, isAISpeaking, isUserSpeaking],
    );

    // ── Client-side silence detection ────────────────────────────────────────
    // The OpenAI Realtime VAD only fires when it detects speech then silence.
    // If the user is completely silent, it never fires. We run our own timer
    // so the AI can ask the candidate if they want to move on (attempt 1) or
    // advance automatically (attempt 2) instead of waiting indefinitely.
    const handleSilenceTimeout = useCallback(() => {
        logInterviewFSM("SILENCE_TIMEOUT_FIRED", {
            silenceCount: silenceCountRef.current,
            silenceState: silenceStateRef.current,
            activeQuestionIndex: activeQuestionIndexRef.current,
        });
        silenceTimerRef.current = null;

        // Only fire during an active interview
        if (stepRef.current !== 'interview') return;

        const state = silenceStateRef.current;
        // const isInGreeting = currentActiveQuestionIndexRef.current === null;
        const isInGreeting = isGreetingPhaseRef.current && !greetingPhaseEnded;

        console.log(`[Silence Timer] Fired during interview step. isInGreeting=${isInGreeting}, silenceState=${state}, greetingPhaseEnded=${greetingPhaseEnded}`);
        console.log(`[Silence Timer] Current question index: ${currentActiveQuestionIndexRef.current}, activeQuestionIndex: ${currentActiveQuestionIndex}, step: ${stepRef.current}`);

// ───────────────────────────────────────────────
        // GREETING FLOW
        // ───────────────────────────────────────────────
        if (isInGreeting) {

            if (state === 'idle') {
                silenceStateRef.current = 'greeting_retry_1';

                ilLog('[Greeting Silence] → greeting_retry_1');

                realtimeClientRef.current?.injectSystemMessage(
                    'The candidate has not responded to your greeting and appears to be silent. ' +
                    'Do NOT start the interview. ' +
                    'Do NOT fabricate any response from the candidate. ' +
                    'Say exactly: "Are you ready to begin? Please say yes when you are ready." ' +
                    'Then stop speaking and wait.'
                );

                return;
            }

            if (state === 'greeting_retry_1') {
                silenceStateRef.current = 'greeting_retry_2';

                ilLog('[Greeting Silence] → greeting_retry_2');

                realtimeClientRef.current?.injectSystemMessage(
                    'The candidate is still silent and has not confirmed readiness. ' +
                    'Say exactly: "I still have not heard a response. Are you ready to begin? Please say yes when you are ready." ' +
                    'Then stop speaking and wait.'
                );

                return;
            }

            if (state === 'greeting_retry_2') {
                silenceStateRef.current = 'ending_interview';

                ilLog('[Greeting Silence] → end interview');

                realtimeClientRef.current?.injectSystemMessage(
                    'The candidate has remained silent after two readiness checks. ' +
                    'Do NOT begin the interview. ' +
                    'Say exactly: "It seems you are not ready to begin at the moment. This interview session will now end. Please start a new interview when you are ready." ' +
                    'Then stop speaking.'
                );

                // setTimeout(() => {
                //     handleEndInterview('candidate_not_ready');
                // }, 5000);

                return;
            }
        }

        // ───────────────────────────────────────────────
        // NORMAL INTERVIEW FLOW
        // ───────────────────────────────────────────────
        if (state === 'idle') {
            silenceStateRef.current = 'asked_confirmation';

            ilLog('[Silence] → asked_confirmation');

            realtimeClientRef.current?.injectSystemMessage(
                'The candidate has been completely silent for over 10 seconds after you asked a question. ' +
                'This is a silence signal — the candidate has not spoken. ' +
                'Do NOT answer the question yourself. Do NOT fabricate or guess any candidate response. ' +
                'Say exactly: "Since you haven\'t said anything, would you like to move on to the next question? Please say yes or no." ' +
                'Then stop speaking and wait for the candidate to respond.'
            );

            return;
        }

        if (state === 'asked_confirmation' || state === 'waiting_second_silence') {
            silenceStateRef.current = 'idle';

            ilLog('[Silence] → move to next question', { prevState: state });

            realtimeClientRef.current?.injectSystemMessage(
                'The candidate has been silent again and has not responded even after being asked if they want to move on. ' +
                'Move on to the next interview question now, without asking for any further confirmation.'
            );
        }
    }, []);
    // ─────────────────────────────────────────────────────────────────────────

    const handleAssistantSpeakingChange = useCallback((speaking: boolean) => {

        logInterviewFSM(
          speaking
            ? "ASSISTANT_STARTED_SPEAKING"
            : "ASSISTANT_STOPPED_SPEAKING",
        );

        setIsAISpeaking(speaking);
        if (speaking) {
            // AI started speaking — clear the thinking indicator and any pending silence timer
            setIsAIThinking(false);
            if (silenceTimerRef.current) {
                clearTimeout(silenceTimerRef.current);
                silenceTimerRef.current = null;
            }
        } else {
            if (silenceStateRef.current === "ending_interview") {
                logInterviewFSM("ENDING_INTERVIEW", {
                });
              handleEndInterview("candidate_not_ready");
              return;
            }
            else {
                logInterviewFSM("SILENCE_TIMER_STARTED", {
                timeoutMs: SILENCE_TIMEOUT_MS,
                });
                // AI stopped speaking — start the silence detection window
                if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
                silenceTimerRef.current = setTimeout(handleSilenceTimeout, SILENCE_TIMEOUT_MS);
            }
        }
    }, [handleSilenceTimeout]);

    const handleUserSpeaking = useCallback((speaking: boolean) => {

        logInterviewFSM(
          speaking ? "USER_SPEECH_STARTED" : "USER_SPEECH_STOPPED",
        );

        setIsUserSpeaking(speaking);
        if (speaking) {
            // Candidate started speaking — cancel the silence timer
            if (silenceTimerRef.current) {
                clearTimeout(silenceTimerRef.current);
                silenceTimerRef.current = null;
            }
        }
    }, []);

    const handleThinkingStart = useCallback(() => {
        setIsAIThinking(true);
    }, []);


    // Logic: Start Interview Flow
    const beginInterview = useCallback(async () => {
        console.log("+beginInterview. beingInterviewCalledRef.current = ", beginInterviewCalledRef.current);
        // ── Guard: prevent duplicate invocations (double-click, concurrent useEffect, etc.) ──
        if (beginInterviewCalledRef.current) {
            console.warn('[TRACE] beginInterview() duplicate call — ignoring to prevent recorder corruption');
            return;
        }
        beginInterviewCalledRef.current = true;

        isGreetingPhaseRef.current = true;

        interviewStateRef.current = "waiting_for_readiness";

        logInterviewFSM("INTERVIEW_STARTED");

        const session = await ensureInterviewSession();

        // ilLog("beginInterview: session ready, starting interview", {
        //     sessionId: session._id,
        //     candidateName,
        //     isVideoDisabled,
        //     selectedMic,

        // });
        if (!session?._id) {
            beginInterviewCalledRef.current = false; // allow retry
            return;
        }
        try {
            // Start capturing all console output for this session
            // sessionLogger.start();
            sessionLogger.no_logs();

            const traceId = Math.random().toString(36).slice(2, 8).toUpperCase();
            traceIdRef.current = traceId;
            ilLog(`[TRACE ${traceId}] beginInterview`, {
                sessionId: session._id,
                candidateName,
                isVideoDisabled,
                selectedMic,
            });

            setCallSeconds(0);
            setStep('interview');
            setIsInterviewStarted(true);
            setInterviewStartTime(Date.now());
            silenceStateRef.current = 'idle';
            setGreetingPhaseEnded(false);

            const liveStream = videoStreamRef.current;
            ilLog('[Audio] liveStream at beginInterview:', liveStream);
            ilLog('[Audio] audio tracks:', liveStream?.getAudioTracks());

            if (liveStream && liveStream.getAudioTracks().length > 0) {
                const micTrack = liveStream.getAudioTracks()[0];
                if (micTrack.readyState === 'ended') {
                    ilLog('[Audio] Mic track is ended — stream was stopped unexpectedly');
                    toast.error('Microphone disconnected. Please refresh and try again.');
                    return;
                }

                // ── Defensive: stop any orphaned recorders from a previous (failed) call ──
                if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
                    console.warn('[TRACE] Stopping orphaned audio recorder before creating new one');
                    try { mediaRecorderRef.current.stop(); } catch { /* ignore */ }
                }
                if (cameraRecorderRef.current && cameraRecorderRef.current.state !== 'inactive') {
                    console.warn('[TRACE] Stopping orphaned camera recorder before creating new one');
                    try { cameraRecorderRef.current.stop(); } catch { /* ignore */ }
                }
                // Always start with empty chunk arrays for this recording session
                audioChunksRef.current = [];
                cameraChunksRef.current = [];

                const audioCtx = new AudioContext({ sampleRate: 48000 });
                const destination = audioCtx.createMediaStreamDestination();
                audioContextRef.current = audioCtx;
                audioDestinationRef.current = destination;

                // Browsers may create AudioContext in "suspended" state when called
                // inside an async handler (far from the original user gesture). Force
                // resume so audio nodes immediately start processing.
                if (audioCtx.state === 'suspended') {
                    await audioCtx.resume();
                    ilLog('[Audio] AudioContext resumed from suspended state');
                }

                const micSource = audioCtx.createMediaStreamSource(liveStream);
                micSource.connect(destination);
                ilLog('[Audio] Mic connected to recorder destination');

                // If the AI remote stream arrived before the AudioContext was ready
                // (race condition), connect it now so it is captured from the start.
                if (pendingRemoteStreamRef.current) {
                    try {
                        if (remoteAudioSourceRef.current) {
                            try { remoteAudioSourceRef.current.disconnect(); } catch { /* ignore */ }
                        }
                        const lateRemoteSource = audioCtx.createMediaStreamSource(pendingRemoteStreamRef.current);
                        lateRemoteSource.connect(destination);
                        remoteAudioSourceRef.current = lateRemoteSource;
                        ilLog('[Audio] ✅ Pending AI remote audio connected retroactively');
                    } catch (err) {
                        console.error('[Audio] Failed to connect pending remote stream', err);
                    }
                }

                const mimeType = getSupportedAudioMimeType();
                ilLog("mimeType = ", mimeType);

                if (!mimeType) {
                    throw new Error("No supported audio recording format");
                }

                ilLog(`[TRACE ${traceId}] AUDIO creating recorder`, { mimeType });
                const recorder = new MediaRecorder(destination.stream, {
                    mimeType,
                });

                // const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
                //     ? 'audio/webm;codecs=opus'
                //     : 'audio/webm';

                // const recorder = new MediaRecorder(destination.stream, { mimeType });

                audioMimeTypeRef.current = recorder.mimeType || mimeType;
                ilLog(`[TRACE ${traceId}] AUDIO recorder created`, {
                    recorderExists: !!recorder,
                    state: recorder.state,
                    mimeType: recorder.mimeType,
                });

                recorder.onstart = () => { ilLog(`[TRACE ${traceId}] AUDIO onstart`, {}); };
                recorder.onstop = () => { ilLog(`[TRACE ${traceId}] AUDIO onstop`, {}); };
                recorder.ondataavailable = (e) => {
                    if (e.data.size > 0) {
                        audioChunksRef.current.push(e.data);
                        // ilLog(`[TRACE ${traceId}] AUDIO chunk`, {
                        //     size: e.data.size,
                        //     currentChunkCount: audioChunksRef.current.length,
                        // });
                    }
                };
                recorder.onerror = (e) => {
                    console.error(`[TRACE ${traceId}] AUDIO onerror`, e);
                    ilLog(`[TRACE ${traceId}] AUDIO onerror`, e);
                };

                console.log({
                    userAgent: navigator.userAgent,
                    mediaRecorder: !!window.MediaRecorder,
                    audioWebm: MediaRecorder.isTypeSupported("audio/webm"),
                    audioWebmOpus: MediaRecorder.isTypeSupported("audio/webm;codecs=opus"),
                    videoWebm: MediaRecorder.isTypeSupported("video/webm"),
                    videoVp8: MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus"),
                    videoVp9: MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus"),
                    videoMp4: MediaRecorder.isTypeSupported("video/mp4"),
                });

                ilLog(`[TRACE ${traceId}] AUDIO calling start()`, {});
                recorder.start(1000);
                ilLog(`[TRACE ${traceId}] AUDIO start() complete`, { state: recorder.state });

                // Camera video recording
                if (!isVideoDisabled && liveStream.getVideoTracks().length > 0) {
                    const cameraMimeType = getSupportedVideoMimeType();
                    ilLog("cameraMimeType = ", cameraMimeType);

                    if (!cameraMimeType) {
                        throw new Error("No supported video recording format");
                    }

                    const cameraCompositeStream =
                        new MediaStream([
                            ...liveStream.getVideoTracks(),
                            ...destination.stream.getAudioTracks(),
                        ]);

                    ilLog(`[TRACE ${traceId}] CAMERA creating recorder`, { mimeType: cameraMimeType });
                    const cameraRecorder = new MediaRecorder(
                        cameraCompositeStream,
                        {
                            mimeType: cameraMimeType,
                        },
                    );
                    // const cameraMimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
                    //     ? 'video/webm;codecs=vp9,opus'
                    //     : MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
                    //         ? 'video/webm;codecs=vp8,opus'
                    //         : 'video/webm';

                    // Combine camera video with the mixed audio bus (mic + AI).
                    // liveStream alone only has the candidate's mic; destination.stream
                    // is the AudioContext destination that receives both mic (connected
                    // above) and the AI remote audio (connected later in handleRemoteAudioStream).

                    // const cameraRecorder = new MediaRecorder(cameraCompositeStream, { mimeType: cameraMimeType, videoBitsPerSecond: 400_000 });
                    ilLog(`[TRACE ${traceId}] CAMERA recorder created`, {
                        recorderExists: !!cameraRecorder,
                        state: cameraRecorder.state,
                        mimeType: cameraRecorder.mimeType,
                    });

                    cameraRecorder.onstart = () => { ilLog(`[TRACE ${traceId}] CAMERA onstart`, {}); };
                    cameraRecorder.onstop = () => { ilLog(`[TRACE ${traceId}] CAMERA onstop`, {}); };
                    cameraRecorder.ondataavailable = (e) => {
                        if (e.data.size > 0) {
                            cameraChunksRef.current.push(e.data);
                            // ilLog(`[TRACE ${traceId}] CAMERA chunk`, {
                            //     size: e.data.size,
                            //     currentChunkCount: cameraChunksRef.current.length,
                            // });
                        }
                    };
                    cameraRecorder.onerror = (e) => {
                        console.error(`[TRACE ${traceId}] CAMERA onerror`, e);
                        ilLog(`[TRACE ${traceId}] CAMERA onerror`, e);
                    };
                    ilLog(`[TRACE ${traceId}] CAMERA calling start()`, {});
                    cameraRecorder.start(1000);
                    ilLog(`[TRACE ${traceId}] CAMERA start() complete`, { state: cameraRecorder.state });
                    cameraRecorderRef.current = cameraRecorder;
                    ilLog('[CameraVideo] Recording started', {});
                }
                mediaRecorderRef.current = recorder;
                recordingStartTimeRef.current = Date.now();
                ilLog('[Audio] Recording started (mic + AI mixed via AudioContext)', {});

                // ── 30s recorder health check ─────────────────────────────────
                if (traceHealthTimerRef.current) clearInterval(traceHealthTimerRef.current);
                traceHealthTimerRef.current = setInterval(() => {
                    ilLog(`[TRACE ${traceId}] RECORDER HEALTH`, {
                        audioRecorderExists: !!mediaRecorderRef.current,
                        audioState: mediaRecorderRef.current?.state,
                        audioChunks: audioChunksRef.current.length,
                        cameraRecorderExists: !!cameraRecorderRef.current,
                        cameraState: cameraRecorderRef.current?.state,
                        cameraChunks: cameraChunksRef.current.length,
                    });
                }, 30_000);
            } else {
                ilLog('[Audio] No live audio tracks available — skipping recording', {});
            }

            await runOrQueueMutation('start-interview', startInterview, {
                recordId: session._id,
                candidateName: candidateName.trim()
            });

            const firstQuestion = await conversationManager?.askNextQuestion();
            if (firstQuestion) {
                setCurrentQuestion(firstQuestion);
                const questionText = interviewData?.interviewQuestions?.[0]?.question || firstQuestion;
                setCurrentQuestionText(questionText);

                logInterviewFSM('ACTIVE_QUESTION_CHANGED', {
                        source: 'beginInterview: if first question: Line 1918',
                        nextQuestionIndex: 0,
                });
                setCurrentActiveQuestionIndex(0);
                silenceCountRef.current = 0;

                logInterviewFSM("SILENCE_COUNTER_RESET", {
                    reason: "first_question",
                });

                logInterviewFSM('ACTIVE_QUESTION_REF_CHANGED', {
                    source: 'beginInterview: if first question: Line 1924',
                    nextQuestionIndex: 0,
                });
                activeQuestionIndexRef.current = 0;

                setAskedQuestions(prev => {
                    const exists = prev.some(q => q.questionIndex === 0);
                    if (exists) return prev;
                    return [...prev, {
                        question: questionText,
                        questionIndex: 0,
                        timestamp: Date.now()
                    }];
                });
            }
        } catch (err) {
            beginInterviewCalledRef.current = false; // allow retry after failure
            console.error('Failed to start interview session', err);
            toast.error('Failed to start interview session', { description: err instanceof Error ? err.message : String(err) });
        }
    }, [candidateName, conversationManager, ensureInterviewSession, runOrQueueMutation, startInterview]);


    // const handleStartCountdown = useCallback(() => {
    //     if (isInterviewStarted) return;
    //     const ctx = new AudioContext();
    //     if (ctx.state === 'suspended') {
    //         ctx.resume().then(() => console.log('[Audio] AudioContext unlocked'));
    //     }
    //     setCountdown(3);
    //     setStep('countdown');
    //     let count = 3;
    //     const interval = setInterval(() => {
    //         count--;
    //         setCountdown(count);
    //         if (count === 0) {
    //             clearInterval(interval);
    //             beginInterview();
    //         }
    //     }, 1000);
    // }, [beginInterview, isInterviewStarted]);


    const handleStartCountdown = useCallback(() => {
        if (isInterviewStarted) return;
        // Unlock browser audio autoplay, then immediately close — no persistent context needed
        const ctx = new AudioContext();
        if (ctx.state === 'suspended') {
            ctx.resume().then(() => console.log('[Audio] AudioContext unlocked'));
        }
        setCountdown(3);
        setStep('countdown');
        let count = 3;
        const interval = setInterval(() => {
            count--;
            setCountdown(count);
            if (count === 0) {
                clearInterval(interval);
                countdownIntervalRef.current = null;
                beginInterview();
            }
        }, 1000);
        countdownIntervalRef.current = interval;
    }, [beginInterview, isInterviewStarted]);

    useEffect(() => {
        const maybeValidate = async () => {
            if (!shouldAutoStart || !tokenParam || autoStartValidated || loading) return;
            setAutoStartError(null);
            setAutoStarting(true);
            try {
                // TODO: Avoid axios.get here. Use proper api route in the future. This is just a temporary solution to validate the shortlink token and interviewId.
                const response = await axios.get('/api/validate-shortlink', {
                    params: { token: tokenParam, interviewId },
                });

                if (!response.data?.valid) {
                    setAutoStartError('We could not validate this interview link. Please request a new one.');
                    return;
                }

                setAutoStartValidated(true);
            } catch (error) {
                console.error('Auto start validation failed', error);
                setAutoStartError('Could not validate the interview link.');
            } finally {
                setAutoStarting(false);
            }
        };

        maybeValidate();
    }, [shouldAutoStart, tokenParam, interviewId, loading, autoStartValidated, candidateName]);

    useEffect(() => {
        let timer: ReturnType<typeof setInterval> | null = null;
        if (step === 'interview') {
            timer = setInterval(() => {
                setCallSeconds(prev => prev + 1);
            }, 1000);
        }
        return () => {
            if (timer) {
                clearInterval(timer);
            }
        };
    }, [step]);

    // Flush buffered debug logs to the DB every 30 s while the interview is running.
    // This ensures logs are persisted even if the page closes unexpectedly.
    useEffect(() => {
        if (step !== 'interview' || !sessionId) return;
        const timer = setInterval(() => { flushLogs(); }, 30_000);
        return () => clearInterval(timer);
    }, [step, sessionId, flushLogs]);

    const formatCallDuration = (seconds: number) => {
        const mins = Math.floor(seconds / 60);
        const secs = seconds % 60;
        return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    };

    const saveQAPairSafe = useCallback(
        async (payload: { recordId: Id<'InterviewSessionTable'>; question: string; answer: string; questionIndex: number }) => {
            try {
                await runOrQueueMutation('save-qa-pair', saveQAPair, payload);
            } catch (err) {
                console.error('Failed to save QA pair', err);
            }
        },
        [runOrQueueMutation, saveQAPair]
    );

    const saveAnswerWithTimingSafe = useCallback(
        async (payload: {
            interviewId: string;
            questionText: string;
            answerText: string;
            questionIndex: number;
            startTime: number;
            endTime: number;
            duration: number;
        }) => {
            try {
                await runOrQueueTask('save-answer-timing', () => saveAnswerWithTiming(payload));
            } catch (err) {
                console.error('Failed to save answer timing', err);
            }
        },
        [runOrQueueTask]
    );

    // ─── Detects if the AI's text is asking one of the predefined main questions ───
    // Returns the matched question index, or null if it's a follow-up/other speech.
    function detectMainQuestionIndex(
        text: string,
        questions: Array<{ question: string }>
    ): number | null {
        if (!text || !questions.length) return null;
        const textNorm = text.toLowerCase();
        let bestMatch = { index: -1, score: 0 };

        for (let i = 0; i < questions.length; i++) {
            // Use only significant words (length ≥ 5) to avoid noise from common short words
            const qWords = questions[i].question
                .toLowerCase()
                .split(/\s+/)
                .filter(w => w.length >= 5);

            if (qWords.length === 0) continue;

            const matchCount = qWords.filter(w => textNorm.includes(w)).length;
            const score = matchCount / qWords.length;

            if (score > bestMatch.score) {
                bestMatch = { index: i, score };
            }
        }

        // Require at least 40% of significant words to match
        return bestMatch.score >= 0.4 ? bestMatch.index : null;
    }

    const stopAndUploadAudio = useCallback(async (shouldUpload = true) => {
        ilLog("stopAndUploadAudio: called", {
            alreadyUploaded: audioUploadedRef.current,
            recorderState: mediaRecorderRef.current?.state,
            chunkCount: audioChunksRef.current.length,
            sessionId,
            shouldUpload,
        });

        const _traceId = traceIdRef.current;
        if (audioUploadedRef.current) return; // already handled, skip
        if (!mediaRecorderRef.current || mediaRecorderRef.current.state === "inactive") {
            if (audioContextRef.current?.state !== "closed") {
                audioContextRef.current?.close().catch(() => { });
            }
            audioContextRef.current = null;
            audioDestinationRef.current = null;
            if (aiAnalyserCtxRef.current) {
                aiAnalyserCtxRef.current.close().catch(() => { });
                aiAnalyserCtxRef.current = null;
            }
            audioUploadedRef.current = true;
            audioChunksRef.current = [];
            return;
        }
        if (!sessionId) return;

        audioUploadedRef.current = true;
        ilLog(`[TRACE ${_traceId}] AUDIO upload starting`, {
            chunkCount: audioChunksRef.current.length,
        });

        try {
            const stopPromise = new Promise<void>((resolve) => {
                mediaRecorderRef.current!.onstop = () => resolve();
            });
            mediaRecorderRef.current.stop();
            await stopPromise;

            const totalDurationMs = recordingStartTimeRef.current
                ? Date.now() - recordingStartTimeRef.current
                : 0;

            ilLog("stopAndUploadAudio: recorder stopped, packaging blob...", {
                chunkCount: audioChunksRef.current.length,
                durationMs: totalDurationMs
            });
            if (audioContextRef.current?.state !== "closed") {
                audioContextRef.current?.close().catch(() => { });
            }
            audioContextRef.current = null;
            audioDestinationRef.current = null;
            if (aiAnalyserCtxRef.current) {
                aiAnalyserCtxRef.current.close().catch(() => { });
                aiAnalyserCtxRef.current = null;
            }

            if (!shouldUpload) {
                audioChunksRef.current = [];
                return;
            }

            const mimeType = audioMimeTypeRef.current || mediaRecorderRef.current.mimeType || "audio/webm";
            let audioBlob = new Blob(audioChunksRef.current, { type: mimeType });
            ilLog(`[TRACE ${_traceId}] AUDIO blob created`, {
                size: audioBlob.size,
                type: audioBlob.type,
            });

            if (mimeType.includes("webm") && totalDurationMs > 0) {
                try {
                    // Dynamically import to keep client bundle splitting optimized
                    const { default: ysFixWebmDuration } = await import("fix-webm-duration");

                    audioBlob = await new Promise<Blob>((resolve) => {
                        ysFixWebmDuration(audioBlob, totalDurationMs, (fixedBlob) => {
                            resolve(fixedBlob);
                        });
                    });
                    ilLog("stopAndUploadAudio: WebM duration metadata injected successfully.", {});
                } catch (metadataError) {
                    ilLog('Failed to fix WebM duration metadata', metadataError);
                    // Fallback: don't break the app, just keep the original blob
                }
            }
            if (audioBlob.size > 0) {
                await runOrQueueTask("upload-audio", async () => {
                    const audioExt = mimeType.includes('ogg') ? '.ogg' : mimeType.includes('mp4') ? '.mp4' : '.webm';
                    ilLog(`[TRACE ${_traceId}] AUDIO uploading`, {
                        sizeMB: (audioBlob.size / 1024 / 1024).toFixed(2),
                    });
                    const uploadedAudioUrl = await uploadToBackblaze(
                        audioBlob,
                        `interview-${sessionId}-audio${audioExt}`,
                        interviewData!._id,
                        sessionId!
                    );
                    ilLog(`[TRACE ${_traceId}] AUDIO upload success`, { url: uploadedAudioUrl });
                    ilLog("stopAndUploadAudio: audio uploaded", {
                        sessionId,
                        url: "(stored via saveRecordingUrlsMutation)",
                    });
                    await saveRecordingUrlsMutation({
                        sessionId: sessionId!,
                        audioUrl: uploadedAudioUrl,
                    });
                });
            }
        } catch (err) {
            console.error(`[TRACE ${_traceId}] AUDIO upload failed`, err);
            ilLog('[Audio] stopAndUploadAudio failed', err);
            audioUploadedRef.current = false; // allow retry on next attempt
        }
    }, [generateAudioUploadUrl, runOrQueueTask, saveAudioRecording, sessionId]);


    const stopAndUploadCameraVideo = useCallback(async (shouldUpload = true) => {
        ilLog("stopAndUploadCameraVideo: called", {
            alreadyUploaded: cameraVideoUploadedRef.current,
            recorderState: cameraRecorderRef.current?.state,
            chunkCount: cameraChunksRef.current.length,
            sessionId,
            shouldUpload,
        });
        const _traceId = traceIdRef.current;
        if (cameraVideoUploadedRef.current) return;
        if (isVideoDisabled) return;
        if (!cameraRecorderRef.current || cameraRecorderRef.current.state === 'inactive') {
            cameraVideoUploadedRef.current = true;
            cameraChunksRef.current = [];
            return;
        }
        if (!sessionId) return;

        cameraVideoUploadedRef.current = true;
        ilLog(`[TRACE ${_traceId}] CAMERA upload starting`, {
            chunkCount: cameraChunksRef.current.length,
        });

        try {
            const stopPromise = new Promise<void>((resolve) => {
                cameraRecorderRef.current!.onstop = () => resolve();
            });
            cameraRecorderRef.current.stop();
            await stopPromise;
            ilLog("stopAndUploadCameraVideo: blob ready", {
                sizeMB: (cameraChunksRef.current.reduce((s, c) => s + c.size, 0) / 1024 / 1024).toFixed(2),
            });

            if (!shouldUpload) {
                cameraChunksRef.current = [];
                return;
            }

            const mimeType = cameraRecorderRef.current.mimeType || 'video/webm';
            let cameraBlob = new Blob(cameraChunksRef.current, { type: mimeType });
            ilLog(`[TRACE ${_traceId}] CAMERA blob created`, {
                size: cameraBlob.size,
                type: cameraBlob.type,
            });

            // Inject duration metadata for WebM files so players can seek/display correctly
            if (mimeType.includes('webm') && recordingStartTimeRef.current) {
                const totalDurationMs = Date.now() - recordingStartTimeRef.current;
                if (totalDurationMs > 0) {
                    try {
                        const { default: ysFixWebmDuration } = await import("fix-webm-duration");
                        cameraBlob = await new Promise<Blob>((resolve) => {
                            ysFixWebmDuration(cameraBlob, totalDurationMs, (fixedBlob) => resolve(fixedBlob));
                        });
                        ilLog(`[TRACE ${_traceId}] CAMERA WebM duration metadata injected`, { durationMs: totalDurationMs });
                    } catch (metadataError) {
                        ilLog('[CameraVideo] Failed to fix WebM duration metadata — uploading original', metadataError);
                    }
                }
            }

            if (cameraBlob.size > 0) {
                await runOrQueueTask('upload-camera-video', async () => {
                    const cameraExt = mimeType.includes('ogg') ? '.ogg' : mimeType.includes('mp4') ? '.mp4' : '.webm';
                    ilLog(`[TRACE ${_traceId}] CAMERA uploading`, {
                        sizeMB: (cameraBlob.size / 1024 / 1024).toFixed(2),
                    });
                    const uploadedCameraVideoUrl = await uploadToBackblaze(
                        cameraBlob,
                        `interview-${sessionId}-candidate${cameraExt}`,
                        interviewData!._id,
                        sessionId!
                    );
                    ilLog(`[TRACE ${_traceId}] CAMERA upload success`, { url: uploadedCameraVideoUrl });
                    await saveRecordingUrlsMutation({
                        sessionId: sessionId!,
                        candidateVideoUrl: uploadedCameraVideoUrl,
                    });
                });
            }
        } catch (err) {
            console.error(`[TRACE ${_traceId}] CAMERA upload failed`, err);
            ilLog('[CameraVideo] stopAndUploadCameraVideo failed', err);
            cameraVideoUploadedRef.current = false;
        }
    }, [isVideoDisabled, runOrQueueTask, sessionId, interviewData, saveRecordingUrlsMutation]);

    const ensureScreenCanvas = useCallback((stream: MediaStream) => {
        if (!screenCanvasRef.current) {
            screenCanvasRef.current = document.createElement('canvas');
        }

        const track = stream.getVideoTracks()[0];
        const settings = track?.getSettings?.() ?? {};
        const rawWidth = settings.width && settings.width > 0 ? settings.width : 1280;
        const rawHeight = settings.height && settings.height > 0 ? settings.height : 720;
        // Cap to 1280×720 to keep file sizes manageable
        const MAX_W = 960;
        const MAX_H = 540;
        const scale = Math.min(1, MAX_W / rawWidth, MAX_H / rawHeight);
        const width = Math.round(rawWidth * scale);
        const height = Math.round(rawHeight * scale);

        screenCanvasRef.current.width = width;
        screenCanvasRef.current.height = height;
        screenCanvasCtxRef.current = screenCanvasRef.current.getContext('2d');
        return screenCanvasRef.current;
    }, []);

    const stopScreenDrawing = useCallback(() => {
        if (screenDrawFrameRef.current !== null) {
            cancelAnimationFrame(screenDrawFrameRef.current);
            screenDrawFrameRef.current = null;
        }
        if (screenSourceVideoRef.current) {
            screenSourceVideoRef.current.pause();
            screenSourceVideoRef.current.srcObject = null;
            screenSourceVideoRef.current = null;
        }
    }, []);

    const startScreenDrawing = useCallback(async (stream: MediaStream) => {
        const canvas = ensureScreenCanvas(stream);
        const ctx = screenCanvasCtxRef.current;
        if (!ctx) return;

        stopScreenDrawing();

        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.autoplay = true;
        video.srcObject = stream;
        screenSourceVideoRef.current = video;

        const draw = () => {
            const currentCanvas = screenCanvasRef.current;
            const currentCtx = screenCanvasCtxRef.current;
            if (!currentCanvas || !currentCtx) return;

            if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
                currentCtx.drawImage(video, 0, 0, currentCanvas.width, currentCanvas.height);
            } else {
                currentCtx.fillStyle = '#000000';
                currentCtx.fillRect(0, 0, currentCanvas.width, currentCanvas.height);
            }

            screenDrawFrameRef.current = requestAnimationFrame(draw);
        };

        await video.play().catch(() => { });
        draw();
        return canvas;
    }, [ensureScreenCanvas, stopScreenDrawing]);

    const ensureCanvasRecorder = useCallback(() => {
        const canvas = screenCanvasRef.current;
        if (!canvas) return null;

        if (!screenCanvasStreamRef.current) {
            screenCanvasStreamRef.current = canvas.captureStream(15);
        }

        if (!screenRecorderRef.current) {
            const recorder = new MediaRecorder(screenCanvasStreamRef.current, {
                mimeType: screenMimeTypeRef.current,
                videoBitsPerSecond: 500_000,
            });
            screenChunksRef.current = [];
            recorder.ondataavailable = (e) => {
                if (e.data.size > 0) screenChunksRef.current.push(e.data);
            };
            recorder.onstop = () => {
                screenStopResolveRef.current?.();
                screenStopResolveRef.current = null;
            };
            recorder.onerror = (e) => console.error('[Screen] Recorder error:', e);
            screenRecorderRef.current = recorder;
        }

        return screenRecorderRef.current;
    }, []);

    const clearScreenShareState = useCallback((options: {
        stopTracks: boolean;
        preserveRecording?: boolean;
        promptResume?: boolean;
    }) => {
        const { stopTracks, preserveRecording = false, promptResume = false } = options;

        if (stopTracks) {
            screenStreamRef.current?.getTracks().forEach((track) => track.stop());
        }

        if (!preserveRecording) {
            if (screenRecorderRef.current && screenRecorderRef.current.state !== 'inactive') {
                screenRecorderRef.current.stop();
            }
            screenChunksRef.current = [];
        }

        stopScreenDrawing();
        screenCanvasStreamRef.current = null;
        screenStreamRef.current = null;
        screenRecorderRef.current = null;
        screenUploadedRef.current = false;
        screenStopResolveRef.current = null;
        setScreenShareGranted(false);
        setScreenShareNeedsResume(promptResume);
    }, [stopScreenDrawing]);

    const startScreenRecording = useCallback(async () => {
        try {
            const stream = await navigator.mediaDevices.getDisplayMedia({
                video: { displaySurface: 'monitor' } as any,
                audio: false,
            });

            screenStreamRef.current = stream;
            setScreenShareNeedsResume(false);
            screenStopResolveRef.current = null;
            screenMimeTypeRef.current = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
                ? 'video/webm;codecs=vp9'
                : 'video/webm';

            // If the user stops sharing from the browser's native UI during the interview,
            // surface the custom resume/end modal in the interview UI.
            stream.getVideoTracks()[0]?.addEventListener('ended', () => {
                if (screenUploadedRef.current) return;
                if (stepRef.current !== 'interview') return;

                if (screenRecorderRef.current?.state === 'recording') {
                    screenRecorderRef.current.pause();
                }
                stopScreenDrawing();
                screenStreamRef.current?.getTracks().forEach((track) => track.stop());
                screenStreamRef.current = null;
                setScreenShareGranted(false);
                setScreenShareNeedsResume(true);
            });

            await startScreenDrawing(stream);

            const recorder = ensureCanvasRecorder();
            if (!recorder) throw new Error('Unable to initialize screen recorder');
            if (recorder.state === 'inactive') {
                recorder.start(1000);
            } else if (recorder.state === 'paused') {
                recorder.resume();
            }

            setScreenShareGranted(true);
            console.log('[Screen] Screen recording started');
        } catch (err: any) {
            if (err?.name !== 'NotAllowedError') {
                toast.error('Failed to start screen recording. Please try again.');
                console.error('Failed to start screen recording', err);
            }
            console.error('[Screen] getDisplayMedia failed:', err);
        }
    }, [ensureCanvasRecorder, startScreenDrawing, stopScreenDrawing]);

    const stopAndUploadScreen = useCallback(async (shouldUpload = true) => {
        ilLog("stopAndUploadScreen: called", {
            alreadyUploaded: screenUploadedRef.current,
            recorderState: screenRecorderRef.current?.state,
            chunkCount: screenChunksRef.current.length,
            sessionId,
            shouldUpload,
        });
        if (screenUploadedRef.current) return;
        if (!screenRecorderRef.current && screenChunksRef.current.length === 0 && !screenStreamRef.current) return;
        if (!sessionId) return;

        screenUploadedRef.current = true;

        try {
            const recorder = screenRecorderRef.current;
            if (recorder && recorder.state !== 'inactive') {
                const stopPromise = new Promise<void>((resolve) => {
                    screenStopResolveRef.current = resolve;
                });
                recorder.stop();
                await stopPromise;
            }


            stopScreenDrawing();
            screenStreamRef.current?.getTracks().forEach(track => track.stop());
            screenStreamRef.current = null;
            screenCanvasStreamRef.current = null;

            if (!shouldUpload) {
                screenChunksRef.current = [];
                clearScreenShareState({
                    stopTracks: false,
                    preserveRecording: false,
                    promptResume: false,
                });
                return;
            }
            ilLog("stopAndUploadScreen: blob ready", {
                sizeMB: (screenChunksRef.current.reduce((s, c) => s + c.size, 0) / 1024 / 1024).toFixed(2),
            });

            const mimeType = recorder?.mimeType || screenMimeTypeRef.current || 'video/webm';
            const screenBlob = new Blob(screenChunksRef.current, { type: mimeType });

            if (screenBlob.size > 0) {
                await runOrQueueTask('upload-screen', async () => {
                    const uploadedVideoUrl = await uploadToBackblaze(
                        screenBlob,
                        `interview-${sessionId}-video.webm`,
                        interviewData!._id,
                        sessionId!
                    );

                    await saveRecordingUrlsMutation({
                        sessionId: sessionId!,
                        videoUrl: uploadedVideoUrl,
                    });
                });
                ilOk("stopAndUploadScreen: screen video uploaded", { sessionId });

            }
            clearScreenShareState({
                stopTracks: false,
                preserveRecording: false,
                promptResume: false,
            });

        } catch (err) {
            console.error('[Screen] stopAndUploadScreen failed:', err);
            screenUploadedRef.current = false;
        }
    }, [clearScreenShareState, generateScreenUploadUrl, runOrQueueTask, saveScreenRecording, sessionId, stopScreenDrawing]);

    const handleConfirmExit = async () => {
        setShowExitConfirm(false);
        if (step === 'countdown') {
            if (countdownIntervalRef.current) {
                clearInterval(countdownIntervalRef.current);
                countdownIntervalRef.current = null;
            }
            // Stop screen recording without uploading — user is going back
            clearScreenShareState({
                stopTracks: true,
                preserveRecording: false,
                promptResume: false,
            });
            setStep('audio-check');
        } else {
            await handleEndInterview();
        }
    };

    const validateLandingForm = () => {
        const nextNameError = candidateName.trim() ? '' : 'Please enter your name';
        const trimmedEmail = candidateEmail.trim();
        const nextEmailError = trimmedEmail
            ? EMAIL_REGEX.test(trimmedEmail)
                ? ''
                : 'Please enter a valid email address'
            : 'Please enter your email';

        setCandidateNameError(nextNameError);
        setCandidateEmailError(nextEmailError);

        if (nextNameError || nextEmailError) {
            toast.error(nextNameError || nextEmailError);
            return false;
        }
        return true;
    };


    const submitFeedback = async (rating: number, text: string) => {
        setFeedbackLoading(true);
        try {
            // Save only user's feedback to Convex
            const userFeedbackData = {
                userFeedback: text || '',
                userRating: rating || 0
            };

            if (interviewData?._id) {
                try {
                    await runOrQueueMutation('update-feedback', updateFeedback, {
                        recordId: sessionId!,
                        feedback: userFeedbackData
                    });
                    console.log('User feedback saved to Convex:', userFeedbackData);
                    toast.success('Thank you for your feedback!');
                } catch (updateErr) {
                    console.error('Failed to store user feedback', updateErr);
                    toast.error('We saved your interview, but storing feedback was delayed.');
                }
            }
        } catch (err) {
            console.error('Failed to save feedback', err);
            toast.error('Failed to save feedback. Please try again.');
        } finally {
            setFeedbackLoading(false);
            setStep('thank-you');
        }
    };

    const appendTranscriptSafe = useCallback(
        async (role: "candidate" | "interviewer", text: string) => {
            if (!sessionId) return;
            const cleanText = normalizeSpeakerTurnText(text, candidateName)?.trim();
            if (!cleanText) return;

            const normalizeTranscript = (t: string) =>
                t.toLowerCase()
                    .replace(/[^\p{L}\p{N}\s]/gu, " ")
                    .replace(/\s+/g, " ")
                    .trim();

            const existing = localTranscriptRef.current;
            const normalizedIncoming = normalizeTranscript(cleanText);
            const last = existing[existing.length - 1];
            const timestamp = Date.now();

            // Guardrail 1: Drop exact duplicate consecutive entries
            if (
                last &&
                last.role === role &&
                normalizeTranscript(last.text) === normalizedIncoming
            ) {
                return;
            }

            // Standard turn insertion push
            localTranscriptRef.current.push({
                role,
                text: cleanText,
                timestamp,
            });
        },
        [candidateName, sessionId]
    );

    const queueCandidateTranscriptFragment = useCallback((text: string) => {
        if (!shouldStoreCandidateFragment(text)) {
            return;
        }

        const fragmentNorm = normalizeTranscriptText(text);
        if (!fragmentNorm || fragmentNorm === lastCandidateFragmentNormRef.current) {
            return;
        }

        if (
            candidateTranscriptBuffer.current &&
            !candidateTranscriptBuffer.current.endsWith(' ') &&
            !text.startsWith(' ')
        ) {
            candidateTranscriptBuffer.current += ' ';
        }
        candidateTranscriptBuffer.current += text;

        // Candidate spoke, reset silence counter to 0
        if (text.trim().length > 0) {
          silenceCountRef.current = 0;

          logInterviewFSM("USER_SPOKE_RESET_SILENCE", {
            reason: "user_spoke",
            oldSilenceCount: silenceCountRef.current,
          });
        }

        lastCandidateFragmentNormRef.current = fragmentNorm;
    }, []);

    const flushCandidateTranscriptBuffer = useCallback(async () => {
        const pending = normalizeSpeakerTurnText(candidateTranscriptBuffer.current, candidateName);
        if (!pending.trim()) return;

        const pendingNorm = normalizeTranscriptText(pending);
        if (pendingNorm && pendingNorm === lastStoredCandidateNormRef.current) {
            candidateTranscriptBuffer.current = '';
            return;
        }

        await appendTranscriptSafe("candidate", pending);
        lastStoredCandidateNormRef.current = pendingNorm;
        candidateTranscriptBuffer.current = '';
    }, [appendTranscriptSafe, candidateName]);

    const flushInterviewerQuestionTurn = useCallback(async (text: string) => {
        const finalAssistantText = normalizeSpeakerTurnText(text, candidateName);
        if (!finalAssistantText) return;

        await flushCandidateTranscriptBuffer();
        await appendTranscriptSafe("interviewer", finalAssistantText);
    }, [appendTranscriptSafe, candidateName, flushCandidateTranscriptBuffer]);

    const uploadTranscriptJson = useCallback(async () => {

        ilLog("uploadTranscriptJson: called", {
            alreadyUploaded: transcriptUploadedRef.current,
            sessionId,
            turnCount: localTranscriptRef.current.length,
        });

        if (transcriptUploadedRef.current) return;

        if (!sessionId || localTranscriptRef.current.length === 0) {
            console.warn('[Transcript] No transcript turns recorded to upload.');
            return;
        }

        transcriptUploadedRef.current = true;

        try {
            console.log('[Transcript] Packaging local array into JSON blob...');

            // 1. Grab data directly from the client memory array
            const jsonString = JSON.stringify(localTranscriptRef.current, null, 2);
            const transcriptBlob = new Blob([jsonString], { type: 'application/json' });

            ilLog("uploadTranscriptJson: JSON blob ready", {
                turnCount: localTranscriptRef.current.length,
                sizeBytes: JSON.stringify(localTranscriptRef.current).length,
                preview: localTranscriptRef.current.slice(0, 2),
            });

            await runOrQueueTask('upload-transcript', async () => {
                // 2. Request a signed URL and push directly to Backblaze
                const uploadedTranscriptUrl = await uploadToBackblaze(
                    transcriptBlob,
                    'transcript.json',
                    interviewData!._id,
                    sessionId!
                );

                // 3. Store only the string URL in Convex
                await saveRecordingUrlsMutation({
                    sessionId: sessionId!,
                    transcriptUrl: uploadedTranscriptUrl,
                });

                console.log('[Transcript] ✅ Saved JSON pointer reference to Convex:', uploadedTranscriptUrl);
            });
        } catch (err) {
            console.error('[Transcript] Failed to handle JSON upload', err);
            transcriptUploadedRef.current = false;
        }
    }, [interviewData, runOrQueueTask, sessionId]);

    const handleEndInterview = useCallback(async (reason: 'normal' | 'candidate_not_ready' = 'normal') => {
        console.log("handleEndInterview: called", { reason });
        interviewStateRef.current = "interview_complete";

        logInterviewFSM("INTERVIEW_ENDED");

        const _traceId = traceIdRef.current;
        ilLog(`[TRACE ${_traceId}] END INTERVIEW`, {
            audioChunks: audioChunksRef.current.length,
            cameraChunks: cameraChunksRef.current.length,
            audioRecorderExists: !!mediaRecorderRef.current,
            cameraRecorderExists: !!cameraRecorderRef.current,
            audioState: mediaRecorderRef.current?.state,
            cameraState: cameraRecorderRef.current?.state,
        });
        // Clear health check timer
        if (traceHealthTimerRef.current) {
            clearInterval(traceHealthTimerRef.current);
            traceHealthTimerRef.current = null;
        }
        ilLog("handleEndInterview: called", {
            isShortInterview: getInterviewDurationSeconds() < 30,
            durationSeconds: getInterviewDurationSeconds(),
            sessionId,
            qaPairsCount: qaPairs.length,
            answeredCount: answeredQuestions.length,
            timestamp: new Date().toISOString(),
        });
        if (endingInterviewRef.current) return;
        endingInterviewRef.current = true;

        if (isEndingInterviewRef.current) return;
        isEndingInterviewRef.current = true;

        try {
            const durationSecs = getInterviewDurationSeconds();
            // Use answeredQuestions state (set on every detected answer) rather than
            // answeredQuestionsCountRef which only updates when the AI advances to the next question.
            const answeredCount = Math.max(answeredQuestions.length, answeredQuestionsCountRef.current);
            const totalQ = interviewData?.interviewQuestions?.length ?? 0;
            const completionStatus: 'completed' | 'partially_completed' | 'abandoned' =
                durationSecs < 30 || answeredCount === 0 ? 'abandoned' :
                    totalQ > 0 && answeredCount >= totalQ ? 'completed' :
                        'partially_completed';

            const isShortInterview = durationSecs < 30;

            if (interviewerFlushTimerRef.current) {
                clearTimeout(interviewerFlushTimerRef.current);
                interviewerFlushTimerRef.current = null;
            }

            userTranscriptBuffer.current = '';

            if (aiAnimFrameRef.current !== null) {
                cancelAnimationFrame(aiAnimFrameRef.current);
                aiAnimFrameRef.current = null;
            }
            aiAnalyserRef.current = null;
            if (aiAnalyserCtxRef.current) {
                aiAnalyserCtxRef.current.close().catch(() => { });
                aiAnalyserCtxRef.current = null;
            }

            // Clear silence timer and reset state before disconnecting
            if (silenceTimerRef.current) {
                clearTimeout(silenceTimerRef.current);
                silenceTimerRef.current = null;
            }
            silenceStateRef.current = 'idle';

            if (realtimeClientRef.current) {
                realtimeClientRef.current.disconnect();
            }

            if (reason === "candidate_not_ready") {
                ilLog("handleEndInterview: candidate_not_ready");

                assistantTranscriptBuffer.current = "";
                candidateTranscriptBuffer.current = "";
                localTranscriptRef.current = [];

                transcriptUploadedRef.current = true;
                evaluationRequestedRef.current = true;

                setStep("completed");

                await Promise.all([
                    audioUploadedRef.current
                        ? Promise.resolve()
                        : stopAndUploadAudio(false),
                    cameraVideoUploadedRef.current
                        ? Promise.resolve()
                        : stopAndUploadCameraVideo(false),
                    stopAndUploadScreen(false),
                ]);

                if (interviewData?._id) {
                    const completedViaApi = await requestCompleteInterviewSession(
                        "fetch",
                        "abandoned",
                    );

                    if (!completedViaApi) {
                        await runOrQueueMutation(
                            "complete-interview",
                            completeInterview,
                            {
                                recordId: sessionId!,
                                completionStatus: "abandoned",
                            },
                        );
                    }

                    // runOrQueueTask("supabase-complete-interview", async () => {
                    //     await completeInterviewSupabase(interviewData._id);
                    // }).catch((supabaseErr) => {
                    //     console.warn("Interview not found in Supabase:", supabaseErr);
                    // });
                }

                return;
            }

            if (isShortInterview) {
                ilWarn("handleEndInterview: short interview detected — skipping upload & evaluation", {
                    durationSeconds: getInterviewDurationSeconds(),
                });
                assistantTranscriptBuffer.current = '';
                candidateTranscriptBuffer.current = '';
                localTranscriptRef.current = [];
                transcriptUploadedRef.current = true;
                evaluationRequestedRef.current = true;
                setStep('completed');
                await Promise.all([
                    audioUploadedRef.current ? Promise.resolve() : stopAndUploadAudio(false),
                    cameraVideoUploadedRef.current ? Promise.resolve() : stopAndUploadCameraVideo(false),
                    stopAndUploadScreen(false),
                ]);

                if (interviewData?._id) {
                    const completedViaApi = await requestCompleteInterviewSession("fetch", 'abandoned');
                    if (!completedViaApi) {
                        await runOrQueueMutation('complete-interview', completeInterview, { recordId: sessionId!, completionStatus: 'abandoned' });
                    }

                    // runOrQueueTask('supabase-complete-interview', async () => {
                    //     await completeInterviewSupabase(interviewData._id);
                    // }).catch(supabaseErr => {
                    //     console.warn('Interview not found in Supabase:', supabaseErr);
                    // });
                }
                return;
            }

            await flushCandidateTranscriptBuffer();
            ilLog("handleEndInterview: candidate transcript buffer flushed");

            const remainingAssistant = assistantTranscriptBuffer.current.trim();
            if (remainingAssistant) {
                await appendTranscriptSafe("interviewer", remainingAssistant);
                assistantTranscriptBuffer.current = '';
            }

            setStep('completed');

            await Promise.all([
                audioUploadedRef.current ? Promise.resolve() : stopAndUploadAudio(true),
                cameraVideoUploadedRef.current ? Promise.resolve() : stopAndUploadCameraVideo(true),
                stopAndUploadScreen(),
                uploadTranscriptJson(),
            ]);
            requestConvexEvaluationOnce();

            ilOk("handleEndInterview: all uploads complete", {
                audioUploaded: audioUploadedRef.current,
                cameraUploaded: cameraVideoUploadedRef.current,
                screenUploaded: screenUploadedRef.current,
                transcriptUploaded: transcriptUploadedRef.current,
            });

            if (interviewData?._id) {
                const completedViaApi = await requestCompleteInterviewSession("fetch", completionStatus);
                ilOk("handleEndInterview: interview session completed via API", {
                    completedViaApi,
                    completionStatus,
                    sessionId,
                });
                if (!completedViaApi) {
                    await runOrQueueMutation('complete-interview', completeInterview, { recordId: sessionId!, completionStatus });
                }

                if (interviewData?.interviewQuestions) {
                    const totalQuestions = interviewData.interviewQuestions.length;
                    const answeredIndices = new Set(qaPairs.map(qa => qa.questionIndex));

                    for (let i = 0; i < totalQuestions; i++) {
                        if (!answeredIndices.has(i)) {
                            const actualQuestion = actualQuestionTexts.get(i) ||
                                interviewData.interviewQuestions[i]?.question || 'Question';

                            const blankQAPair = {
                                question: actualQuestion,
                                answer: '',
                                questionIndex: i,
                                timestamp: Date.now()
                            };

                            setQAPairs(prev => {
                                const exists = prev.some(qa => qa.questionIndex === i);
                                if (exists) return prev;
                                return [...prev, blankQAPair];
                            });

                            saveQAPairSafe({
                                recordId: sessionId!,
                                question: actualQuestion,
                                answer: '',
                                questionIndex: i
                            });
                        }
                    }
                }

                const finalQAPairs = qaPairs.length > 0 ? [...qaPairs] : [];

                if (interviewData?.interviewQuestions) {
                    const totalQuestions = interviewData.interviewQuestions.length;
                    const answeredIndices = new Set(finalQAPairs.map(qa => qa.questionIndex));
                    for (let i = 0; i < totalQuestions; i++) {
                        if (!answeredIndices.has(i)) {
                            const actualQuestion = actualQuestionTexts.get(i) ||
                                interviewData.interviewQuestions[i]?.question || 'Question';
                            finalQAPairs.push({
                                question: actualQuestion,
                                answer: '',
                                questionIndex: i,
                                timestamp: Date.now()
                            });
                        }
                    }
                }

                if (finalQAPairs.length > 0 && !evaluationRequestedRef.current) {
                    evaluationRequestedRef.current = true;
                    try {
                        const timingData: Record<number, number> = {};
                        questionStartTimes.forEach((duration, index) => {
                            timingData[index] = duration;
                        });
                        finalQAPairs.forEach(qa => {
                            if (!timingData[qa.questionIndex]) {
                                timingData[qa.questionIndex] = 30000;
                            }
                        });
                        ilLog("handleEndInterview: firing evaluation request", {
                            finalQAPairsCount: finalQAPairs.length,
                            sessionId,
                            interviewId: interviewData?._id,
                            totalQuestions: interviewData?.interviewQuestions?.length,
                        });

                        runOrQueueTask('evaluate-interview-convex', async () => {
                            const response = await fetch('/api/evaluate-interview-convex', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                    interviewId: interviewData._id,
                                    sessionId: sessionId,
                                    qaPairs: finalQAPairs.map(qa => ({
                                        question: qa.question,
                                        answer: qa.answer,
                                        questionIndex: qa.questionIndex
                                    })),
                                    questionStartTimes: timingData,
                                    totalQuestions: interviewData?.interviewQuestions?.length || 0,
                                    interviewQuestions: interviewData?.interviewQuestions?.map(q => q.question) ?? [],
                                    clientTranscript: localTranscriptRef.current.length > 0
                                        ? localTranscriptRef.current
                                        : undefined,
                                }),
                                keepalive: true,
                            });
                            if (!response.ok) {
                                const text = await response.text().catch(() => '');
                                throw new Error(`Eval request failed: ${response.status} ${text}`);
                            }
                        }).catch(evalErr => {
                            console.error('Failed to fire evaluation request', evalErr);
                        });

                    } catch (evalErr) {
                        console.error('Failed to evaluate interview', evalErr);
                    }
                }

                await axios.post('/api/evaluate-interview', { interviewId: interviewData._id });
                // runOrQueueTask('supabase-complete-interview', async () => {
                //     await completeInterviewSupabase(interviewData._id);
                //     await axios.post('/api/evaluate-interview', { interviewId: interviewData._id });
                // }).catch(supabaseErr => {
                //     console.warn('Interview not found in Supabase:', supabaseErr);
                // });
            }
        } catch (err) {
            console.error('Failed to end interview', err);
            toast.error('Failed to end interview');
            endingInterviewRef.current = false;
        } finally {
            // Final flush: captures upload and completion logs, then stop the logger
            await flushLogs().catch(() => { });
            // sessionLogger.stop();
            sessionLogger.no_logs();
        }
    }, [
        actualQuestionTexts,
        appendTranscriptSafe,
        completeInterview,
        flushLogs,
        getInterviewDurationSeconds,
        flushCandidateTranscriptBuffer,
        generateAudioUploadUrl,
        interviewData,
        questionStartTimes,
        qaPairs,
        requestCompleteInterviewSession,
        runOrQueueMutation,
        runOrQueueTask,
        saveAudioRecording,
        saveQAPairSafe,
        sessionId,
        stopAndUploadAudio,
        stopAndUploadScreen,
        stopAndUploadCameraVideo,
        uploadTranscriptJson
    ]);

    useEffect(() => {
        ilLog("STEP CHANGED", {
            step,
            sessionId,
            candidateName,
            isInterviewStarted,
            callSeconds,
            answeredQuestionsCount: answeredQuestions.length,
            qaPairsCount: qaPairs.length,
            timestamp: new Date().toISOString(),
        });
    }, [step]);

    const handleResumeInterview = useCallback(async () => {
        try {
            await startScreenRecording();
            if (!screenStreamRef.current || !screenRecorderRef.current) {
                setScreenShareNeedsResume(false);
                await handleEndInterview();
                return;
            }
            setScreenShareNeedsResume(false);
        } catch (err) {
            console.error('[Screen] Resume interview failed:', err);
            setScreenShareNeedsResume(false);
            await handleEndInterview();
        }
    }, [handleEndInterview, startScreenRecording]);

    useEffect(() => {
        return () => {
            if (interviewerFlushTimerRef.current) {
                clearTimeout(interviewerFlushTimerRef.current);
                interviewerFlushTimerRef.current = null;
            }
        };
    }, []);


    const totalQuestions = interviewData?.interviewQuestions?.length ?? 0;
    const answeredCount = new Set(answeredQuestions).size;
    const derivedCoverageRating = totalQuestions > 0 ? Math.round((answeredCount / totalQuestions) * 10) : null;



    // Display all questions upfront in order (by question index)
    // This avoids mapping issues - we show all questions and mark which one is current
    const qaDisplayList = React.useMemo(() => {
        if (!interviewData?.interviewQuestions) return [];

        // Show all questions in order (0, 1, 2, 3...)
        return interviewData.interviewQuestions.map((predefinedQ, index) => {
            // Find answer for this question index
            const answerData = qaPairs.find(qa => qa.questionIndex === index);

            // Check if this question has been asked (has a timestamp or is being answered)
            const askedQ = askedQuestions.find(q => q.questionIndex === index);
            const hasBeenAsked = askedQ !== undefined || answerData !== undefined;

            // Use actual AI-generated question text if available, otherwise use predefined
            const actualQuestionText = actualQuestionTexts.get(index) ||
                askedQ?.question ||
                predefinedQ.question;

            // Determine if this is the current question being answered
            const isCurrent = currentActiveQuestionIndex === index && !answerData;

            return {
                question: actualQuestionText,
                questionIndex: index,
                answer: answerData?.answer || null,
                isCurrent: isCurrent,
                hasBeenAsked: hasBeenAsked,
                timestamp: askedQ?.timestamp || answerData?.timestamp || Date.now()
            };
        });
    }, [interviewData?.interviewQuestions, qaPairs, askedQuestions, currentActiveQuestionIndex, actualQuestionTexts]);

    const handleTranscript = async (transcript: string, role: 'user' | 'assistant'): Promise<void> => {
        // ─────────────────────────────────────────────────────
        // FIX 1 + FIX 5 — Apply normalizeSTTText immediately
        // to every incoming fragment, for both roles.
        // This single application point covers every downstream
        // buffer write, save, and setQAPairs call (FIX 5).
        // ─────────────────────────────────────────────────────
        const now = Date.now();

        if (role === 'user') {

            const cleanTranscript = normalizeSTTText(transcript.trim());
            const userText = stripNonLatinWhenMixed(stripArabicWhenMixed(cleanTranscript));
            // ilLog("transcript [user]", {
            //     raw: transcript.slice(0, 120),
            //     normalized: cleanTranscript.slice(0, 120),
            //     activeQuestionIndex: activeQuestionIndexRef.current,
            //     bufferLength: userTranscriptBuffer.current.length,
            //     msSinceAISpoke: now - lastAssistantSpeakTimeRef.current,
            //     timeSinceStartMs: interviewStartTime ? now - interviewStartTime : null,
            // });

            logInterviewFSM("TRANSCRIPT_RECEIVED", {
              transcript: userText,
              transcriptLength: userText?.length,
            });

            if (!userText) return;


            const timeSinceStart = interviewStartTime ? now - interviewStartTime : null;
            if (shouldDropLowQualityUserTranscript(userText, timeSinceStart)) {
                ilWarn("transcript [user] DROPPED — low quality / noise", {
                    text: userText,
                    timeSinceStartMs: interviewStartTime ? now - interviewStartTime : null,
                });
                return;
            }

            // Valid response received from the user
            hasValidCandidateResponseRef.current = true;

            if (!greetingPhaseEnded && interviewStartTime && timeSinceStart !== null && timeSinceStart >= 5000) {
                console.log(`[Greeting Phase] Greeting phase ended after ${Math.round(timeSinceStart / 1000)}s - now storing all transcripts`);
                setGreetingPhaseEnded(true);
            }

            // Discard the transcript fragment entirely if it arrives
            // shortly after the AI was speaking AND is very short.
            const msSinceAISpoke = now - lastAssistantSpeakTimeRef.current;
            const assistantEchoSource = assistantTranscriptBuffer.current.trim() || lastAssistantUtteranceRef.current;


            const projectedUserText = `${userTranscriptBuffer.current} ${userText}`.trim();
            if (
                isLikelyAssistantEcho(userText, assistantEchoSource, msSinceAISpoke) ||
                isLikelyAssistantEcho(projectedUserText, assistantEchoSource, msSinceAISpoke)
            ) {
                console.log(`[Echo Guard] Discarding probable assistant leakage in user transcript "${cleanTranscript}"`);
                return;
            }

            // Drop fragment if it fails the storage quality bar
            if (!shouldStoreCandidateFragment(userText)) {
                ilWarn("transcript [user] DROPPED before buffer — failed shouldStoreCandidateFragment", {
                    text: userText.slice(0, 80),
                });
                return;
            }

            if (silenceStateRef.current === 'greeting_retry_1' || silenceStateRef.current === 'greeting_retry_2') {
                silenceStateRef.current = 'idle';
                ilLog('[Greeting Silence] readiness confirmed by candidate speech');
            }

            // ── Silence state machine: update based on candidate response ──
            if (silenceStateRef.current !== 'idle') {
                const silenceWordCount = userText.trim().split(/\s+/).filter(Boolean).length;
                const silenceLower = normalizeTranscriptText(userText);
                if (silenceStateRef.current === 'asked_confirmation') {
                    if (silenceWordCount >= MIN_ANSWER_WORD_COUNT) {
                        // Substantive answer — candidate is answering the question
                        silenceStateRef.current = 'idle';
                        ilLog('[Silence] asked_confirmation → idle (substantive answer)');
                    } else if (/\b(no|nope|not yet|wait|give me)\b/.test(silenceLower)) {
                        // Candidate said no — AI will re-ask; next silence should trigger move-on
                        silenceStateRef.current = 'waiting_second_silence';
                        ilLog('[Silence] asked_confirmation → waiting_second_silence (no)');
                    } else {
                        // yes / other short response — AI handles it; reset to idle
                        silenceStateRef.current = 'idle';
                        ilLog('[Silence] asked_confirmation → idle (yes/other)');
                    }
                } else if (silenceStateRef.current === 'waiting_second_silence') {
                    if (silenceWordCount >= MIN_ANSWER_WORD_COUNT) {
                        // Candidate started answering after re-ask — reset
                        silenceStateRef.current = 'idle';
                        ilLog('[Silence] waiting_second_silence → idle (substantive answer)');
                    }
                }
            }
            // ────────────────────────────────────────────────────────────

            // Accumulate user transcript with space if needed
            if (userTranscriptBuffer.current && !userTranscriptBuffer.current.endsWith(' ') && !userText.startsWith(' ')) {
                userTranscriptBuffer.current += ' ';
            }
            userTranscriptBuffer.current += userText;
            queueCandidateTranscriptFragment(userText);

            // Update the answer in real-time for the current active question
            const activeIndex = activeQuestionIndexRef.current;

            if (activeIndex !== null && activeIndex >= 0 && userTranscriptBuffer.current.trim()) {
                // FIX 5: answerText is already normalized because cleanTranscript
                // was normalized at the top; the buffer is built from those values.
                const answerText = userTranscriptBuffer.current.trim();

                console.log(`[Real-time Update] Updating answer for question ${activeIndex + 1} (index: ${activeIndex}, ref: ${activeQuestionIndexRef.current}): ${answerText.substring(0, 30)}...`);

                setQAPairs(prev => {
                    const existingIndex = prev.findIndex(qa => qa.questionIndex === activeIndex);
                    const actualQuestion = actualQuestionTexts.get(activeIndex) ||
                        interviewData?.interviewQuestions?.[activeIndex]?.question ||
                        currentQuestionText ||
                        'Question';

                    if (existingIndex >= 0) {
                        const updated = [...prev];
                        updated[existingIndex] = {
                            question: actualQuestion,
                            // FIX 5: answerText is already normalized
                            answer: answerText,
                            questionIndex: activeIndex,
                            timestamp: Date.now()
                        };
                        console.log(`[Real-time Update] Updated existing Q&A for question ${activeIndex + 1}`);
                        return updated;
                    } else {
                        console.log(`[Real-time Update] Created new Q&A for question ${activeIndex + 1}`);
                        return [...prev, {
                            question: actualQuestion,
                            // FIX 5: answerText is already normalized
                            answer: answerText,
                            questionIndex: activeIndex,
                            timestamp: Date.now()
                        }];
                    }
                });
            } else if (activeIndex === null) {
                console.warn(`[Real-time Update] Cannot update answer - activeIndex is null (ref: ${activeQuestionIndexRef.current}, state: ${currentActiveQuestionIndex})`);
            }

            // callTranscripts are persisted at turn boundaries
            // to avoid duplicate and fragmented candidate entries.


            // Logic to detect end
            // if (cleanTranscript.toLowerCase().includes('end the interview')) {
            //     handleEndInterview();
            //     return;
            // }

            const EXIT_PHRASES = [
                // Farewells
                "bye", "bye bye", "goodbye", "good bye",
                // Explicit end requests
                "i want to end", "end the interview", "end interview",
                "stop the interview", "i want to leave", "i want to stop",
                "i am done", "i'm done", "i'd like to end", "let's end", "lets end",
                // Thank-you closings
                "thank you goodbye", "thanks goodbye", "that's all",
            ];
            const lowerUserText = userText.toLowerCase();
            const matchedExitPhrase = EXIT_PHRASES.find((phrase) =>
                lowerUserText.includes(phrase)
            );
            const hasExitIntent = !!matchedExitPhrase;

            if (hasExitIntent) {
                ilLog('[ExitIntent] Detected exit phrase in user transcript', {
                    matchedPhrase: matchedExitPhrase,
                    transcript: userText.slice(0, 120),
                    pendingConfirmation: pendingExitConfirmationRef.current,
                });
            }

            if (hasExitIntent && !pendingExitConfirmationRef.current) {
                pendingExitConfirmationRef.current = true;
                userTranscriptBuffer.current = '';
                // AI hears the user via WebRTC and will ask for confirmation
                // per the EXIT CONFIRMATION PROTOCOL in the system prompt.
                return;
            }

            if (pendingExitConfirmationRef.current) {
                const lower = userText.toLowerCase();
                const isConfirmed = /\b(yes|yeah|sure|okay|ok|go ahead|definitely|absolutely)\b/.test(lower);
                const isDenied = /\b(no|nope|not yet|cancel|continue|keep going|never mind|wait)\b/.test(lower);
                if (isDenied) {
                    pendingExitConfirmationRef.current = false;
                    userTranscriptBuffer.current = '';
                    return;
                }
                if (isConfirmed) {
                    userTranscriptBuffer.current = '';
                    // AI will now say the conclusion message.
                    // The user can end the call manually using the End Call button.
                    return;
                }
            }

            if (userText.match(/[.?!]$/)) {

                // FIX 5: finalAnswerText is already normalized because the buffer
                // was built from normalized cleanTranscript values.
                const finalAnswerText = userTranscriptBuffer.current.trim();
                ilOk("transcript [user] ANSWER COMPLETE", {
                    questionIndex: activeQuestionIndexRef.current,
                    answerPreview: finalAnswerText.slice(0, 80),
                    wordCount: finalAnswerText.split(/\s+/).filter(Boolean).length,
                });
                console.log(`[Answer Complete] Detected end of answer for question ${activeQuestionIndexRef.current !== null ? activeQuestionIndexRef.current + 1 : 'unknown'}: ${finalAnswerText.substring(0, 50)}...`);

                if (!isSubstantialAnswer(finalAnswerText)) {
                    console.log(`[Answer Guard] Skipping save — answer too short: "${finalAnswerText}"`);
                    return;
                }

                // NOTE: Each individual utterance was already saved to
                // callTranscripts above (FIX 1). Do NOT call
                // appendTranscriptSafe again here to avoid duplicates.

                const answerQuestionIndex = activeQuestionIndexRef.current;

                if (answerQuestionIndex === null || answerQuestionIndex < 0) {
                    console.error(`[Answer Complete] Cannot save answer - invalid question index (ref: ${activeQuestionIndexRef.current}, state: ${currentActiveQuestionIndex})`);
                    userTranscriptBuffer.current = '';
                    return;
                }

                console.log("user answer: ", finalAnswerText)
                conversationManager?.addUserResponse(finalAnswerText);

                // Clear buffer immediately after capturing answer
                userTranscriptBuffer.current = '';

                if (answerQuestionIndex >= 0 && answerQuestionIndex < (interviewData?.interviewQuestions?.length || 0)) {
                    setAnsweredQuestions(prev => {
                        if (prev.includes(answerQuestionIndex)) return prev;
                        return [...prev, answerQuestionIndex];
                    });

                    // answeredQuestionsCountRef.current = answerQuestionIndex + 1;

                    if (interviewData?._id) {
                        if (finalAnswerText) {
                            const actualQuestionForAnswer = actualQuestionTexts.get(answerQuestionIndex) ||
                                interviewData.interviewQuestions?.[answerQuestionIndex]?.question ||
                                currentQuestionText ||
                                'Question';

                            const startTime = currentQuestionStartTime || Date.now();
                            const endTime = Date.now();
                            const duration = endTime - startTime;

                            console.log(`[Answer Save] Saving answer for question ${answerQuestionIndex + 1} (index: ${answerQuestionIndex}): ${finalAnswerText.substring(0, 50)}...`);

                            setQAPairs(prev => {
                                const existingIndex = prev.findIndex(qa => qa.questionIndex === answerQuestionIndex);

                                if (existingIndex >= 0) {
                                    const updated = [...prev];
                                    updated[existingIndex] = {
                                        question: actualQuestionForAnswer,
                                        // FIX 5: finalAnswerText is already normalized
                                        answer: finalAnswerText,
                                        questionIndex: answerQuestionIndex,
                                        timestamp: Date.now()
                                    };
                                    console.log(`Updated Q&A pair in UI for question ${answerQuestionIndex + 1}`);
                                    return updated;
                                } else {
                                    console.log(`Added new Q&A pair in UI for question ${answerQuestionIndex + 1}`);
                                    return [...prev, {
                                        question: actualQuestionForAnswer,
                                        // FIX 5: finalAnswerText is already normalized
                                        answer: finalAnswerText,
                                        questionIndex: answerQuestionIndex,
                                        timestamp: Date.now()
                                    }];
                                }
                            });

                            // FIX 5: finalAnswerText (answerText) is already normalized
                            saveAnswerWithTimingSafe({
                                interviewId: interviewData._id,
                                questionText: actualQuestionForAnswer,
                                answerText: finalAnswerText,
                                questionIndex: answerQuestionIndex,
                                startTime,
                                endTime,
                                duration
                            });

                            // FIX 5: finalAnswerText is already normalized
                            saveQAPairSafe({
                                recordId: sessionId!,
                                question: actualQuestionForAnswer,
                                answer: finalAnswerText,
                                questionIndex: answerQuestionIndex
                            });
                            ilLog("transcript [user] saving QA pair", {
                                questionIndex: answerQuestionIndex,
                                question: actualQuestionForAnswer?.slice(0, 60),
                                answerPreview: finalAnswerText?.slice(0, 60),
                            });

                            setQuestionStartTimes(prev => {
                                const newMap = new Map(prev);
                                newMap.set(answerQuestionIndex, duration);
                                return newMap;
                            });
                            setCurrentQuestionStartTime(null);
                        }
                    }
                }
            }
        } else {
            // ─────────────────────────────────────────────────
            // Assistant transcript path
            // ─────────────────────────────────────────────────

            // FIX 4 — Do NOT update lastAssistantSpeakTimeRef here
            // (removed the unconditional assignment that was here).
            // It is now only updated inside the sentence-flush block
            // below, so the echo suppression window is only reset
            // when the AI completes a full sentence, not on every
            // streaming delta.

            // FIX 3 — Deduplication guard before buffering.
            // Overlapping delta fragments can cause the same text
            // to arrive twice (e.g. the greeting sentence at 1ms
            // intervals). If the incoming fragment is already the
            // tail of the buffer, skip it instead of double-appending.
            const delta = typeof transcript === 'string' ? transcript : '';
            if (!delta) return;

            const currentAssistantBuf = assistantTranscriptBuffer.current;
            if (currentAssistantBuf.endsWith(delta)) {
                console.log(`[Assistant Dedup] Skipping duplicate fragment: "${delta.trim()}"`);
            } else {
                assistantTranscriptBuffer.current += delta;
            }

            // Don't need to log word by word
            // console.log("assistantTranscriptBuffer.current: ", assistantTranscriptBuffer.current)

            const assistantNorm = normalizeTranscriptText(normalizeSTTText(assistantTranscriptBuffer.current));
            if (
                !aiCompletionDetectedRef.current &&
                !endingInterviewRef.current &&
                assistantNorm.includes("concludes our interview")
            ) {
                ilOk("transcript [assistant] AI COMPLETION PHRASE DETECTED — triggering evaluation & upload", {
                    bufferPreview: assistantTranscriptBuffer.current.slice(0, 100),
                });
                aiCompletionDetectedRef.current = true;
                requestConvexEvaluationOnce();
                // Upload first so the recording is persisted before the session is finalized.
                void (async () => {
                    await stopAndUploadAudio();

                    await uploadTranscriptJson();
                    await requestCompleteInterviewSession("fetch", 'completed');
                })();
            }

            // Always update echo-guard timestamp on EVERY delta so the
            // suppression window is accurate even when the AI's last token
            // doesn't end in punctuation (common with streamed responses).
            lastAssistantSpeakTimeRef.current = now;

            // Flush assistant turn on a short idle gap so each spoken AI
            // turn is captured once, even when it ends with '.' instead of '?'.
            if (interviewerFlushTimerRef.current) {
                clearTimeout(interviewerFlushTimerRef.current);
            }
            interviewerFlushTimerRef.current = setTimeout(() => {
                const buffered = assistantTranscriptBuffer.current.trim();
                if (!buffered) {
                    interviewerFlushTimerRef.current = null;
                    return;
                }

                const finalAssistantText = normalizeSpeakerTurnText(buffered, candidateName);
                lastAssistantUtteranceRef.current = finalAssistantText;

                if (interviewData?.interviewQuestions) {
                    const detectedIndex = detectMainQuestionIndex(
                        finalAssistantText,
                        interviewData.interviewQuestions
                    );

                    // ── Debug: AI question context ──────────────────
                    const candidatePrevAnswer = userTranscriptBuffer.current.trim();
                    const prevAnswerWordCount = candidatePrevAnswer
                        ? candidatePrevAnswer.split(/\s+/).filter(Boolean).length
                        : 0;
                    const activeIdx = activeQuestionIndexRef.current;

                    let triggerReason: string;
                    if (!candidatePrevAnswer) {
                        triggerReason = 'No candidate answer in buffer — likely the opening greeting or first question';
                    } else if (detectedIndex !== null && activeIdx !== null && detectedIndex > activeIdx) {
                        triggerReason = `Candidate answered Q${activeIdx + 1} → AI advancing to Q${detectedIndex + 1}. Candidate said: "${candidatePrevAnswer}"`;
                    } else if (detectedIndex !== null && activeIdx !== null && detectedIndex === activeIdx) {
                        triggerReason = `AI re-asking Q${detectedIndex + 1} — candidate may not have answered adequately. Candidate said: "${candidatePrevAnswer}"`;
                    } else if (prevAnswerWordCount > 0 && prevAnswerWordCount < 4) {
                        triggerReason = `Candidate gave a very short answer (${prevAnswerWordCount} word${prevAnswerWordCount === 1 ? '' : 's'}): "${candidatePrevAnswer}" — AI likely asking follow-up`;
                    } else if (candidatePrevAnswer) {
                        triggerReason = `AI following up on Q${activeIdx !== null ? activeIdx + 1 : '?'} after candidate said: "${candidatePrevAnswer}"`;
                    } else {
                        triggerReason = 'Unknown trigger';
                    }

                    if (detectedIndex !== null) {
                        const matchedQ = interviewData.interviewQuestions[detectedIndex];
                        console.log(`%c[AI Question Context]`, 'color:#a855f7;font-weight:700', {
                            type: 'MAIN_QUESTION',
                            questionNumber: detectedIndex + 1,
                            originalQuestion: matchedQ?.question,
                            aiSaid: finalAssistantText,
                            triggerReason,
                            activeQuestionIndex: activeIdx,
                            answeredSoFar: answeredQuestionsCountRef.current,
                        });
                    } else {
                        console.log(`%c[AI Question Context]`, 'color:#6366f1;font-weight:700', {
                            type: 'FOLLOW_UP_OR_OTHER',
                            aiSaid: finalAssistantText,
                            triggerReason,
                            activeQuestionIndex: activeIdx,
                            answeredSoFar: answeredQuestionsCountRef.current,
                        });
                    }
                    // ────────────────────────────────────────────────

                    if (detectedIndex !== null && detectedIndex >= answeredQuestionsCountRef.current) {
                        const candidateBufferAtFlush = userTranscriptBuffer.current.trim();
                        const candidateWordCount = candidateBufferAtFlush.split(/\s+/).filter(Boolean).length;

                        console.warn("[ADVANCE_CHECK]", {
                            detectedIndex,
                            candidateBufferAtFlush,
                            candidateWordCount,
                            minRequired: MIN_ANSWER_WORD_COUNT,
                        });

                        const hasRealAnswer = candidateWordCount >= MIN_ANSWER_WORD_COUNT;
                        if (hasRealAnswer) {
                            answeredQuestionsCountRef.current = detectedIndex;
                            console.log(`[Question Advance] AI asking Q${detectedIndex + 1} — counter set to ${detectedIndex}`);
                        } else {
                            console.warn(`[Question Advance BLOCKED] AI moving to Q${detectedIndex + 1} but candidate buffer only has ${candidateWordCount} words — not advancing counter`);
                        }
                    }
                }
                flushInterviewerQuestionTurn(finalAssistantText)
                    .then(() => {
                        userTranscriptBuffer.current = '';
                        candidateTranscriptBuffer.current = '';
                        lastCandidateFragmentNormRef.current = '';
                        conversationManager?.getConversation().push({
                            from: 'bot',
                            text: finalAssistantText,
                            timestamp: Date.now()
                        });
                        console.log(`[Assistant Turn] Captured: ${finalAssistantText}`);
                    })
                    .catch(err => console.error('Failed to flush interviewer turn', err))
                    .finally(() => {
                        assistantTranscriptBuffer.current = '';
                        interviewerFlushTimerRef.current = null;
                    });
            }, ASSISTANT_TURN_IDLE_MS);

        }
    };

    // Views

    if (loading) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-gray-50">
                <Loader2 className="w-10 h-10 text-primary animate-spin" />
            </div>
        );
    }

    return (
        <div className="min-h-screen font-sans text-gray-900" style={{
            background: 'linear-gradient(135deg, #0C6A97 0%, #ffffff 50%, #0C6A97 100%)'
        }}>
                <InterviewSetupWizard
                    step={step}
                    setStep={setStep}
                    candidateName={candidateName}
                    setCandidateName={setCandidateName}
                    candidateNameError={candidateNameError}
                    setCandidateNameError={setCandidateNameError}
                    candidateEmail={candidateEmail}
                    setCandidateEmail={setCandidateEmail}
                    candidateEmailError={candidateEmailError}
                    setCandidateEmailError={setCandidateEmailError}
                    validateLandingForm={validateLandingForm}
                    autoStartValidated={autoStartValidated}
                    router={router}
                    selectedMic={selectedMic}
                    setSelectedMic={setSelectedMic}
                    devices={devices}
                    audioLevel={audioLevel}
                    beginInterview={beginInterview}
                    screenShareRequired={screenShareRequired}
                    screenShareGranted={screenShareGranted}
                    startScreenRecording={startScreenRecording}
                    clearScreenShareState={clearScreenShareState}
                    handleStartCountdown={handleStartCountdown}
                    countdown={countdown}
                    videoStream={videoStream}
                    isBlurEnabled={isBlurEnabled}
                    setIsBlurEnabled={setIsBlurEnabled}
                    isVideoDisabled={isVideoDisabled}
                />

                {/* 4. Interview */}
                {step === 'interview' && (
                    <InterviewSession
                        screenShareNeedsResume={screenShareNeedsResume}
                        screenShareGranted={screenShareGranted}
                        interviewData={interviewData}
                        callSeconds={callSeconds}
                        qaPairs={qaPairs}
                        showTranscript={showTranscript}
                        setShowTranscript={setShowTranscript}
                        isAISpeaking={isAISpeaking}
                        isAIThinking={isAIThinking}
                        isUserSpeaking={isUserSpeaking}
                        isMicOn={isMicOn}
                        isVideoOn={isVideoOn}
                        isVideoDisabled={isVideoDisabled}
                        currentQuestion={currentQuestion}
                        selectedMic={selectedMic}
                        candidateName={candidateName}
                        toneRules={toneRules}
                        resumeContext={resumeContext}
                        universityInterviewContext={universityInterviewContext}
                        isClient={isClient}
                        aiRingRef={aiRingRef}
                        aiRing2Ref={aiRing2Ref}
                        aiRing3Ref={aiRing3Ref}
                        aiAvatarCircleRef={aiAvatarCircleRef}
                        realtimeClientRef={realtimeClientRef}
                        videoRefCallback={videoRefCallback}
                        onEndInterview={handleEndInterview}
                        onResumeInterview={handleResumeInterview}
                        onAssistantSpeakingChange={handleAssistantSpeakingChange}
                        onUserSpeaking={handleUserSpeaking}
                        onThinkingStart={handleThinkingStart}
                        onRemoteAudioStream={handleRemoteAudioStream}
                        onTranscript={handleTranscript}
                        formatCallDuration={formatCallDuration}
                    />
                )}

                {/* 5. Completed */}
                <InterviewPostFlow
                    step={step}
                    setStep={setStep}
                    callSeconds={callSeconds}
                    formatCallDuration={formatCallDuration}
                    userFeedbackRating={userFeedbackRating}
                    setUserFeedbackRating={setUserFeedbackRating}
                    userFeedbackText={userFeedbackText}
                    setUserFeedbackText={setUserFeedbackText}
                    feedbackLoading={feedbackLoading}
                    submitFeedback={submitFeedback}
                    router={router}
                />

            {/* ── Exit confirmation bottom sheet ───────────────────────────── */}
            <ExitConfirmationModal
                visible={showExitConfirm}
                onClose={() => setShowExitConfirm(false)}
                onConfirm={handleConfirmExit}
            />
        </div>
    )
}

export default StartInterview
