/**
 * OpenAI Realtime WebRTC Client
 * 
 * Manages WebRTC connection to OpenAI Realtime API for bidirectional audio streaming.
 * Handles session creation, peer connection lifecycle, and audio track management.
 */

export interface RealtimeConfig {
  model?: string;
  voice?: 'alloy' | 'ash' | 'ballad' | 'coral' | 'echo' | 'sage' | 'shimmer' | 'verse' | 'marin' | 'cedar';
  micDeviceId?: string;
  instructions?: string;
  temperature?: number;
  transcriptionModel?: string;
  transcriptionLanguage?: string;
  transcriptionPrompt?: string;
  onConnected?: () => void;
  onDisconnected?: () => void;
  onError?: (error: Error) => void;
  onAudioTrack?: (track: MediaStreamTrack) => void;
  onTranscript?: (text: string, role: 'user' | 'assistant') => void;
  onLocalStream?: (stream: MediaStream) => void;
  onRemoteStream?: (stream: MediaStream) => void;
  onAssistantSpeaking?: (
    speaking: boolean,
    details?: { eventType: string; responseId?: string; reason?: string }
  ) => void;
  /** Fires true when VAD detects real user speech started (not during assistant speaking).
   *  Fires false when VAD detects user speech stopped. */
  onUserSpeaking?: (speaking: boolean) => void;
  /** Fires when a non-echo user audio buffer is committed — signals AI is about to think. */
  onThinkingStart?: () => void;
}

export interface RealtimeSession {
  token: string;
  expiresAt: number;
  model: string;
  voice: string;
}

export class RealtimeWebRTC {
  private peerConnection: RTCPeerConnection | null = null;
  private dataChannel: RTCDataChannel | null = null;
  private audioElement: HTMLAudioElement | null = null;
  private config: RealtimeConfig;
  private isConnected = false;
  private assistantSpeaking = false;
  private activeResponseId: string | null = null;
  /** Timestamp (ms) when the last output_audio_buffer.stopped fired. Used to
   * apply a brief post-speech suppression window on user transcripts so that
   * audio committed just before mic-disable doesn't slip through. */
  private lastAssistantSpeakEndMs = 0;
  private userTranscriptBuffers = new Map<string, string>();
  private processedUserTranscriptItems = new Set<string>();
  private lastEmittedUserTranscriptNorm = "";
  private noiseFreezeTimeout: NodeJS.Timeout | null = null;
  private mediaStream: MediaStream | null = null;
  private audioStream: MediaStream | null = null;
  private isInitialized = false;
  /** Item IDs whose audio was committed to OpenAI while the assistant was
   * actively speaking. These are genuine echo candidates and should be
   * suppressed. Items committed during silence are real candidate answers
   * and must NOT be suppressed even if the transcript arrives late (i.e.
   * after the assistant has already started the next response). */
  private echoSuspectItemIds = new Set<string>();
  /** Timestamp (ms) when the VAD last committed a user audio buffer.
   * Used to detect responses that fire without real user speech (echo-driven). */
  private lastUserAudioCommittedMs = 0;
  /** Whether the last committed user audio item was an echo suspect. */
  private lastUserAudioWasEchoSuspect = false;
  /** AudioContext created for the mic processing chain (highpass + compressor).
   * Stored so it can be explicitly closed in disconnect() to free resources. */
  private micAudioContext: AudioContext | null = null;
  /** Pending setTimeout handle for delayed mic re-enablement after AI speech.
   * A 600 ms post-speech guard prevents speaker echo from reaching OpenAI. */
  private pendingMicEnableTimeout: NodeJS.Timeout | null = null;

  constructor(config: RealtimeConfig = {}) {
    this.config = config;
  }

