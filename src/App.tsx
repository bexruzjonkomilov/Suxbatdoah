/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import { Menu } from 'lucide-react';
import { AppsWorkspace } from './components/AppsWorkspace';
import { ChatView } from './components/ChatView';
import { LiveVoiceStage } from './components/LiveVoiceStage';
import { PermissionsPanel } from './components/PermissionsPanel';
import { Sidebar } from './components/Sidebar';
import type {
  AppId,
  ChatMessage,
  PermissionMode,
  WorkspaceSnapshot,
} from './types/assistant';

type ActiveView = 'live' | 'chat' | 'apps' | 'permissions' | 'log';

const NAV_ITEMS: { id: ActiveView; label: string }[] = [
  { id: 'live', label: 'Jonli' },
  { id: 'chat', label: 'Suhbat' },
  { id: 'apps', label: 'Dasturlar' },
  { id: 'permissions', label: 'Ruxsatlar' },
  { id: 'log', label: 'Jurnal' },
];

export default function App() {
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [activeView, setActiveView] = useState<ActiveView>('live');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadWorkspace = useCallback(async () => {
    try {
      const res = await fetch('/api/workspace');
      if (!res.ok) throw new Error('Ma’lumotlarni yuklab bo‘lmadi');
      const data = (await res.json()) as WorkspaceSnapshot;
      setWorkspace(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Server bilan aloqa xatosi');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const handleSetPermission = async (appId: AppId, mode: PermissionMode) => {
    setErrorMsg(null);
    const res = await fetch('/api/permissions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appId, mode }),
    });
    if (res.ok) {
      const data = (await res.json()) as WorkspaceSnapshot;
      setWorkspace(data);
    }
  };

  const handleNewSession = async () => {
    setErrorMsg(null);
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (res.ok) {
      const data = (await res.json()) as WorkspaceSnapshot;
      setWorkspace(data);
      setActiveView('chat');
    }
  };

  const handleSelectSession = async (sessionId: string) => {
    const res = await fetch('/api/sessions/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    });
    if (res.ok) {
      const data = (await res.json()) as WorkspaceSnapshot;
      setWorkspace(data);
      setActiveView('chat');
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    const res = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      const data = (await res.json()) as WorkspaceSnapshot;
      setWorkspace(data);
    }
  };

  const handleSendMessage = async (text: string): Promise<ChatMessage | null> => {
    if (!workspace) return null;
    setErrorMsg(null);

    // Optimistic user bubble
    const tempId = `temp_${Date.now()}`;
    const optimisticMsg: ChatMessage = {
      id: tempId,
      role: 'user',
      text,
      createdAt: new Date().toISOString(),
    };
    setWorkspace((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        sessions: prev.sessions.map((s) =>
          s.id === prev.activeSessionId
            ? { ...s, messages: [...s.messages, optimisticMsg] }
            : s,
        ),
      };
    });

    setIsSending(true);
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: workspace.activeSessionId,
          message: text,
        }),
      });
      const data = (await res.json()) as {
        reply?: ChatMessage;
        workspace?: WorkspaceSnapshot;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Javob olishda xatolik yuz berdi');
      }
      if (data.workspace) {
        setWorkspace(data.workspace);
      }
      return data.reply || null;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Xatolik yuz berdi');
      await loadWorkspace();
      return null;
    } finally {
      setIsSending(false);
    }
  };

  const handleResolveAction = async (
    actionId: string,
    decision: 'approve_once' | 'approve_always' | 'reject',
  ) => {
    setErrorMsg(null);
    setIsSending(true);
    try {
      const res = await fetch('/api/actions/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionId, decision }),
      });
      const data = (await res.json()) as {
        workspace?: WorkspaceSnapshot;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Amalni yakunlab bo‘lmadi');
      }
      if (data.workspace) {
        setWorkspace(data.workspace);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Xatolik yuz berdi');
    } finally {
      setIsSending(false);
    }
  };

  const handleResolvePermissionRequest = async (params: {
    messageId: string;
    appId: AppId;
    mode?: PermissionMode;
    deny?: boolean;
  }) => {
    if (!workspace) return;
    setErrorMsg(null);
    setIsSending(true);
    try {
      const res = await fetch('/api/permissions/grant-and-retry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: workspace.activeSessionId,
          messageId: params.messageId,
          appId: params.appId,
          mode: params.mode,
          deny: params.deny,
        }),
      });
      const data = (await res.json()) as {
        workspace?: WorkspaceSnapshot;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Ruxsat berishda xatolik');
      }
      if (data.workspace) {
        setWorkspace(data.workspace);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Xatolik yuz berdi');
    } finally {
      setIsSending(false);
    }
  };

  // Direct Workspace CRUD handlers
  const refreshFromResponse = async (res: Response) => {
    if (res.ok) {
      const data = (await res.json()) as WorkspaceSnapshot;
      setWorkspace(data);
    }
  };

  if (isLoading || !workspace) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-slate-50 text-slate-600 text-sm">
        Ish maydoni yuklanmoqda...
      </div>
    );
  }

  const activeSession =
    workspace.sessions.find((s) => s.id === workspace.activeSessionId) || workspace.sessions[0];

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-slate-50 text-slate-900">
      <Sidebar
        apps={workspace.apps}
        permissions={workspace.permissions}
        sessions={workspace.sessions}
        activeSessionId={workspace.activeSessionId}
        onSelectSession={(id) => void handleSelectSession(id)}
        onNewSession={() => void handleNewSession()}
        onDeleteSession={(id) => void handleDeleteSession(id)}
        onCyclePermission={(appId, nextMode) => void handleSetPermission(appId, nextMode)}
        onOpenPermissionsTab={() => setActiveView('permissions')}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Top Bar Contract: 3 zones separated by gap-8 */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Yon panelni ochish"
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100"
            >
              <Menu className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setActiveView('live')}
              className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Suhbatdosh
            </button>
          </div>

          <nav className="flex items-center gap-5 sm:gap-7 overflow-x-auto">
            {NAV_ITEMS.map((item) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  className={`text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                    active
                      ? 'text-slate-900 border-blue-600'
                      : 'text-slate-500 border-transparent hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="hidden sm:flex items-center shrink-0">
            <button
              type="button"
              onClick={() => void handleNewSession()}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Yangi suhbat
            </button>
          </div>
        </header>

        <main className="flex-1 min-h-0 overflow-y-auto">
          {activeView === 'live' && (
            <LiveVoiceStage
              sessionId={workspace.activeSessionId}
              apps={workspace.apps}
              permissions={workspace.permissions}
              onWorkspaceUpdate={(ws) => setWorkspace(ws)}
              onSetPermission={handleSetPermission}
              onSwitchToTextChat={() => setActiveView('chat')}
            />
          )}

          {activeView === 'chat' && (
            <ChatView
              messages={activeSession?.messages || []}
              apps={workspace.apps}
              permissions={workspace.permissions}
              isSending={isSending}
              errorMsg={errorMsg}
              onDismissError={() => setErrorMsg(null)}
              onSendMessage={handleSendMessage}
              onResolveAction={handleResolveAction}
              onResolvePermissionRequest={handleResolvePermissionRequest}
              onOpenAppsTab={() => setActiveView('apps')}
              onSwitchToLive={() => setActiveView('live')}
            />
          )}

          {activeView === 'apps' && (
            <AppsWorkspace
              permissions={workspace.permissions}
              tasks={workspace.tasks}
              events={workspace.events}
              notes={workspace.notes}
              drafts={workspace.drafts}
              onSetPermission={(appId, mode) => void handleSetPermission(appId, mode)}
              onCreateTask={async (payload) => {
                const res = await fetch('/api/tasks', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payload),
                });
                await refreshFromResponse(res);
              }}
              onToggleTask={async (id, completed) => {
                const res = await fetch(`/api/tasks/${encodeURIComponent(id)}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ completed }),
                });
                await refreshFromResponse(res);
              }}
              onDeleteTask={async (id) => {
                const res = await fetch(`/api/tasks/${encodeURIComponent(id)}`, {
                  method: 'DELETE',
                });
                await refreshFromResponse(res);
              }}
              onCreateEvent={async (payload) => {
                const res = await fetch('/api/events', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payload),
                });
                await refreshFromResponse(res);
              }}
              onDeleteEvent={async (id) => {
                const res = await fetch(`/api/events/${encodeURIComponent(id)}`, {
                  method: 'DELETE',
                });
                await refreshFromResponse(res);
              }}
              onCreateNote={async (payload) => {
                const res = await fetch('/api/notes', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payload),
                });
                await refreshFromResponse(res);
              }}
              onDeleteNote={async (id) => {
                const res = await fetch(`/api/notes/${encodeURIComponent(id)}`, {
                  method: 'DELETE',
                });
                await refreshFromResponse(res);
              }}
              onCreateDraft={async (payload) => {
                const res = await fetch('/api/drafts', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(payload),
                });
                await refreshFromResponse(res);
              }}
              onDeleteDraft={async (id) => {
                const res = await fetch(`/api/drafts/${encodeURIComponent(id)}`, {
                  method: 'DELETE',
                });
                await refreshFromResponse(res);
              }}
            />
          )}

          {(activeView === 'permissions' || activeView === 'log') && (
            <PermissionsPanel
              mode={activeView}
              apps={workspace.apps}
              permissions={workspace.permissions}
              activityLog={workspace.activityLog}
              onSetPermission={(appId, mode) => void handleSetPermission(appId, mode)}
            />
          )}
        </main>
      </div>
    </div>
  );
}
