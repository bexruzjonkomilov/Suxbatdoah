import { type Content, GoogleGenAI, type Part } from '@google/genai';
import type {
  AppId,
  ChatMessage,
  GroundingSource,
  PendingAction,
  PermissionMode,
  PermissionRequest,
  ToolExecutionReceipt,
} from '../src/types/assistant.ts';
import {
  addActivityLog,
  APP_DEFINITIONS,
  appendSessionMessage,
  generateId,
  getSession,
  getStore,
  saveStore,
} from './store.ts';
import {
  describePendingAction,
  executeTool,
  getAllowedFunctionDeclarations,
  getAppName,
  TOOL_REGISTRY,
} from './tools.ts';

export function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY sozlanmagan. Settings > Secrets bo‘limidan tekshiring.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as { status?: number; code?: number; message?: string };
  if (typeof e.status === 'number') return e.status;
  if (typeof e.code === 'number') return e.code;
  const msg = String(e.message || '');
  const match = msg.match(/"code"\s*:\s*(\d{3})/);
  if (match) return Number(match[1]);
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) return 429;
  if (msg.includes('PERMISSION_DENIED') || msg.includes('403')) return 403;
  if (msg.includes('API_KEY_INVALID')) return 400;
  if (msg.includes('NOT_FOUND') || msg.includes('404')) return 404;
  return undefined;
}

export class FriendlyApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function toFriendlyGeminiError(err: unknown): FriendlyApiError {
  if (err instanceof FriendlyApiError) return err;
  const status = extractErrorStatus(err) || 500;
  const rawMsg = err instanceof Error ? err.message : String(err);

