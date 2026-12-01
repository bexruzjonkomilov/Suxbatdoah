import {
  Calculator,
  Calendar,
  CheckSquare,
  FileText,
  Globe,
  Link2,
  Mail,
  type LucideIcon,
} from 'lucide-react';
import type { AppId, PermissionMode } from '../types/assistant';

export const APP_ICONS: Record<AppId, LucideIcon> = {
  search: Globe,
  urlReader: Link2,
  tasks: CheckSquare,
  calendar: Calendar,
  notes: FileText,
  messages: Mail,
  calculator: Calculator,
};

export const PERMISSION_LABELS: Record<PermissionMode, string> = {
  off: 'O‘chiq',
  ask: 'So‘rab',
  allow: 'Ruxsat',
};

export const PERMISSION_DESCRIPTIONS: Record<PermissionMode, string> = {
  off: 'Yordamchi bu dasturga kira olmaydi',
  ask: 'Har bir amaldan oldin tasdiq so‘raydi',
  allow: 'Buyruqqa binoan darhol bajaradi',
};

export function formatTimeShort(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('uz-UZ', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return '--:--';
  }
}

export function formatDateTimeShort(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString('uz-UZ', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}
