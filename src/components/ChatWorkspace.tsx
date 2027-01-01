import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Download,
  Globe,
  Info,
  Lock,
  MessageSquare,
  Moon,
  Plus,
  Reply,
  Search,
  Send,
  Settings,
  Smile,
  Sun,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  WifiOff,
  X,
  LogOut,
  Check,
  CheckCheck,
} from 'lucide-react';
import {
  type ChatMessage,
  type ChatRoom,
  type NetworkStatus,
  type PublicUser,
  type ReplyRef,
  type ToastNotice,
  QUICK_REACTIONS,
  formatDateDivider,
  formatLastSeen,
  formatMsgTime,
} from '../types';
import { Avatar } from './Avatar';
import { useOnlineStatus, usePWAInstall } from '../lib/usePWAInstall';

type SidebarTab = 'chats' | 'people' | 'groups';

interface ChatWorkspaceProps {
  me: PublicUser;
  users: PublicUser[];
  rooms: ChatRoom[];
  messagesByRoom: Record<string, ChatMessage[]>;
  unreadByRoom: Record<string, number>;
  typingByRoom: Record<string, Record<string, string>>; // roomId -> username -> displayName
  activeRoomId: string | null;
  onSelectRoom: (roomId: string | null) => void;
  onOpenDm: (username: string) => void;
  onSendMessage: (roomId: string, text: string, replyTo?: ReplyRef) => void;
  onToggleReaction: (roomId: string, messageId: string, emoji: string) => void;
  onTyping: (roomId: string, isTyping: boolean) => void;
  onOpenCreateGroup: () => void;
  onJoinGroup: (roomId: string) => void;
  onAddMemberToGroup: (roomId: string, username: string) => void;
  onLeaveGroup: (roomId: string) => void;
  onOpenSettings: () => void;
  networkStatus: NetworkStatus;
  muted: boolean;
  onToggleMute: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  toasts: ToastNotice[];
  onDismissToast: (id: string) => void;
}