  /**
   * Connect to OpenAI Realtime API
   */
  async connect(): Promise<void> {
    try {
      console.log('RealtimeWebRTC: Starting connection...');

      // Step 1: Get ephemeral session token from our backend
      const session = await this.createSession();
      console.log('RealtimeWebRTC: Session created, expires at', new Date(session.expiresAt * 1000).toISOString());

      // Step 2: Create WebRTC peer connection
      // STUN servers are required so that ICE can discover public (reflexive)
      // candidates when the browser is behind NAT. Without them, connections
      // fail on most real-world networks producing "ICE failed" warnings.
      this.peerConnection = new RTCPeerConnection({
        iceServers: [
          { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }
        ]
      });

      // Step 3: Set up audio element for remote audio playback
      this.audioElement = document.createElement('audio');
      this.audioElement.autoplay = true;
      this.audioElement.setAttribute('playsinline', 'true');
      this.audioElement.muted = false;
      this.audioElement.style.display = 'none';

      document.body.appendChild(this.audioElement);

      // Handle incoming audio tracks from OpenAI
      this.peerConnection.ontrack = (event) => {
        console.log('RealtimeWebRTC: Received remote audio track');
        if (this.audioElement) {
          this.audioElement.srcObject = event.streams[0];
          const playPromise = this.audioElement.play();
          if (playPromise) {
            playPromise.catch(err => {
              console.warn('RealtimeWebRTC: Unable to autoplay remote audio', err);
            });
          }
        }
        this.config.onAudioTrack?.(event.track);
        this.config.onRemoteStream?.(event.streams[0]);
      };

      // Handle connection state changes
      this.peerConnection.onconnectionstatechange = () => {
        const state = this.peerConnection?.connectionState;
        console.log('RealtimeWebRTC: Connection state changed to', state);

        if (state === 'connected') {
          this.isConnected = true;
          this.config.onConnected?.();
        } else if (state === 'disconnected' || state === 'failed' || state === 'closed') {
          this.isConnected = false;
          this.setAssistantSpeaking(false, { eventType: `pc.connectionstate.${state ?? 'unknown'}` });
          this.config.onDisconnected?.();
        }
      };

      // Step 4: Add local microphone track
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: this.config.micDeviceId ? { exact: this.config.micDeviceId } : undefined,
          echoCancellation: { ideal: true },
          noiseSuppression: { ideal: true },
          autoGainControl: { ideal: true },
          channelCount: 1,
          sampleRate: 48000,
          sampleSize: 16
        }
      });

      const track = micStream.getAudioTracks()[0];

      console.log("Using microphone: ", track.label, track.getSettings());

      // Create an AudioContext to apply a client-side high-pass filter
      // This actively strips out bass rumbles (fans/AC hums) before transmission
      try {
        const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
        this.micAudioContext = new AudioContextClass({ sampleRate: 48000 });
        const audioContext = this.micAudioContext;
        const source = audioContext.createMediaStreamSource(micStream);

        // Highpass filter removes sub-80 Hz rumble (AC hum, table vibration) while
        // preserving all speech fundamentals (male voice ~85 Hz, female ~165 Hz).
        // 300 Hz was too aggressive — it cut into vowel fundamentals and made
        // voices sound thin/tinny.
        const highpassFilter = audioContext.createBiquadFilter();
        highpassFilter.type = 'highpass';
        highpassFilter.frequency.setValueAtTime(80, audioContext.currentTime);

        // Light dynamics compressor — just enough to tame sudden peaks, not
        // a noise gate.  The browser's built-in AEC/NS/AGC (echoCancellation,
        // noiseSuppression, autoGainControl) already handles the heavy lifting.
        // Previous settings (-30 dB / 12:1 / 3 ms attack) caused pumping
        // artifacts that muddied both the transmitted voice and the recording.
        const dynamicsCompressor = audioContext.createDynamicsCompressor();
        dynamicsCompressor.threshold.setValueAtTime(-24, audioContext.currentTime);
        dynamicsCompressor.knee.setValueAtTime(6, audioContext.currentTime);
        dynamicsCompressor.ratio.setValueAtTime(4, audioContext.currentTime);
        dynamicsCompressor.attack.setValueAtTime(0.02, audioContext.currentTime);  // 20 ms — gentler onset
        dynamicsCompressor.release.setValueAtTime(0.15, audioContext.currentTime); // 150 ms

        const destination = audioContext.createMediaStreamDestination();

        // Connect the chain: Mic -> Highpass -> Compressor -> Output Stream
        source.connect(highpassFilter);
        highpassFilter.connect(dynamicsCompressor);
        dynamicsCompressor.connect(destination);

        const processedTrack = destination.stream.getAudioTracks()[0];

        this.peerConnection?.addTrack(processedTrack, destination.stream);
        console.log('RealtimeWebRTC: Added hardware-filtered microphone track to peer connection');
      } catch (e) {
        console.warn('RealtimeWebRTC: AudioContext filtering failed, falling back to raw mic track', e);
        micStream.getTracks().forEach(track => {
          this.peerConnection?.addTrack(track, micStream);
        });
      }
      // Expose local mic stream for UI analytics/visualization
      this.config.onLocalStream?.(micStream);

      // Step 5: Create data channel for control messages
      this.dataChannel = this.peerConnection.createDataChannel('oai-events');
      this.dataChannel.onmessage = this.handleDataChannelMessage.bind(this);
      this.dataChannel.onopen = () => {
        console.log('RealtimeWebRTC: Data channel opened');

        const transcriptionModel = this.config.transcriptionModel || 'whisper-1';

        // IMPORTANT: session.update over the data channel requires the session
        // object to include `type: "realtime"` (same as the REST client_secrets
        // payload). Omitting it causes:
        //   "Missing required parameter: 'session.type'"
        // and the entire update is rejected, leaving VAD with default settings
        // where create_response is false — so the AI never auto-replies after
        // the first manually triggered response.create.
        //
        // Keys must be FLAT top-level fields (voice, input_audio_transcription,
        // turn_detection) — NOT the nested audio.{input,output} REST structure.
        this.sendMessage({
          type: 'session.update',
          session: {
            type: 'realtime',
            ...(this.config.instructions ? { instructions: this.config.instructions } : {}),
            input_audio_transcription: {
              model: transcriptionModel,
              ...(this.config.transcriptionLanguage ? { language: this.config.transcriptionLanguage } : {}),
              ...(this.config.transcriptionPrompt ? { prompt: this.config.transcriptionPrompt } : {}),
            },
            turn_detection: {
              type: 'server_vad',
              // 0.85 is more noise-resistant than the default 0.70; ambient noise
              // in a room rarely crosses this level so false VAD triggers are
              // minimised without making speech detection sluggish.
              threshold: 0.85,
              prefix_padding_ms: 300,
              silence_duration_ms: 3500,
              create_response: true,
              interrupt_response: false,
            },
          }
        });

        // Delay response.create so session.update is fully applied by the
        // server before the first AI turn begins. 300ms gives the server
        // enough time to process the update and apply VAD/create_response
        // config. Guard with activeResponseId so a reconnect scenario
        // (data channel re-opens while a response is already live) does
        // not double-trigger the AI.
        setTimeout(() => {
          if (!this.activeResponseId) {
            console.log('RealtimeWebRTC: [lifecycle] sending initial response.create');
            this.sendMessage({ type: 'response.create' });
          } else {
            console.warn('RealtimeWebRTC: [lifecycle] skipping response.create — activeResponseId already set', { activeResponseId: this.activeResponseId });
          }
        }, 300);
      };

      // Step 6: Create and set local SDP offer
      const offer = await this.peerConnection.createOffer();
      await this.peerConnection.setLocalDescription(offer);

      console.log('RealtimeWebRTC: Created local SDP offer');

      // Step 7: Send offer to OpenAI and get answer
      const baseUrl = 'https://api.openai.com/v1/realtime/calls';
      const offerSdp = offer.sdp ?? this.peerConnection.localDescription?.sdp;
      if (!offerSdp) {
        throw new Error('Failed to create SDP offer (missing offer.sdp)');
      }

      const sdpResponse = await fetch(baseUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${session.token}`,
          'Content-Type': 'application/sdp'
        },
        body: offerSdp
      });

      if (!sdpResponse.ok) {
        const errorText = await sdpResponse.text().catch(() => '');
        const suffix = errorText ? ` - ${errorText}` : '';
        throw new Error(`Failed to exchange SDP: ${sdpResponse.status} ${sdpResponse.statusText}${suffix}`);
      }

      const answerSdp = await sdpResponse.text();
      console.log('RealtimeWebRTC: Received remote SDP answer');

      // Step 8: Set remote description
      await this.peerConnection.setRemoteDescription({
        type: 'answer',
        sdp: answerSdp
      });

      console.log('RealtimeWebRTC: Connection established successfully');

    } catch (error) {
      console.error('RealtimeWebRTC: Connection failed:', error);
      this.config.onError?.(error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
  }

  /**
   * Disconnect from OpenAI Realtime API
   */
  disconnect(): void {
    console.log('RealtimeWebRTC: Disconnecting...');

    // console.error(
    //   '[RTC_DEBUG] disconnect called',
    //   new Error().stack
    // );
    // this.setAssistantSpeaking(false, { eventType: 'client.disconnect' });

    // 1. Pause and detach the HTML Audio element first to break the hardware audio path
    if (this.audioElement) {
      this.audioElement.pause();
      this.audioElement.srcObject = null;
      this.audioElement.remove();
      this.audioElement = null;
    }

    // 2. Explicitly stop all local tracks attached to our WebRTC senders
    if (this.peerConnection) {
      this.peerConnection.getSenders().forEach(sender => {
        if (sender.track) {
          sender.track.stop();
        }
      });
      this.peerConnection.close();
      this.peerConnection = null;
    }

    // 3. Clear data channels
    if (this.dataChannel) {
      this.dataChannel.close();
      this.dataChannel = null;
    }
    if (this.noiseFreezeTimeout) clearTimeout(this.noiseFreezeTimeout);
    if (this.pendingMicEnableTimeout) {
      clearTimeout(this.pendingMicEnableTimeout);
      this.pendingMicEnableTimeout = null;
    }
    if (this.micAudioContext) {
      this.micAudioContext.close().catch(() => {});
      this.micAudioContext = null;
    }

    this.mediaStream = null;
    this.audioStream = null;
    this.isInitialized = false;

    this.userTranscriptBuffers.clear();
    this.processedUserTranscriptItems.clear();
    this.echoSuspectItemIds.clear();
    this.lastEmittedUserTranscriptNorm = "";
    this.lastAssistantSpeakEndMs = 0;
    this.lastUserAudioCommittedMs = 0;
    this.lastUserAudioWasEchoSuspect = false;

    this.isConnected = false;
    this.config.onDisconnected?.();
    console.log('RealtimeWebRTC: Disconnected');
  }

  /**
   * Send a message via data channel
   */
  sendMessage(message: any): void {
    if (!this.dataChannel || this.dataChannel.readyState !== 'open') {
      console.warn('RealtimeWebRTC: Data channel not open, cannot send message');
      return;
    }

    try {
      this.dataChannel.send(JSON.stringify(message));
      // console.log('RealtimeWebRTC: Sent message:', message.type);
    } catch (error) {
      console.error('RealtimeWebRTC: Failed to send message:', error);
    }
  }

  /**
   * Handle incoming data channel messages
   */
  private handleDataChannelMessage(event: MessageEvent): void {
    try {
      const message = JSON.parse(event.data);
      // console.log('RealtimeWebRTC: Received message:', message.type);

      const ts = new Date().toISOString();

      if (message.type === 'response.created') {
        this.activeResponseId = message?.response?.id ?? null;
        const msSinceUserAudio = this.lastUserAudioCommittedMs
          ? Date.now() - this.lastUserAudioCommittedMs
          : null;
        const isSuspiciousResponse =
          msSinceUserAudio === null || msSinceUserAudio > 4000 || this.lastUserAudioWasEchoSuspect;
        const logFn = isSuspiciousResponse ? console.warn : console.log;
        logFn('RealtimeWebRTC: [lifecycle] response.created', {
          ts,
          responseId: this.activeResponseId,
          assistantSpeaking: this.assistantSpeaking,
          msSinceLastUserAudioCommit: msSinceUserAudio,
          lastUserAudioWasEchoSuspect: this.lastUserAudioWasEchoSuspect,
          verdict: isSuspiciousResponse
            ? '⚠️  SUSPICIOUS — no recent real user audio; likely echo-driven response'
            : '✅ OK — user audio was recently committed',
        });
      } else if (message.type === 'output_audio_buffer.started') {
        console.log('RealtimeWebRTC: [lifecycle] audio started', {
          ts,
          responseId: message?.response_id,
          assistantSpeaking: this.assistantSpeaking,
        });
        this.setAssistantSpeaking(true, { eventType: message.type, responseId: message?.response_id });
      } else if (message.type === 'output_audio_buffer.stopped') {
        this.lastAssistantSpeakEndMs = Date.now();
        console.log('RealtimeWebRTC: [lifecycle] audio stopped', {
          ts,
          responseId: message?.response_id,
          assistantSpeaking: this.assistantSpeaking,
        });
        this.setAssistantSpeaking(false, { eventType: message.type, responseId: message?.response_id });
      } else if (message.type === 'output_audio_buffer.cleared') {
        this.lastAssistantSpeakEndMs = Date.now();
        console.warn('RealtimeWebRTC: [lifecycle] audio buffer CLEARED (interrupted)', {
          ts,
          responseId: message?.response_id,
        });
        this.setAssistantSpeaking(false, { eventType: message.type, responseId: message?.response_id });
      } else if (message.type === 'response.done') {
        const status = message?.response?.status;
        const reason = message?.response?.status_details?.reason;
        console.log('RealtimeWebRTC: [lifecycle] response.done', {
          ts,
          responseId: message?.response?.id,
          status,
          reason,
          assistantSpeaking: this.assistantSpeaking,
        });
        if (this.activeResponseId === (message?.response?.id ?? null)) {
          this.activeResponseId = null;
        }
        if (status === 'cancelled' || status === 'failed' || status === 'incomplete') {
          console.warn('RealtimeWebRTC: [lifecycle] response ended abnormally', { ts, status, reason });
          this.setAssistantSpeaking(false, { eventType: message.type, responseId: message?.response?.id, reason });
        }
      } else if (message.type === 'error') {
        console.log('RealtimeWebRTC: [server error]', { ts, error: message?.error });
      } else if (message.type === 'input_audio_buffer.speech_started') {
        const logData = {
          ts,
          assistantSpeaking: this.assistantSpeaking,
          activeResponseId: this.activeResponseId,
          msSinceAudioStopped: Date.now() - this.lastAssistantSpeakEndMs,
        };
        if (!this.assistantSpeaking) {
          console.log('RealtimeWebRTC: [vad] user speech started', logData);
          this.config.onUserSpeaking?.(true);

          if (this.noiseFreezeTimeout) clearTimeout(this.noiseFreezeTimeout);
          this.noiseFreezeTimeout = setTimeout(() => {
            console.warn('RealtimeWebRTC: [watchdog] Continuous ambient lock detected. Resetting VAD pipeline (NOT forcing response).');

            // 1. Clear the buffered noise that is keeping the VAD perpetually open
            this.sendMessage({ type: 'input_audio_buffer.clear' });

            // 2. Temporarily disable server VAD to break the infinite-speech loop.
            //    IMPORTANT: session.update requires `type: 'realtime'` or the server
            //    returns "Missing required parameter: 'session.type'" and ignores the update.
            this.sendMessage({
              type: 'session.update',
              session: {
                type: 'realtime',
                turn_detection: null,
              }
            });

            // 3. Re-enable server VAD after a short pause.
            //    Do NOT send response.create here — that was causing the AI to
            //    forcibly advance to the next question every time ambient noise
            //    triggered the watchdog, regardless of whether the candidate had
            //    actually answered.
            //    100 ms is enough for the server to process the buffer.clear before
            //    VAD is re-armed; 300 ms was long enough for a real utterance start
            //    to be missed, causing the "AI stuck" symptom.
            setTimeout(() => {
              this.sendMessage({
                type: 'session.update',
                session: {
                  type: 'realtime',
                  turn_detection: {
                    type: 'server_vad',
                    threshold: 0.85,
                    prefix_padding_ms: 300,
                    silence_duration_ms: 3500,
                    create_response: true,
                    interrupt_response: false,
                  }
                }
              });
            }, 100);

            this.config.onUserSpeaking?.(false);
          }, 50000); // 50 s — give enough time for a real answer before treating as stuck
        
      } else {
        console.log('RealtimeWebRTC: [vad] user speech started', logData);
        // Fire onUserSpeaking only when assistant is NOT speaking (real user turn).
        this.config.onUserSpeaking?.(true);
      }
    } else if (message.type === 'input_audio_buffer.speech_stopped') {
      console.log('RealtimeWebRTC: [vad] user speech stopped');
      this.config.onUserSpeaking?.(false);

      // Clean break found! The user paused or finished a sentence. Clear the watchdog.
      if (this.noiseFreezeTimeout) {
        clearTimeout(this.noiseFreezeTimeout);
        this.noiseFreezeTimeout = null;
      }
    } else if (message.type === 'input_audio_buffer.committed') {
      const committedItemId = typeof message?.item_id === 'string' ? message.item_id : '';
      if (committedItemId && this.assistantSpeaking) {
        // Audio was captured and committed while the AI was speaking — this
        // is the only reliable signal that the audio is echo/bleed rather
        // than a real candidate answer. Mark it so Guard 1 can suppress the
        // transcript regardless of when it eventually arrives.
        this.echoSuspectItemIds.add(committedItemId);
        console.warn('RealtimeWebRTC: [echo-guard] Marking item as echo suspect — committed during AI speech', {
          ts,
          itemId: committedItemId,
        });
      }
      const isEchoCommit = committedItemId
        ? this.echoSuspectItemIds.has(committedItemId)
        : this.assistantSpeaking;
      this.lastUserAudioCommittedMs = Date.now();
      this.lastUserAudioWasEchoSuspect = isEchoCommit;
      const msSinceAISpeakEnd = Date.now() - this.lastAssistantSpeakEndMs;
      const commitLogFn = isEchoCommit ? console.warn : console.log;
      commitLogFn('RealtimeWebRTC: [vad] input buffer committed', {
        ts,
        assistantSpeaking: this.assistantSpeaking,
        activeResponseId: this.activeResponseId,
        itemId: committedItemId || undefined,
        isEchoSuspect: isEchoCommit,
        msSinceAISpeakEnd,
        verdict: isEchoCommit
          ? '⚠️  ECHO COMMIT — committed during AI speech; transcript will be suppressed but AI will still respond'
          : msSinceAISpeakEnd < 800
            ? '⚠️  POST-SPEECH COMMIT — very soon after AI finished; possible tail echo'
            : '✅ REAL USER AUDIO',
      });

      // ── NEW: Fire onThinkingStart for non-echo commits only ──────────────
      // This signals the parent that Alma is about to think/respond.
      // Echo-suspect commits are excluded because the AI is responding to
      // its own audio bleed, not to a real candidate answer.
      if (!isEchoCommit) {
        console.log('RealtimeWebRTC: [thinking] Firing onThinkingStart — non-echo commit detected');
        this.config.onThinkingStart?.();
      }
      // ────────────────────────────────────────────────────────────────────
    }

    // Handle transcript events
    if (
      message.type === 'conversation.item.input_audio_transcription.delta' ||
      message.type === 'conversation.item.input_audio_transcription.completed'
    ) {
      const itemRole = message?.item?.role ?? message?.role;
      if (itemRole && itemRole !== 'user') return;
      const itemId = typeof message?.item_id === 'string' ? message.item_id : '';
      const transcriptText = typeof message?.delta === 'string'
        ? message.delta
        : typeof message?.transcript === 'string'
          ? message.transcript
          : '';

      if (!transcriptText) return;

      if (message.type === 'conversation.item.input_audio_transcription.delta') {
        // Delta fragments are only buffered; we emit a user transcript once,
        // on the completed event, to avoid duplicate saves downstream.
        if (itemId) {
          const existing = this.userTranscriptBuffers.get(itemId) || '';
          this.userTranscriptBuffers.set(itemId, `${existing}${transcriptText}`);
        }
        return;
      }

      if (itemId && this.processedUserTranscriptItems.has(itemId)) {
        return;
      }

      const buffered = itemId ? this.userTranscriptBuffers.get(itemId) || '' : '';
      const userTranscript = (buffered || transcriptText).trim();
      if (userTranscript) {
        const normalized = userTranscript.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
        if (normalized && normalized === this.lastEmittedUserTranscriptNorm) {
          if (itemId) {
            this.userTranscriptBuffers.delete(itemId);
            this.processedUserTranscriptItems.add(itemId);
          }
          return;
        }

        // ── Echo / post-speech suppression guards ────────────────────────────
        // Guard 1: Suppress transcripts whose audio was committed while the
        // assistant was actively speaking (true echo / mic-bleed). We rely on
        // the commit-time flag (echoSuspectItemIds) rather than the current
        // assistantSpeaking state so that legitimate candidate answers that
        // were captured during silence but whose transcription arrives late
        // (after the AI has started its next response) are NOT suppressed.
        const isEchoSuspect = itemId
          ? this.echoSuspectItemIds.has(itemId)
          : this.assistantSpeaking; // fallback when itemId is absent
        if (isEchoSuspect) {
          console.warn('RealtimeWebRTC: [echo-guard] Suppressing user transcript — audio committed during AI speech (echo suspect)', {
            transcript: userTranscript.slice(0, 80),
            itemId,
            assistantSpeaking: this.assistantSpeaking,
            activeResponseId: this.activeResponseId,
          });
          if (itemId) {
            this.userTranscriptBuffers.delete(itemId);
            this.processedUserTranscriptItems.add(itemId);
            this.echoSuspectItemIds.delete(itemId); // cleanup
          }
          return;
        }

        // Guard 2: Short utterances (≤ 3 words) arriving within 1 200 ms of the
        // assistant finishing are almost certainly echo / microphone bleed from
        // the tail of the AI's audio output — not a real candidate response.
        // EXCEPTION: always pass through exit/farewell intents ("bye", "goodbye",
        // "done", "stop", "end", etc.) even if short, because those signal the
        // candidate wants to leave and must reach the intent-detection layer.
        const EXIT_INTENT_RE = /\b(bye|goodbye|end|stop|done|finish|leave|i'm done|i am done)\b/;
        const wordCount = normalized.split(/\s+/).filter(Boolean).length;
        const msSinceSpeakEnd = Date.now() - this.lastAssistantSpeakEndMs;
        if (wordCount <= 3 && msSinceSpeakEnd < 1200 && !EXIT_INTENT_RE.test(normalized)) {
          console.warn('RealtimeWebRTC: [echo-guard] Suppressing short post-speech transcript', {
            transcript: userTranscript.slice(0, 80),
            wordCount,
            msSinceSpeakEnd,
          });
          if (itemId) {
            this.userTranscriptBuffers.delete(itemId);
            this.processedUserTranscriptItems.add(itemId);
          }
          return;
        }
        // ─────────────────────────────────────────────────────────────────────

        if (itemId) {
          this.userTranscriptBuffers.delete(itemId);
          this.processedUserTranscriptItems.add(itemId);
        }
        this.lastEmittedUserTranscriptNorm = normalized;
        console.log('RealtimeWebRTC: [transcript] emitting user transcript', {
          transcript: userTranscript.slice(0, 80),
          wordCount,
          msSinceSpeakEnd,
        });
        this.config.onTranscript?.(userTranscript, 'user');
      }
    } else if (
      message.type === 'response.output_audio_transcript.delta' ||
      message.type === 'response.audio_transcript.delta'
    ) {
      const assistantDelta = typeof message?.delta === 'string' ? message.delta : '';
      if (assistantDelta) {
        this.config.onTranscript?.(assistantDelta, 'assistant');
      }
    }

    // Additional event handling can be added here
  } catch(error) {
    console.error('RealtimeWebRTC: Failed to parse data channel message:', error);
  }
}

  private setAssistantSpeaking(
  speaking: boolean,
  details: { eventType: string; responseId?: string; reason?: string }
): void {
  if(this.assistantSpeaking === speaking) return;
  this.assistantSpeaking = speaking;
  this.config.onAssistantSpeaking?.(speaking, details);
}

  /**
   * Create ephemeral session token via backend endpoint
   */
  private async createSession(): Promise < RealtimeSession > {
  const response = await fetch('/api/realtime-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: this.config.model,
      voice: this.config.voice,
      instructions: this.config.instructions,
      temperature: this.config.temperature
    })
  });

  if(!response.ok) {
  const text = await response.text().catch(() => '');
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  const message = parsed?.error || parsed?.details || text || 'Failed to create session';
  throw new Error(`Realtime session error: ${message}`);
}

const data = await response.json();
return data.session;
  }

/**
 * Check if currently connected
 */
getConnectionState(): boolean {
  return this.isConnected;
}

/**
 * Inject a system-level instruction into the conversation and trigger a response.
 * Used for client-side silence detection: the caller passes a directive telling
 * the AI exactly what to do (ask for confirmation, or move on).
 * The item is created with role "system" so it is never emitted as a user transcript.
 */
injectSystemMessage(text: string): void {
  if(!this.dataChannel || this.dataChannel.readyState !== 'open') {
  console.warn('RealtimeWebRTC: [silence] Data channel not open — cannot inject system message');
  return;
}
if (this.activeResponseId) {
  console.log('RealtimeWebRTC: [silence] Skipping inject — active response already in progress', {
    activeResponseId: this.activeResponseId,
  });
  return;
}
console.log('RealtimeWebRTC: [silence] Injecting system message', { text: text.slice(0, 80) });
this.sendMessage({
  type: 'conversation.item.create',
  item: {
    type: 'message',
    role: 'system',
    content: [{ type: 'input_text', text }],
  },
});
// Small delay so the server registers the item before we request a response
setTimeout(() => {
  if (this.activeResponseId) {
    console.log('RealtimeWebRTC: [silence] Skipping response.create — response started during delay');
    return;
  }
  this.sendMessage({ type: 'response.create' });
}, 120);
  }
setMicTransmission(enabled: boolean) {
  if (!this.peerConnection) return;

  // Cancel any pending delayed-enable so we don't accidentally re-open mic
  if (this.pendingMicEnableTimeout) {
    clearTimeout(this.pendingMicEnableTimeout);
    this.pendingMicEnableTimeout = null;
  }

  if (!enabled) {
    // Mute immediately — no delay needed when silencing
    this._applyMicTransceiverDirection('recvonly');
  } else {
    // Post-speech echo guard: if the assistant stopped speaking very recently,
    // delay mic re-enablement by 600 ms so that the speaker echo (the tail of
    // the AI's last sentence still resonating in the room) has time to decay
    // before the mic starts forwarding audio to OpenAI again. Without this delay
    // the echo gets committed as "user audio" and can trigger spurious AI
    // responses or lock the 50 s VAD watchdog, making the AI appear stuck.
    const POST_SPEECH_GUARD_MS = 600;
    const msSinceSpeakEnd = this.lastAssistantSpeakEndMs
      ? Date.now() - this.lastAssistantSpeakEndMs
      : Infinity;

    if (msSinceSpeakEnd < POST_SPEECH_GUARD_MS) {
      const remaining = POST_SPEECH_GUARD_MS - msSinceSpeakEnd;
      console.log(`RealtimeWebRTC: Mic re-enable delayed by ${remaining.toFixed(0)} ms (post-speech echo guard)`);
      this.pendingMicEnableTimeout = setTimeout(() => {
        this.pendingMicEnableTimeout = null;
        this._applyMicTransceiverDirection('sendrecv');
      }, remaining);
    } else {
      this._applyMicTransceiverDirection('sendrecv');
    }
  }
}

private _applyMicTransceiverDirection(direction: 'sendrecv' | 'recvonly'): void {
  if (!this.peerConnection) return;
  this.peerConnection.getTransceivers().forEach(transceiver => {
    if (transceiver.sender.track?.kind === 'audio') {
      transceiver.direction = direction;
      console.log(`RealtimeWebRTC: Mic transmission set to ${direction}`);
    }
  });
}

  /**
   * Get peer connection stats
   */
  async getStats(): Promise < RTCStatsReport | null > {
  if(!this.peerConnection) return null;
  return await this.peerConnection.getStats();
}

}