  if (status === 429 || rawMsg.includes('RESOURCE_EXHAUSTED')) {
    return new FriendlyApiError(
      'Gemini API kvotasi yoki daqiqalik limiti tugadi (429). Biroz kutib qayta urinib ko‘ring yoki Settings > Secrets bo‘limidan billing yoqilgan API kalitni tanlang.',
      429,
    );
  }
  if (status === 403 || rawMsg.includes('PERMISSION_DENIED') || rawMsg.includes('API_KEY_INVALID')) {
    return new FriendlyApiError(
      'API kalit noto‘g‘ri yoki ruxsati cheklangan. Iltimos, Settings > Secrets panelidan API kalitingizni tekshiring.',
      status,
    );
  }
  if (status === 404 || rawMsg.includes('NOT_FOUND')) {
    return new FriendlyApiError(
      'Tanlangan AI modeli topilmadi (404). Iltimos, birozdan so‘ng qayta urinib ko‘ring.',
      404,
    );
  }
  return new FriendlyApiError(
    rawMsg.length > 220 ? 'AI xizmatiga ulanishda vaqtinchalik xatolik yuz berdi. Qayta urinib ko‘ring.' : rawMsg,
    status,
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callGenerateWithResilience(params: {
  ai: GoogleGenAI;
  contents: Content[];
  systemInstruction: string;
  tools: Array<Record<string, unknown>>;
  toolConfig: Record<string, unknown>;
}) {
  const { ai, contents, systemInstruction, tools, toolConfig } = params;
  const functionOnlyTools = tools.filter((t) => 'functionDeclarations' in t);

  const attempts: Array<{
    model: string;
    activeTools: Array<Record<string, unknown>>;
    delayBeforeMs: number;
  }> = [
    { model: 'gemini-4-hydrogen', activeTools: tools, delayBeforeMs: 0 },
    { model: 'gemini-4-hydrogen', activeTools: tools, delayBeforeMs: 1200 },
    { model: 'gemini-3.1-flash-lite', activeTools: tools, delayBeforeMs: 600 },
  ];

  // If Google Search / URL Context causes quota error on free tier, fall back to local app tools only
  if (functionOnlyTools.length > 0 && functionOnlyTools.length < tools.length) {
    attempts.push({
      model: 'gemini-3.1-flash-lite',
      activeTools: functionOnlyTools,
      delayBeforeMs: 400,
    });
  }

  let lastErr: unknown;
  for (const attempt of attempts) {
    if (attempt.delayBeforeMs > 0) {
      await sleep(attempt.delayBeforeMs);
    }
    try {
      return await ai.models.generateContent({
        model: attempt.model,
        contents,
        config: {
          systemInstruction,
          tools: attempt.activeTools as never,
          toolConfig: toolConfig as never,
        },
      });
    } catch (err) {
      lastErr = err;
      const status = extractErrorStatus(err);
      // Only retry/fallback on rate limit (429), service unavailable (503), or internal transient (500)
      if (status !== 429 && status !== 503 && status !== 500) {
        throw toFriendlyGeminiError(err);
      }
    }
  }

  throw toFriendlyGeminiError(lastErr);
}

export function buildSystemInstruction(permissions: Record<AppId, PermissionMode>): string {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);
  const timeStr = now.toTimeString().slice(0, 5);

  const permLines = APP_DEFINITIONS.map((app) => {
    const mode = permissions[app.id];
    const modeLabel =
      mode === 'allow'
        ? 'RUXSAT BERILGAN (darhol foydalanish mumkin)'
        : mode === 'ask'
          ? 'TASDIQ BILAN (amaldan oldin foydalanuvchi tasdiqlaydi)'
          : "TAQIQLANGAN (foydalanish mumkin emas — ruxsat so'rash kerak)";
    return `- ${app.name} (id: ${app.id}): ${modeLabel}`;
  }).join('\n');

  return `Sen "Suhbatdosh" — foydalanuvchining shaxsiy yordamchisisisan.
Hozirgi sana va vaqt: ${dateStr}, soat ${timeStr}.

ASOSIY QOIDALAR:
1. Odam tilida, samimiy, tabiiy, aniq va tushunarli gapir. Foydalanuvchi qaysi tilda yozsa (asosan o‘zbek tilida), o‘sha tilda ravon va jonli odamdek javob ber — quruq robotik iboralar ishlatma.
2. Keng bilimli bo‘l: ilm-fan, tarix, texnologiya, kundalik hayot, biznes, dasturlash va har qanday mavzuda chuqur hamda tushunarli tushuntirib ber. Agar "Internet Qidiruv" (search) ruxsat etilgan bo‘lsa, yangi ma’lumotlar, ob-havo, yangiliklar va aniq faktlar uchun Google Search dan foydalan.
3. RUXSATLAR QOIDASI (ENG MUHIM):
Quyidagi dasturlarning joriy ruxsat holati:
${permLines}

- Agar foydalanuvchi ruxsat berilmagan (TAQIQLANGAN / off) dastur bilan bog‘liq buyruq bersa (masalan, "xat yoz", "taqvimga qo‘sh", "internetdan qidir" va u off bo‘lsa), o‘sha dasturdan ruxsatsiz foydalanma va darhol \`request_app_permission\` vositasini chaqirib, foydalanuvchidan o‘sha dasturga ruxsat so‘ra.
- Agar dastur TASDIQ BILAN (ask) rejimida bo‘lsa, tegishli funksiyani chaqiraver — tizim avtomatik tarzda foydalanuvchiga tasdiqlash kartasini ko‘rsatadi va foydalanuvchi tasdiqlaganidan keyingina bajaradi.
- Foydalanuvchi ruxsat bermagan yoki bajarilmagan amalni "bajarildi" deb hech qachon yolg‘on gapirma.`;
}

function extractGroundingSources(response: unknown): GroundingSource[] {
  const res = response as {
    candidates?: Array<{
      groundingMetadata?: {
        groundingChunks?: Array<{
          web?: { uri?: string; title?: string };
        }>;
      };
    }>;
  };
  const chunks = res.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const seen = new Set<string>();
  const sources: GroundingSource[] = [];
  for (const chunk of chunks) {
    const uri = chunk.web?.uri;
    const title = chunk.web?.title || uri;
    if (uri && title && !seen.has(uri)) {
      seen.add(uri);
      sources.push({ title, uri });
    }
  }
  return sources;
}

function buildToolsConfig(
  permissions: Record<AppId, PermissionMode>,
  userText: string,
) {
  const functionDeclarations = getAllowedFunctionDeclarations(permissions);
  const tools: Array<Record<string, unknown>> = [];

  if (permissions.search !== 'off') {
    tools.push({ googleSearch: {} });
  }
  if (permissions.urlReader !== 'off' && /https?:\/\/\S+/i.test(userText)) {
    tools.push({ urlContext: {} });
  }
  if (functionDeclarations.length > 0) {
    tools.push({ functionDeclarations });
  }

  return {
    tools,
    toolConfig: {
      includeServerSideToolInvocations: true,
    },
  };
}

async function runConversationLoop(params: {
  sessionId: string;
  userTextForTools: string;
  initialReceipts?: ToolExecutionReceipt[];
}): Promise<ChatMessage> {
  const ai = getAiClient();
  const store = getStore();
  const session = getSession(params.sessionId);
  const receipts: ToolExecutionReceipt[] = [...(params.initialReceipts || [])];
  let allSources: GroundingSource[] = [];
  let pendingAction: PendingAction | undefined;
  let permissionRequest: PermissionRequest | undefined;

  const { tools, toolConfig } = buildToolsConfig(store.permissions, params.userTextForTools);
  const systemInstruction = buildSystemInstruction(store.permissions);

  for (let step = 0; step < 6; step++) {
    const response = await callGenerateWithResilience({
      ai,
      contents: session.geminiHistory,
      systemInstruction,
      tools,
      toolConfig,
    });

    const candidateContent = response.candidates?.[0]?.content;
    if (candidateContent) {
      session.geminiHistory.push(candidateContent);
    }

    const stepSources = extractGroundingSources(response);
    if (stepSources.length > 0) {
      allSources = [...allSources, ...stepSources];
    }

    const calls = response.functionCalls;
    if (!calls || calls.length === 0) {
      const replyText =
        response.text?.trim() ||
        'Tushundim. Boshqa savolingiz yoki buyrug‘ingiz bormi?';

      const assistantMsg: ChatMessage = {
        id: generateId('msg'),
        role: 'assistant',
        text: replyText,
        createdAt: new Date().toISOString(),
        sources: allSources.length > 0 ? allSources : undefined,
        receipts: receipts.length > 0 ? receipts : undefined,
      };
      appendSessionMessage(session, assistantMsg);
      return assistantMsg;
    }

    // Check if any call requests permission for an off app
    const permCall = calls.find((c) => c.name === 'request_app_permission');
    if (permCall) {
      const appIdRaw = String((permCall.args as Record<string, unknown>)?.appId || 'tasks') as AppId;
      const validAppId: AppId = APP_DEFINITIONS.some((a) => a.id === appIdRaw)
        ? appIdRaw
        : 'tasks';
      const reason = String(
        (permCall.args as Record<string, unknown>)?.reason ||
          `${getAppName(validAppId)} dasturidan foydalanish uchun ruxsat kerak.`,
      );

      addActivityLog({
        appId: validAppId,
        actionName: 'permission_requested',
        summary: `Ruxsat so‘raldi: ${reason}`,
        status: 'blocked',
      });

      permissionRequest = {
        id: generateId('perm'),
        appId: validAppId,
        reason,
        originalPrompt: params.userTextForTools,
        status: 'pending',
      };

      // Close the functionCall cleanly in geminiHistory so subsequent turns remain valid
      session.geminiHistory.push({
        role: 'user',
        parts: [
          {
            functionResponse: {
              id: permCall.id,
              name: permCall.name || 'request_app_permission',
              response: {
                status: 'waiting_for_user_permission',
                appId: validAppId,
              },
            },
          },
        ],
      });

      const assistantMsg: ChatMessage = {
        id: generateId('msg'),
        role: 'assistant',
        text: `Menda «${getAppName(validAppId)}» dasturidan foydalanish uchun hozircha ruxsat yo‘q. ${reason}\n\nQuyidagi tugma orqali ruxsat bersangiz, buyrug‘ingizni darhol bajaraman.`,
        createdAt: new Date().toISOString(),
        permissionRequest,
      };
      appendSessionMessage(session, assistantMsg);
      return assistantMsg;
    }

    // Process function calls
    const responseParts: Part[] = [];
    for (const call of calls) {
      const name = call.name || '';
      const args = (call.args || {}) as Record<string, unknown>;
      const meta = TOOL_REGISTRY[name];

      if (!meta || meta.appId === 'system') {
        responseParts.push({
          functionResponse: {
            id: call.id,
            name,
            response: { error: `Noma'lum buyruq: ${name}` },
          },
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
        permissionRequest = {
          id: generateId('perm'),
          appId: meta.appId,
          reason: `${getAppName(meta.appId)} dasturiga kirish hozircha yopiq.`,
          originalPrompt: params.userTextForTools,
          status: 'pending',
        };
        responseParts.push({
          functionResponse: {
            id: call.id,
            name,
            response: { error: 'Permission denied: app is off' },
          },
        });
        session.geminiHistory.push({ role: 'user', parts: responseParts });
        const blockedMsg: ChatMessage = {
          id: generateId('msg'),
          role: 'assistant',
          text: `«${getAppName(meta.appId)}» dasturi hozir taqiqlangan rejimda turibdi. Ruxsat bersangiz, buyrug‘ingizni bajaraman.`,
          createdAt: new Date().toISOString(),
          permissionRequest,
        };
        appendSessionMessage(session, blockedMsg);
        return blockedMsg;
      }

      // If app is in 'ask' mode and this is a mutating action (or any action on ask-mode app),
      // pause and ask user for confirmation!
      if (permMode === 'ask' && meta.mutating) {
        const desc = describePendingAction(name, args);
        const actionId = generateId('act');
        pendingAction = {
          id: actionId,
          sessionId: session.id,
          appId: meta.appId,
          toolName: name,
          callId: call.id,
          args,
          humanSummary: desc.humanSummary,
          details: desc.details,
          status: 'pending',
          createdAt: new Date().toISOString(),
        };
        store.pendingActions[actionId] = {
          ...pendingAction,
          modelContent: candidateContent,
        };
        saveStore();

        const askMsg: ChatMessage = {
          id: generateId('msg'),
          role: 'assistant',
          text: `${desc.humanSummary}\nTasdiqlasangiz, hoziroq «${getAppName(meta.appId)}» dasturida bajaraman.`,
          createdAt: new Date().toISOString(),
          receipts: receipts.length > 0 ? receipts : undefined,
          pendingAction,
        };
        appendSessionMessage(session, askMsg);
        return askMsg;
      }

      // Execute allowed tool immediately
      const exec = executeTool(name, args, 'executed');
      receipts.push({
        appId: exec.appId,
        toolName: name,
        summary: exec.summary,
        status: 'executed',
      });
      responseParts.push({
        functionResponse: {
          id: call.id,
          name,
          response: exec.result,
        },
      });
    }

    session.geminiHistory.push({
      role: 'user',
      parts: responseParts,
    });
  }

  const fallbackMsg: ChatMessage = {
    id: generateId('msg'),
    role: 'assistant',
    text: 'Amallar bajarildi. Yana nimada yordam bera olaman?',
    createdAt: new Date().toISOString(),
    receipts: receipts.length > 0 ? receipts : undefined,
  };
  appendSessionMessage(session, fallbackMsg);
  return fallbackMsg;
}

export async function handleChatTurn(
  sessionId: string | undefined,
  userMessage: string,
): Promise<ChatMessage> {
  const session = getSession(sessionId);
  const nowIso = new Date().toISOString();
  const prevMsgCount = session.messages.length;
  const prevHistoryCount = session.geminiHistory.length;

  appendSessionMessage(session, {
    id: generateId('msg'),
    role: 'user',
    text: userMessage,
    createdAt: nowIso,
  });

  session.geminiHistory.push({
    role: 'user',
    parts: [{ text: userMessage }],
  });

  try {
    return await runConversationLoop({
      sessionId: session.id,
      userTextForTools: userMessage,
    });
  } catch (err) {
    // Roll back the incomplete turn so conversation history remains valid
    session.messages.length = prevMsgCount;
    session.geminiHistory.length = prevHistoryCount;
    saveStore();
    throw toFriendlyGeminiError(err);
  }
}

export async function resolvePendingAction(params: {
  actionId: string;
  decision: 'approve_once' | 'approve_always' | 'reject';
}): Promise<ChatMessage> {
  const store = getStore();
  const pending = store.pendingActions[params.actionId];
  if (!pending) {
    throw new FriendlyApiError('Kutilayotgan amal topilmadi yoki allaqachon yakunlangan.', 404);
  }

  const session = getSession(pending.sessionId);

  // Update the message's pendingAction status in session.messages
  for (const m of session.messages) {
    if (m.pendingAction?.id === params.actionId) {
      m.pendingAction.status = params.decision === 'reject' ? 'rejected' : 'approved';
    }
  }

  if (params.decision === 'approve_always') {
    store.permissions[pending.appId] = 'allow';
  }

  const receipts: ToolExecutionReceipt[] = [];
  let functionResponsePayload: Record<string, unknown>;

  if (params.decision === 'reject') {
    addActivityLog({
      appId: pending.appId,
      actionName: pending.toolName,
      summary: `Rad etildi: ${pending.humanSummary}`,
      status: 'rejected',
    });
    receipts.push({
      appId: pending.appId,
      toolName: pending.toolName,
      summary: 'Foydalanuvchi tomonidan bekor qilindi',
      status: 'rejected',
    });
    functionResponsePayload = {
      status: 'rejected_by_user',
      message: 'Foydalanuvchi bu amalni bajarishga ruxsat bermadi.',
    };
  } else {
    const exec = executeTool(pending.toolName, pending.args, 'approved');
    receipts.push({
      appId: exec.appId,
      toolName: pending.toolName,
      summary: exec.summary,
      status: 'executed',
    });
    functionResponsePayload = exec.result;
  }

  session.geminiHistory.push({
    role: 'user',
    parts: [
      {
        functionResponse: {
          id: pending.callId,
          name: pending.toolName,
          response: functionResponsePayload,
        },
      },
    ],
  });

  delete store.pendingActions[params.actionId];
  saveStore();

  return runConversationLoop({
    sessionId: session.id,
    userTextForTools: pending.humanSummary,
    initialReceipts: receipts,
  });
}

export async function transcribeAudioBase64(
  base64Audio: string,
  mimeType: string,
): Promise<string> {
  const ai = getAiClient();
  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: mimeType || 'audio/webm',
              data: base64Audio,
            },
          },
          {
            text: "Ushbu ovozli xabarni asl tilida (ko'pincha o'zbek, rus yoki ingliz tilida) aniq matn ko'rinishida yozib ber. Faqat aytilgan matnni qaytar, ortiqcha izoh qo'shma.",
          },
        ],
      },
    });
    return (response.text || '').trim();
  } catch (err) {
    throw toFriendlyGeminiError(err);
  }
}

export async function synthesizeSpeechBase64(
  text: string,
  voiceName = 'Kore',
): Promise<string> {
  const ai = getAiClient();
  const cleaned = text.replace(/[*_`#>\[\]]/g, '').slice(0, 1200).trim();
  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: cleaned,
              speechMetadata: {
                style: 'Warm, natural, friendly personal assistant speaking clearly',
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName },
          },
        },
      },
    });

    const base64Audio =
      response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      throw new FriendlyApiError('Ovoz yaratib bo‘lmadi.', 500);
    }
    return base64Audio;
  } catch (err) {
    throw toFriendlyGeminiError(err);
  }
}
