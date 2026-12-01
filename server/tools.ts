import { type FunctionDeclaration, Type } from '@google/genai';
import type { AppId, PermissionMode } from '../src/types/assistant.ts';
import { addActivityLog, APP_DEFINITIONS, generateId, getStore, saveStore } from './store.ts';

export interface ToolMetadata {
  appId: AppId | 'system';
  mutating: boolean;
  declaration: FunctionDeclaration;
}

function safeEvaluateMath(expression: string): number {
  const sanitized = expression.replace(/×/g, '*').replace(/÷/g, '/').replace(/,/g, '.').trim();
  if (!/^[0-9+\-*/().%\s^]+$/.test(sanitized)) {
    throw new Error("Matematik ifodada ruxsat etilmagan belgilar mavjud.");
  }

  let pos = 0;
  const src = sanitized.replace(/\s+/g, '');

  function peek(): string {
    return src[pos] || '';
  }

  function consume(): string {
    return src[pos++] || '';
  }

  function parseExpression(): number {
    let val = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseTerm();
      val = op === '+' ? val + right : val - right;
    }
    return val;
  }

  function parseTerm(): number {
    let val = parsePower();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = consume();
      const right = parsePower();
      if (op === '*') val *= right;
      else if (op === '/') {
        if (right === 0) throw new Error("Nolga bo'lish mumkin emas.");
        val /= right;
      } else {
        val %= right;
      }
    }
    return val;
  }

  function parsePower(): number {
    let base = parseUnary();
    if (peek() === '^') {
      consume();
      const exp = parsePower();
      base = Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary(): number {
    if (peek() === '-') {
      consume();
      return -parseUnary();
    }
    if (peek() === '+') {
      consume();
      return parseUnary();
    }
    return parsePrimary();
  }

  function parsePrimary(): number {
    if (peek() === '(') {
      consume();
      const val = parseExpression();
      if (consume() !== ')') {
        throw new Error("Qavs yopilmagan.");
      }
      return val;
    }
    const start = pos;
    while (/[0-9.]/.test(peek())) {
      consume();
    }
    if (start === pos) {
      throw new Error("Noto'g'ri matematik ifoda.");
    }
    const num = Number(src.slice(start, pos));
    if (!Number.isFinite(num)) {
      throw new Error("Son noto'g'ri formatda.");
    }
    return num;
  }

  const result = parseExpression();
  if (pos !== src.length) {
    throw new Error("Ifodani tahlil qilib bo'lmadi.");
  }
  return result;
}

export const TOOL_REGISTRY: Record<string, ToolMetadata> = {
  request_app_permission: {
    appId: 'system',
    mutating: false,
    declaration: {
      name: 'request_app_permission',
      description:
        "Foydalanuvchi hozirda taqiqlangan (off) bo'lgan dasturdan foydalanishni buyurganida, o'sha dastur uchun ruxsat so'rash kartasini ko'rsatadi.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          appId: {
            type: Type.STRING,
            description:
              "Ruxsat so'ralayotgan dastur ID si: search, urlReader, tasks, calendar, notes, messages, calculator.",
          },
          reason: {
            type: Type.STRING,
            description: "Nima uchun bu dasturga ruxsat kerakligini odam tilida qisqacha tushuntirish.",
          },
        },
        required: ['appId', 'reason'],
      },
    },
  },
  list_tasks: {
    appId: 'tasks',
    mutating: false,
    declaration: {
      name: 'list_tasks',
      description: 'Vazifalar dasturidagi barcha vazifalarni o‘qish va ro‘yxatini olish.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          filter: {
            type: Type.STRING,
            description: "Ixtiyoriy filtr: 'all', 'active', 'completed'.",
          },
        },
      },
    },
  },
  create_task: {
    appId: 'tasks',
    mutating: true,
    declaration: {
      name: 'create_task',
      description: 'Vazifalar dasturiga yangi vazifa qo‘shish.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Vazifa nomi',
          },
          priority: {
            type: Type.STRING,
            description: "Muhimlik darajasi: 'low', 'medium', 'high'",
          },
          dueDate: {
            type: Type.STRING,
            description: 'Ixtiyoriy bajarish sanasi YYYY-MM-DD formatida',
          },
        },
        required: ['title'],
      },
    },
  },
  toggle_task: {
    appId: 'tasks',
    mutating: true,
    declaration: {
      name: 'toggle_task',
      description: 'Vazifani bajarilgan yoki bajarilmagan deb belgilash.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          taskId: {
            type: Type.STRING,
            description: 'Vazifa ID si (list_tasks orqali olinadi)',
          },
          completed: {
            type: Type.BOOLEAN,
            description: 'true = bajarildi, false = faol',
          },
        },
        required: ['taskId', 'completed'],
      },
    },
  },
  delete_task: {
    appId: 'tasks',
    mutating: true,
    declaration: {
      name: 'delete_task',
      description: 'Vazifani ro‘yxatdan o‘chirish.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          taskId: {
            type: Type.STRING,
            description: 'O‘chiriladigan vazifa ID si',
          },
        },
        required: ['taskId'],
      },
    },
  },
  list_events: {
    appId: 'calendar',
    mutating: false,
    declaration: {
      name: 'list_events',
      description: 'Taqvimdagi rejalashtirilgan tadbir va uchrashuvlarni ko‘rish.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          date: {
            type: Type.STRING,
            description: 'Ixtiyoriy sana filtri YYYY-MM-DD',
          },
        },
      },
    },
  },
  create_event: {
    appId: 'calendar',
    mutating: true,
    declaration: {
      name: 'create_event',
      description: 'Taqvim dasturiga yangi tadbir, uchrashuv yoki eslatma qo‘shish.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Tadbir nomi',
          },
          date: {
            type: Type.STRING,
            description: 'Sana YYYY-MM-DD formatida',
          },
          time: {
            type: Type.STRING,
            description: 'Vaqt HH:mm formatida, masalan 14:30',
          },
          location: {
            type: Type.STRING,
            description: 'Ixtiyoriy manzil yoki havola',
          },
          notes: {
            type: Type.STRING,
            description: 'Ixtiyoriy qo‘shimcha izoh',
          },
        },
        required: ['title', 'date', 'time'],
      },
    },
  },
  delete_event: {
    appId: 'calendar',
    mutating: true,
    declaration: {
      name: 'delete_event',
      description: 'Taqvimdagi tadbirni bekor qilish va o‘chirish.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          eventId: {
            type: Type.STRING,
            description: 'Tadbir ID si',
          },
        },
        required: ['eventId'],
      },
    },
  },
  list_notes: {
    appId: 'notes',
    mutating: false,
    declaration: {
      name: 'list_notes',
      description: 'Eslatmalar dasturidagi barcha shaxsiy qaydlarni ko‘rish yoki qidirish.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: {
            type: Type.STRING,
            description: 'Ixtiyoriy qidiruv so‘zi',
          },
        },
      },
    },
  },
  create_note: {
    appId: 'notes',
    mutating: true,
    declaration: {
      name: 'create_note',
      description: 'Eslatmalar dasturida yangi qayd yaratish.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Qayd sarlavhasi',
          },
          content: {
            type: Type.STRING,
            description: 'Qayd matni',
          },
        },
        required: ['title', 'content'],
      },
    },
  },
  update_note: {
    appId: 'notes',
    mutating: true,
    declaration: {
      name: 'update_note',
      description: 'Mavjud eslatma matnini yangilash.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          noteId: {
            type: Type.STRING,
            description: 'Qayd ID si',
          },
          title: {
            type: Type.STRING,
            description: 'Yangi sarlavha (ixtiyoriy)',
          },
          content: {
            type: Type.STRING,
            description: 'Yangi matn',
          },
        },
        required: ['noteId', 'content'],
      },
    },
  },
  delete_note: {
    appId: 'notes',
    mutating: true,
    declaration: {
      name: 'delete_note',
      description: 'Eslatmani o‘chirish.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          noteId: {
            type: Type.STRING,
            description: 'Qayd ID si',
          },
        },
        required: ['noteId'],
      },
    },
  },
  list_drafts: {
    appId: 'messages',
    mutating: false,
    declaration: {
      name: 'list_drafts',
      description: 'Xabar va Pochta dasturidagi saqlangan xat qoralamalarini ko‘rish.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          limit: {
            type: Type.NUMBER,
            description: 'Maksimal soni',
          },
        },
      },
    },
  },
  create_message_draft: {
    appId: 'messages',
    mutating: true,
    declaration: {
      name: 'create_message_draft',
      description: 'Yangi xat yoki xabar qoralamasini tayyorlash va saqlash.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          recipient: {
            type: Type.STRING,
            description: 'Qabul qiluvchi nomi yoki email manzili',
          },
          subject: {
            type: Type.STRING,
            description: 'Xat mavzusi',
          },
          body: {
            type: Type.STRING,
            description: 'Xat matni',
          },
          channel: {
            type: Type.STRING,
            description: "'email' yoki 'message'",
          },
        },
        required: ['recipient', 'subject', 'body'],
      },
    },
  },
  calculate_expression: {
    appId: 'calculator',
    mutating: false,
    declaration: {
      name: 'calculate_expression',
      description: 'Aniq matematik ifodani hisoblash (+, -, *, /, %, ^, qavslar).',
      parameters: {
        type: Type.OBJECT,
        properties: {
          expression: {
            type: Type.STRING,
            description: 'Masalan: (125000 * 1.12) / 12',
          },
        },
        required: ['expression'],
      },
    },
  },
};

