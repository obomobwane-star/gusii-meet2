import { Timestamp } from 'firebase/firestore';

export const ONLINE_WINDOW_MS = 5 * 60 * 1000;

export interface PresenceInfo {
  online: boolean;
  label: string;
  shortLabel: string;
}

function toMillis(ts?: Timestamp | null): number | null {
  if (!ts) return null;
  if (typeof ts.toMillis === 'function') {
    const ms = ts.toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export function isUserOnline(lastActiveAt?: Timestamp | null, nowMs = Date.now()): boolean {
  const ms = toMillis(lastActiveAt);
  if (ms === null) return false;
  return nowMs - ms <= ONLINE_WINDOW_MS && ms <= nowMs + 60_000;
}

export function getPresenceInfo(lastActiveAt?: Timestamp | null, nowMs = Date.now()): PresenceInfo {
  const ms = toMillis(lastActiveAt);
  if (ms === null) {
    return { online: false, label: '', shortLabel: '' };
  }
  const diffMs = Math.max(0, nowMs - ms);
  if (diffMs <= ONLINE_WINDOW_MS) {
    return { online: true, label: 'Online now', shortLabel: 'Online' };
  }
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) {
    return { online: false, label: `Active ${mins}m ago`, shortLabel: `${mins}m` };
  }
  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    return { online: false, label: `Active ${hours}h ago`, shortLabel: `${hours}h` };
  }
  const days = Math.floor(hours / 24);
  if (days <= 14) {
    return { online: false, label: `Active ${days}d ago`, shortLabel: `${days}d` };
  }
  return { online: false, label: '', shortLabel: '' };
}
