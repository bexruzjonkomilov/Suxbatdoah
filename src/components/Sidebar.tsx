import { MessageSquare, Plus, Trash2, X } from 'lucide-react';
import type { AppDefinition, AppId, ChatSession, PermissionMode } from '../types/assistant';
import { APP_ICONS, PERMISSION_LABELS } from '../utils/appIcons';

interface SidebarProps {
  apps: AppDefinition[];
  permissions: Record<AppId, PermissionMode>;
  sessions: ChatSession[];
  activeSessionId: string;
  onSelectSession: (id: string) => void;
  onNewSession: () => void;
  onDeleteSession: (id: string) => void;
  onCyclePermission: (appId: AppId, nextMode: PermissionMode) => void;
  onOpenPermissionsTab: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NEXT_MODE: Record<PermissionMode, PermissionMode> = {
  off: 'ask',
  ask: 'allow',
  allow: 'off',
};

export function Sidebar({
  apps,
  permissions,
  sessions,
  activeSessionId,
  onSelectSession,
  onNewSession,
  onDeleteSession,
  onCyclePermission,
  onOpenPermissionsTab,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const content = (
    <div className="flex h-full flex-col bg-white border-r border-slate-200 w-[264px]">
      <div className="flex items-center justify-between px-4 py-4 border-b border-slate-200">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-lg overflow-hidden bg-slate-900 shrink-0 border border-slate-200 flex items-center justify-center">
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
          <div className="min-w-0">
            <p className="font-display text-sm font-semibold text-slate-900 truncate">
              Suhbatdosh
            </p>
            <p className="text-xs text-slate-500 truncate">Shaxsiy yordamchi</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Yon panelni yopish"
          className="lg:hidden p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="p-3 border-b border-slate-200">
        <button
          type="button"
          onClick={() => {
            onNewSession();
            onCloseMobile();
          }}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>Yangi suhbat</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
        <section>
          <div className="px-2 mb-2 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-500">Suhbatlar</h2>
            <span className="text-xs text-slate-400 tabular-nums">{sessions.length}</span>
          </div>
          <div className="space-y-1">
            {sessions.map((session) => {
              const active = session.id === activeSessionId;
              return (
                <div
                  key={session.id}
                  className={`group flex items-center justify-between rounded-lg px-2.5 py-2 text-sm transition-colors ${
                    active
                      ? 'bg-blue-50 text-blue-900 font-medium'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectSession(session.id);
                      onCloseMobile();
                    }}
                    className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <MessageSquare
                      className={`h-4 w-4 shrink-0 ${
                        active ? 'text-blue-600' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{session.title}</span>
                  </button>
                  {sessions.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteSession(session.id);
                      }}
                      aria-label="Suhbatni o‘chirish"
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 text-slate-400 hover:text-red-600 transition-opacity cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        <section className="pt-4 border-t border-slate-200">
          <div className="px-2 mb-2 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-500">Dastur ruxsatlari</h2>
            <button
              type="button"
              onClick={() => {
                onOpenPermissionsTab();
                onCloseMobile();
              }}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 cursor-pointer"
            >
              Barchasi
            </button>
          </div>
          <div className="space-y-1">
            {apps.map((app) => {
              const Icon = APP_ICONS[app.id];
              const mode = permissions[app.id];
              const modeTextColor =
                mode === 'allow'
                  ? 'text-emerald-700'
                  : mode === 'ask'
                    ? 'text-amber-700'
                    : 'text-slate-400';

              return (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => onCyclePermission(app.id, NEXT_MODE[mode])}
                  title={`${app.name}: holatni almashtirish uchun bosing`}
                  className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        mode === 'off' ? 'text-slate-300' : 'text-slate-600'
                      }`}
                    />
                    <span
                      className={`text-sm truncate ${
                        mode === 'off' ? 'text-slate-400' : 'text-slate-800'
                      }`}
                    >
                      {app.shortName}
                    </span>
                  </span>
                  <span className={`text-xs font-medium shrink-0 ${modeTextColor}`}>
                    {PERMISSION_LABELS[mode]}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0 h-full">{content}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
