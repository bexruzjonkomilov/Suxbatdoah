import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  ArrowUp,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Mic,
  ShieldAlert,
  ShieldCheck,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AppDefinition,
  AppId,
  ChatMessage,
  PermissionMode,
} from '../types/assistant';
import { APP_ICONS, formatTimeShort } from '../utils/appIcons';

interface ChatViewProps {
  messages: ChatMessage[];
  apps: AppDefinition[];
  permissions: Record<AppId, PermissionMode>;
  isSending: boolean;
  errorMsg: string | null;
  onDismissError: () => void;
  onSendMessage: (text: string) => Promise<ChatMessage | null>;
  onResolveAction: (
    actionId: string,
    decision: 'approve_once' | 'approve_always' | 'reject',
  ) => Promise<void>;
  onResolvePermissionRequest: (params: {
    messageId: string;
    appId: AppId;
    mode?: PermissionMode;
    deny?: boolean;
  }) => Promise<void>;
  onOpenAppsTab: () => void;
  onSwitchToLive: () => void;
}

const STARTER_COMMANDS = [
  'Bugun dunyo va texnologiyada qanday muhim yangiliklar bor?',
  'Vazifalarimga "Loyiha taqdimotini tayyorlash" deb qo‘sh',
  'Ertaga soat 15:00 ga "Hamkor bilan uchrashuv" belgilab qo‘y',
  'Hamkasbimga uchrashuv vaqtini eslatuvchi qisqa xat yozib ber',
];

