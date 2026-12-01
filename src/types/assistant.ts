export type AppId =
  | 'search'
  | 'urlReader'
  | 'tasks'
  | 'calendar'
  | 'notes'
  | 'messages'
  | 'calculator';

export type PermissionMode = 'off' | 'ask' | 'allow';

export interface AppDefinition {
  id: AppId;
  name: string;
  shortName: string;
  description: string;
  capabilities: string[];
  category: 'Bilim va Internet' | 'Shaxsiy Boshqaruv' | 'Aloqa va Hisob';
}

export interface TaskItem {
  id: string;
  title: string;
  priority: 'low' | 'medium' | 'high';
  dueDate?: string;
  completed: boolean;
  createdAt: string;
}

export interface CalendarEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  location?: string;
  notes?: string;
  createdAt: string;
}

export interface NoteItem {
  id: string;
  title: string;
  content: string;
  updatedAt: string;
}

export interface MessageDraft {
  id: string;
  recipient: string;
  subject: string;
  body: string;
  channel: 'email' | 'message';
  createdAt: string;
}

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  appId: AppId;
  actionName: string;
  summary: string;
  status: 'executed' | 'approved' | 'rejected' | 'blocked';
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface ToolExecutionReceipt {
  appId: AppId;
  toolName: string;
  summary: string;
  status: 'executed' | 'rejected' | 'blocked';
}

export interface PendingAction {
  id: string;
  sessionId: string;
  appId: AppId;
  toolName: string;
  callId?: string;
  args: Record<string, unknown>;
  humanSummary: string;
  details: { label: string; value: string }[];
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

export interface PermissionRequest {
  id: string;
  appId: AppId;
  reason: string;
  originalPrompt: string;
  status: 'pending' | 'granted' | 'denied';
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  sources?: GroundingSource[];
  receipts?: ToolExecutionReceipt[];
  pendingAction?: PendingAction;
  permissionRequest?: PermissionRequest;
}

export interface ChatSession {
  id: string;
  title: string;
  updatedAt: string;
  messages: ChatMessage[];
}

export interface WorkspaceSnapshot {
  permissions: Record<AppId, PermissionMode>;
  apps: AppDefinition[];
  tasks: TaskItem[];
  events: CalendarEvent[];
  notes: NoteItem[];
  drafts: MessageDraft[];
  activityLog: ActivityLogEntry[];
  sessions: ChatSession[];
  activeSessionId: string;
}
