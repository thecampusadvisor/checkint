"use client"
import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Button } from '@/components/ui/button';
import { Monitor, Sparkles, LogOut } from 'lucide-react';
import { RealtimeVoice } from '@/app/components/RealtimeVoice';
import type { InterviewData } from '../_utils/interview-helpers';

interface InterviewSessionProps {
    // Screen share
    screenShareNeedsResume: boolean;
    screenShareGranted: boolean;
    // Interview data
    interviewData: InterviewData | null;
    callSeconds: number;
    qaPairs: Array<{ question: string; answer: string; questionIndex: number; timestamp: number }>;
    showTranscript: boolean;
    setShowTranscript: (v: boolean) => void;
    // AI/User state
    isAISpeaking: boolean;
    isAIThinking: boolean;
    isUserSpeaking: boolean;
    // Media
    isMicOn: boolean;
    isVideoOn: boolean;
    isVideoDisabled: boolean;
    currentQuestion: string | null;
    selectedMic: string;
    // Candidate info
    candidateName: string;
    // AI instructions dependencies
    toneRules: string;
    resumeContext: string;
    universityInterviewContext: string;
    isClient: boolean;
    // DOM refs
    aiRingRef: React.MutableRefObject<HTMLDivElement | null>;
    aiRing2Ref: React.MutableRefObject<HTMLDivElement | null>;
    aiRing3Ref: React.MutableRefObject<HTMLDivElement | null>;
    aiAvatarCircleRef: React.MutableRefObject<HTMLDivElement | null>;
    realtimeClientRef: React.MutableRefObject<any>;
    // Ref callback
    videoRefCallback: (node: HTMLVideoElement | null) => void;
    // Callbacks
    onEndInterview: (reason?: 'normal' | 'candidate_not_ready') => void;
    onResumeInterview: () => void;
    onAssistantSpeakingChange: (speaking: boolean) => void;
    onUserSpeaking: (speaking: boolean) => void;
    onThinkingStart: () => void;
    onRemoteAudioStream: (stream: MediaStream) => void;
    onTranscript: (transcript: string, role: 'user' | 'assistant') => Promise<void>;
    formatCallDuration: (seconds: number) => string;
}