export function getAllowedFunctionDeclarations(
  permissions: Record<AppId, PermissionMode>,
): FunctionDeclaration[] {
  const declarations: FunctionDeclaration[] = [TOOL_REGISTRY.request_app_permission.declaration];
  for (const meta of Object.values(TOOL_REGISTRY)) {
    if (meta.appId === 'system') continue;
    const mode = permissions[meta.appId];
    if (mode !== 'off') {
      declarations.push(meta.declaration);
    }
  }
  return declarations;
}

export function describePendingAction(
  toolName: string,
  args: Record<string, unknown>,
): {
  humanSummary: string;
  details: { label: string; value: string }[];
} {
  switch (toolName) {
    case 'create_task':
      return {
        humanSummary: `Vazifalar ro‘yxatiga «${String(args.title || '')}» qo‘shilsinmi?`,
        details: [
          { label: 'Vazifa', value: String(args.title || '') },
          { label: 'Muhimlik', value: String(args.priority || 'medium') },
          ...(args.dueDate ? [{ label: 'Sana', value: String(args.dueDate) }] : []),
        ],
      };
    case 'toggle_task':
      return {
        humanSummary: `Vazifa holati o‘zgartirilsinmi?`,
        details: [
          { label: 'Vazifa ID', value: String(args.taskId || '') },
          { label: 'Holat', value: args.completed ? 'Bajarilgan' : 'Faol' },
        ],
      };
    case 'delete_task':
      return {
        humanSummary: `Vazifa ro‘yxatdan o‘chirilsinmi?`,
        details: [{ label: 'Vazifa ID', value: String(args.taskId || '') }],
      };
    case 'create_event':
      return {
        humanSummary: `Taqvimga «${String(args.title || '')}» tadbiri qo‘shilsinmi?`,
        details: [
          { label: 'Tadbir', value: String(args.title || '') },
          { label: 'Sana va vaqt', value: `${String(args.date || '')} · ${String(args.time || '')}` },
          ...(args.location ? [{ label: 'Manzil', value: String(args.location) }] : []),
        ],
      };
    case 'delete_event':
      return {
        humanSummary: `Taqvimdagi tadbir o‘chirilsinmi?`,
        details: [{ label: 'Tadbir ID', value: String(args.eventId || '') }],
      };
    case 'create_note':
      return {
        humanSummary: `Eslatmalarga «${String(args.title || '')}» qaydi saqlansinmi?`,
        details: [
          { label: 'Sarlavha', value: String(args.title || '') },
          { label: 'Matn', value: String(args.content || '').slice(0, 140) },
        ],
      };
    case 'update_note':
      return {
        humanSummary: `Eslatma matni yangilansinmi?`,
        details: [
          { label: 'Qayd ID', value: String(args.noteId || '') },
          { label: 'Yangi matn', value: String(args.content || '').slice(0, 140) },
        ],
      };
    case 'delete_note':
      return {
        humanSummary: `Eslatma o‘chirilsinmi?`,
        details: [{ label: 'Qayd ID', value: String(args.noteId || '') }],
      };
    case 'create_message_draft':
      return {
        humanSummary: `${String(args.recipient || '')} uchun xat qoralamasi tayyorlansinmi?`,
        details: [
          { label: 'Kimga', value: String(args.recipient || '') },
          { label: 'Mavzu', value: String(args.subject || '') },
          { label: 'Matn', value: String(args.body || '').slice(0, 160) },
        ],
      };
    default:
      return {
        humanSummary: `${toolName} amalini bajarishga ruxsat berasizmi?`,
        details: Object.entries(args).map(([k, v]) => ({ label: k, value: String(v) })),
      };
  }
}

