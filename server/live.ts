import type { Server as HttpServer } from 'http';
import { type LiveServerMessage, Modality } from '@google/genai';
import { WebSocket, WebSocketServer } from 'ws';
import type { AppId, PendingAction, PermissionMode } from '../src/types/assistant.ts';
import { buildSystemInstruction, getAiClient, toFriendlyGeminiError } from './gemini.ts';
import {
  addActivityLog,
  APP_DEFINITIONS,
  appendSessionMessage,
  generateId,
  getSession,
  getStore,
  getWorkspaceSnapshot,
  saveStore,
  setPermission,
} from './store.ts';
import {
  describePendingAction,
  executeTool,
  getAllowedFunctionDeclarations,
  getAppName,
  TOOL_REGISTRY,
} from './tools.ts';

interface LivePendingItem {
  id: string;
  appId: AppId;
  toolName: string;
  callId?: string;
  args: Record<string, unknown>;
  humanSummary: string;
}

export function attachLiveWebSocketServer(httpServer: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ server: httpServer, path: '/live' });

  wss.on('connection', async (clientWs: WebSocket, req) => {
    const url = new URL(req.url || '/live', 'http://localhost');
    const sessionId = url.searchParams.get('sessionId') || undefined;
    const skipGreeting = url.searchParams.get('reconnect') === '1';

    const store = getStore();
    const pendingMap = new Map<string, LivePendingItem>();
    let liveSession: Awaited<ReturnType<ReturnType<typeof getAiClient>['live']['connect']>> | null = null;
    let isClosed = false;

    const sendJson = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    try {
      const ai = getAiClient();
      const functionDeclarations = getAllowedFunctionDeclarations(store.permissions);
      const tools: Array<Record<string, unknown>> = [];

      if (store.permissions.search !== 'off') {
        tools.push({ googleSearch: {} });
      }
      if (functionDeclarations.length > 0) {
        tools.push({ functionDeclarations });
      }

      const liveSystemInstruction = `${buildSystemInstruction(store.permissions)}

JONLI OVOZLI MULOQOT REJIMI:
- Sen hozir foydalanuvchi bilan jonli ovozli qo‘ng‘iroqda (real-time voice) gaplashyapsan.
- Javoblaringni xuddi haqiqiy odam bilan suhbatlashayotgandek qisqa, iliq, tabiiy va jonli ayt. Uzun ro‘yxatlar yoki belgilarni (*, #, URL) o‘qib o‘tirma, oddiy inson nutqi bilan gapir.
- Agar dastur TASDIQ BILAN (ask) rejimida bo‘lsa va sen buyruqni chaqirsang, foydalanuvchi ekranda tasdiqlaganidan so‘ng natija keladi va sen natijani aytib berasan.`;

      liveSession = await ai.live.connect({
        model: 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: tools as never,
          systemInstruction: liveSystemInstruction,
        },
        callbacks: {
          onopen: () => {
            sendJson({ type: 'ready' });
          },
          onmessage: (message: LiveServerMessage) => {
            if (isClosed) return;

            const content = message.serverContent;
            if (content?.interrupted) {
              sendJson({ type: 'interrupted' });
            }

            if (content?.inputTranscription?.text) {
              sendJson({
                type: 'input_transcript',
                text: content.inputTranscription.text,
              });
            }

            if (content?.outputTranscription?.text) {
              sendJson({
                type: 'output_transcript',
                text: content.outputTranscription.text,
              });
            }

            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                sendJson({ type: 'audio', audio: part.inlineData.data });
              }
            }

            if (content?.turnComplete) {
              sendJson({ type: 'turn_complete' });
            }

            // Handle function calls from Gemini Live
            const calls = message.toolCall?.functionCalls ?? [];
            for (const call of calls) {
              const name = call.name || '';
              const args = (call.args || {}) as Record<string, unknown>;

              if (name === 'request_app_permission') {
                const appIdRaw = String(args.appId || 'tasks') as AppId;
                const validAppId: AppId = APP_DEFINITIONS.some((a) => a.id === appIdRaw)
                  ? appIdRaw
                  : 'tasks';
                const reason = String(
                  args.reason ||
                    `${getAppName(validAppId)} dasturidan foydalanish uchun ruxsat kerak.`,
                );

                addActivityLog({
                  appId: validAppId,
                  actionName: 'permission_requested',
                  summary: `Jonli suhbatda ruxsat so‘raldi: ${reason}`,
                  status: 'blocked',
                });

                sendJson({
                  type: 'permission_request',
                  permissionRequest: {
                    id: generateId('perm'),
                    appId: validAppId,
                    reason,
                    originalPrompt: '',
                    status: 'pending',
                  },
                  workspace: getWorkspaceSnapshot(),
                });

                liveSession?.sendToolResponse({
                  functionResponses: [
                    {
                      id: call.id,
                      name,
                      response: {
                        status: 'waiting_for_user_permission',
                        message: `${getAppName(validAppId)} dasturiga ruxsat berish tugmasi ekranda ko‘rsatildi.`,
                      },
                    },
                  ],
                });
                continue;
              }

              const meta = TOOL_REGISTRY[name];
              if (!meta || meta.appId === 'system') {
                liveSession?.sendToolResponse({
                  functionResponses: [
                    {
                      id: call.id,
                      name,
                      response: { error: `Noma'lum buyruq: ${name}` },
                    },
                  ],
                });
                continue;
              }

              const permMode = store.permissions[meta.appId];
              if (permMode === 'off') {
                addActivityLog({
                  appId: meta.appId,
                  actionName: name,
                  summary: `Bloklandi (${getAppName(meta.appId)} o‘chirilgan)`,
                  status: 'blocked',
                });
                sendJson({
                  type: 'permission_request',
                  permissionRequest: {
                    id: generateId('perm'),
                    appId: meta.appId,
                    reason: `${getAppName(meta.appId)} dasturiga kirish hozircha yopiq.`,
                    originalPrompt: '',
                    status: 'pending',
                  },
                  workspace: getWorkspaceSnapshot(),
                });
                liveSession?.sendToolResponse({
                  functionResponses: [
                    {
                      id: call.id,
                      name,
                      response: { error: 'Permission denied: app is off' },
                    },
                  ],
                });
                continue;
              }

              if (permMode === 'ask' && meta.mutating) {
                const desc = describePendingAction(name, args);
                const actionId = generateId('live_act');
                const pendingItem: LivePendingItem = {
                  id: actionId,
                  appId: meta.appId,
                  toolName: name,
                  callId: call.id,
                  args,
                  humanSummary: desc.humanSummary,
                };
                pendingMap.set(actionId, pendingItem);

                const clientPending: PendingAction = {
                  id: actionId,
                  sessionId: getSession(sessionId).id,
                  appId: meta.appId,
                  toolName: name,
                  callId: call.id,
                  args,
                  humanSummary: desc.humanSummary,
                  details: desc.details,
                  status: 'pending',
                  createdAt: new Date().toISOString(),
                };

                sendJson({
                  type: 'pending_action',
                  pendingAction: clientPending,
                });
                continue;
              }

              // Execute immediately when allowed
              const exec = executeTool(name, args, 'executed');
              sendJson({
                type: 'tool_receipt',
                receipt: {
                  appId: exec.appId,
                  toolName: name,
                  summary: exec.summary,
                  status: 'executed',
                },
                workspace: getWorkspaceSnapshot(),
              });
              liveSession?.sendToolResponse({
                functionResponses: [
                  {
                    id: call.id,
                    name,
                    response: exec.result,
                  },
                ],
              });
            }
          },
          onerror: (err) => {
            const friendly = toFriendlyGeminiError(err);
            sendJson({ type: 'error', error: friendly.message });
          },
          onclose: () => {
            if (!isClosed) {
              sendJson({ type: 'closed' });
            }
          },
        },
      });

      // Trigger natural immediate greeting upon entering the app
      if (!skipGreeting) {
        liveSession.sendRealtimeInput({
          text: "Assalomu alaykum! Men hozirgina dasturni ochdim. Menga samimiy va tabiiy odam tilida qisqa salom berib, bugun qanday yordam kerakligini so'ra.",
        });
      }
    } catch (err) {
      const friendly = toFriendlyGeminiError(err);
      sendJson({ type: 'error', error: friendly.message });
      clientWs.close();
      return;
    }

    clientWs.on('message', (raw) => {
      if (!liveSession || isClosed) return;
      try {
        const data = JSON.parse(raw.toString()) as {
          type?: string;
          audio?: string;
          text?: string;
          actionId?: string;
          decision?: 'approve_once' | 'approve_always' | 'reject';
          appId?: AppId;
          mode?: PermissionMode;
          userText?: string;
          assistantText?: string;
        };

        if (data.type === 'audio' && data.audio) {
          liveSession.sendRealtimeInput({
            audio: { data: data.audio, mimeType: 'audio/pcm;rate=16000' },
          });
          return;
        }

        if (data.type === 'text' && data.text?.trim()) {
          liveSession.sendRealtimeInput({ text: data.text.trim() });
          return;
        }

        if (data.type === 'resolve_action' && data.actionId && data.decision) {
          const item = pendingMap.get(data.actionId);
          if (!item) return;
          pendingMap.delete(data.actionId);

          if (data.decision === 'approve_always') {
            setPermission(item.appId, 'allow');
          }

          if (data.decision === 'reject') {
            addActivityLog({
              appId: item.appId,
              actionName: item.toolName,
              summary: `Rad etildi: ${item.humanSummary}`,
              status: 'rejected',
            });
            sendJson({
              type: 'action_resolved',
              actionId: data.actionId,
              status: 'rejected',
              workspace: getWorkspaceSnapshot(),
            });
            liveSession.sendToolResponse({
              functionResponses: [
                {
                  id: item.callId,
                  name: item.toolName,
                  response: {
                    status: 'rejected_by_user',
                    message: 'Foydalanuvchi bu amalni bekor qildi.',
                  },
                },
              ],
            });
          } else {
            const exec = executeTool(item.toolName, item.args, 'approved');
            sendJson({
              type: 'action_resolved',
              actionId: data.actionId,
              status: 'approved',
              receipt: {
                appId: exec.appId,
                toolName: item.toolName,
                summary: exec.summary,
                status: 'executed',
              },
              workspace: getWorkspaceSnapshot(),
            });
            liveSession.sendToolResponse({
              functionResponses: [
                {
                  id: item.callId,
                  name: item.toolName,
                  response: exec.result,
                },
              ],
            });
          }
          return;
        }

        if (data.type === 'save_turn') {
          const session = getSession(sessionId);
          const nowIso = new Date().toISOString();
          if (data.userText?.trim()) {
            appendSessionMessage(session, {
              id: generateId('msg'),
              role: 'user',
              text: data.userText.trim(),
              createdAt: nowIso,
            });
          }
          if (data.assistantText?.trim()) {
            appendSessionMessage(session, {
              id: generateId('msg'),
              role: 'assistant',
              text: data.assistantText.trim(),
              createdAt: nowIso,
            });
          }
          saveStore();
          sendJson({ type: 'workspace_sync', workspace: getWorkspaceSnapshot() });
          return;
        }
      } catch (err) {
        console.error('Live WS message error:', err);
      }
    });

    clientWs.on('close', () => {
      isClosed = true;
      try {
        liveSession?.close();
      } catch {
        // ignore close errors
      }
    });
  });

  return wss;
}