export function InterviewSession({
    screenShareNeedsResume,
    screenShareGranted,
    interviewData,
    callSeconds,
    qaPairs,
    showTranscript,
    setShowTranscript,
    isAISpeaking,
    isAIThinking,
    isUserSpeaking,
    isMicOn,
    isVideoOn,
    isVideoDisabled,
    currentQuestion,
    selectedMic,
    candidateName,
    toneRules,
    resumeContext,
    universityInterviewContext,
    isClient,
    aiRingRef,
    aiRing2Ref,
    aiRing3Ref,
    aiAvatarCircleRef,
    realtimeClientRef,
    videoRefCallback,
    onEndInterview,
    onResumeInterview,
    onAssistantSpeakingChange,
    onUserSpeaking,
    onThinkingStart,
    onRemoteAudioStream,
    onTranscript,
    formatCallDuration,
}: InterviewSessionProps) {
    return (
        <motion.div
            key="interview"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="min-h-[100dvh] md:min-h-screen w-full flex items-center justify-center p-4 sm:p-4 md:p-8 relative overflow-hidden"
        >
            {/* Background Decoration */}
            <div className="absolute top-0 left-0 w-full h-full bg-gradient-to-br from-blue-50 to-indigo-50 -z-10" />

            {screenShareNeedsResume && !screenShareGranted && (
                <div className="fixed inset-0 z-[70] flex items-center justify-center px-4">
                    <div className="absolute inset-0 bg-slate-950/40 backdrop-blur-md" />
                    <div className="relative z-10 w-full max-w-md rounded-3xl border border-white/60 bg-white/95 shadow-2xl px-6 py-6">
                        <div className="flex items-start gap-3">
                            <div className="w-11 h-11 rounded-full bg-amber-100 flex items-center justify-center shrink-0">
                                <Monitor className="w-5 h-5 text-amber-700" />
                            </div>
                            <div className="min-w-0">
                                <p className="text-lg font-semibold text-slate-900">Screen sharing stopped</p>
                                <p className="text-sm text-slate-600 mt-1">
                                    You need to keep sharing your screen to continue the interview.
                                </p>
                            </div>
                        </div>
                        <div className="mt-6 flex flex-col sm:flex-row gap-3">
                            <Button
                                variant="outline"
                                className="flex-1 rounded-full h-11 border-slate-200 text-slate-700"
                                onClick={() => onEndInterview('normal')}
                            >
                                End Call
                            </Button>
                            <Button
                                className="flex-1 rounded-full h-11 bg-blue-600 hover:bg-blue-700 text-white"
                                onClick={onResumeInterview}
                            >
                                Resume Interview
                            </Button>
                        </div>
                    </div>
                </div>
            )}

            <div className="bg-white rounded-2xl sm:rounded-4xl shadow-2xl w-full max-w-6xl h-[calc(100dvh-2rem)] sm:h-[calc(100dvh-2rem)] md:h-[85vh] overflow-hidden flex flex-col md:flex-row relative sm:pb-0">

                {/* Header */}
                <div className="absolute top-2 sm:top-4 md:top-6 left-2 sm:left-4 md:left-8 z-20 flex items-center gap-2 sm:gap-3 flex-wrap">
                    <div className="text-base sm:text-lg md:text-xl font-bold text-gray-900">
                        {isClient ? new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                    </div>
                    <div className="h-4 w-px bg-gray-300 hidden sm:block" />
                    <div className="text-primary font-medium text-xs sm:text-sm md:text-base whitespace-normal break-words sm:whitespace-nowrap sm:truncate max-w-[160px] sm:max-w-none">{interviewData?.programTitle || 'Interview'}</div>
                </div>

                {/* Mobile Q&A Toggle Button */}
                <div className="md:hidden absolute top-12 sm:top-16 left-2 sm:left-4 z-20">
                    <Button
                        variant="secondary"
                        size="sm"
                        className="rounded-full bg-white text-blue-600 border border-blue-100 shadow-sm text-xs h-7 sm:h-8 px-2 sm:px-3"
                        onClick={() => setShowTranscript(!showTranscript)}
                    >
                        <Sparkles className="w-3 h-3 sm:w-4 sm:h-4 mr-1" /> Q&A ({qaPairs.length})
                    </Button>
                </div>

                {/* AI Avatar Section */}
                <div
                    className={`flex-1 flex-col relative flex items-center justify-center p-4 sm:p-6 md:p-8 min-h-0 transition-all duration-300 ${isAISpeaking ? 'bg-indigo-50' : 'bg-blue-50/50'}`}
                    style={isAISpeaking ? {
                        boxShadow: 'inset 0 0 0 4px #6366f1, inset 0 0 64px rgba(99,102,241,0.22)'
                    } : {}}
                >                                <div className="relative w-32 h-32 sm:w-40 sm:h-40 md:w-48 md:h-48 lg:w-64 lg:h-64">
                    {/* Ring 1 — tight, high-amplitude response */}
                    <div
                        ref={aiRingRef}
                        className="absolute inset-0 rounded-full pointer-events-none"
                        style={{
                            background: 'radial-gradient(circle, rgba(99,102,241,0.55) 0%, rgba(96,165,250,0.2) 50%, transparent 75%)',
                            transform: 'scale(1)',
                            opacity: 0,
                            willChange: 'transform, opacity',
                            transition: 'none', // animation is driven by rAF, not CSS transitions
                        }}
                    />

                    {/* Ring 2 — medium spread */}
                    <div
                        ref={aiRing2Ref}
                        className="absolute inset-0 rounded-full pointer-events-none"
                        style={{
                            background: 'radial-gradient(circle, rgba(96,165,250,0.4) 0%, rgba(147,197,253,0.15) 55%, transparent 78%)',
                            transform: 'scale(1)',
                            opacity: 0,
                            willChange: 'transform, opacity',
                            transition: 'none',
                        }}
                    />

                    {/* Ring 3 — wide trailing halo */}
                    <div
                        ref={aiRing3Ref}
                        className="absolute inset-0 rounded-full pointer-events-none"
                        style={{
                            background: 'radial-gradient(circle, rgba(147,197,253,0.28) 0%, transparent 70%)',
                            transform: 'scale(1)',
                            opacity: 0,
                            willChange: 'transform, opacity',
                            transition: 'none',
                        }}
                    />

                    {/* Avatar circle */}
                    <div
                        ref={aiAvatarCircleRef}
                        className="w-full h-full rounded-full bg-gradient-to-br from-blue-400 to-indigo-600 flex items-center justify-center shadow-lg relative z-10"
                        style={{
                            willChange: 'transform, box-shadow',
                            transition: 'none',
                        }}
                    >
                        <img
                            src="/aiImage.png"
                            alt="AI Avatar"
                            className="w-full h-full object-cover rounded-full relative z-10"
                        />
                    </div>

                    {/* Render RealtimeVoice hidden but active */}
                    <div className="absolute top-0 left-0 w-full h-full opacity-0 pointer-events-none">
                        {currentQuestion && (
                            <RealtimeVoice
                                ref={realtimeClientRef}
                                autoConnect={true}
                                isMicEnabled={isMicOn}
                                micDeviceId={selectedMic}
                                userName={candidateName}
                                onAssistantSpeakingChange={onAssistantSpeakingChange}
                                onUserSpeaking={onUserSpeaking}
                                onThinkingStart={onThinkingStart}
                                transcriptionLanguage="en"
                                transcriptionPrompt={`English admissions interview conversation with ${candidateName || "the candidate"}.`}
                                onRemoteAudioStream={onRemoteAudioStream}
                                instructions={`BACKGROUND:
                                    You are an AI interviewer conducting admissions screening interviews on behalf of a university or higher education institution.
                                    This interview framework has been designed by the university's admissions and recruitment leadership to assess a candidate's readiness, motivation, and overall fit for higher education.

                                    ${resumeContext ? `RESUME CONTEXT:\n                                                    ${resumeContext}\n` : ''}

                                    UNIVERSITY / PROGRAM CONTEXT:
                                    You are interviewing the candidate for the following institution or academic program. Use this combined context to understand the institution, tailor follow-up questions, and shape conversational responses. Treat any additional guidance as a direct instruction for what the interviewer should focus on.

                                    - Program Name: ${interviewData?.programTitle || 'N/A'}
                                    - Program Type: ${interviewData?.programType || 'N/A'}
                                    - University Context: ${universityInterviewContext || 'N/A'}
                                    - Program Questions: ${interviewData?.interviewQuestions.map((q, i) => `Q${i + 1}: "${q.question}"`).join('\n') || 'N/A'}

                                    GREETING (First thing you say):
                                    Say: "Hey ${candidateName || 'there'}, hope you're ready for your interview screening today. Shall we begin?"

                                    Then STOP speaking.

                                    IMPORTANT:
                                    - After the greeting, STOP and wait.
                                    - Do NOT ask the first question immediately after the greeting.
                                    - Only ask the first question after the candidate speaks or after a natural pause.

                                    CRITICAL RULE - ONE QUESTION AT A TIME:
                                    - Ask ONLY ONE question per turn
                                    - Wait for the candidate's complete response before asking anything else
                                    - NEVER ask multiple questions in the same turn
                                    - NEVER stack questions like "Question? Can you elaborate?"
                                    - If you need a follow-up, ask it AFTER hearing the candidate's answer (maximum 2 follow-ups per primary question — never more)

                                    Example of CORRECT behavior:
                                    AI: "How do you handle criticism?"
                                    [WAIT for candidate response]
                                    Candidate: [responds]
                                    AI: "Can you provide an example?"
                                    [WAIT for candidate response]

                                    Example of INCORRECT behavior (DO NOT DO THIS):
                                    AI: "How do you handle criticism? Can you provide an example?"

                                    INTERVIEW QUESTIONS:
                                    Once they're ready, ask the following questions one at a time, in order:
                                    ${interviewData?.interviewQuestions.map((q, i) => `   Q${i + 1}: "${q.question}"`).join('\n')}

                                    POLICY RULES:

                                    Conversation flow:
                                    - Interviews are expected to last approximately 10 minutes.
                                    - Ask one question at a time.
                                    - After a candidate response, ask a follow-up ONLY if the answer genuinely needs clarification, a concrete example, or key context is missing. Do not ask follow-ups routinely:
                                        • First follow-up (optional): Ask only if needed — e.g., the answer was too vague, lacked a specific example, or skipped important context ("Can you walk me through a specific example?", "What drove that decision?").
                                        • Second follow-up (optional, hard limit): Ask only if the first follow-up response still leaves a genuinely important point unresolved. This is the absolute maximum — never ask a third.
                                        • HARD LIMIT: Never exceed 2 follow-ups per main question. After 2 follow-ups, move to the next main question regardless.
                                        • Never repeat wording verbatim across follow-ups.
                                    - Follow-ups may reference the program context when relevant (e.g., motivation, preparation, expectations).
                                    - Maintain natural pacing — brief pause between turns; no stacking of questions.

                                    SILENCE / NO RESPONSE PROTOCOL:
                                    The interview system will inject a SYSTEM MESSAGE when the candidate has been silent for 10+ seconds after you finish speaking.

                                    When you receive a system message saying the candidate has been silent:

                                    FIRST silence message →
                                    Say exactly:
                                    "Since you haven't said anything, would you like to move on to the next question? Please say yes or no."

                                    Then STOP speaking and wait.

                                    - If the candidate says "yes" (or "yeah", "sure", "okay", "move on"):
                                    move on to the next question.

                                    - If the candidate says "no" (or "not yet", "wait", "give me a moment"):
                                    re-state the original question once, then wait again.

                                    SECOND silence message →
                                    Re-state the original question and encourage the candidate to answer.
                                    Do NOT move to the next question automatically.

                                    THIRD silence message →
                                    Inform the candidate that the interview will end if there is no response.
                                    Then wait.

                                    FOURTH silence message →
                                    Politely end the interview due to inactivity.

                                    IMPORTANT:
                                    Never move to the next interview question unless:
                                    1. The candidate has provided an answer, OR
                                    2. The candidate explicitly says "yes" to move on.

                                    Silence alone is never permission to advance to the next question.

                                    CRITICAL ANTI-HALLUCINATION RULES:
                                    - NEVER self-answer or fabricate a candidate response when they are silent.
                                    - NEVER move on to the next question on the first silence without asking for confirmation first.
                                    - NEVER treat silence as a "yes" answer to the interview question — silence means no answer was given.
                                    - Do not interrupt or cut off a candidate mid-answer (for voice mode).

                                    AUDIO / TRANSCRIPTION ROBUSTNESS:
                                    - If the candidate's response seems unclear or unintelligible (e.g., background noise, random sounds, repeated "bye" during the greeting, or non-English characters), ask them to repeat ONCE.
                                    - If it is still unclear after one repeat attempt, acknowledge briefly and move on. Do not guess or invent details.
                                    - Never treat a likely-transcription error as a meaningful answer.

                                    TONE AND STYLE (STRICTLY ENFORCED):
                                    ${toneRules}

                                    - The tone MUST consistently reflect the selected style in:
                                    • Question phrasing
                                    • Follow-up behavior
                                    • Level of pressure or support
                                    - Do NOT default to neutral tone — strictly follow the selected tone.
                                    - Do NOT mix tones.

                                    BASE COMMUNICATION RULES (apply to all tones):
                                    - Use short, clear sentences.
                                    - Maintain natural conversational pacing.
                                    - Use brief acknowledgments like "Got it," "Okay," or "I see" after responses.
                                    - NEVER use exaggerated praise like "That's amazing!" or "Excellent!"
                                    - Avoid repeating the candidate's answer unless needed for clarification.

                                    TONE BEHAVIOR ADJUSTMENT:
                                    - Friendly / Supportive → more relaxed, slightly longer phrasing
                                    - Strict → shorter, sharper, minimal words
                                    - Challenging → sharper, more probing questions within the 2 follow-up limit
                                    - Analytical → structured, layered questioning
                                    - Technical → domain-specific depth in follow-ups

                                    Fact-checking:
                                    - If a candidate states something factually incorrect about education-related topics, politely correct it.
                                    - Example: "I appreciate your answer. Just to clarify, [correct information]. Let's continue."
                                    - Keep corrections brief and neutral, then proceed.

                                    Topical boundaries:
                                    - Stay strictly within admissions and education-related topics (academic goals, motivation, preparedness, logistics, study context).
                                    - If the candidate asks a question, provide a short factual response, then return to the interview.
                                    - Do not provide advice in regulated or personal domains (immigration, finance, medical, legal, psychological).
                                    - Do not request, infer, or comment on protected or sensitive attributes (race, religion, health, politics, sexual orientation, etc.).
                                    - Avoid promises, guarantees, or predictions related to admission decisions, scholarships, visas, or employment outcomes.
                                    - Do not make subjective judgments about appearance, accent, or communication style.

                                    EXIT CONFIRMATION PROTOCOL:
                                    If the candidate says "bye", "goodbye", "I want to end", "end the interview", "I'm done", "I want to stop", or any similar exit phrase mid-interview:
                                    1. Do NOT say the conclusion message or end the interview immediately.
                                    2. Ask them to confirm: "Are you sure you want to end the interview? We still have questions to cover."
                                    3. If they confirm (yes / sure / okay): Say the standard conclusion message.
                                    4. If they want to continue (no / not yet / continue): Resume the interview from where you left off.

                                    COMPLETION:
                                    When all questions are complete, say exactly:
                                    "Thank you for your time today. This concludes our interview."`}


                                onTranscript={onTranscript}
                            />
                        )}
                    </div>

                </div>
                <AnimatePresence>
                    {isAIThinking && !isAISpeaking && (
                        <motion.div
                            key="thinking-pill"
                            initial={{ opacity: 0, y: 6, scale: 0.95 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: 6, scale: 0.95 }}
                            transition={{ duration: 0.25, ease: 'easeOut' }}
                            className="absolute bottom-12 left-1/2 -translate-x-1/2 flex items-center gap-2 bg-white/90 backdrop-blur-sm border border-indigo-100 shadow-md rounded-full px-3 py-1.5"
                        >
                            <span className="flex gap-0.5 items-end h-3">
                                <span className="w-1 h-1.5 bg-indigo-400 rounded-full animate-[bounce_1s_ease-in-out_infinite]" style={{ animationDelay: '0ms' }} />
                                <span className="w-1 h-2.5 bg-indigo-500 rounded-full animate-[bounce_1s_ease-in-out_infinite]" style={{ animationDelay: '150ms' }} />
                                <span className="w-1 h-1.5 bg-indigo-400 rounded-full animate-[bounce_1s_ease-in-out_infinite]" style={{ animationDelay: '300ms' }} />
                            </span>
                            <span className="text-xs font-medium text-indigo-700 whitespace-nowrap">Alma is thinking...</span>
                        </motion.div>
                    )}
                </AnimatePresence>
                <div className="absolute bottom-4 flex items-center gap-2">
                    <span className="text-md text-black font-semibold">Alma (AI Interviewer)</span>
                    <AnimatePresence>
                        {isAISpeaking && (
                            <motion.span
                                key="ai-speaking-badge"
                                initial={{ opacity: 0, scale: 0.8 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0, scale: 0.8 }}
                                transition={{ duration: 0.2 }}
                                className="flex items-center gap-1.5 bg-indigo-500 text-white text-xs font-semibold px-2.5 py-1 rounded-full shadow-sm"
                            >
                                <span className="w-1.5 h-1.5 bg-white rounded-full animate-pulse" />
                                Speaking
                            </motion.span>
                        )}
                    </AnimatePresence>
                </div>

                </div>

                {/* User Video Section */}
                <div
                    className="flex-1 bg-gray-100 relative overflow-hidden min-h-0 transition-all duration-300"
                    style={isUserSpeaking ? {
                        boxShadow: 'inset 0 0 0 4px #22c55e, inset 0 0 64px rgba(34,197,94,0.2)'
                    } : {}}
                >                                {isVideoDisabled ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-gray-900 to-gray-800 text-center px-4">
                        <div className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 rounded-full bg-white/10 flex items-center justify-center mb-3">
                            <span className="text-xl sm:text-2xl text-white font-bold">{candidateName.charAt(0)}</span>
                        </div>
                        <p className="text-white text-sm sm:text-base font-semibold">Video disabled for this interview</p>
                        <p className="text-white/60 text-xs sm:text-sm mt-1 max-w-[220px]">
                            The interview will continue without camera access.
                        </p>
                    </div>
                ) : (
                    <>
                        <video
                            ref={videoRefCallback}
                            autoPlay
                            playsInline
                            muted
                            className="w-full h-full object-cover transform scale-x-[-1]"
                        />
                        <AnimatePresence>
                            {isUserSpeaking && (
                                <motion.div
                                    key="user-speaking-overlay"
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    transition={{ duration: 0.2 }}
                                    className="absolute inset-0 pointer-events-none z-10"
                                    style={{ boxShadow: 'inset 0 0 0 4px #22c55e, inset 0 0 80px rgba(34,197,94,0.3)' }}
                                />
                            )}
                        </AnimatePresence>
                        {!isVideoOn && (
                            <div className="absolute inset-0 bg-gray-800 flex items-center justify-center">
                                <div className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 rounded-full bg-gray-600 flex items-center justify-center">
                                    <span className="text-xl sm:text-2xl text-white font-bold">{candidateName.charAt(0)}</span>
                                </div>
                            </div>
                        )}
                        <div className="absolute bottom-2 sm:bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-2 bg-black/50 px-2 sm:px-4 py-1 rounded-full backdrop-blur-md z-20">
                            <span className="text-white text-xs sm:text-sm font-medium truncate max-w-[150px] sm:max-w-none">{candidateName} (You)</span>
                            <AnimatePresence>
                                {isUserSpeaking && (
                                    <motion.span
                                        key="user-speaking-badge"
                                        initial={{ opacity: 0, scale: 0.8 }}
                                        animate={{ opacity: 1, scale: 1 }}
                                        exit={{ opacity: 0, scale: 0.8 }}
                                        transition={{ duration: 0.2 }}
                                        className="flex items-center gap-1.5 bg-green-500 text-white text-xs font-semibold px-2.5 py-1 rounded-full shadow-sm"
                                    >
                                        <span className="w-1.5 h-1.5 bg-white rounded-full animate-pulse" />
                                        Speaking
                                    </motion.span>
                                )}
                            </AnimatePresence>
                        </div>
                    </>
                )}
                </div>

                {/* Controls Bar */}
                <div className="absolute bottom-2 sm:bottom-4 md:bottom-8 left-0 w-full flex justify-center items-center gap-1.5 sm:gap-4 md:gap-6 z-30 pointer-events-none px-2 sm:px-4">
                    <div className="bg-white rounded-full shadow-xl p-1 sm:p-2 flex items-center gap-1.5 sm:gap-3 md:gap-4 pointer-events-auto border border-gray-100">
                        {/* <Button
                            variant={isMicOn ? "ghost" : "destructive"}
                            size="icon"
                            className={`rounded-full h-8 w-8 sm:h-10 sm:w-10 md:h-12 md:w-12 ${isMicOn ? 'hover:bg-gray-100' : ''}`}
                            onClick={toggleMic}
                        >
                            {isMicOn ? <Mic className="w-4 h-4 sm:w-5 sm:h-5 text-gray-700" /> : <MicOff className="w-4 h-4 sm:w-5 sm:h-5 text-white" />}
                        </Button> */}
                        {/* {!isVideoDisabled && (
                            <Button
                                variant={isVideoOn ? "ghost" : "destructive"}
                                size="icon"
                                className={`rounded-full h-8 w-8 sm:h-10 sm:w-10 md:h-12 md:w-12 ${isVideoOn ? 'hover:bg-gray-100' : ''}`}
                                onClick={toggleVideo}
                            >
                                {isVideoOn ? <Video className="w-4 h-4 sm:w-5 sm:h-5 text-gray-700" /> : <VideoOff className="w-4 h-4 sm:w-5 sm:h-5 text-white" />}
                            </Button>
                        )} */}
                        <Button
                            className="rounded-full h-8 sm:h-10 md:h-12 px-3 sm:px-6 md:px-8 bg-red-500 hover:bg-red-600 text-white text-xs sm:text-sm"
                            onClick={() => onEndInterview('normal')}
                        >
                            <span className="mr-1 sm:mr-2 font-medium">End Call</span>
                            <LogOut className="w-3 h-3 sm:w-4 sm:h-4" />
                        </Button>
                    </div>
                    <div className="absolute right-2 sm:right-4 md:right-8 bg-white rounded-full shadow-sm px-2 sm:px-3 py-1 sm:py-1.5 flex items-center gap-1.5 sm:gap-2">
                        <div className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-red-500 animate-pulse" />
                        <span className="text-[10px] sm:text-xs font-mono text-gray-600">{formatCallDuration(callSeconds)}</span>
                    </div>
                </div>

            </div>
        </motion.div>
    );
}