function renderFormattedText(text: string) {
  const lines = text.split('\n');
  return lines.map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return <div key={i} className="h-2.5" />;
    }

    // Simple bold parser (**text**)
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    const renderedParts = parts.map((part, idx) => {
      if (part.startsWith('**') && part.endsWith('**')) {
        return (
          <strong key={idx} className="font-semibold text-slate-900">
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (part.startsWith('`') && part.endsWith('`')) {
        return (
          <code
            key={idx}
            className="font-mono text-xs bg-slate-100 text-slate-800 px-1.5 py-0.5 rounded"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      return part;
    });

    if (/^[-*•]\s+/.test(trimmed)) {
      return (
        <div key={i} className="flex items-start gap-2.5 pl-1">
          <span className="text-slate-400 select-none mt-0.5">•</span>
          <span>{renderedParts}</span>
        </div>
      );
    }

    return (
      <p key={i} className="leading-relaxed">
        {renderedParts}
      </p>
    );
  });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export function ChatView({
  messages,
  apps,
  permissions,
  isSending,
  errorMsg,
  onDismissError,
  onSendMessage,
  onResolveAction,
  onResolvePermissionRequest,
  onOpenAppsTab,
  onSwitchToLive,
}: ChatViewProps) {
  const [input, setInput] = useState('');
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [playingMsgId, setPlayingMsgId] = useState<string | null>(null);
  const [loadingTtsId, setLoadingTtsId] = useState<string | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isSending]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (audioPlayerRef.current) {
        audioPlayerRef.current.pause();
      }
    };
  }, []);

  const getAppName = (id: AppId) => apps.find((a) => a.id === id)?.name || id;

  const stopAudioPlayback = () => {
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current.currentTime = 0;
      audioPlayerRef.current = null;
    }
    setPlayingMsgId(null);
  };

  const playMessageAudio = async (msg: ChatMessage) => {
    if (playingMsgId === msg.id) {
      stopAudioPlayback();
      return;
    }
    stopAudioPlayback();
    setLoadingTtsId(msg.id);
    setVoiceError(null);
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: msg.text }),
      });
      const data = (await res.json()) as { audioBase64?: string; error?: string };
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || 'Ovozni ijro etib bo‘lmadi');
      }
      const audio = new Audio(`data:audio/wav;base64,${data.audioBase64}`);
      audioPlayerRef.current = audio;
      setPlayingMsgId(msg.id);
      audio.onended = () => {
        setPlayingMsgId(null);
        audioPlayerRef.current = null;
      };
      audio.onerror = () => {
        setPlayingMsgId(null);
        audioPlayerRef.current = null;
      };
      await audio.play();
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Ovoz ijrosida xatolik');
    } finally {
      setLoadingTtsId(null);
    }
  };

  const submitText = async (textToSend: string) => {
    const trimmed = textToSend.trim();
    if (!trimmed || isSending) return;
    setInput('');
    const reply = await onSendMessage(trimmed);
    if (!reply) {
      setInput(trimmed);
      return;
    }
    if (autoSpeak) {
      void playMessageAudio(reply);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitText(input);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitText(input);
    }
  };

  const startRecording = async () => {
    setVoiceError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setVoiceError('Brauzeringiz mikrofon yozuvini qo‘llab-quvvatlamaydi.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (timerRef.current) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        setRecordingSeconds(0);

        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (blob.size < 400) return;

        setIsTranscribing(true);
        try {
          const audioBase64 = await blobToBase64(blob);
          const res = await fetch('/api/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64, mimeType }),
          });
          const data = (await res.json()) as { text?: string; error?: string };
          if (!res.ok) {
            throw new Error(data.error || 'Ovozni tushunib bo‘lmadi');
          }
          if (data.text?.trim()) {
            const reply = await onSendMessage(data.text.trim());
            if (reply && autoSpeak) {
              void playMessageAudio(reply);
            }
          }
        } catch (err) {
          setVoiceError(
            err instanceof Error ? err.message : 'Ovozli xabarni qayta ishlashda xato',
          );
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordingSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setVoiceError('Mikrofonga ruxsat berilmadi. Brauzer sozlamalaridan ruxsat bering.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const activeAllowedCount = Object.values(permissions).filter((m) => m !== 'off').length;

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6">
        <div className="max-w-3xl mx-auto space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200 text-xs text-slate-500">
            <div className="flex items-center gap-2">
              <span className="font-medium text-slate-700">Faol dasturlar:</span>
              <span className="font-mono tabular-nums text-slate-900">
                {activeAllowedCount} / {apps.length}
              </span>
              <span aria-hidden="true">·</span>
              <span>Faqat ruxsat berilgan dasturlar ishlatiladi</span>
            </div>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={onSwitchToLive}
                className="inline-flex items-center gap-1.5 text-blue-600 hover:text-blue-700 font-medium cursor-pointer"
              >
                <Mic className="h-3.5 w-3.5" />
                <span>Jonli ovozli suhbat</span>
              </button>
              <button
                type="button"
                onClick={onOpenAppsTab}
                className="text-slate-600 hover:text-slate-900 font-medium cursor-pointer"
              >
                Dasturlarni ko‘rish
              </button>
            </div>
          </div>

          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-2 text-xs text-slate-500 mb-1.5">
                  <span className="font-medium text-slate-700">
                    {isUser ? 'Siz' : 'Suhbatdosh'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{formatTimeShort(msg.createdAt)}</span>
                </div>

                <div
                  className={`max-w-[92%] sm:max-w-[85%] rounded-xl px-4 py-3 text-[15px] ${
                    isUser
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-slate-200 text-slate-800'
                  }`}
                >
                  <div className={`space-y-2 ${isUser ? 'text-white [&_strong]:text-white' : ''}`}>
                    {renderFormattedText(msg.text)}
                  </div>

                  {/* Tool execution receipts */}
                  {msg.receipts && msg.receipts.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-slate-200 space-y-1.5">
                      {msg.receipts.map((r, idx) => {
                        const AppIcon = APP_ICONS[r.appId];
                        return (
                          <div
                            key={`${r.toolName}-${idx}`}
                            className="flex items-center gap-2 text-xs text-slate-600"
                          >
                            <AppIcon className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                            <span className="font-medium text-slate-800">
                              {getAppName(r.appId)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{r.summary}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Grounding sources */}
                  {msg.sources && msg.sources.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-slate-200">
                      <p className="text-xs font-medium text-slate-500 mb-1.5">Manbalar</p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                        {msg.sources.slice(0, 5).map((src) => (
                          <a
                            key={src.uri}
                            href={src.uri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 hover:underline max-w-[260px] truncate"
                          >
                            <ExternalLink className="h-3 w-3 shrink-0" />
                            <span className="truncate">{src.title}</span>
                          </a>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Pending Action Approval Card */}
                  {msg.pendingAction && (
                    <div className="mt-4 pt-4 border-t border-slate-200">
                      <div className="flex items-center gap-2 text-xs font-medium text-amber-700 mb-2">
                        <ShieldAlert className="h-4 w-4 shrink-0" />
                        <span>
                          {getAppName(msg.pendingAction.appId)} · Buyruqni tasdiqlash kutilmoqda
                        </span>
                      </div>

                      <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5 text-xs">
                        {msg.pendingAction.details.map((d) => (
                          <div key={d.label} className="flex justify-between gap-4">
                            <span className="text-slate-500 shrink-0">{d.label}</span>
                            <span className="font-medium text-slate-900 text-right break-words">
                              {d.value}
                            </span>
                          </div>
                        ))}
                      </div>

                      {msg.pendingAction.status === 'pending' ? (
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={resolvingId === msg.pendingAction.id}
                            onClick={async () => {
                              setResolvingId(msg.pendingAction!.id);
                              try {
                                await onResolveAction(msg.pendingAction!.id, 'approve_once');
                              } finally {
                                setResolvingId(null);
                              }
                            }}
                            className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Check className="h-3.5 w-3.5" />
                            <span>Tasdiqlash</span>
                          </button>
                          <button
                            type="button"
                            disabled={resolvingId === msg.pendingAction.id}
                            onClick={async () => {
                              setResolvingId(msg.pendingAction!.id);
                              try {
                                await onResolveAction(msg.pendingAction!.id, 'approve_always');
                              } finally {
                                setResolvingId(null);
                              }
                            }}
                            className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer"
                          >
                            Doimiy ruxsat berish
                          </button>
                          <button
                            type="button"
                            disabled={resolvingId === msg.pendingAction.id}
                            onClick={async () => {
                              setResolvingId(msg.pendingAction!.id);
                              try {
                                await onResolveAction(msg.pendingAction!.id, 'reject');
                              } finally {
                                setResolvingId(null);
                              }
                            }}
                            className="px-3 py-2 rounded-lg text-slate-600 text-xs font-medium hover:text-red-700 hover:bg-red-50 disabled:opacity-50 transition-colors inline-flex items-center gap-1 cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                            <span>Bekor qilish</span>
                          </button>
                        </div>
                      ) : (
                        <p
                          className={`mt-2.5 text-xs font-medium inline-flex items-center gap-1.5 ${
                            msg.pendingAction.status === 'approved'
                              ? 'text-emerald-700'
                              : 'text-slate-500'
                          }`}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>
                            {msg.pendingAction.status === 'approved'
                              ? 'Tasdiqlandi va bajarildi'
                              : 'Foydalanuvchi tomonidan bekor qilindi'}
                          </span>
                        </p>
                      )}
                    </div>
                  )}

                  {/* Permission Request Card (when app is OFF) */}
                  {msg.permissionRequest && (
                    <div className="mt-4 pt-4 border-t border-slate-200">
                      <div className="flex items-center gap-2 text-xs font-medium text-blue-700 mb-2">
                        <ShieldCheck className="h-4 w-4 shrink-0" />
                        <span>{getAppName(msg.permissionRequest.appId)} · Ruxsat so‘rovi</span>
                      </div>

                      {msg.permissionRequest.status === 'pending' ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={resolvingId === msg.permissionRequest.id}
                            onClick={async () => {
                              setResolvingId(msg.permissionRequest!.id);
                              try {
                                await onResolvePermissionRequest({
                                  messageId: msg.id,
                                  appId: msg.permissionRequest!.appId,
                                  mode: 'ask',
                                });
                              } finally {
                                setResolvingId(null);
                              }
                            }}
                            className="px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer"
                          >
                            So‘rab bajarishga ruxsat
                          </button>
                          <button
                            type="button"
                            disabled={resolvingId === msg.permissionRequest.id}
                            onClick={async () => {
                              setResolvingId(msg.permissionRequest!.id);
                              try {
                                await onResolvePermissionRequest({
                                  messageId: msg.id,
                                  appId: msg.permissionRequest!.appId,
                                  mode: 'allow',
                                });
                              } finally {
                                setResolvingId(null);
                              }
                            }}
                            className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer"
                          >
                            To‘liq ruxsat berish
                          </button>
                          <button
                            type="button"
                            disabled={resolvingId === msg.permissionRequest.id}
                            onClick={async () => {
                              setResolvingId(msg.permissionRequest!.id);
                              try {
                                await onResolvePermissionRequest({
                                  messageId: msg.id,
                                  appId: msg.permissionRequest!.appId,
                                  deny: true,
                                });
                              } finally {
                                setResolvingId(null);
                              }
                            }}
                            className="px-3 py-2 rounded-lg text-slate-600 text-xs font-medium hover:text-red-700 hover:bg-red-50 disabled:opacity-50 transition-colors cursor-pointer"
                          >
                            Rad etish
                          </button>
                        </div>
                      ) : (
                        <p className="text-xs font-medium text-slate-600">
                          {msg.permissionRequest.status === 'granted'
                            ? 'Ruxsat berildi'
                            : 'Ruxsat rad etildi'}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {!isUser && (
                  <button
                    type="button"
                    onClick={() => void playMessageAudio(msg)}
                    disabled={loadingTtsId === msg.id}
                    className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
                  >
                    {loadingTtsId === msg.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : playingMsgId === msg.id ? (
                      <Square className="h-3 w-3 fill-current text-blue-600" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {loadingTtsId === msg.id
                        ? 'Ovoz tayyorlanmoqda...'
                        : playingMsgId === msg.id
                          ? 'To‘xtatish'
                          : 'Tinglash'}
                    </span>
                  </button>
                )}
              </div>
            );
          })}

          {messages.length <= 1 && !isSending && (
            <div className="pt-2">
              <p className="text-xs font-medium text-slate-500 mb-2.5">Namuna buyruqlar</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {STARTER_COMMANDS.map((cmd) => (
                  <button
                    key={cmd}
                    type="button"
                    onClick={() => void submitText(cmd)}
                    className="text-left p-3.5 rounded-xl bg-white border border-slate-200 hover:border-blue-400 hover:bg-blue-50/40 text-sm text-slate-700 transition-colors cursor-pointer"
                  >
                    {cmd}
                  </button>
                ))}
              </div>
            </div>
          )}

          {isSending && (
            <div className="flex items-start">
              <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-600 inline-flex items-center gap-2.5">
                <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                <span>O‘ylayapman va javob tayyorlayapman...</span>
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Composer */}
      <div className="border-t border-slate-200 bg-white px-4 sm:px-8 py-4">
        <div className="max-w-3xl mx-auto">
          {(errorMsg || voiceError) && (
            <div className="mb-3 px-3.5 py-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-center justify-between gap-3">
              <span>{voiceError || errorMsg}</span>
              <button
                type="button"
                onClick={() => {
                  setVoiceError(null);
                  onDismissError();
                }}
                className="text-red-700 hover:text-red-900 font-medium shrink-0 cursor-pointer"
              >
                Yopish
              </button>
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="border border-slate-200 rounded-xl bg-slate-50/60 focus-within:bg-white focus-within:border-blue-600 transition-colors p-2"
          >
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                isRecording
                  ? 'Gapiring... tugatish uchun to‘xtatish tugmasini bosing'
                  : isTranscribing
                    ? 'Ovoz matnga aylantirilmoqda...'
                    : 'Savol bering yoki dasturga buyruq yozing...'
              }
              rows={2}
              disabled={isSending || isTranscribing}
              className="w-full bg-transparent px-2.5 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none resize-none"
            />

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70 px-1">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={isRecording ? stopRecording : () => void startRecording()}
                  disabled={isSending || isTranscribing}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isRecording
                      ? 'bg-red-600 text-white hover:bg-red-700'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {isRecording ? (
                    <>
                      <Square className="h-3 w-3 fill-current" />
                      <span className="font-mono tabular-nums">To‘xtatish ({recordingSeconds}s)</span>
                    </>
                  ) : isTranscribing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Tushunilmoqda...</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-3.5 w-3.5" />
                      <span>Ovozli xabar</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (autoSpeak) stopAudioPlayback();
                    setAutoSpeak((v) => !v);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    autoSpeak
                      ? 'bg-blue-50 text-blue-700 border border-blue-200'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  {autoSpeak ? (
                    <Volume2 className="h-3.5 w-3.5" />
                  ) : (
                    <VolumeX className="h-3.5 w-3.5" />
                  )}
                  <span className="hidden sm:inline">
                    {autoSpeak ? 'Ovozli javob yoqilgan' : 'Ovozli javob'}
                  </span>
                </button>
              </div>

              <button
                type="submit"
                disabled={!input.trim() || isSending || isTranscribing}
                aria-label="Yuborish"
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-40 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span>Yuborish</span>
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