const COMPOSER_EMOJIS = ['😀', '😂', '❤️', '👍', '🙏', '🔥', '🎉', '😎', '🤝', '✨', '😮', '😢', '🙌', '💯', '🚀', '💬'];

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  me,
  users,
  rooms,
  messagesByRoom,
  unreadByRoom,
  typingByRoom,
  activeRoomId,
  onSelectRoom,
  onOpenDm,
  onSendMessage,
  onToggleReaction,
  onTyping,
  onOpenCreateGroup,
  onJoinGroup,
  onAddMemberToGroup,
  onLeaveGroup,
  onOpenSettings,
  networkStatus,
  muted,
  onToggleMute,
  isDark,
  onToggleTheme,
  toasts,
  onDismissToast,
}) => {
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('chats');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<ReplyRef | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [reactionMenuMsgId, setReactionMenuMsgId] = useState<string | null>(null);
  const [addMemberUser, setAddMemberUser] = useState('');

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const isBrowserOnline = useOnlineStatus();
  const { isInstallable, isInstalled, install } = usePWAInstall();

  const userMap = useMemo(() => {
    const map = new Map<string, PublicUser>();
    for (const u of users) map.set(u.username, u);
    return map;
  }, [users]);

  const getRoomDisplay = (room: ChatRoom) => {
    if (room.type === 'dm') {
      const otherUsername = room.members.find((m) => m !== me.username) || me.username;
      const other = userMap.get(otherUsername);
      return {
        title: other?.displayName || otherUsername,
        subtitle: formatLastSeen(other?.lastSeen || 0, Boolean(other?.isOnline)),
        color: other?.avatarColor || '#0F766E',
        isOnline: Boolean(other?.isOnline),
        otherUsername,
        otherUser: other,
      };
    }
    if (room.type === 'global') {
      return {
        title: room.name,
        subtitle: `${networkStatus.onlineCount} online · Public room`,
        color: room.avatarColor || '#0F766E',
        isOnline: true,
        otherUsername: '',
        otherUser: undefined,
      };
    }
    const onlineMembers = room.members.filter((m) => userMap.get(m)?.isOnline).length;
    return {
      title: room.name,
      subtitle: `${room.members.length} members · ${onlineMembers} online`,
      color: room.avatarColor || '#0369A1',
      isOnline: onlineMembers > 0,
      otherUsername: '',
      otherUser: undefined,
    };
  };

  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) || null,
    [rooms, activeRoomId]
  );

  const activeMessages = activeRoom ? messagesByRoom[activeRoom.id] || [] : [];

  const activeTypingNames = useMemo(() => {
    if (!activeRoom) return [];
    const map = typingByRoom[activeRoom.id] || {};
    return Object.entries(map)
      .filter(([u]) => u !== me.username)
      .map(([, name]) => name);
  }, [activeRoom, typingByRoom, me.username]);

  const sortedRooms = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...rooms]
      .filter((r) => {
        if (!q) return true;
        const info = getRoomDisplay(r);
        return (
          info.title.toLowerCase().includes(q) ||
          r.description.toLowerCase().includes(q) ||
          r.lastMessagePreview.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.type === 'global') return -1;
        if (b.type === 'global') return 1;
        return (b.lastMessageAt || 0) - (a.lastMessageAt || 0);
      });
  }, [rooms, search, userMap, networkStatus.onlineCount]);

  const groupRooms = useMemo(
    () => sortedRooms.filter((r) => r.type === 'group' || r.type === 'global'),
    [sortedRooms]
  );

  const filteredPeople = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users
      .filter((u) => u.username !== me.username)
      .filter((u) => {
        if (!q) return true;
        return (
          u.displayName.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
        return a.displayName.localeCompare(b.displayName);
      });
  }, [users, me.username, search]);

  const onlinePeople = filteredPeople.filter((u) => u.isOnline);
  const offlinePeople = filteredPeople.filter((u) => !u.isOnline);

  const totalUnread = useMemo(
    () => Object.values(unreadByRoom).reduce((sum, n) => sum + n, 0),
    [unreadByRoom]
  );

  // Scroll to bottom when active room or message count changes
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeRoomId, activeMessages.length, activeTypingNames.length]);

  // Clear reply when switching rooms
  useEffect(() => {
    setReplyTo(null);
    setReactionMenuMsgId(null);
    setShowEmojiPicker(false);
    setAddMemberUser('');
  }, [activeRoomId]);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!activeRoom) return;
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    onTyping(activeRoom.id, val.trim().length > 0);
    if (val.trim().length > 0) {
      typingTimerRef.current = setTimeout(() => {
        onTyping(activeRoom.id, false);
      }, 2200);
    }
  };

  const handleSend = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeRoom) return;
    const text = draft.trim();
    if (!text) return;
    onSendMessage(activeRoom.id, text, replyTo || undefined);
    setDraft('');
    setReplyTo(null);
    setShowEmojiPicker(false);
    onTyping(activeRoom.id, false);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const activeInfo = activeRoom ? getRoomDisplay(activeRoom) : null;
  const isMemberOfActive =
    !activeRoom ||
    activeRoom.type === 'global' ||
    activeRoom.type === 'dm' ||
    activeRoom.members.includes(me.username);
  const isDirectWebRTCOpen = Boolean(
    activeRoom?.type === 'dm' &&
      activeInfo?.otherUsername &&
      networkStatus.webrtcPeers.includes(activeInfo.otherUsername)
  );

  const nonMembersForAdd = useMemo(() => {
    if (!activeRoom || activeRoom.type !== 'group') return [];
    return users.filter((u) => !activeRoom.members.includes(u.username));
  }, [activeRoom, users]);

  return (
    <div className="h-dvh w-full flex overflow-hidden bg-slate-50 dark:bg-[#0B1117] text-slate-900 dark:text-slate-100 relative">
      {/* Offline banner */}
      {!isBrowserOnline && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-600 text-white text-xs font-medium shadow-lg">
          <WifiOff className="h-3.5 w-3.5" />
          Offline — showing cached messages
        </div>
      )}

      {/* Floating instant message toast notifications */}
      {toasts.length > 0 && (
        <div className="fixed top-4 right-4 z-50 flex flex-col gap-2 w-[300px] max-w-[calc(100vw-2rem)] pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              className="pointer-events-auto flex items-start gap-3 p-3 rounded-2xl bg-white dark:bg-[#161F2A] border border-slate-200 dark:border-slate-700 shadow-lg animate-msg-in cursor-pointer"
              onClick={() => {
                onSelectRoom(t.roomId);
                onDismissToast(t.id);
              }}
            >
              <Avatar name={t.senderName} color={t.senderColor} size="sm" />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  {t.senderName} · <span className="font-normal text-slate-500">{t.roomName}</span>
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 truncate mt-0.5">
                  {t.text}
                </p>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismissToast(t.id);
                }}
                className="text-slate-400 hover:text-slate-600 p-0.5"
                aria-label="Dismiss notification"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* LEFT SIDEBAR: Chats / People / Groups */}
      <aside
        className={`${
          activeRoomId ? 'hidden md:flex' : 'flex'
        } flex-col w-full md:w-[330px] lg:w-[360px] shrink-0 bg-white dark:bg-[#121922] border-r border-slate-200 dark:border-slate-800 h-full`}
      >
        {/* Sidebar Header */}
        <div className="pt-safe shrink-0 bg-white dark:bg-[#121922] border-b border-slate-200/80 dark:border-slate-800/80">
          <div className="flex items-center justify-between gap-2 px-4 h-14">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/icon.svg"
              alt="PingMesh"
              className="h-7 w-7 rounded-lg shrink-0"
              referrerPolicy="no-referrer"
            />
            <span className="font-display text-lg font-bold tracking-tight truncate">
              PingMesh
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {!isInstalled && isInstallable && (
              <button
                type="button"
                onClick={install}
                className="h-9 px-2.5 flex items-center gap-1 rounded-lg text-xs font-medium text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-950/50 transition-colors"
                title="Install App"
              >
                <Download className="h-4 w-4" />
                <span className="hidden lg:inline">Install</span>
              </button>
            )}
            <button
              type="button"
              onClick={onOpenCreateGroup}
              className="h-9 w-9 flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title="New Group"
              aria-label="Create new group"
            >
              <Plus className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={onToggleMute}
              className="h-9 w-9 flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title={muted ? 'Unmute alerts' : 'Mute alerts'}
              aria-label={muted ? 'Unmute notification sound' : 'Mute notification sound'}
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              className="h-9 w-9 flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title="Switch theme"
              aria-label="Toggle dark mode"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
          </div>
        </div>

        {/* Search Input */}
        <div className="px-4 pt-3 pb-2 shrink-0">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                sidebarTab === 'people'
                  ? 'Search users by name or @username...'
                  : 'Search chats or groups...'
              }
              className="w-full h-10 pl-9 pr-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-transparent focus:border-teal-600/50 focus:bg-white dark:focus:bg-slate-950 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none transition-colors"
            />
          </div>
        </div>

        {/* Desktop Segmented Navigation Tabs */}
        <div className="hidden md:block px-4 pb-2.5 shrink-0">
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl">
            {(
              [
                { id: 'chats', label: totalUnread > 0 ? `Chats (${totalUnread})` : 'Chats' },
                { id: 'people', label: `People (${onlinePeople.length})` },
                { id: 'groups', label: 'Groups' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSidebarTab(t.id)}
                className={`py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  sidebarTab === t.id
                    ? 'bg-white dark:bg-[#1C2530] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable List Content */}
        <div className="flex-1 overflow-y-auto chat-scroll pb-2">
          {sidebarTab === 'chats' && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {sortedRooms.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <MessageSquare className="h-8 w-8 mx-auto text-slate-300 dark:text-slate-600 mb-2" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    No matching chats
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Open People to message anyone or create a new group.
                  </p>
                </div>
              ) : (
                sortedRooms.map((room) => {
                  const info = getRoomDisplay(room);
                  const unread = unreadByRoom[room.id] || 0;
                  const isActive = room.id === activeRoomId;
                  return (
                    <button
                      key={room.id}
                      type="button"
                      onClick={() => onSelectRoom(room.id)}
                      className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-colors min-h-[68px] ${
                        isActive
                          ? 'bg-teal-50/90 dark:bg-teal-950/40'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <Avatar
                        name={info.title}
                        color={info.color}
                        type={room.type === 'dm' ? 'user' : room.type}
                        isOnline={info.isOnline}
                        showPresence={room.type === 'dm'}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {info.title}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                            {room.lastMessageAt ? formatMsgTime(room.lastMessageAt) : ''}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {room.lastMessageSender && room.type !== 'dm'
                              ? `${room.lastMessageSender}: ${room.lastMessagePreview}`
                              : room.lastMessagePreview || info.subtitle}
                          </p>
                          {unread > 0 && (
                            <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-teal-700 text-white text-[11px] font-mono tabular-nums font-semibold flex items-center justify-center shrink-0">
                              {unread > 99 ? '99+' : unread}
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          )}

          {sidebarTab === 'people' && (
            <div className="py-1">
              <div className="px-4 py-2 text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Online now</span>
                <span className="font-mono tabular-nums">{onlinePeople.length}</span>
              </div>
              {onlinePeople.length === 0 ? (
                <p className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                  No other users online right now. Open this link in another tab or share it with a friend to chat live.
                </p>
              ) : (
                onlinePeople.map((u) => (
                  <button
                    key={u.username}
                    type="button"
                    onClick={() => onOpenDm(u.username)}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors min-h-[60px]"
                  >
                    <Avatar
                      name={u.displayName}
                      color={u.avatarColor}
                      isOnline
                      showPresence
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {u.displayName}
                      </p>
                      <p className="text-xs text-emerald-700 dark:text-emerald-400 truncate">
                        @{u.username} · Online
                      </p>
                    </div>
                  </button>
                ))
              )}

              <div className="px-4 py-2 mt-2 border-t border-slate-100 dark:border-slate-800/70 text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Offline</span>
                <span className="font-mono tabular-nums">{offlinePeople.length}</span>
              </div>
              {offlinePeople.length === 0 ? (
                <p className="px-4 py-2 text-xs text-slate-400 dark:text-slate-500">
                  No offline users yet.
                </p>
              ) : (
                offlinePeople.map((u) => (
                  <button
                    key={u.username}
                    type="button"
                    onClick={() => onOpenDm(u.username)}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors min-h-[60px]"
                  >
                    <Avatar
                      name={u.displayName}
                      color={u.avatarColor}
                      isOnline={false}
                      showPresence
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {u.displayName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        @{u.username} · {formatLastSeen(u.lastSeen, false)}
                      </p>
                    </div>
                  </button>
                ))
              )}
            </div>
          )}

          {sidebarTab === 'groups' && (
            <div className="p-3 space-y-2">
              <button
                type="button"
                onClick={onOpenCreateGroup}
                className="w-full h-11 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors"
              >
                <Plus className="h-4 w-4" />
                Create New Group
              </button>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/60 pt-1">
                {groupRooms.map((room) => {
                  const info = getRoomDisplay(room);
                  const joined =
                    room.type === 'global' || room.members.includes(me.username);
                  return (
                    <div
                      key={room.id}
                      className="flex items-center gap-3 py-3 px-1"
                    >
                      <Avatar
                        name={room.name}
                        color={room.avatarColor}
                        type={room.type === 'global' ? 'global' : 'group'}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {room.name}
                          </p>
                          {room.isPrivate && (
                            <Lock className="h-3 w-3 text-slate-400 shrink-0" />
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {room.description || info.subtitle}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (!joined) onJoinGroup(room.id);
                          onSelectRoom(room.id);
                        }}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium shrink-0 transition-colors ${
                          joined
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                            : 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 hover:bg-teal-100'
                        }`}
                      >
                        {joined ? 'Open' : 'Join'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Desktop Current User Bar */}
        <div className="hidden md:flex items-center gap-3 px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0F151D] shrink-0">
          <Avatar name={me.displayName} color={me.avatarColor} size="sm" isOnline showPresence />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              {me.displayName}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
              @{me.username}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenSettings}
            className="h-9 w-9 flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
            title="Settings, P2P & APK"
            aria-label="Open settings"
          >
            <Settings className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Mobile Bottom Tab Bar (Thumb zone, compact <= 60px) */}
        <nav className="md:hidden grid grid-cols-4 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#121922]/95 backdrop-blur-md pb-safe shrink-0">
          <button
            type="button"
            onClick={() => setSidebarTab('chats')}
            className={`relative flex flex-col items-center justify-center h-14 text-[11px] font-medium ${
              sidebarTab === 'chats' ? 'text-teal-700 dark:text-teal-400' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <MessageSquare className="h-5 w-5" />
            <span className="mt-0.5">Chats</span>
            {totalUnread > 0 && (
              <span className="absolute top-1.5 right-[24%] min-w-[16px] h-4 px-1 rounded-full bg-teal-700 text-white text-[10px] font-mono flex items-center justify-center">
                {totalUnread}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSidebarTab('people')}
            className={`flex flex-col items-center justify-center h-14 text-[11px] font-medium ${
              sidebarTab === 'people' ? 'text-teal-700 dark:text-teal-400' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Users className="h-5 w-5" />
            <span className="mt-0.5">People</span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarTab('groups')}
            className={`flex flex-col items-center justify-center h-14 text-[11px] font-medium ${
              sidebarTab === 'groups' ? 'text-teal-700 dark:text-teal-400' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Globe className="h-5 w-5" />
            <span className="mt-0.5">Groups</span>
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex flex-col items-center justify-center h-14 text-[11px] font-medium text-slate-500 dark:text-slate-400"
          >
            <Settings className="h-5 w-5" />
            <span className="mt-0.5">Settings</span>
          </button>
        </nav>
      </aside>

      {/* CENTER CHAT CANVAS */}
      <main
        className={`${
          !activeRoomId ? 'hidden md:flex' : 'flex'
        } flex-1 flex-col min-w-0 h-full bg-slate-50 dark:bg-[#0B1117]`}
      >
        {!activeRoom || !activeInfo ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <img
              src="/icon.svg"
              alt="PingMesh"
              className="h-14 w-14 rounded-2xl mb-4 opacity-90"
              referrerPolicy="no-referrer"
            />
            <h2 className="font-display text-2xl font-semibold text-slate-900 dark:text-white">
              Select a conversation
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm mt-2 leading-relaxed">
              Join Global Lounge, message anyone directly from People, or create a new group room.
            </p>
            <div className="flex items-center gap-3 mt-6">
              <button
                type="button"
                onClick={() => onSelectRoom('global-lounge')}
                className="px-4 h-10 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium transition-colors"
              >
                Open Global Lounge
              </button>
              <button
                type="button"
                onClick={onOpenCreateGroup}
                className="px-4 h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#121922] text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                New Group
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Chat Header */}
            <header className="pt-safe border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#121922]/95 backdrop-blur-md shrink-0">
              <div className="flex items-center justify-between gap-3 px-3 sm:px-5 h-14">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => onSelectRoom(null)}
                  className="md:hidden h-10 w-10 -ml-1 flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                  aria-label="Back to chats"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <Avatar
                  name={activeInfo.title}
                  color={activeInfo.color}
                  size="sm"
                  type={activeRoom.type === 'dm' ? 'user' : activeRoom.type}
                  isOnline={activeInfo.isOnline}
                  showPresence={activeRoom.type === 'dm'}
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h2 className="font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate">
                      {activeInfo.title}
                    </h2>
                    {activeRoom.isPrivate && activeRoom.type === 'group' && (
                      <Lock className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {activeTypingNames.length > 0
                      ? `${activeTypingNames.join(', ')} typing...`
                      : `${activeInfo.subtitle}${isDirectWebRTCOpen ? ' · Direct P2P' : ''}`}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowInfo((v) => !v)}
                className={`h-10 w-10 flex items-center justify-center rounded-lg transition-colors shrink-0 ${
                  showInfo
                    ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
                aria-label="Conversation info"
              >
                <Info className="h-5 w-5" />
              </button>
              </div>
            </header>

            {/* Messages Feed */}
            <div
              className="flex-1 overflow-y-auto chat-scroll px-3 sm:px-6 py-4 space-y-1.5"
              onClick={() => {
                if (reactionMenuMsgId) setReactionMenuMsgId(null);
              }}
            >
              {activeMessages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center py-12">
                  <Avatar
                    name={activeInfo.title}
                    color={activeInfo.color}
                    size="lg"
                    type={activeRoom.type === 'dm' ? 'user' : activeRoom.type}
                  />
                  <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white mt-3">
                    {activeInfo.title}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mt-1">
                    {activeRoom.type === 'dm'
                      ? `Start a direct conversation with @${activeInfo.otherUsername}.`
                      : activeRoom.description || 'No messages yet. Say hello to get things started.'}
                  </p>
                </div>
              ) : (
                activeMessages.map((msg, idx) => {
                  const prev = activeMessages[idx - 1];
                  const showDateDivider =
                    !prev ||
                    formatDateDivider(prev.timestamp) !== formatDateDivider(msg.timestamp);
                  const isMine = msg.sender === me.username;
                  const isGroupedWithPrev =
                    !showDateDivider &&
                    prev &&
                    prev.sender === msg.sender &&
                    msg.timestamp - prev.timestamp < 5 * 60 * 1000;
                  const reactionEntries = Object.entries(msg.reactions || {}).filter(
                    ([, usersList]) => usersList.length > 0
                  );

                  return (
                    <React.Fragment key={msg.id}>
                      {showDateDivider && (
                        <div className="flex justify-center py-3">
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {formatDateDivider(msg.timestamp)}
                          </span>
                        </div>
                      )}

                      <div
                        className={`group flex gap-2.5 ${isMine ? 'justify-end' : 'justify-start'} ${
                          isGroupedWithPrev ? 'mt-0.5' : 'mt-3'
                        } animate-msg-in`}
                      >
                        {!isMine && activeRoom.type !== 'dm' && (
                          <div className="w-8 shrink-0 flex items-end">
                            {!isGroupedWithPrev && (
                              <Avatar
                                name={msg.senderName}
                                color={msg.senderColor}
                                size="xs"
                              />
                            )}
                          </div>
                        )}

                        <div
                          className={`relative max-w-[82%] sm:max-w-[68%] flex flex-col ${
                            isMine ? 'items-end' : 'items-start'
                          }`}
                        >
                          {!isMine && activeRoom.type !== 'dm' && !isGroupedWithPrev && (
                            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5 ml-1">
                              {msg.senderName}
                            </span>
                          )}

                          <div
                            className={`relative px-3.5 py-2 rounded-2xl text-[14.5px] leading-relaxed break-words whitespace-pre-wrap ${
                              isMine
                                ? 'bg-teal-700 text-white rounded-br-md'
                                : 'bg-white dark:bg-[#161F2A] text-slate-900 dark:text-slate-100 border border-slate-200/80 dark:border-slate-800 rounded-bl-md'
                            }`}
                          >
                            {msg.replyTo && (
                              <div
                                className={`mb-1.5 px-2.5 py-1.5 rounded-lg text-xs ${
                                  isMine
                                    ? 'bg-teal-800/70 text-teal-50'
                                    : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                <p className="font-semibold text-[11px]">
                                  {msg.replyTo.senderName}
                                </p>
                                <p className="truncate opacity-85">{msg.replyTo.text}</p>
                              </div>
                            )}
                            <span>{msg.text}</span>
                            <span
                              className={`inline-flex items-center gap-1 ml-2.5 align-bottom text-[10px] font-mono tabular-nums ${
                                isMine ? 'text-teal-100/85' : 'text-slate-400'
                              }`}
                            >
                              {formatMsgTime(msg.timestamp)}
                              {isMine && (
                                msg.transport === 'webrtc' || msg.transport === 'relay' ? (
                                  <CheckCheck className="h-3 w-3" />
                                ) : (
                                  <Check className="h-3 w-3" />
                                )
                              )}
                            </span>

                            {/* Hover quick actions */}
                            <div
                              className={`absolute top-1/2 -translate-y-1/2 hidden group-hover:flex items-center gap-0.5 bg-white dark:bg-[#1B2531] border border-slate-200 dark:border-slate-700 rounded-lg shadow-sm p-0.5 z-10 ${
                                isMine ? '-left-16' : '-right-16'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setReactionMenuMsgId(
                                    reactionMenuMsgId === msg.id ? null : msg.id
                                  );
                                }}
                                className="h-7 w-7 flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                                aria-label="Add reaction"
                              >
                                <Smile className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setReplyTo({
                                    id: msg.id,
                                    sender: msg.sender,
                                    senderName: msg.senderName,
                                    text: msg.text.slice(0, 120),
                                  });
                                  inputRef.current?.focus();
                                }}
                                className="h-7 w-7 flex items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                                aria-label="Reply to message"
                              >
                                <Reply className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            {reactionMenuMsgId === msg.id && (
                              <div
                                className={`absolute -top-11 z-20 flex items-center gap-1 bg-white dark:bg-[#1B2531] border border-slate-200 dark:border-slate-700 rounded-full shadow-lg px-2 py-1 ${
                                  isMine ? 'right-0' : 'left-0'
                                }`}
                                onClick={(e) => e.stopPropagation()}
                              >
                                {QUICK_REACTIONS.map((emoji) => (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={() => {
                                      onToggleReaction(activeRoom.id, msg.id, emoji);
                                      setReactionMenuMsgId(null);
                                    }}
                                    className="h-7 w-7 flex items-center justify-center rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-base transition-transform hover:scale-110"
                                  >
                                    {emoji}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          {reactionEntries.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-1 px-1">
                              {reactionEntries.map(([emoji, reactors]) => {
                                const reacted = reactors.includes(me.username);
                                return (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={() =>
                                      onToggleReaction(activeRoom.id, msg.id, emoji)
                                    }
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-xs border transition-colors ${
                                      reacted
                                        ? 'bg-teal-50 dark:bg-teal-950/60 border-teal-500/50 text-teal-800 dark:text-teal-300'
                                        : 'bg-white dark:bg-[#161F2A] border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    <span>{emoji}</span>
                                    <span className="font-mono text-[10px] tabular-nums">
                                      {reactors.length}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })
              )}

              {activeTypingNames.length > 0 && (
                <div className="flex items-center gap-2 px-2 pt-2 text-xs text-slate-500 dark:text-slate-400">
                  <span>{activeTypingNames.join(', ')} is typing...</span>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Message Composer or Join Bar */}
            {!isMemberOfActive && activeRoom.type === 'group' ? (
              <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121922] pb-safe flex items-center justify-between gap-3">
                <p className="text-sm text-slate-600 dark:text-slate-300 truncate">
                  Join <strong>{activeRoom.name}</strong> to send messages.
                </p>
                <button
                  type="button"
                  onClick={() => onJoinGroup(activeRoom.id)}
                  className="px-5 h-10 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium shrink-0"
                >
                  Join Group
                </button>
              </div>
            ) : (
              <div className="relative border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121922] px-3 sm:px-4 py-2.5 pb-safe shrink-0">
                {replyTo && (
                  <div className="flex items-center justify-between gap-2 mb-2 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-teal-700 dark:text-teal-400">
                        Replying to {replyTo.senderName}
                      </p>
                      <p className="text-slate-600 dark:text-slate-300 truncate">
                        {replyTo.text}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReplyTo(null)}
                      className="text-slate-400 hover:text-slate-600 p-1"
                      aria-label="Cancel reply"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}

                {showEmojiPicker && (
                  <div className="absolute bottom-full left-3 mb-2 p-2 rounded-2xl bg-white dark:bg-[#161F2A] border border-slate-200 dark:border-slate-700 shadow-lg grid grid-cols-8 gap-1 z-30">
                    {COMPOSER_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          setDraft((d) => d + emoji);
                          inputRef.current?.focus();
                        }}
                        className="h-9 w-9 flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-lg"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}

                <form onSubmit={handleSend} className="flex items-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowEmojiPicker((v) => !v)}
                    className="h-11 w-11 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 transition-colors"
                    aria-label="Insert emoji"
                  >
                    <Smile className="h-5 w-5" />
                  </button>
                  <textarea
                    ref={inputRef}
                    rows={1}
                    value={draft}
                    onChange={(e) => handleDraftChange(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder="Type a message..."
                    maxLength={2000}
                    className="flex-1 min-h-[44px] max-h-32 py-2.5 px-3.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-transparent focus:border-teal-600/50 focus:bg-white dark:focus:bg-slate-950 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none resize-none leading-snug"
                  />
                  <button
                    type="submit"
                    disabled={!draft.trim()}
                    className="h-11 w-11 flex items-center justify-center rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-slate-200 dark:disabled:bg-slate-800 text-white disabled:text-slate-400 shrink-0 transition-colors cursor-pointer disabled:cursor-not-allowed"
                    aria-label="Send message"
                  >
                    <Send className="h-4.5 w-4.5" />
                  </button>
                </form>
              </div>
            )}
          </>
        )}
      </main>

      {/* RIGHT INFO DRAWER */}
      {showInfo && activeRoom && activeInfo && (
        <aside className="fixed inset-y-0 right-0 z-40 lg:static w-[300px] max-w-[90vw] bg-white dark:bg-[#121922] border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-xl lg:shadow-none">
          <div className="flex items-center justify-between px-4 h-15 border-b border-slate-200 dark:border-slate-800 shrink-0">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              {activeRoom.type === 'dm' ? 'Contact Info' : 'Room Info'}
            </h3>
            <button
              type="button"
              onClick={() => setShowInfo(false)}
              className="h-9 w-9 flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Close info"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto chat-scroll p-5 space-y-5">
            <div className="flex flex-col items-center text-center">
              <Avatar
                name={activeInfo.title}
                color={activeInfo.color}
                size="lg"
                type={activeRoom.type === 'dm' ? 'user' : activeRoom.type}
                isOnline={activeInfo.isOnline}
                showPresence={activeRoom.type === 'dm'}
              />
              <h4 className="font-display text-lg font-semibold text-slate-900 dark:text-white mt-3">
                {activeInfo.title}
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {activeRoom.type === 'dm'
                  ? `@${activeInfo.otherUsername} · ${activeInfo.subtitle}`
                  : activeInfo.subtitle}
              </p>
              {activeRoom.type === 'dm' && activeInfo.otherUser?.bio && (
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-3 leading-relaxed">
                  {activeInfo.otherUser.bio}
                </p>
              )}
              {activeRoom.type !== 'dm' && activeRoom.description && (
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-3 leading-relaxed">
                  {activeRoom.description}
                </p>
              )}
            </div>

            {activeRoom.type === 'dm' && (
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 text-xs space-y-2">
                <div className="flex justify-between">
                  <span className="text-slate-500">Transport</span>
                  <span className="font-medium text-slate-900 dark:text-white">
                    {isDirectWebRTCOpen ? 'WebRTC Direct P2P' : 'Relay WebSocket + Gun.js'}
                  </span>
                </div>
              </div>
            )}

            {activeRoom.type === 'group' && (
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Members ({activeRoom.members.length})
                </p>
                <div className="space-y-1">
                  {activeRoom.members.map((username) => {
                    const u = userMap.get(username);
                    return (
                      <div
                        key={username}
                        className="flex items-center gap-2.5 py-1.5"
                      >
                        <Avatar
                          name={u?.displayName || username}
                          color={u?.avatarColor || '#0F766E'}
                          size="xs"
                          isOnline={Boolean(u?.isOnline)}
                          showPresence
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium text-slate-900 dark:text-white truncate">
                            {u?.displayName || username}
                            {username === me.username ? ' (you)' : ''}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {u?.isOnline ? 'Online' : 'Offline'}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {isMemberOfActive && nonMembersForAdd.length > 0 && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                      <UserPlus className="h-3.5 w-3.5" />
                      Add member
                    </label>
                    <div className="flex gap-1.5">
                      <select
                        value={addMemberUser}
                        onChange={(e) => setAddMemberUser(e.target.value)}
                        className="flex-1 h-9 px-2.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                      >
                        <option value="">Choose user...</option>
                        {nonMembersForAdd.map((u) => (
                          <option key={u.username} value={u.username}>
                            {u.displayName} (@{u.username})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!addMemberUser}
                        onClick={() => {
                          if (!addMemberUser) return;
                          onAddMemberToGroup(activeRoom.id, addMemberUser);
                          setAddMemberUser('');
                        }}
                        className="px-3 h-9 rounded-lg bg-teal-700 text-white text-xs font-medium disabled:opacity-40"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                )}

                {isMemberOfActive && (
                  <button
                    type="button"
                    onClick={() => {
                      onLeaveGroup(activeRoom.id);
                      setShowInfo(false);
                    }}
                    className="w-full mt-3 h-10 rounded-xl border border-rose-200 dark:border-rose-900/70 text-rose-600 dark:text-rose-400 text-xs font-medium flex items-center justify-center gap-2 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Leave Group
                  </button>
                )}
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
};
