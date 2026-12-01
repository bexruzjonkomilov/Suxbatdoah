import { CheckCircle2, Clock, ShieldAlert, ShieldCheck, ShieldOff, XCircle } from 'lucide-react';
import type { ActivityLogEntry, AppDefinition, AppId, PermissionMode } from '../types/assistant';
import {
  APP_ICONS,
  formatDateTimeShort,
  PERMISSION_DESCRIPTIONS,
  PERMISSION_LABELS,
} from '../utils/appIcons';

interface PermissionsPanelProps {
  mode: 'permissions' | 'log';
  apps: AppDefinition[];
  permissions: Record<AppId, PermissionMode>;
  activityLog: ActivityLogEntry[];
  onSetPermission: (appId: AppId, mode: PermissionMode) => void;
}

const MODES: PermissionMode[] = ['off', 'ask', 'allow'];

export function PermissionsPanel({
  mode,
  apps,
  permissions,
  activityLog,
  onSetPermission,
}: PermissionsPanelProps) {
  const getAppTitle = (id: AppId) => apps.find((a) => a.id === id)?.name || id;

  if (mode === 'log') {
    return (
      <div className="max-w-5xl mx-auto px-6 py-8">
        <div className="mb-6">
          <h1 className="font-display text-2xl font-semibold text-slate-900 text-balance">
            Amallar jurnali
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Yordamchi tomonidan bajarilgan, tasdiqlangan yoki rad etilgan barcha buyruqlar tarixi.
          </p>
        </div>

        {activityLog.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
            <Clock className="h-8 w-8 text-slate-400 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-900">Hozircha amallar qayd etilmagan</p>
            <p className="mt-1 text-sm text-slate-500">
              Suhbatda biror dasturga buyruq berganingizda barcha harakatlar shu yerda ko‘rinadi.
            </p>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-4">Vaqt</th>
                    <th className="py-3 px-4">Dastur</th>
                    <th className="py-3 px-4">Tafsilot</th>
                    <th className="py-3 px-4 text-right">Holat</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {activityLog.map((entry) => {
                    const statusConfig =
                      entry.status === 'executed' || entry.status === 'approved'
                        ? {
                            label: entry.status === 'approved' ? 'Tasdiqlandi' : 'Bajarildi',
                            color: 'text-emerald-700',
                            Icon: CheckCircle2,
                          }
                        : entry.status === 'rejected'
                          ? {
                              label: 'Bekor qilindi',
                              color: 'text-amber-700',
                              Icon: XCircle,
                            }
                          : {
                              label: 'Bloklandi',
                              color: 'text-red-700',
                              Icon: ShieldAlert,
                            };
                    const StatusIcon = statusConfig.Icon;

                    return (
                      <tr key={entry.id} className="hover:bg-slate-50 transition-colors">
                        <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          {formatDateTimeShort(entry.timestamp)}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                          {getAppTitle(entry.appId)}
                        </td>
                        <td className="py-3 px-4 text-slate-700">{entry.summary}</td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-medium ${statusConfig.color}`}
                          >
                            <StatusIcon className="h-3.5 w-3.5" />
                            <span>{statusConfig.label}</span>
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-6 py-8">
      <div className="mb-8 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900 text-balance">
            Dastur ruxsatlari markazi
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-2xl">
            Yordamchi faqat siz ruxsat bergan dasturlardan foydalanadi. Har bir dastur uchun kirish
            darajasini alohida belgilang.
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs text-slate-500 shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <ShieldOff className="h-3.5 w-3.5 text-slate-400" />
            <span>O‘chiq — taqiqlangan</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
            <span>So‘rab — tasdiq bilan</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            <span>Ruxsat — darhol</span>
          </span>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
        {apps.map((app) => {
          const Icon = APP_ICONS[app.id];
          const currentMode = permissions[app.id];

          return (
            <div
              key={app.id}
              className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-5"
            >
              <div className="flex items-start gap-4 min-w-0">
                <div className="h-10 w-10 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center shrink-0">
                  <Icon className="h-5 w-5 text-slate-700" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs text-slate-500 mb-0.5">
                    <span>{app.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>{PERMISSION_DESCRIPTIONS[currentMode]}</span>
                  </div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    {app.name}
                  </h2>
                  <p className="mt-1 text-sm text-slate-600">{app.description}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                    {app.capabilities.map((cap, idx) => (
                      <span key={cap} className="inline-flex items-center gap-2">
                        {idx > 0 && <span aria-hidden="true">·</span>}
                        <span>{cap}</span>
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div
                className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0 self-start md:self-center"
                role="group"
                aria-label={`${app.name} ruxsat rejimi`}
              >
                {MODES.map((m) => {
                  const active = currentMode === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onSetPermission(app.id, m)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        active
                          ? m === 'allow'
                            ? 'bg-white text-emerald-700 shadow-sm'
                            : m === 'ask'
                              ? 'bg-white text-amber-700 shadow-sm'
                              : 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {PERMISSION_LABELS[m]}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
