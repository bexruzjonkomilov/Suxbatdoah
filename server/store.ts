import fs from 'fs';
import path from 'path';
import type { Content } from '@google/genai';
import type {
  ActivityLogEntry,
  AppDefinition,
  AppId,
  CalendarEvent,
  ChatMessage,
  ChatSession,
  MessageDraft,
  NoteItem,
  PendingAction,
  PermissionMode,
  TaskItem,
  WorkspaceSnapshot,
} from '../src/types/assistant.ts';

export const APP_DEFINITIONS: AppDefinition[] = [
  {
    id: 'search',
    name: 'Internet Qidiruv',
    shortName: 'Qidiruv',
    description:
      'Jonli veb-qidiruv orqali yangiliklar, faktlar, ob-havo, narxlar va dolzarb ma’lumotlarni topish.',
    capabilities: ['Dolzarb savollarga javob', 'Manbalar havolasi', 'Dunyo bo‘yicha bilim'],
    category: 'Bilim va Internet',
  },
  {
    id: 'urlReader',
    name: 'Havola Tahlilchi',
    shortName: 'Havolalar',
    description:
      'Siz yuborgan veb-sahifa yoki maqola havolalarini o‘qib, qisqa mazmun va tahlil berish.',
    capabilities: ['Sahifa matnini o‘qish', 'Maqola konspekti', 'Faktlarni ajratish'],
    category: 'Bilim va Internet',
  },
  {
    id: 'tasks',
    name: 'Vazifalar',
    shortName: 'Vazifalar',
    description:
      'Kunlik ishlar ro‘yxatini yuritish, yangi vazifa qo‘shish, bajarilganini belgilash va o‘chirish.',
    capabilities: ['Vazifa qo‘shish', 'Muhimlik darajasi', 'Bajarilgan deb belgilash'],
    category: 'Shaxsiy Boshqaruv',
  },
  {
    id: 'calendar',
    name: 'Taqvim',
    shortName: 'Taqvim',
    description:
      'Uchrashuvlar, qo‘ng‘iroqlar va eslatmalarni sana hamda vaqti bilan rejalashtirish.',
    capabilities: ['Tadbir qo‘shish', 'Jadvalni ko‘rish', 'Tadbirni bekor qilish'],
    category: 'Shaxsiy Boshqaruv',
  },
  {
    id: 'notes',
    name: 'Eslatmalar',
    shortName: 'Eslatmalar',
    description:
      'G‘oyalar, matnlar, ro‘yxatlar va shaxsiy qaydnomalarni saqlash hamda tahrirlash.',
    capabilities: ['Qayd yaratish', 'Qaydlarni qidirish', 'Matnni yangilash'],
    category: 'Shaxsiy Boshqaruv',
  },
  {
    id: 'messages',
    name: 'Xabar va Pochta',
    shortName: 'Xabarlar',
    description:
      'Buyrug‘ingizga ko‘ra xat yoki xabar qoralamalarini tayyorlash va pochta dasturingizda ochish.',
    capabilities: ['Xat qoralamasi tuzish', 'Saqlangan xatlar', 'Pochta ilovasiga uzatish'],
    category: 'Aloqa va Hisob',
  },
  {
    id: 'calculator',
    name: 'Hisoblagich',
    shortName: 'Hisoblagich',
    description:
      'Aniq matematik hisob-kitoblar, foizlar, oylik to‘lovlar va solishtirma hisoblarni bajarish.',
    capabilities: ['Matematik amallar', 'Foiz va ulushlar', 'Aniq hisobot'],
    category: 'Aloqa va Hisob',
  },
];

interface StoredSession extends ChatSession {
  geminiHistory: Content[];
}

interface InternalStore {
  permissions: Record<AppId, PermissionMode>;
  tasks: TaskItem[];
  events: CalendarEvent[];
  notes: NoteItem[];
  drafts: MessageDraft[];
  activityLog: ActivityLogEntry[];
  pendingActions: Record<string, PendingAction & { modelContent?: Content }>;
  sessions: StoredSession[];
  activeSessionId: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'workspace.json');

