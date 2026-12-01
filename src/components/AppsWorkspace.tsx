import { useState, type FormEvent } from 'react';
import {
  Calendar,
  Check,
  CheckSquare,
  Copy,
  ExternalLink,
  FileText,
  Mail,
  Plus,
  Trash2,
} from 'lucide-react';
import type {
  AppId,
  CalendarEvent,
  MessageDraft,
  NoteItem,
  PermissionMode,
  TaskItem,
} from '../types/assistant';
import { PERMISSION_LABELS } from '../utils/appIcons';

interface AppsWorkspaceProps {
  permissions: Record<AppId, PermissionMode>;
  tasks: TaskItem[];
  events: CalendarEvent[];
  notes: NoteItem[];
  drafts: MessageDraft[];
  onSetPermission: (appId: AppId, mode: PermissionMode) => void;
  onCreateTask: (payload: { title: string; priority: string; dueDate?: string }) => Promise<void>;
  onToggleTask: (id: string, completed: boolean) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
  onCreateEvent: (payload: {
    title: string;
    date: string;
    time: string;
    location?: string;
  }) => Promise<void>;
  onDeleteEvent: (id: string) => Promise<void>;
  onCreateNote: (payload: { title: string; content: string }) => Promise<void>;
  onDeleteNote: (id: string) => Promise<void>;
  onCreateDraft: (payload: {
    recipient: string;
    subject: string;
    body: string;
  }) => Promise<void>;
  onDeleteDraft: (id: string) => Promise<void>;
}

type WorkspaceAppTab = 'tasks' | 'calendar' | 'notes' | 'messages';

const TABS: { id: WorkspaceAppTab; label: string; Icon: typeof CheckSquare }[] = [
  { id: 'tasks', label: 'Vazifalar', Icon: CheckSquare },
  { id: 'calendar', label: 'Taqvim', Icon: Calendar },
  { id: 'notes', label: 'Eslatmalar', Icon: FileText },
  { id: 'messages', label: 'Xabarlar', Icon: Mail },
];

const MODES: PermissionMode[] = ['off', 'ask', 'allow'];

