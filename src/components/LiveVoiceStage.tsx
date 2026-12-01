import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowUp,
  Check,
  CheckCircle2,
  Loader2,
  MessageSquareText,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  AppDefinition,
  AppId,
  PendingAction,
  PermissionMode,
  PermissionRequest,
  ToolExecutionReceipt,
  WorkspaceSnapshot,
} from '../types/assistant';
import { APP_ICONS } from '../utils/appIcons';

interface LiveVoiceStageProps {
  sessionId: string;
  apps: AppDefinition[];
  permissions: Record<AppId, PermissionMode>;
  onWorkspaceUpdate: (ws: WorkspaceSnapshot) => void;
  onSetPermission: (appId: AppId, mode: PermissionMode) => Promise<void>;
  onSwitchToTextChat: () => void;
}

interface TranscriptEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

type LiveStatus = 'connecting' | 'listening' | 'speaking' | 'needs_gesture' | 'disconnected' | 'error';

function downsampleTo16kInt16(input: Float32Array, inputSampleRate: number): Int16Array {
  if (inputSampleRate === 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = inputSampleRate / 16000;
  const newLength = Math.floor(input.length / ratio);
  const out = new Int16Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < out.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < input.length; i++) {
      accum += input[i];
      count++;
    }
    const sample = count > 0 ? accum / count : 0;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[offsetResult] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return out;
}

function int16ToBase64(int16: Int16Array): string {
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64Pcm24kToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768.0;
  }
  return float32;
}