export function executeTool(
  toolName: string,
  args: Record<string, unknown>,
  statusLabel: 'executed' | 'approved' = 'executed',
): { result: Record<string, unknown>; summary: string; appId: AppId } {
  const store = getStore();
  const meta = TOOL_REGISTRY[toolName];
  if (!meta || meta.appId === 'system') {
    throw new Error(`Noma'lum dastur buyrug'i: ${toolName}`);
  }
  const appId = meta.appId;
  const nowIso = new Date().toISOString();

  let result: Record<string, unknown> = {};
  let summary = '';

  switch (toolName) {
    case 'list_tasks': {
      const filter = String(args.filter || 'all');
      const filtered = store.tasks.filter((t) => {
        if (filter === 'active') return !t.completed;
        if (filter === 'completed') return t.completed;
        return true;
      });
      result = { count: filtered.length, tasks: filtered };
      summary = `${filtered.length} ta vazifa ko‘rildi`;
      break;
    }
    case 'create_task': {
      const priorityRaw = String(args.priority || 'medium');
      const priority =
        priorityRaw === 'high' || priorityRaw === 'low' ? priorityRaw : 'medium';
      const task = {
        id: generateId('task'),
        title: String(args.title || 'Yangi vazifa').trim(),
        priority,
        dueDate: args.dueDate ? String(args.dueDate) : undefined,
        completed: false,
        createdAt: nowIso,
      } as const;
      store.tasks.unshift(task);
      saveStore();
      result = { created: task };
      summary = `Vazifa qo‘shildi: ${task.title}`;
      break;
    }
    case 'toggle_task': {
      const taskId = String(args.taskId || '');
      const task = store.tasks.find((t) => t.id === taskId);
      if (!task) {
        result = { error: 'Bunday vazifa topilmadi' };
        summary = 'Vazifa topilmadi';
      } else {
        task.completed = Boolean(args.completed);
        saveStore();
        result = { updated: task };
        summary = `${task.title} — ${task.completed ? 'bajarildi' : 'faol'}`;
      }
      break;
    }
    case 'delete_task': {
      const taskId = String(args.taskId || '');
      const existing = store.tasks.find((t) => t.id === taskId);
      store.tasks = store.tasks.filter((t) => t.id !== taskId);
      saveStore();
      result = { deleted: Boolean(existing), title: existing?.title };
      summary = existing ? `Vazifa o‘chirildi: ${existing.title}` : 'Vazifa topilmadi';
      break;
    }
    case 'list_events': {
      const dateFilter = args.date ? String(args.date) : null;
      const events = dateFilter
        ? store.events.filter((e) => e.date === dateFilter)
        : store.events;
      result = { count: events.length, events };
      summary = `${events.length} ta tadbir ko‘rildi`;
      break;
    }
    case 'create_event': {
      const evt = {
        id: generateId('evt'),
        title: String(args.title || 'Tadbir').trim(),
        date: String(args.date || new Date().toISOString().slice(0, 10)),
        time: String(args.time || '09:00'),
        location: args.location ? String(args.location) : undefined,
        notes: args.notes ? String(args.notes) : undefined,
        createdAt: nowIso,
      };
      store.events.push(evt);
      store.events.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
      saveStore();
      result = { created: evt };
      summary = `Taqvimga qo‘shildi: ${evt.title} (${evt.date} ${evt.time})`;
      break;
    }
    case 'delete_event': {
      const eventId = String(args.eventId || '');
      const existing = store.events.find((e) => e.id === eventId);
      store.events = store.events.filter((e) => e.id !== eventId);
      saveStore();
      result = { deleted: Boolean(existing), title: existing?.title };
      summary = existing ? `Tadbir o‘chirildi: ${existing.title}` : 'Tadbir topilmadi';
      break;
    }
    case 'list_notes': {
      const q = String(args.query || '').toLowerCase().trim();
      const notes = q
        ? store.notes.filter(
            (n) =>
              n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q),
          )
        : store.notes;
      result = { count: notes.length, notes };
      summary = `${notes.length} ta eslatma ko‘rildi`;
      break;
    }
    case 'create_note': {
      const note = {
        id: generateId('note'),
        title: String(args.title || 'Yangi eslatma').trim(),
        content: String(args.content || '').trim(),
        updatedAt: nowIso,
      };
      store.notes.unshift(note);
      saveStore();
      result = { created: note };
      summary = `Eslatma saqlandi: ${note.title}`;
      break;
    }
    case 'update_note': {
      const noteId = String(args.noteId || '');
      const note = store.notes.find((n) => n.id === noteId);
      if (!note) {
        result = { error: 'Eslatma topilmadi' };
        summary = 'Eslatma topilmadi';
      } else {
        if (args.title) note.title = String(args.title).trim();
        note.content = String(args.content || '').trim();
        note.updatedAt = nowIso;
        saveStore();
        result = { updated: note };
        summary = `Eslatma yangilandi: ${note.title}`;
      }
      break;
    }
    case 'delete_note': {
      const noteId = String(args.noteId || '');
      const existing = store.notes.find((n) => n.id === noteId);
      store.notes = store.notes.filter((n) => n.id !== noteId);
      saveStore();
      result = { deleted: Boolean(existing), title: existing?.title };
      summary = existing ? `Eslatma o‘chirildi: ${existing.title}` : 'Eslatma topilmadi';
      break;
    }
    case 'list_drafts': {
      const limit = Number(args.limit || 20);
      const drafts = store.drafts.slice(0, limit);
      result = { count: drafts.length, drafts };
      summary = `${drafts.length} ta xat qoralamasi ko‘rildi`;
      break;
    }
    case 'create_message_draft': {
      const ch = String(args.channel || 'email') === 'message' ? 'message' : 'email';
      const draft = {
        id: generateId('msgd'),
        recipient: String(args.recipient || ''),
        subject: String(args.subject || ''),
        body: String(args.body || ''),
        channel: ch as 'email' | 'message',
        createdAt: nowIso,
      };
      store.drafts.unshift(draft);
      saveStore();
      result = { created: draft };
      summary = `Xat qoralamasi tayyorlandi: ${draft.recipient}`;
      break;
    }
    case 'calculate_expression': {
      const expr = String(args.expression || '');
      try {
        const value = safeEvaluateMath(expr);
        result = { expression: expr, result: value };
        summary = `${expr} = ${value}`;
      } catch (err) {
        result = { expression: expr, error: err instanceof Error ? err.message : 'Xato' };
        summary = `Hisoblashda xatolik: ${expr}`;
      }
      break;
    }
    default:
      throw new Error(`Qo'llab-quvvatlanmaydigan buyruq: ${toolName}`);
  }

  addActivityLog({
    appId,
    actionName: toolName,
    summary,
    status: statusLabel,
  });

  return { result, summary, appId };
}

export function getAppName(appId: AppId): string {
  return APP_DEFINITIONS.find((a) => a.id === appId)?.name || appId;
}
