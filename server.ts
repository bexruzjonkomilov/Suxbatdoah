import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import type { AppId, PermissionMode } from './src/types/assistant.ts';
import { attachLiveWebSocketServer } from './server/live.ts';
import {
  handleChatTurn,
  resolvePendingAction,
  synthesizeSpeechBase64,
  transcribeAudioBase64,
} from './server/gemini.ts';
import {
  addActivityLog,
  APP_DEFINITIONS,
  createSession,
  deleteSession,
  generateId,
  getSession,
  getStore,
  getWorkspaceSnapshot,
  saveStore,
  setActiveSession,
  setPermission,
} from './server/store.ts';
import { executeTool } from './server/tools.ts';

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '15mb' }));

  // Workspace snapshot
  app.get('/api/workspace', (_req, res) => {
    res.json(getWorkspaceSnapshot());
  });

  // Update app permission
  app.post('/api/permissions', (req, res) => {
    const { appId, mode } = req.body as { appId?: AppId; mode?: PermissionMode };
    if (!appId || !APP_DEFINITIONS.some((a) => a.id === appId)) {
      res.status(400).json({ error: "Noto'g'ri dastur ID si" });
      return;
    }
    if (mode !== 'off' && mode !== 'ask' && mode !== 'allow') {
      res.status(400).json({ error: "Noto'g'ri ruxsat rejimi" });
      return;
    }
    setPermission(appId, mode);
    res.json(getWorkspaceSnapshot());
  });

  // Session management
  app.post('/api/sessions', (req, res) => {
    const { title } = req.body as { title?: string };
    createSession(title);
    res.json(getWorkspaceSnapshot());
  });

  app.post('/api/sessions/select', (req, res) => {
    const { sessionId } = req.body as { sessionId?: string };
    if (!sessionId || !setActiveSession(sessionId)) {
      res.status(404).json({ error: 'Suhbat topilmadi' });
      return;
    }
    res.json(getWorkspaceSnapshot());
  });

  app.delete('/api/sessions/:id', (req, res) => {
    deleteSession(req.params.id);
    res.json(getWorkspaceSnapshot());
  });

  // Chat endpoint
  app.post('/api/chat', async (req, res) => {
    try {
      const { sessionId, message } = req.body as {
        sessionId?: string;
        message?: string;
      };
      if (!message || !message.trim()) {
        res.status(400).json({ error: "Xabar bo'sh bo'lishi mumkin emas" });
        return;
      }
      const reply = await handleChatTurn(sessionId, message.trim());
      res.json({
        reply,
        workspace: getWorkspaceSnapshot(),
      });
    } catch (err) {
      const status =
        err && typeof err === 'object' && 'status' in err && typeof (err as { status?: number }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      console.error('Chat error:', err instanceof Error ? err.message : err);
      const msg = err instanceof Error ? err.message : 'Xatolik yuz berdi';
      res.status(status).json({ error: msg });
    }
  });

  // Approve or reject pending tool action
  app.post('/api/actions/resolve', async (req, res) => {
    try {
      const { actionId, decision } = req.body as {
        actionId?: string;
        decision?: 'approve_once' | 'approve_always' | 'reject';
      };
      if (!actionId || !decision) {
        res.status(400).json({ error: 'actionId va decision majburiy' });
        return;
      }
      const reply = await resolvePendingAction({ actionId, decision });
      res.json({
        reply,
        workspace: getWorkspaceSnapshot(),
      });
    } catch (err) {
      const status =
        err && typeof err === 'object' && 'status' in err && typeof (err as { status?: number }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      console.error('Action resolve error:', err instanceof Error ? err.message : err);
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Amalni yakunlab bo‘lmadi',
      });
    }
  });

  // Grant permission from inline request card & retry command
  app.post('/api/permissions/grant-and-retry', async (req, res) => {
    try {
      const { sessionId, messageId, appId, mode, deny } = req.body as {
        sessionId?: string;
        messageId?: string;
        appId?: AppId;
        mode?: PermissionMode;
        deny?: boolean;
      };
      if (!appId || !APP_DEFINITIONS.some((a) => a.id === appId)) {
        res.status(400).json({ error: "Noto'g'ri dastur ID si" });
        return;
      }

      const session = getSession(sessionId);
      const targetMsg = session.messages.find((m) => m.id === messageId);
      const originalPrompt = targetMsg?.permissionRequest?.originalPrompt || '';

      if (targetMsg?.permissionRequest) {
        targetMsg.permissionRequest.status = deny ? 'denied' : 'granted';
      }

      if (deny) {
        addActivityLog({
          appId,
          actionName: 'permission_denied',
          summary: 'Foydalanuvchi ruxsat berishni rad etdi',
          status: 'rejected',
        });
        saveStore();
        res.json({ workspace: getWorkspaceSnapshot() });
        return;
      }

      const targetMode: PermissionMode = mode === 'ask' ? 'ask' : 'allow';
      setPermission(appId, targetMode);
      saveStore();

      const retryPrompt = originalPrompt
        ? `Men "${appId}" dasturiga ruxsat berdim. Endi avvalgi buyrug'imni bajar: ${originalPrompt}`
        : `Men "${appId}" dasturiga ruxsat berdim.`;

      const reply = await handleChatTurn(session.id, retryPrompt);
      res.json({
        reply,
        workspace: getWorkspaceSnapshot(),
      });
    } catch (err) {
      const status =
        err && typeof err === 'object' && 'status' in err && typeof (err as { status?: number }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      console.error('Grant and retry error:', err instanceof Error ? err.message : err);
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Ruxsat berishda xatolik',
      });
    }
  });

  // Audio transcription (STT)
  app.post('/api/transcribe', async (req, res) => {
    try {
      const { audioBase64, mimeType } = req.body as {
        audioBase64?: string;
        mimeType?: string;
      };
      if (!audioBase64) {
        res.status(400).json({ error: 'Audio ma’lumot topilmadi' });
        return;
      }
      const text = await transcribeAudioBase64(audioBase64, mimeType || 'audio/webm');
      res.json({ text });
    } catch (err) {
      const status =
        err && typeof err === 'object' && 'status' in err && typeof (err as { status?: number }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      console.error('Transcription error:', err instanceof Error ? err.message : err);
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Ovozni matnga o‘girib bo‘lmadi',
      });
    }
  });

  // Text-to-Speech (TTS)
  app.post('/api/tts', async (req, res) => {
    try {
      const { text, voiceName } = req.body as { text?: string; voiceName?: string };
      if (!text || !text.trim()) {
        res.status(400).json({ error: 'Matn topilmadi' });
        return;
      }
      const audioBase64 = await synthesizeSpeechBase64(text, voiceName || 'Kore');
      res.json({ audioBase64, mimeType: 'audio/wav' });
    } catch (err) {
      const status =
        err && typeof err === 'object' && 'status' in err && typeof (err as { status?: number }).status === 'number'
          ? (err as { status: number }).status
          : 500;
      console.error('TTS error:', err instanceof Error ? err.message : err);
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Ovoz yaratib bo‘lmadi',
      });
    }
  });

  // Direct CRUD endpoints for the Apps Workspace UI
  app.post('/api/tasks', (req, res) => {
    const { title, priority, dueDate } = req.body as {
      title?: string;
      priority?: string;
      dueDate?: string;
    };
    if (!title?.trim()) {
      res.status(400).json({ error: 'Vazifa nomi kerak' });
      return;
    }
    executeTool('create_task', { title, priority, dueDate }, 'executed');
    res.json(getWorkspaceSnapshot());
  });

  app.patch('/api/tasks/:id', (req, res) => {
    const { completed } = req.body as { completed?: boolean };
    executeTool('toggle_task', { taskId: req.params.id, completed: Boolean(completed) }, 'executed');
    res.json(getWorkspaceSnapshot());
  });

  app.delete('/api/tasks/:id', (req, res) => {
    executeTool('delete_task', { taskId: req.params.id }, 'executed');
    res.json(getWorkspaceSnapshot());
  });

  app.post('/api/events', (req, res) => {
    const { title, date, time, location, notes } = req.body as {
      title?: string;
      date?: string;
      time?: string;
      location?: string;
      notes?: string;
    };
    if (!title?.trim() || !date || !time) {
      res.status(400).json({ error: 'Tadbir nomi, sana va vaqt majburiy' });
      return;
    }
    executeTool('create_event', { title, date, time, location, notes }, 'executed');
    res.json(getWorkspaceSnapshot());
  });

  app.delete('/api/events/:id', (req, res) => {
    executeTool('delete_event', { eventId: req.params.id }, 'executed');
    res.json(getWorkspaceSnapshot());
  });

  app.post('/api/notes', (req, res) => {
    const { title, content } = req.body as { title?: string; content?: string };
    if (!title?.trim()) {
      res.status(400).json({ error: 'Sarlavha majburiy' });
      return;
    }
    executeTool('create_note', { title, content: content || '' }, 'executed');
    res.json(getWorkspaceSnapshot());
  });

  app.delete('/api/notes/:id', (req, res) => {
    executeTool('delete_note', { noteId: req.params.id }, 'executed');
    res.json(getWorkspaceSnapshot());
  });

  app.delete('/api/drafts/:id', (req, res) => {
    const store = getStore();
    store.drafts = store.drafts.filter((d) => d.id !== req.params.id);
    saveStore();
    res.json(getWorkspaceSnapshot());
  });

  app.post('/api/drafts', (req, res) => {
    const { recipient, subject, body, channel } = req.body as {
      recipient?: string;
      subject?: string;
      body?: string;
      channel?: string;
    };
    if (!recipient?.trim() || !body?.trim()) {
      res.status(400).json({ error: 'Qabul qiluvchi va matn majburiy' });
      return;
    }
    const store = getStore();
    store.drafts.unshift({
      id: generateId('msgd'),
      recipient: recipient.trim(),
      subject: (subject || 'Xabar').trim(),
      body: body.trim(),
      channel: channel === 'message' ? 'message' : 'email',
      createdAt: new Date().toISOString(),
    });
    saveStore();
    res.json(getWorkspaceSnapshot());
  });

  // Vite dev middleware or static dist serving
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const httpServer = http.createServer(app);
  attachLiveWebSocketServer(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Suhbatdosh server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