function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function getTodayStr(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function createInitialStore(): InternalStore {
  const sessionId = createId('chat');
  const nowIso = new Date().toISOString();

  return {
    permissions: {
      search: 'allow',
      urlReader: 'allow',
      calculator: 'allow',
      tasks: 'ask',
      calendar: 'ask',
      notes: 'ask',
      messages: 'off',
    },
    tasks: [
      {
        id: createId('task'),
        title: 'Haftalik rejalarni ko‘rib chiqish',
        priority: 'high',
        dueDate: getTodayStr(0),
        completed: false,
        createdAt: nowIso,
      },
      {
        id: createId('task'),
        title: 'Yangi loyiha g‘oyalarini qayd etish',
        priority: 'medium',
        dueDate: getTodayStr(1),
        completed: false,
        createdAt: nowIso,
      },
    ],
    events: [
      {
        id: createId('evt'),
        title: 'Jamoa bilan qisqa rejalashtirish',
        date: getTodayStr(1),
        time: '10:30',
        location: 'Onlayn uchrashuv',
        notes: 'Asosiy vazifalar taqsimoti',
        createdAt: nowIso,
      },
    ],
    notes: [
      {
        id: createId('note'),
        title: 'Shaxsiy yordamchi qoidalari',
        content:
          'Suhbatdosh faqat men ruxsat bergan dasturlardan foydalanadi. Tasdiq rejimida har bir amaldan oldin mendan ruxsat so‘raydi.',
        updatedAt: nowIso,
      },
    ],
    drafts: [],
    activityLog: [],
    pendingActions: {},
    activeSessionId: sessionId,
    sessions: [
      {
        id: sessionId,
        title: 'Asosiy suhbat',
        updatedAt: nowIso,
        geminiHistory: [],
        messages: [
          {
            id: createId('msg'),
            role: 'assistant',
            createdAt: nowIso,
            text:
              'Assalomu alaykum! Men sizning shaxsiy yordamchingizman. Menga xohlagan mavzuda savol berishingiz yoki kundalik ishlaringiz bo‘yicha buyruq berishingiz mumkin.\n\nChap tomonda yoki «Ruxsatlar» bo‘limida qaysi dasturlardan qanday foydalanishim mumkinligini o‘zingiz boshqarasiz: ruxsat bermagan dasturingizga men kira olmayman, «So‘rab bajarish» rejimida esa har bir amalni bajarishdan oldin sizdan tasdiq olaman.',
          },
        ],
      },
    ],
  };
}

function ensureStoreLoaded(): InternalStore {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(DATA_FILE)) {
      const initial = createInitialStore();
      fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw) as InternalStore;
    if (!parsed.sessions || parsed.sessions.length === 0) {
      const initial = createInitialStore();
      fs.writeFileSync(DATA_FILE, JSON.stringify(initial, null, 2), 'utf8');
      return initial;
    }
    return parsed;
  } catch {
    const initial = createInitialStore();
    return initial;
  }
}

let store: InternalStore = ensureStoreLoaded();

export function saveStore(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to save workspace store:', err);
  }
}

export function getStore(): InternalStore {
  return store;
}

export function getWorkspaceSnapshot(): WorkspaceSnapshot {
  return {
    permissions: { ...store.permissions },
    apps: APP_DEFINITIONS,
    tasks: [...store.tasks],
    events: [...store.events],
    notes: [...store.notes],
    drafts: [...store.drafts],
    activityLog: [...store.activityLog].slice(0, 60),
    activeSessionId: store.activeSessionId,
    sessions: store.sessions.map(({ geminiHistory: _gh, ...rest }) => rest),
  };
}

export function getSession(sessionId?: string): StoredSession {
  const id = sessionId || store.activeSessionId;
  let session = store.sessions.find((s) => s.id === id);
  if (!session) {
    session = store.sessions[0];
  }
  return session;
}

export function createSession(title?: string): StoredSession {
  const nowIso = new Date().toISOString();
  const session: StoredSession = {
    id: createId('chat'),
    title: title?.trim() || 'Yangi suhbat',
    updatedAt: nowIso,
    geminiHistory: [],
    messages: [
      {
        id: createId('msg'),
        role: 'assistant',
        createdAt: nowIso,
        text: 'Salom! Yangi suhbat boshlandi. Bugun qanday mavzuda gaplashamiz yoki qaysi dasturda yordam kerak?',
      },
    ],
  };
  store.sessions.unshift(session);
  store.activeSessionId = session.id;
  saveStore();
  return session;
}

export function setActiveSession(sessionId: string): boolean {
  const exists = store.sessions.some((s) => s.id === sessionId);
  if (!exists) return false;
  store.activeSessionId = sessionId;
  saveStore();
  return true;
}

export function deleteSession(sessionId: string): void {
  store.sessions = store.sessions.filter((s) => s.id !== sessionId);
  if (store.sessions.length === 0) {
    createSession('Asosiy suhbat');
    return;
  }
  if (store.activeSessionId === sessionId) {
    store.activeSessionId = store.sessions[0].id;
  }
  saveStore();
}

export function appendSessionMessage(session: StoredSession, msg: ChatMessage): void {
  session.messages.push(msg);
  session.updatedAt = new Date().toISOString();
  if (
    msg.role === 'user' &&
    (session.title === 'Yangi suhbat' || session.title === 'Asosiy suhbat')
  ) {
    const clean = msg.text.replace(/\s+/g, ' ').trim();
    if (clean.length > 0) {
      session.title = clean.length > 36 ? `${clean.slice(0, 36)}...` : clean;
    }
  }
  saveStore();
}

export function addActivityLog(entry: Omit<ActivityLogEntry, 'id' | 'timestamp'>): ActivityLogEntry {
  const full: ActivityLogEntry = {
    id: createId('log'),
    timestamp: new Date().toISOString(),
    ...entry,
  };
  store.activityLog.unshift(full);
  if (store.activityLog.length > 100) {
    store.activityLog = store.activityLog.slice(0, 100);
  }
  saveStore();
  return full;
}

export function setPermission(appId: AppId, mode: PermissionMode): void {
  store.permissions[appId] = mode;
  saveStore();
}

export function generateId(prefix: string): string {
  return createId(prefix);
}
