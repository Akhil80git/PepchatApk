export interface PublicUser {
  username: string; // normalized lowercase unique handle
  displayName: string;
  avatarColor: string;
  bio: string;
  createdAt: number;
  lastSeen: number;
  isOnline: boolean;
  beatSeq?: number;
  status?: 'online' | 'offline';
}

export type RoomType = 'global' | 'group' | 'dm';

export interface ChatRoom {
  id: string;
  type: RoomType;
  name: string;
  description: string;
  avatarColor: string;
  isPrivate: boolean;
  createdBy: string;
  members: string[]; // normalized usernames
  createdAt: number;
  lastMessageAt: number;
  lastMessagePreview: string;
  lastMessageSender: string;
  isPinned?: boolean;
  isMuted?: boolean;
}

export interface ReplyRef {
  id: string;
  sender: string;
  senderName: string;
  text: string;
}

export type MessageKind = 'text' | 'image' | 'audio';

export interface ChatMessage {
  id: string;
  roomId: string;
  sender: string; // normalized username
  senderName: string;
  senderColor: string;
  text: string;
  timestamp: number;
  kind?: MessageKind;
  imageData?: string;
  audioData?: string;
  audioDuration?: number;
  replyTo?: ReplyRef;
  reactions: Record<string, string[]>; // emoji -> array of usernames
  editedAt?: number;
  deleted?: boolean;
  synced?: boolean;
  transport?: 'relay' | 'p2p' | 'webrtc' | 'local';
}

export interface AuthSession {
  token: string;
  user: PublicUser;
}

export type ConnectionMode = 'connected' | 'p2p-only' | 'connecting' | 'offline';

export interface NetworkStatus {
  mode: ConnectionMode;
  wsConnected: boolean;
  gunConnected: boolean;
  webrtcPeers: string[];
  relayUrls: string[];
  onlineCount: number;
  totalUsers: number;
}

export interface ToastNotice {
  id: string;
  roomId: string;
  roomName: string;
  senderName: string;
  senderColor: string;
  text: string;
  timestamp: number;
}

export const AVATAR_PALETTE = [
  '#0F766E', // deep teal
  '#0369A1', // ocean blue
  '#4338CA', // indigo
  '#6D28D9', // violet
  '#BE185D', // rose
  '#B45309', // amber-ochre
  '#15803D', // forest green
  '#334155', // slate
  '#0E7490', // cyan-slate
  '#9A3412', // rust-copper
];

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '🔥'];

export function getDmRoomId(userA: string, userB: string): string {
  const sorted = [userA.toLowerCase(), userB.toLowerCase()].sort();
  return `dm:${sorted[0]}::${sorted[1]}`;
}

export function normalizeUsername(input: string): string {
  return input.trim().toLowerCase().replace(/^@+/, '');
}

export function isValidUsername(input: string): { valid: boolean; reason?: string } {
  const clean = normalizeUsername(input);
  if (!clean) return { valid: false, reason: 'Enter a username' };
  if (clean.length < 3) return { valid: false, reason: 'Minimum 3 characters required' };
  if (clean.length > 24) return { valid: false, reason: 'Maximum 24 characters allowed' };
  if (!/^[a-z0-9_.-]+$/.test(clean)) {
    return { valid: false, reason: 'Use only letters, numbers, _, ., or -' };
  }
  return { valid: true };
}

export function formatLastSeen(lastSeen: number, isOnline: boolean): string {
  if (isOnline) return 'Online';
  if (!lastSeen) return 'Offline';
  const diffSec = Math.max(0, Math.floor((Date.now() - lastSeen) / 1000));
  if (diffSec < 60) return 'Last seen just now';
  if (diffSec < 3600) return `Last seen ${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `Last seen ${Math.floor(diffSec / 3600)}h ago`;
  const d = new Date(lastSeen);
  return `Last seen ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

export function formatMsgTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateDivider(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (target === today) return 'Today';
  if (target === today - 86400000) return 'Yesterday';
  return d.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
}

export function formatCompactCount(count: number): string {
  if (count >= 10_000_000) return `${(count / 10_000_000).toFixed(count % 10_000_000 === 0 ? 0 : 1)}Cr`;
  if (count >= 100_000) return `${(count / 100_000).toFixed(count % 100_000 === 0 ? 0 : 1)}L`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(count % 1_000 === 0 ? 0 : 1)}K`;
  return String(Math.max(0, count));
}