export function AppsWorkspace({
  permissions,
  tasks,
  events,
  notes,
  drafts,
  onSetPermission,
  onCreateTask,
  onToggleTask,
  onDeleteTask,
  onCreateEvent,
  onDeleteEvent,
  onCreateNote,
  onDeleteNote,
  onCreateDraft,
  onDeleteDraft,
}: AppsWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<WorkspaceAppTab>('tasks');

  // Task form state
  const [taskTitle, setTaskTitle] = useState('');
  const [taskPriority, setTaskPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [taskDue, setTaskDue] = useState('');

  // Event form state
  const [eventTitle, setEventTitle] = useState('');
  const [eventDate, setEventDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [eventTime, setEventTime] = useState('10:00');
  const [eventLocation, setEventLocation] = useState('');

  // Note form state
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');

  // Draft form state
  const [draftRecipient, setDraftRecipient] = useState('');
  const [draftSubject, setDraftSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const currentPermission = permissions[activeTab];

  const handleTaskSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    await onCreateTask({
      title: taskTitle.trim(),
      priority: taskPriority,
      dueDate: taskDue || undefined,
    });
    setTaskTitle('');
    setTaskDue('');
  };

  const handleEventSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!eventTitle.trim() || !eventDate || !eventTime) return;
    await onCreateEvent({
      title: eventTitle.trim(),
      date: eventDate,
      time: eventTime,
      location: eventLocation.trim() || undefined,
    });
    setEventTitle('');
    setEventLocation('');
  };

  const handleNoteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim()) return;
    await onCreateNote({ title: noteTitle.trim(), content: noteContent.trim() });
    setNoteTitle('');
    setNoteContent('');
  };

  const handleDraftSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!draftRecipient.trim() || !draftBody.trim()) return;
    await onCreateDraft({
      recipient: draftRecipient.trim(),
      subject: draftSubject.trim() || 'Xabar',
      body: draftBody.trim(),
    });
    setDraftRecipient('');
    setDraftSubject('');
    setDraftBody('');
  };

  const handleCopyDraft = async (draft: MessageDraft) => {
    try {
      await navigator.clipboard.writeText(`${draft.subject}\n\n${draft.body}`);
      setCopiedId(draft.id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Clipboard unsupported
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-6 py-8">
      <div className="mb-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-900">
            Ulangan dasturlar ish maydoni
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Bu yerdagi ma’lumotlarni o‘zingiz ham tahrirlashingiz mumkin, yordamchi esa faqat ruxsat
            berilgan dasturlarga kira oladi.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <span className="text-xs text-slate-500">Yordamchi ruxsati:</span>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {MODES.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onSetPermission(activeTab, m)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  currentPermission === m
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {PERMISSION_LABELS[m]}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit mb-6 overflow-x-auto max-w-full">
        {TABS.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          const count =
            id === 'tasks'
              ? tasks.length
              : id === 'calendar'
                ? events.length
                : id === 'notes'
                  ? notes.length
                  : drafts.length;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
              <span className="text-slate-400 tabular-nums">{count}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'tasks' && (
        <div className="space-y-6">
          <form
            onSubmit={handleTaskSubmit}
            className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row gap-3"
          >
            <input
              type="text"
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder="Yangi vazifa nomini yozing..."
              className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-blue-600"
            />
            <select
              value={taskPriority}
              onChange={(e) => setTaskPriority(e.target.value as 'low' | 'medium' | 'high')}
              className="px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-blue-600"
            >
              <option value="low">Past muhimlik</option>
              <option value="medium">O‘rtacha</option>
              <option value="high">Yuqori</option>
            </select>
            <input
              type="date"
              value={taskDue}
              onChange={(e) => setTaskDue(e.target.value)}
              className="px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-blue-600 tabular-nums"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Qo‘shish</span>
            </button>
          </form>

          {tasks.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <CheckSquare className="h-8 w-8 text-slate-400 mx-auto mb-3" />
              <p className="text-sm font-medium text-slate-900">Vazifalar ro‘yxati bo‘sh</p>
              <p className="mt-1 text-sm text-slate-500">
                Yuqoridan vazifa qo‘shing yoki suhbatda yordamchiga buyruq bering.
              </p>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {tasks.map((task) => {
                const priorityLabel =
                  task.priority === 'high'
                    ? 'Yuqori'
                    : task.priority === 'low'
                      ? 'Past'
                      : 'O‘rtacha';
                const priorityColor =
                  task.priority === 'high'
                    ? 'text-red-700'
                    : task.priority === 'low'
                      ? 'text-slate-500'
                      : 'text-amber-700';

                return (
                  <div
                    key={task.id}
                    className="px-4 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onToggleTask(task.id, !task.completed)}
                      className="flex items-start gap-3 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <span
                        className={`mt-0.5 h-5 w-5 rounded border flex items-center justify-center shrink-0 transition-colors ${
                          task.completed
                            ? 'bg-emerald-600 border-emerald-600 text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {task.completed && <Check className="h-3.5 w-3.5" />}
                      </span>
                      <div className="min-w-0">
                        <p
                          className={`text-sm font-medium ${
                            task.completed ? 'line-through text-slate-400' : 'text-slate-900'
                          }`}
                        >
                          {task.title}
                        </p>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                          <span className={priorityColor}>{priorityLabel}</span>
                          {task.dueDate && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{task.dueDate}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteTask(task.id)}
                      aria-label="Vazifani o‘chirish"
                      className="p-2 text-slate-400 hover:text-red-600 rounded-md transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'calendar' && (
        <div className="space-y-6">
          <form
            onSubmit={handleEventSubmit}
            className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-12 gap-3"
          >
            <input
              type="text"
              value={eventTitle}
              onChange={(e) => setEventTitle(e.target.value)}
              placeholder="Tadbir yoki uchrashuv nomi..."
              className="sm:col-span-5 px-3.5 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-blue-600"
            />
            <input
              type="date"
              value={eventDate}
              onChange={(e) => setEventDate(e.target.value)}
              className="sm:col-span-2 px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-blue-600 tabular-nums"
            />
            <input
              type="time"
              value={eventTime}
              onChange={(e) => setEventTime(e.target.value)}
              className="sm:col-span-2 px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-blue-600 tabular-nums"
            />
            <input
              type="text"
              value={eventLocation}
              onChange={(e) => setEventLocation(e.target.value)}
              placeholder="Manzil (ixtiyoriy)"
              className="sm:col-span-2 px-3 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-blue-600"
            />
            <button
              type="submit"
              className="sm:col-span-1 px-3 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors inline-flex items-center justify-center cursor-pointer"
              aria-label="Tadbir qo‘shish"
            >
              <Plus className="h-4 w-4" />
            </button>
          </form>

          {events.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <Calendar className="h-8 w-8 text-slate-400 mx-auto mb-3" />
              <p className="text-sm font-medium text-slate-900">Taqvimda tadbirlar yo‘q</p>
              <p className="mt-1 text-sm text-slate-500">
                Yangi uchrashuv qo‘shing yoki suhbatda «Ertaga soat 14:00 ga uchrashuv qo‘sh» deb
                buyuring.
              </p>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {events.map((evt) => (
                <div
                  key={evt.id}
                  className="px-4 py-4 flex items-center justify-between gap-4 hover:bg-slate-50 transition-colors"
                >
                  <div className="flex items-start gap-4 min-w-0">
                    <div className="font-mono text-xs text-slate-600 tabular-nums pt-0.5 shrink-0">
                      <p className="font-medium text-slate-900">{evt.date}</p>
                      <p>{evt.time}</p>
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">{evt.title}</p>
                      {(evt.location || evt.notes) && (
                        <p className="mt-0.5 text-xs text-slate-500">
                          {[evt.location, evt.notes].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteEvent(evt.id)}
                    aria-label="Tadbirni o‘chirish"
                    className="p-2 text-slate-400 hover:text-red-600 rounded-md transition-colors cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'notes' && (
        <div className="space-y-6">
          <form
            onSubmit={handleNoteSubmit}
            className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
          >
            <input
              type="text"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Eslatma sarlavhasi..."
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-blue-600"
            />
            <textarea
              value={noteContent}
              onChange={(e) => setNoteContent(e.target.value)}
              placeholder="Qayd matnini kiriting..."
              rows={3}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-blue-600 resize-y"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>Saqlash</span>
              </button>
            </div>
          </form>

          {notes.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <FileText className="h-8 w-8 text-slate-400 mx-auto mb-3" />
              <p className="text-sm font-medium text-slate-900">Eslatmalar mavjud emas</p>
              <p className="mt-1 text-sm text-slate-500">
                Yordamchiga «Buni eslatmalarga saqlab qo‘y» deb ayting yoki shu yerdan yarating.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {notes.map((note) => (
                <div
                  key={note.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="font-display text-base font-semibold text-slate-900">
                        {note.title}
                      </h3>
                      <button
                        type="button"
                        onClick={() => onDeleteNote(note.id)}
                        aria-label="Eslatmani o‘chirish"
                        className="p-1 text-slate-400 hover:text-red-600 transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <p className="mt-2 text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                      {note.content}
                    </p>
                  </div>
                  <p className="text-xs text-slate-400 font-mono tabular-nums">
                    {note.updatedAt.slice(0, 10)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'messages' && (
        <div className="space-y-6">
          <form
            onSubmit={handleDraftSubmit}
            className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={draftRecipient}
                onChange={(e) => setDraftRecipient(e.target.value)}
                placeholder="Kimga (email yoki ism)..."
                className="px-3.5 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-blue-600"
              />
              <input
                type="text"
                value={draftSubject}
                onChange={(e) => setDraftSubject(e.target.value)}
                placeholder="Mavzu..."
                className="px-3.5 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-blue-600"
              />
            </div>
            <textarea
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              placeholder="Xabar matni..."
              rows={3}
              className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-blue-600 resize-y"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="h-4 w-4" />
                <span>Qoralama yaratish</span>
              </button>
            </div>
          </form>

          {drafts.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <Mail className="h-8 w-8 text-slate-400 mx-auto mb-3" />
              <p className="text-sm font-medium text-slate-900">Xabar qoralamalari yo‘q</p>
              <p className="mt-1 text-sm text-slate-500">
                Xabarlar dasturiga ruxsat berib, yordamchidan xat yozib berishni so‘rashingiz mumkin.
              </p>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {drafts.map((draft) => {
                const mailtoUrl = `mailto:${encodeURIComponent(draft.recipient)}?subject=${encodeURIComponent(
                  draft.subject,
                )}&body=${encodeURIComponent(draft.body)}`;

                return (
                  <div key={draft.id} className="p-5 space-y-3">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-xs text-slate-500">
                          Kimga: <span className="font-medium text-slate-800">{draft.recipient}</span>
                        </p>
                        <h3 className="font-display text-base font-semibold text-slate-900 mt-0.5">
                          {draft.subject}
                        </h3>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopyDraft(draft)}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          <span>{copiedId === draft.id ? 'Nusxalandi' : 'Nusxalash'}</span>
                        </button>
                        <a
                          href={mailtoUrl}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 inline-flex items-center gap-1.5"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>Pochtada ochish</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => onDeleteDraft(draft.id)}
                          aria-label="Qoralamani o‘chirish"
                          className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                    <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                      {draft.body}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