export function LiveVoiceStage({
  sessionId,
  apps,
  permissions,
  onWorkspaceUpdate,
  onSetPermission,
  onSwitchToTextChat,
}: LiveVoiceStageProps) {
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const [isMuted, setIsMuted] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([]);
  const [liveInputDraft, setLiveInputDraft] = useState('');
  const [liveOutputDraft, setLiveOutputDraft] = useState('');
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [permissionRequest, setPermissionRequest] = useState<PermissionRequest | null>(null);
  const [recentReceipts, setRecentReceipts] = useState<ToolExecutionReceipt[]>([]);
  const [quickText, setQuickText] = useState('');

  // Mutable refs to avoid stale closures inside audio callbacks
  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const isMutedRef = useRef(false);
  const nextStartTimeRef = useRef(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const micLevelRef = useRef(0);
  const speakerLevelRef = useRef(0);
  const ringRef = useRef<HTMLDivElement>(null);
  const animFrameRef = useRef<number | null>(null);
  const inputDraftRef = useRef('');
  const outputDraftRef = useRef('');
  const mountedRef = useRef(true);

  const getAppName = (id: AppId) => apps.find((a) => a.id === id)?.name || id;

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  // Smooth compositor-only visual ring animation driven by real mic/speaker audio levels
  useEffect(() => {
    let running = true;
    const tick = () => {
      if (!running) return;
      const targetLevel = Math.max(micLevelRef.current, speakerLevelRef.current);
      if (ringRef.current) {
        const scale = 1 + Math.min(0.28, targetLevel * 0.85);
        ringRef.current.style.transform = `scale(${scale.toFixed(3)})`;
      }
      micLevelRef.current *= 0.86;
      speakerLevelRef.current *= 0.88;
      animFrameRef.current = requestAnimationFrame(tick);
    };
    animFrameRef.current = requestAnimationFrame(tick);
    return () => {
      running = false;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, []);

  const stopPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // already stopped
      }
    }
    activeSourcesRef.current = [];
    nextStartTimeRef.current = 0;
    speakerLevelRef.current = 0;
  }, []);

  const teardown = useCallback(() => {
    stopPlayback();
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (inputCtxRef.current) {
      void inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      void outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
  }, [stopPlayback]);

  const playPcm24kChunk = useCallback((base64Audio: string) => {
    const ctx = outputCtxRef.current;
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const float32 = base64Pcm24kToFloat32(base64Audio);
    if (float32.length === 0) return;

    // Compute RMS for visual ring
    let sum = 0;
    for (let i = 0; i < float32.length; i += 4) {
      sum += float32[i] * float32[i];
    }
    speakerLevelRef.current = Math.min(1, Math.sqrt(sum / Math.max(1, float32.length / 4)) * 2.5);

    const buffer = ctx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startTime = Math.max(now, nextStartTimeRef.current);
    source.start(startTime);
    nextStartTimeRef.current = startTime + buffer.duration;

    activeSourcesRef.current.push(source);
    setStatus('speaking');

    source.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
      if (activeSourcesRef.current.length === 0 && mountedRef.current) {
        setStatus((prev) => (prev === 'speaking' ? 'listening' : prev));
      }
    };
  }, []);

  const connectLive = useCallback(
    async (options?: { reconnect?: boolean; followUpText?: string }) => {
      teardown();
      setErrorMsg(null);
      setStatus('connecting');

      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setStatus('error');
          setErrorMsg('Brauzeringiz jonli mikrofonni qo‘llab-quvvatlamaydi.');
          return;
        }

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (!mountedRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const inputCtx = new AudioContext({ sampleRate: 16000 });
        const outputCtx = new AudioContext({ sampleRate: 24000 });
        inputCtxRef.current = inputCtx;
        outputCtxRef.current = outputCtx;

        if (outputCtx.state === 'suspended') {
          try {
            await outputCtx.resume();
          } catch {
            // Will resume on first user interaction
          }
        }
        if (inputCtx.state === 'suspended') {
          try {
            await inputCtx.resume();
          } catch {
            // Will resume on first user interaction
          }
        }

        const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
        const qs = new URLSearchParams({
          sessionId,
          ...(options?.reconnect ? { reconnect: '1' } : {}),
        });
        const ws = new WebSocket(`${proto}//${location.host}/live?${qs.toString()}`);
        wsRef.current = ws;

        ws.onopen = () => {
          if (!mountedRef.current) return;
          const source = inputCtx.createMediaStreamSource(stream);
          const processor = inputCtx.createScriptProcessor(4096, 1, 1);
          processorRef.current = processor;

          // Keep processor alive with silent gain so mic doesn't echo back to speakers
          const silentGain = inputCtx.createGain();
          silentGain.gain.value = 0;

          source.connect(processor);
          processor.connect(silentGain);
          silentGain.connect(inputCtx.destination);

          processor.onaudioprocess = (ev) => {
            if (ws.readyState !== WebSocket.OPEN || isMutedRef.current) return;
            const channelData = ev.inputBuffer.getChannelData(0);

            // Compute mic RMS
            let sum = 0;
            for (let i = 0; i < channelData.length; i += 4) {
              sum += channelData[i] * channelData[i];
            }
            const rms = Math.sqrt(sum / Math.max(1, channelData.length / 4));
            micLevelRef.current = Math.min(1, rms * 3.5);

            const pcm16 = downsampleTo16kInt16(channelData, inputCtx.sampleRate);
            const base64 = int16ToBase64(pcm16);
            ws.send(JSON.stringify({ type: 'audio', audio: base64 }));
          };
        };

        ws.onmessage = (event) => {
          if (!mountedRef.current) return;
          const msg = JSON.parse(String(event.data)) as {
            type: string;
            audio?: string;
            text?: string;
            error?: string;
            pendingAction?: PendingAction;
            permissionRequest?: PermissionRequest;
            receipt?: ToolExecutionReceipt;
            workspace?: WorkspaceSnapshot;
            actionId?: string;
            status?: 'approved' | 'rejected';
          };

          switch (msg.type) {
            case 'ready':
              setStatus('listening');
              if (options?.followUpText && ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'text', text: options.followUpText }));
              }
              break;

            case 'audio':
              if (msg.audio) {
                playPcm24kChunk(msg.audio);
              }
              break;

            case 'interrupted':
              stopPlayback();
              setStatus('listening');
              break;

            case 'input_transcript':
              if (msg.text) {
                inputDraftRef.current += msg.text;
                setLiveInputDraft(inputDraftRef.current);
              }
              break;

            case 'output_transcript':
              if (msg.text) {
                outputDraftRef.current += msg.text;
                setLiveOutputDraft(outputDraftRef.current);
              }
              break;

            case 'turn_complete': {
              const userText = inputDraftRef.current.trim();
              const assistantText = outputDraftRef.current.trim();
              if (userText || assistantText) {
                setTranscripts((prev) => {
                  const next = [...prev];
                  if (userText) {
                    next.push({ id: `u_${Date.now()}`, role: 'user', text: userText });
                  }
                  if (assistantText) {
                    next.push({ id: `a_${Date.now() + 1}`, role: 'assistant', text: assistantText });
                  }
                  return next.slice(-16);
                });
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ type: 'save_turn', userText, assistantText }));
                }
              }
              inputDraftRef.current = '';
              outputDraftRef.current = '';
              setLiveInputDraft('');
              setLiveOutputDraft('');
              break;
            }

            case 'pending_action':
              if (msg.pendingAction) {
                setPendingAction(msg.pendingAction);
              }
              break;

            case 'action_resolved':
              setPendingAction(null);
              if (msg.receipt) {
                setRecentReceipts((prev) => [msg.receipt!, ...prev].slice(0, 4));
              }
              if (msg.workspace) {
                onWorkspaceUpdate(msg.workspace);
              }
              break;

            case 'permission_request':
              if (msg.permissionRequest) {
                setPermissionRequest(msg.permissionRequest);
              }
              if (msg.workspace) {
                onWorkspaceUpdate(msg.workspace);
              }
              break;

            case 'tool_receipt':
              if (msg.receipt) {
                setRecentReceipts((prev) => [msg.receipt!, ...prev].slice(0, 4));
              }
              if (msg.workspace) {
                onWorkspaceUpdate(msg.workspace);
              }
              break;

            case 'workspace_sync':
              if (msg.workspace) {
                onWorkspaceUpdate(msg.workspace);
              }
              break;

            case 'error':
              setErrorMsg(msg.error || 'Jonli suhbatda xatolik yuz berdi');
              setStatus('error');
              break;

            case 'closed':
              setStatus((prev) => (prev === 'error' ? 'error' : 'disconnected'));
              break;
          }
        };

        ws.onerror = () => {
          if (!mountedRef.current) return;
          setErrorMsg('Jonli aloqa uzildi. Qayta ulash tugmasini bosing.');
          setStatus('error');
        };

        ws.onclose = () => {
          if (!mountedRef.current) return;
          setStatus((prev) => (prev === 'error' ? 'error' : 'disconnected'));
        };
      } catch (err) {
        if (!mountedRef.current) return;
        const name = err instanceof DOMException ? err.name : '';
        if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'AbortError') {
          setStatus('needs_gesture');
          setErrorMsg(null);
        } else {
          setStatus('error');
          setErrorMsg(
            err instanceof Error ? err.message : 'Mikrofonni ishga tushirib bo‘lmadi.',
          );
        }
      }
    },
    [onWorkspaceUpdate, playPcm24kChunk, sessionId, stopPlayback, teardown],
  );

  // Start immediately on entry as requested by the user!
  useEffect(() => {
    mountedRef.current = true;
    void connectLive();
    return () => {
      mountedRef.current = false;
      teardown();
    };
  }, [connectLive, teardown]);

  // Resume suspended AudioContext on any user click inside the stage
  const ensureAudioUnlocked = () => {
    if (outputCtxRef.current?.state === 'suspended') {
      void outputCtxRef.current.resume().catch(() => {});
    }
    if (inputCtxRef.current?.state === 'suspended') {
      void inputCtxRef.current.resume().catch(() => {});
    }
  };

  const handleResolveLiveAction = (decision: 'approve_once' | 'approve_always' | 'reject') => {
    if (!pendingAction || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(
      JSON.stringify({
        type: 'resolve_action',
        actionId: pendingAction.id,
        decision,
      }),
    );
  };

  const handleGrantLivePermission = async (mode?: PermissionMode, deny?: boolean) => {
    if (!permissionRequest) return;
    const appId = permissionRequest.appId;
    setPermissionRequest(null);
    if (deny) return;
    await onSetPermission(appId, mode || 'allow');
    // Reconnect Live session so Gemini Live immediately gets the newly permitted tools
    await connectLive({
      reconnect: true,
      followUpText: `Men "${getAppName(appId)}" dasturiga ruxsat berdim. Endi avvalgi buyrug'imni bajaravering.`,
    });
  };

  const handleQuickTextSend = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = quickText.trim();
    if (!trimmed || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    ensureAudioUnlocked();
    wsRef.current.send(JSON.stringify({ type: 'text', text: trimmed }));
    setTranscripts((prev) =>
      [...prev, { id: `u_${Date.now()}`, role: 'user' as const, text: trimmed }].slice(-16),
    );
    setQuickText('');
  };

  const activeAllowedCount = Object.values(permissions).filter((m) => m !== 'off').length;

  const statusText =
    status === 'connecting'
      ? 'Jonli aloqaga ulanmoqda...'
      : status === 'speaking'
        ? 'Suhbatdosh gapirmoqda...'
        : status === 'listening'
          ? isMuted
            ? 'Mikrofon o‘chiq — gapirish uchun yoqing'
            : 'Sizni eshityapman, bemalol gapiring'
          : status === 'needs_gesture'
            ? 'Jonli muloqotni boshlash uchun mikrofon ruxsatini tasdiqlang'
            : status === 'error'
              ? 'Aloqa to‘xtadi'
              : 'Suhbat yakunlandi';

  return (
    <div
      onClick={ensureAudioUnlocked}
      className="flex flex-col h-full bg-slate-50"
    >
      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-3xl mx-auto flex flex-col items-center">
          {/* Top info strip */}
          <div className="w-full flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200 text-xs text-slate-500">
            <div className="flex items-center gap-2">
              <span className="font-medium text-slate-800">Jonli ovozli muloqot</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-700">
                {activeAllowedCount} / {apps.length} dastur faol
              </span>
            </div>
            <button
              type="button"
              onClick={onSwitchToTextChat}
              className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 font-medium cursor-pointer"
            >
              <MessageSquareText className="h-3.5 w-3.5" />
              <span>Matnli chatga o‘tish</span>
            </button>
          </div>

          {/* Acoustic Center Stage */}
          <div className="py-10 flex flex-col items-center text-center w-full">
            <div className="relative h-40 w-40 flex items-center justify-center">
              <div
                ref={ringRef}
                className={`absolute inset-0 rounded-full border transition-colors duration-150 ${
                  status === 'speaking'
                    ? 'border-blue-500/60 bg-blue-500/10'
                    : status === 'listening' && !isMuted
                      ? 'border-slate-400/50 bg-slate-200/50'
                      : 'border-slate-200 bg-slate-100/60'
                }`}
              />
              <div className="relative h-28 w-28 rounded-full overflow-hidden border border-slate-200 bg-slate-900 shadow-sm flex items-center justify-center">
                <img
                  src="/src/assets/images/assistant_emblem_1796129528051.jpg"
                  alt="Suhbatdosh"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).style.display = 'none';
                  }}
                />
              </div>
            </div>

            <h1 className="mt-6 font-display text-xl font-semibold text-slate-900">
              Suhbatdosh
            </h1>
            <p className="mt-1.5 text-sm text-slate-600 flex items-center gap-2">
              {status === 'connecting' && <Loader2 className="h-4 w-4 animate-spin text-blue-600" />}
              <span>{statusText}</span>
            </p>

            {/* Primary Call Action Controls */}
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              {status === 'needs_gesture' || status === 'disconnected' || status === 'error' ? (
                <button
                  type="button"
                  onClick={() => void connectLive()}
                  className="px-5 py-2.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors inline-flex items-center gap-2 cursor-pointer"
                >
                  <Mic className="h-4 w-4" />
                  <span>
                    {status === 'needs_gesture'
                      ? 'Mikrofonni yoqish va gaplashish'
                      : 'Jonli muloqotni qayta boshlash'}
                  </span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setIsMuted((m) => !m)}
                    className={`px-4 py-2.5 rounded-lg text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer ${
                      isMuted
                        ? 'bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100'
                        : 'bg-white border border-slate-200 text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                    <span>{isMuted ? 'Mikrofonni yoqish' : 'Mikrofonni o‘chirish'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void connectLive({ reconnect: true })}
                    title="Yangi ruxsatlar bilan qayta ulash"
                    className="px-4 py-2.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-100 transition-colors inline-flex items-center gap-2 cursor-pointer"
                  >
                    <RefreshCw className="h-4 w-4" />
                    <span>Yangilash</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      teardown();
                      setStatus('disconnected');
                    }}
                    className="px-4 py-2.5 rounded-lg bg-red-600 text-white text-sm font-medium hover:bg-red-700 transition-colors inline-flex items-center gap-2 cursor-pointer"
                  >
                    <PhoneOff className="h-4 w-4" />
                    <span>Tugatish</span>
                  </button>
                </>
              )}
            </div>

            {errorMsg && (
              <div className="mt-5 max-w-lg w-full px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 text-left">
                {errorMsg}
              </div>
            )}
          </div>

          {/* Pending Action Card in Live Mode */}
          {pendingAction && (
            <div className="w-full max-w-xl mb-5 bg-white border border-amber-300 rounded-xl p-4">
              <div className="flex items-center gap-2 text-xs font-medium text-amber-800 mb-2">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>
                  {getAppName(pendingAction.appId)} · Buyruqni bajarishga ruxsat berasizmi?
                </span>
              </div>
              <p className="text-sm font-medium text-slate-900 mb-3">
                {pendingAction.humanSummary}
              </p>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 text-xs mb-3">
                {pendingAction.details.map((d) => (
                  <div key={d.label} className="flex justify-between gap-4">
                    <span className="text-slate-500">{d.label}</span>
                    <span className="font-medium text-slate-900 text-right">{d.value}</span>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleResolveLiveAction('approve_once')}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Tasdiqlash</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleResolveLiveAction('approve_always')}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50 cursor-pointer"
                >
                  Doimiy ruxsat berish
                </button>
                <button
                  type="button"
                  onClick={() => handleResolveLiveAction('reject')}
                  className="px-3.5 py-2 rounded-lg text-slate-600 text-xs font-medium hover:text-red-700 hover:bg-red-50 inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Bekor qilish</span>
                </button>
              </div>
            </div>
          )}

          {/* Permission Request Card in Live Mode */}
          {permissionRequest && (
            <div className="w-full max-w-xl mb-5 bg-white border border-blue-300 rounded-xl p-4">
              <div className="flex items-center gap-2 text-xs font-medium text-blue-700 mb-1.5">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>{getAppName(permissionRequest.appId)} · Ruxsat so‘ralmoqda</span>
              </div>
              <p className="text-sm text-slate-800 mb-3">{permissionRequest.reason}</p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleGrantLivePermission('ask')}
                  className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 cursor-pointer"
                >
                  So‘rab bajarishga ruxsat
                </button>
                <button
                  type="button"
                  onClick={() => void handleGrantLivePermission('allow')}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50 cursor-pointer"
                >
                  To‘liq ruxsat berish
                </button>
                <button
                  type="button"
                  onClick={() => void handleGrantLivePermission(undefined, true)}
                  className="px-3.5 py-2 rounded-lg text-slate-600 text-xs font-medium hover:text-red-700 cursor-pointer"
                >
                  Rad etish
                </button>
              </div>
            </div>
          )}

          {/* Recent Tool Receipts */}
          {recentReceipts.length > 0 && (
            <div className="w-full max-w-xl mb-5 bg-white border border-slate-200 rounded-xl p-3.5 space-y-2">
              <p className="text-xs font-semibold text-slate-500">So‘nggi bajarilgan amallar</p>
              {recentReceipts.map((r, i) => {
                const AppIcon = APP_ICONS[r.appId];
                return (
                  <div key={`${r.toolName}-${i}`} className="flex items-center gap-2 text-xs text-slate-700">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                    <AppIcon className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                    <span className="font-medium">{getAppName(r.appId)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{r.summary}</span>
                  </div>
                );
              })}
            </div>
          )}

          {/* Live Transcript Feed */}
          {(transcripts.length > 0 || liveInputDraft || liveOutputDraft) && (
            <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <p className="text-xs font-semibold text-slate-500">Jonli suhbat matni</p>
              <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1 text-sm">
                {transcripts.map((t) => (
                  <div key={t.id} className="leading-relaxed">
                    <span className="font-semibold text-slate-900 mr-2">
                      {t.role === 'user' ? 'Siz:' : 'Suhbatdosh:'}
                    </span>
                    <span className="text-slate-700">{t.text}</span>
                  </div>
                ))}
                {liveInputDraft && (
                  <div className="leading-relaxed text-slate-600">
                    <span className="font-semibold text-slate-900 mr-2">Siz:</span>
                    <span>{liveInputDraft}</span>
                  </div>
                )}
                {liveOutputDraft && (
                  <div className="leading-relaxed text-blue-900">
                    <span className="font-semibold text-blue-700 mr-2">Suhbatdosh:</span>
                    <span>{liveOutputDraft}</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Optional quick text input bar during live call */}
      <div className="border-t border-slate-200 bg-white px-4 sm:px-8 py-3">
        <form
          onSubmit={handleQuickTextSend}
          className="max-w-xl mx-auto flex items-center gap-2"
        >
          <input
            type="text"
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
            disabled={status !== 'listening' && status !== 'speaking'}
            placeholder="Istasangiz shu yerda yozib ham yuborishingiz mumkin..."
            className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-600 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!quickText.trim() || (status !== 'listening' && status !== 'speaking')}
            aria-label="Yuborish"
            className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <span>Yuborish</span>
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
        </form>
      </div>
    </div>
  );
}
