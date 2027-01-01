import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Copy,
  Download,
  Globe,
  Image as ImageIcon,
  Info,
  Lock,
  LogOut,
  MessageSquare,
  Mic,
  Moon,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Reply,
  Search,
  Send,
  Settings,
  Share2,
  Smile,
  Sun,
  Trash2,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import {
  type ChatMessage,
  type ChatRoom,
  type NetworkStatus,
  type PublicUser,
  type ReplyRef,
  type ToastNotice,
  QUICK_REACTIONS,
  formatCompactCount,
  formatDateDivider,
  formatLastSeen,
  formatMsgTime,
  isValidUsername,
  normalizeUsername,
} from '../types';
import { Avatar } from './Avatar';
import { AudioBubble } from './AudioBubble';
import { useOnlineStatus, usePWAInstall } from '../lib/usePWAInstall';
import { VoiceRecorder, compressImageFile, formatAudioDuration } from '../lib/media';
import { nativeHaptic, nativeShareText } from '../lib/native';

type SidebarTab = 'chats' | 'online' | 'groups';

interface ChatWorkspaceProps {
  me: PublicUser;
  users: PublicUser[];
  rooms: ChatRoom[];
  messagesByRoom: Record<string, ChatMessage[]>;
  draftsByRoom: Record<string, string>;
  unreadByRoom: Record<string, number>;
  typingByRoom: Record<string, Record<string, string>>;
  activeRoomId: string | null;
  onSelectRoom: (roomId: string | null) => void;
  onDraftChange: (roomId: string, text: string) => void;
  onOpenDm: (username: string) => void;
  onSendMessage: (
    roomId: string,
    payload: {
      text: string;
      kind?: 'text' | 'image' | 'audio';
      imageData?: string;
      audioData?: string;
      audioDuration?: number;
      replyTo?: ReplyRef;
    }
  ) => void;
  onEditMessage: (roomId: string, messageId: string, newText: string) => void;
  onDeleteMessage: (roomId: string, messageId: string) => void;
  onToggleReaction: (roomId: string, messageId: string, emoji: string) => void;
  onTogglePinRoom: (roomId: string) => void;
  onTyping: (roomId: string, isTyping: boolean) => void;
  onOpenCreateGroup: () => void;
  onJoinGroup: (roomId: string) => void;
  onAddMemberToGroup: (roomId: string, username: string) => void;
  onLeaveGroup: (roomId: string) => void;
  onOpenSettings: () => void;
  onRefreshUsers: () => void;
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
  draftsByRoom,
  unreadByRoom,
  typingByRoom,
  activeRoomId,
  onSelectRoom,
  onDraftChange,
  onOpenDm,
  onSendMessage,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  onTogglePinRoom,
  onTyping,
  onOpenCreateGroup,
  onJoinGroup,
  onAddMemberToGroup,
  onLeaveGroup,
  onOpenSettings,
  onRefreshUsers,
  networkStatus,
  muted,
  onToggleMute,
  isDark,
  onToggleTheme,
  toasts,
  onDismissToast,
}) => {
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('chats');
  const [peopleFilter, setPeopleFilter] = useState<'online' | 'all'>('online');
  const [onlineLimit, setOnlineLimit] = useState(80);
  const [offlineLimit, setOfflineLimit] = useState(40);
  const [refreshingUsers, setRefreshingUsers] = useState(false);
  const [search, setSearch] = useState('');
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatQuery, setInChatQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<ReplyRef | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [selectedMsg, setSelectedMsg] = useState<ChatMessage | null>(null);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [addMemberUser, setAddMemberUser] = useState('');

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const [mediaError, setMediaError] = useState('');
  const recorderRef = useRef<VoiceRecorder | null>(null);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  const activeMessages = useMemo(() => {
    if (!activeRoom) return [];
    const list = messagesByRoom[activeRoom.id] || [];
    const q = inChatQuery.trim().toLowerCase();
    if (!inChatSearchOpen || !q) return list;
    return list.filter((m) => !m.deleted && m.text.toLowerCase().includes(q));
  }, [activeRoom, messagesByRoom, inChatSearchOpen, inChatQuery]);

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
        if (Boolean(a.isPinned) !== Boolean(b.isPinned)) return a.isPinned ? -1 : 1;
        if (a.type === 'global' && !b.isPinned) return -1;
        if (b.type === 'global' && !a.isPinned) return 1;
        return (b.lastMessageAt || 0) - (a.lastMessageAt || 0);
      });
  }, [rooms, search, userMap, networkStatus.onlineCount]);

  const groupRooms = useMemo(
    () => sortedRooms.filter((r) => r.type === 'group' || r.type === 'global'),
    [sortedRooms]
  );

  const allOtherOnlineCount = useMemo(
    () => users.filter((u) => u.username !== me.username && u.isOnline).length,
    [users, me.username]
  );

  const filteredPeople = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^@+/, '');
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
        return (b.lastSeen || 0) - (a.lastSeen || 0);
      });
  }, [users, me.username, search]);

  const onlinePeople = useMemo(
    () => filteredPeople.filter((u) => u.isOnline),
    [filteredPeople]
  );
  const offlinePeople = useMemo(
    () => filteredPeople.filter((u) => !u.isOnline),
    [filteredPeople]
  );

  const quickHandle = useMemo(() => {
    const clean = normalizeUsername(search);
    if (!clean || clean === me.username) return null;
    if (!isValidUsername(clean).valid) return null;
    if (users.some((u) => u.username === clean)) return null;
    return clean;
  }, [search, me.username, users]);

  const handleOpenOnlineTab = () => {
    nativeHaptic('light');
    setSidebarTab('online');
    onRefreshUsers();
  };

  const handleManualRefreshUsers = () => {
    nativeHaptic('light');
    setRefreshingUsers(true);
    onRefreshUsers();
    setTimeout(() => setRefreshingUsers(false), 700);
  };

  const totalUnread = useMemo(
    () => Object.values(unreadByRoom).reduce((sum, n) => sum + n, 0),
    [unreadByRoom]
  );

  // Sync draft when switching active room
  useEffect(() => {
    if (activeRoomId) {
      setDraft(draftsByRoom[activeRoomId] || '');
    } else {
      setDraft('');
    }
    setReplyTo(null);
    setEditingMsg(null);
    setSelectedMsg(null);
    setShowEmojiPicker(false);
    setInChatSearchOpen(false);
    setInChatQuery('');
    setAddMemberUser('');
    setMediaError('');
  }, [activeRoomId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeRoomId, activeMessages.length, activeTypingNames.length]);

  useEffect(() => {
    return () => {
      if (recTimerRef.current) clearInterval(recTimerRef.current);
      recorderRef.current?.cancel();
    };
  }, []);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!activeRoom) return;
    if (!editingMsg) onDraftChange(activeRoom.id, val);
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

    nativeHaptic('light');

    if (editingMsg) {
      onEditMessage(activeRoom.id, editingMsg.id, text);
      setEditingMsg(null);
      setDraft('');
      return;
    }

    onSendMessage(activeRoom.id, {
      text,
      kind: 'text',
      replyTo: replyTo || undefined,
    });
    setDraft('');
    onDraftChange(activeRoom.id, '');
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

  const handlePickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeRoom) return;
    setMediaError('');
    try {
      const compressed = await compressImageFile(file, 960, 0.72);
      nativeHaptic('light');
      onSendMessage(activeRoom.id, {
        text: 'Photo',
        kind: 'image',
        imageData: compressed,
        replyTo: replyTo || undefined,
      });
      setReplyTo(null);
    } catch {
      setMediaError('Could not process that image. Try another photo.');
    }
  };

  const handleStartRecording = async () => {
    if (!activeRoom) return;
    setMediaError('');
    try {
      const rec = new VoiceRecorder();
      await rec.start();
      recorderRef.current = rec;
      setRecording(true);
      setRecSec(0);
      nativeHaptic('medium');
      recTimerRef.current = setInterval(() => {
        setRecSec((s) => s + 1);
      }, 1000);
    } catch {
      setMediaError('Microphone access denied. Enable mic permission to send voice notes.');
    }
  };

  const handleCancelRecording = () => {
    if (recTimerRef.current) clearInterval(recTimerRef.current);
    recorderRef.current?.cancel();
    recorderRef.current = null;
    setRecording(false);
    setRecSec(0);
  };

  const handleSendRecording = async () => {
    if (!activeRoom || !recorderRef.current) return;
    if (recTimerRef.current) clearInterval(recTimerRef.current);
    try {
      const audio = await recorderRef.current.stop();
      nativeHaptic('success');
      onSendMessage(activeRoom.id, {
        text: `Voice note (${formatAudioDuration(audio.durationSec)})`,
        kind: 'audio',
        audioData: audio.dataUrl,
        audioDuration: audio.durationSec,
        replyTo: replyTo || undefined,
      });
      setReplyTo(null);
    } catch {
      setMediaError('Could not save recording. Please try again.');
    } finally {
      recorderRef.current = null;
      setRecording(false);
      setRecSec(0);
    }
  };

  const handleCopyMessage = (msg: ChatMessage) => {
    navigator.clipboard?.writeText(msg.text).catch(() => undefined);
    nativeHaptic('light');
    setSelectedMsg(null);
  };

  const handleShareInvite = async () => {
    if (!activeRoom || !activeInfo) return;
    const text =
      activeRoom.type === 'dm'
        ? `Chat with @${me.username} on PingMesh!`
        : `Join "${activeRoom.name}" on PingMesh!`;
    await nativeShareText('PingMesh Invite', text);
    nativeHaptic('light');
  };

  const activeInfo = activeRoom ? getRoomDisplay(activeRoom) : null;
  const isMemberOfActive =
    !activeRoom ||
    activeRoom.type === 'global' ||
    activeRoom.type === 'dm' ||
    activeRoom.members.includes(me.username);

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
          Offline — messages queued for sync
        </div>
      )}

      {/* Fullscreen Photo Lightbox */}
      {lightboxSrc && (
        <div
          className="fixed inset-0 z-[70] bg-black/95 flex items-center justify-center p-4"
          onClick={() => setLightboxSrc(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxSrc(null)}
            className="absolute top-4 right-4 h-11 w-11 rounded-full bg-white/15 text-white flex items-center justify-center"
            aria-label="Close photo"
          >
            <X className="h-6 w-6" />
          </button>
          <img
            src={lightboxSrc}
            alt="Shared photo"
            className="max-h-[90dvh] max-w-[95vw] object-contain rounded-xl"
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
          />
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

      {/* Mobile Touch Message Action Sheet */}
      {selectedMsg && activeRoom && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setSelectedMsg(null)}
        >
          <div
            className="w-full sm:max-w-xs bg-white dark:bg-[#161F2A] rounded-t-3xl sm:rounded-2xl border border-slate-200 dark:border-slate-700 p-4 pb-safe shadow-2xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 bg-slate-300 dark:bg-slate-600 rounded-full mx-auto sm:hidden" />
            <div className="flex items-center justify-around py-1 border-b border-slate-100 dark:border-slate-800">
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    onToggleReaction(activeRoom.id, selectedMsg.id, emoji);
                    nativeHaptic('light');
                    setSelectedMsg(null);
                  }}
                  className="h-11 w-11 rounded-full flex items-center justify-center text-2xl hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-90 transition-transform"
                >
                  {emoji}
                </button>
              ))}
            </div>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  setReplyTo({
                    id: selectedMsg.id,
                    sender: selectedMsg.sender,
                    senderName: selectedMsg.senderName,
                    text: selectedMsg.text.slice(0, 120),
                  });
                  setEditingMsg(null);
                  setSelectedMsg(null);
                  inputRef.current?.focus();
                }}
                className="w-full flex items-center gap-3 px-3 h-11 rounded-xl text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Reply className="h-4.5 w-4.5 text-slate-500" />
                Reply
              </button>
              {!selectedMsg.deleted && selectedMsg.kind !== 'image' && selectedMsg.kind !== 'audio' && (
                <button
                  type="button"
                  onClick={() => handleCopyMessage(selectedMsg)}
                  className="w-full flex items-center gap-3 px-3 h-11 rounded-xl text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Copy className="h-4.5 w-4.5 text-slate-500" />
                  Copy text
                </button>
              )}
              {selectedMsg.sender === me.username && !selectedMsg.deleted && (selectedMsg.kind || 'text') === 'text' && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingMsg(selectedMsg);
                    setReplyTo(null);
                    setDraft(selectedMsg.text);
                    setSelectedMsg(null);
                    inputRef.current?.focus();
                  }}
                  className="w-full flex items-center gap-3 px-3 h-11 rounded-xl text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Pencil className="h-4.5 w-4.5 text-slate-500" />
                  Edit message
                </button>
              )}
              {selectedMsg.sender === me.username && !selectedMsg.deleted && (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteMessage(activeRoom.id, selectedMsg.id);
                    nativeHaptic('medium');
                    setSelectedMsg(null);
                  }}
                  className="w-full flex items-center gap-3 px-3 h-11 rounded-xl text-sm font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="h-4.5 w-4.5" />
                  Delete message
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* LEFT SIDEBAR: Chats / People / Groups */}
      <aside
        className={`${
          activeRoomId ? 'hidden md:flex' : 'flex'
        } relative flex-col w-full md:w-[330px] lg:w-[360px] shrink-0 bg-white dark:bg-[#121922] border-r border-slate-200 dark:border-slate-800 h-full`}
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
                className="hidden md:flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                title="New Group"
                aria-label="Create new group"
              >
                <Plus className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  nativeHaptic('light');
                  onToggleMute();
                }}
                className="h-9 w-9 flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                title={muted ? 'Unmute alerts' : 'Mute alerts'}
                aria-label={muted ? 'Unmute notification sound' : 'Mute notification sound'}
              >
                {muted ? <VolumeX className="h-4.5 w-4.5" /> : <Volume2 className="h-4.5 w-4.5" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  nativeHaptic('light');
                  onToggleTheme();
                }}
                className="h-9 w-9 flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                title="Switch theme"
                aria-label="Toggle dark mode"
              >
                {isDark ? <Sun className="h-4.5 w-4.5" /> : <Moon className="h-4.5 w-4.5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Search Input */}
        <div className="px-4 pt-3 pb-2 shrink-0">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                sidebarTab === 'online'
                  ? 'Search online users or type @username...'
                  : 'Search chats or groups...'
              }
              className="w-full h-10 pl-9.5 pr-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-transparent focus:border-teal-600/50 focus:bg-white dark:focus:bg-slate-950 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none transition-colors"
            />
          </div>
        </div>

        {/* Desktop Segmented Navigation Tabs */}
        <div className="hidden md:block px-4 pb-2.5 shrink-0">
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl">
            {(
              [
                { id: 'chats', label: totalUnread > 0 ? `Chats (${totalUnread})` : 'Chats' },
                { id: 'online', label: `Online (${formatCompactCount(allOtherOnlineCount)})` },
                { id: 'groups', label: 'Groups' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => (t.id === 'online' ? handleOpenOnlineTab() : setSidebarTab(t.id))}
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
        <div className="flex-1 overflow-y-auto chat-scroll pb-20 md:pb-2">
          {sidebarTab === 'chats' && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {sortedRooms.length === 0 ? (
                <div className="px-6 py-12 text-center">
                  <MessageSquare className="h-8 w-8 mx-auto text-slate-300 dark:text-slate-600 mb-2" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    No matching chats
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Open Online to message live users or create a new group.
                  </p>
                </div>
              ) : (
                sortedRooms.map((room) => {
                  const info = getRoomDisplay(room);
                  const unread = unreadByRoom[room.id] || 0;
                  const roomDraft = draftsByRoom[room.id];
                  const isActive = room.id === activeRoomId;
                  return (
                    <button
                      key={room.id}
                      type="button"
                      onClick={() => {
                        nativeHaptic('light');
                        onSelectRoom(room.id);
                      }}
                      className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-colors min-h-[70px] active:bg-slate-100 dark:active:bg-slate-800/70 ${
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
                          <span className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[15px] md:text-sm font-semibold text-slate-900 dark:text-white truncate">
                              {info.title}
                            </span>
                            {room.isPinned && (
                              <Pin className="h-3 w-3 text-teal-600 dark:text-teal-400 shrink-0" />
                            )}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                            {room.lastMessageAt ? formatMsgTime(room.lastMessageAt) : ''}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {roomDraft && !isActive ? (
                              <span className="text-teal-700 dark:text-teal-400 font-medium">
                                Draft: {roomDraft}
                              </span>
                            ) : room.lastMessageSender && room.type !== 'dm' ? (
                              `${room.lastMessageSender}: ${room.lastMessagePreview}`
                            ) : (
                              room.lastMessagePreview || info.subtitle
                            )}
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

          {sidebarTab === 'online' && (
            <div className="py-1">
              {/* Scalable Online Header + Filter + Live Refresh */}
              <div className="px-4 py-2 border-b border-slate-100 dark:border-slate-800/70 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
                      {formatCompactCount(allOtherOnlineCount)} online now
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {formatCompactCount(Math.max(0, users.length - 1))} discovered · Tap anyone to chat live
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleManualRefreshUsers}
                    className="h-9 px-3 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 shrink-0"
                    aria-label="Refresh online users"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${refreshingUsers ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setPeopleFilter('online')}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                      peopleFilter === 'online'
                        ? 'bg-white dark:bg-[#1C2530] text-emerald-700 dark:text-emerald-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Online ({formatCompactCount(onlinePeople.length)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setPeopleFilter('all')}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                      peopleFilter === 'all'
                        ? 'bg-white dark:bg-[#1C2530] text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    All ({formatCompactCount(filteredPeople.length)})
                  </button>
                </div>
              </div>

              {/* Instant Direct Chat by typed @username */}
              {quickHandle && (
                <button
                  type="button"
                  onClick={() => {
                    nativeHaptic('light');
                    onOpenDm(quickHandle);
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 text-left bg-teal-50/70 dark:bg-teal-950/30 border-b border-teal-100 dark:border-teal-900/50 min-h-[60px]"
                >
                  <Avatar name={quickHandle} color="#0F766E" size="sm" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-teal-800 dark:text-teal-300 truncate">
                      Chat with @{quickHandle}
                    </p>
                    <p className="text-xs text-teal-700/80 dark:text-teal-400/80 truncate">
                      Start direct live chat immediately
                    </p>
                  </div>
                  <span className="px-3 h-8 rounded-lg bg-teal-700 text-white text-xs font-medium flex items-center shrink-0">
                    Chat
                  </span>
                </button>
              )}

              {/* Online Now list (windowed for lakhs of users) */}
              {onlinePeople.length === 0 ? (
                <div className="px-4 py-6 text-center space-y-2">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {search.trim()
                      ? 'No matching online user found.'
                      : 'Waiting for other live users to appear...'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed max-w-[260px] mx-auto">
                    Keep both accounts open with internet on, then tap Refresh — or type their @username above to start chatting immediately.
                  </p>
                </div>
              ) : (
                <>
                  {onlinePeople.slice(0, onlineLimit).map((u) => (
                    <button
                      key={u.username}
                      type="button"
                      onClick={() => {
                        nativeHaptic('light');
                        onOpenDm(u.username);
                      }}
                      className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 active:bg-slate-100 dark:active:bg-slate-800/70 transition-colors min-h-[64px]"
                    >
                      <Avatar name={u.displayName} color={u.avatarColor} isOnline showPresence />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {u.displayName}
                        </p>
                        <p className="text-xs text-emerald-700 dark:text-emerald-400 truncate">
                          @{u.username} · Online
                        </p>
                      </div>
                      <span className="px-3 h-8 rounded-lg bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 text-xs font-medium flex items-center shrink-0">
                        Chat
                      </span>
                    </button>
                  ))}
                  {onlinePeople.length > onlineLimit && (
                    <div className="px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => setOnlineLimit((n) => n + 100)}
                        className="w-full h-10 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                      >
                        Load more online ({formatCompactCount(onlinePeople.length - onlineLimit)} remaining)
                      </button>
                    </div>
                  )}
                </>
              )}

              {/* Offline list shown in "All" filter */}
              {peopleFilter === 'all' && (
                <>
                  <div className="px-4 py-2 mt-2 border-t border-slate-100 dark:border-slate-800/70 text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center justify-between">
                    <span>Recently active / Offline</span>
                    <span className="font-mono tabular-nums">{formatCompactCount(offlinePeople.length)}</span>
                  </div>
                  {offlinePeople.length === 0 ? (
                    <p className="px-4 py-3 text-xs text-slate-400 dark:text-slate-500">
                      No offline users yet.
                    </p>
                  ) : (
                    <>
                      {offlinePeople.slice(0, offlineLimit).map((u) => (
                        <button
                          key={u.username}
                          type="button"
                          onClick={() => {
                            nativeHaptic('light');
                            onOpenDm(u.username);
                          }}
                          className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 active:bg-slate-100 dark:active:bg-slate-800/70 transition-colors min-h-[64px]"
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
                          <span className="px-3 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-medium flex items-center shrink-0">
                            Chat
                          </span>
                        </button>
                      ))}
                      {offlinePeople.length > offlineLimit && (
                        <div className="px-4 py-2.5">
                          <button
                            type="button"
                            onClick={() => setOfflineLimit((n) => n + 100)}
                            className="w-full h-10 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                          >
                            Load more users ({formatCompactCount(offlinePeople.length - offlineLimit)} remaining)
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          )}

          {sidebarTab === 'groups' && (
            <div className="p-3 space-y-2">
              <button
                type="button"
                onClick={onOpenCreateGroup}
                className="w-full h-11 rounded-xl bg-teal-700 hover:bg-teal-800 active:scale-[0.98] text-white text-sm font-medium flex items-center justify-center gap-2 transition-all"
              >
                <Plus className="h-4 w-4" />
                Create New Group
              </button>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/60 pt-1">
                {groupRooms.map((room) => {
                  const info = getRoomDisplay(room);
                  const joined = room.type === 'global' || room.members.includes(me.username);
                  return (
                    <div key={room.id} className="flex items-center gap-3 py-3 px-1">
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
                          {room.isPrivate && <Lock className="h-3 w-3 text-slate-400 shrink-0" />}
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
                        className={`px-3.5 py-2 rounded-lg text-xs font-medium shrink-0 transition-colors ${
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

        {/* Mobile Floating Action Button (FAB) */}
        <button
          type="button"
          onClick={() => {
            nativeHaptic('medium');
            onOpenCreateGroup();
          }}
          className="md:hidden absolute right-4 bottom-20 z-20 h-14 w-14 rounded-2xl bg-teal-700 hover:bg-teal-800 active:scale-95 text-white shadow-lg shadow-teal-900/25 flex items-center justify-center transition-transform"
          aria-label="Create new group"
        >
          <Plus className="h-6 w-6" />
        </button>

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

        {/* Mobile Bottom Tab Bar */}
        <nav className="md:hidden grid grid-cols-4 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#121922]/95 backdrop-blur-md pb-safe shrink-0">
          <button
            type="button"
            onClick={() => {
              nativeHaptic('light');
              setSidebarTab('chats');
            }}
            className={`relative flex flex-col items-center justify-center h-14 text-[11px] font-medium ${
              sidebarTab === 'chats'
                ? 'text-teal-700 dark:text-teal-400'
                : 'text-slate-500 dark:text-slate-400'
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
            onClick={handleOpenOnlineTab}
            className={`relative flex flex-col items-center justify-center h-14 text-[11px] font-medium ${
              sidebarTab === 'online'
                ? 'text-teal-700 dark:text-teal-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Users className="h-5 w-5" />
            <span className="mt-0.5">Online</span>
            {allOtherOnlineCount > 0 && (
              <span className="absolute top-1.5 right-[18%] min-w-[16px] h-4 px-1 rounded-full bg-emerald-600 text-white text-[10px] font-mono flex items-center justify-center">
                {formatCompactCount(allOtherOnlineCount)}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              nativeHaptic('light');
              setSidebarTab('groups');
            }}
            className={`flex flex-col items-center justify-center h-14 text-[11px] font-medium ${
              sidebarTab === 'groups'
                ? 'text-teal-700 dark:text-teal-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Globe className="h-5 w-5" />
            <span className="mt-0.5">Groups</span>
          </button>
          <button
            type="button"
            onClick={() => {
              nativeHaptic('light');
              onOpenSettings();
            }}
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
              Join Global Lounge, message anyone directly from Online, or create a new group room.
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
              <div className="flex items-center justify-between gap-2 px-3 sm:px-5 h-14">
                <div className="flex items-center gap-2 min-w-0">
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
                        : activeInfo.subtitle}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setInChatSearchOpen((v) => !v);
                      setInChatQuery('');
                    }}
                    className={`h-10 w-10 flex items-center justify-center rounded-lg transition-colors ${
                      inChatSearchOpen
                        ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    aria-label="Search messages"
                  >
                    <Search className="h-4.5 w-4.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      nativeHaptic('light');
                      onTogglePinRoom(activeRoom.id);
                    }}
                    className={`h-10 w-10 flex items-center justify-center rounded-lg transition-colors ${
                      activeRoom.isPinned
                        ? 'text-teal-700 dark:text-teal-400 bg-teal-50 dark:bg-teal-950/60'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    aria-label={activeRoom.isPinned ? 'Unpin chat' : 'Pin chat'}
                  >
                    <Pin className="h-4.5 w-4.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowInfo((v) => !v)}
                    className={`h-10 w-10 flex items-center justify-center rounded-lg transition-colors ${
                      showInfo
                        ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-400'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                    aria-label="Conversation info"
                  >
                    <Info className="h-5 w-5" />
                  </button>
                </div>
              </div>

              {/* Slide-down in-chat message search bar */}
              {inChatSearchOpen && (
                <div className="px-3 sm:px-5 pb-2.5 flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      autoFocus
                      value={inChatQuery}
                      onChange={(e) => setInChatQuery(e.target.value)}
                      placeholder="Search in this conversation..."
                      className="w-full h-9 pl-8.5 pr-3 rounded-lg bg-slate-100 dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-600/35"
                    />
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                    {activeMessages.length} found
                  </span>
                </div>
              )}
            </header>

            {/* Messages Feed */}
            <div className="flex-1 overflow-y-auto chat-scroll px-3 sm:px-6 py-4 space-y-1">
              {activeMessages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center py-12">
                  <Avatar
                    name={activeInfo.title}
                    color={activeInfo.color}
                    size="lg"
                    type={activeRoom.type === 'dm' ? 'user' : activeRoom.type}
                  />
                  <h3 className="font-display text-lg font-semibold text-slate-900 dark:text-white mt-3">
                    {inChatQuery ? 'No matching messages' : activeInfo.title}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mt-1">
                    {inChatQuery
                      ? 'Try another search keyword.'
                      : activeRoom.type === 'dm'
                      ? `Start a direct chat with @${activeInfo.otherUsername}.`
                      : activeRoom.description || 'Send a text, photo, or voice note to start.'}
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
                        className={`flex gap-2 ${isMine ? 'justify-end' : 'justify-start'} ${
                          isGroupedWithPrev ? 'mt-0.5' : 'mt-2.5'
                        } animate-msg-in`}
                      >
                        {!isMine && activeRoom.type !== 'dm' && (
                          <div className="w-7 shrink-0 flex items-end">
                            {!isGroupedWithPrev && (
                              <Avatar name={msg.senderName} color={msg.senderColor} size="xs" />
                            )}
                          </div>
                        )}

                        <div
                          className={`relative max-w-[84%] sm:max-w-[68%] flex flex-col ${
                            isMine ? 'items-end' : 'items-start'
                          }`}
                        >
                          {!isMine && activeRoom.type !== 'dm' && !isGroupedWithPrev && (
                            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5 ml-1">
                              {msg.senderName}
                            </span>
                          )}

                          <div
                            onClick={() => {
                              nativeHaptic('light');
                              setSelectedMsg(msg);
                            }}
                            className={`relative cursor-pointer rounded-2xl text-[14.5px] leading-relaxed break-words whitespace-pre-wrap select-text transition-opacity active:opacity-90 ${
                              msg.deleted
                                ? 'px-3.5 py-2 italic text-slate-400 bg-slate-100 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700'
                                : isMine
                                ? `${msg.kind === 'image' ? 'p-1.5' : 'px-3.5 py-2'} bg-teal-700 text-white rounded-br-md`
                                : `${msg.kind === 'image' ? 'p-1.5' : 'px-3.5 py-2'} bg-white dark:bg-[#161F2A] text-slate-900 dark:text-slate-100 border border-slate-200/80 dark:border-slate-800 rounded-bl-md`
                            }`}
                          >
                            {msg.deleted ? (
                              <span className="text-xs">This message was deleted</span>
                            ) : (
                              <>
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

                                {msg.kind === 'image' && msg.imageData ? (
                                  <img
                                    src={msg.imageData}
                                    alt="Shared photo"
                                    className="max-h-72 max-w-[260px] sm:max-w-[320px] rounded-xl object-cover cursor-zoom-in"
                                    referrerPolicy="no-referrer"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setLightboxSrc(msg.imageData || null);
                                    }}
                                  />
                                ) : msg.kind === 'audio' && msg.audioData ? (
                                  <AudioBubble
                                    src={msg.audioData}
                                    durationSec={msg.audioDuration}
                                    isMine={isMine}
                                  />
                                ) : (
                                  <span>{msg.text}</span>
                                )}

                                <span
                                  className={`inline-flex items-center gap-1 ${
                                    msg.kind === 'image' ? 'block text-right px-1.5 pt-1' : 'ml-2.5 align-bottom'
                                  } text-[10px] font-mono tabular-nums ${
                                    isMine ? 'text-teal-100/85' : 'text-slate-400'
                                  }`}
                                >
                                  {msg.editedAt ? 'edited · ' : ''}
                                  {formatMsgTime(msg.timestamp)}
                                  {isMine &&
                                    (msg.synced ? (
                                      <CheckCheck className="h-3 w-3 inline" />
                                    ) : (
                                      <Check className="h-3 w-3 inline" />
                                    ))}
                                </span>
                              </>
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
                                    onClick={() => {
                                      nativeHaptic('light');
                                      onToggleReaction(activeRoom.id, msg.id, emoji);
                                    }}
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

            {/* Composer or Join Bar */}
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
              <div className="relative border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121922] px-2.5 sm:px-4 py-2 pb-safe shrink-0">
                {mediaError && (
                  <div className="mb-2 px-3 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between">
                    <span>{mediaError}</span>
                    <button type="button" onClick={() => setMediaError('')}>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {(replyTo || editingMsg) && (
                  <div className="flex items-center justify-between gap-2 mb-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-teal-700 dark:text-teal-400">
                        {editingMsg ? 'Editing message' : `Replying to ${replyTo?.senderName}`}
                      </p>
                      <p className="text-slate-600 dark:text-slate-300 truncate">
                        {editingMsg ? editingMsg.text : replyTo?.text}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setReplyTo(null);
                        setEditingMsg(null);
                        setDraft(draftsByRoom[activeRoom.id] || '');
                      }}
                      className="text-slate-400 hover:text-slate-600 p-1"
                      aria-label="Cancel"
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
                          handleDraftChange(draft + emoji);
                          inputRef.current?.focus();
                        }}
                        className="h-9 w-9 flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-lg"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}

                {/* Hidden photo input */}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handlePickPhoto}
                  className="hidden"
                />

                {recording ? (
                  <div className="flex items-center gap-3 h-11 px-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900">
                    <span className="h-2.5 w-2.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                    <span className="font-mono text-sm tabular-nums font-semibold text-rose-700 dark:text-rose-300 flex-1">
                      Recording {formatAudioDuration(recSec)}
                    </span>
                    <button
                      type="button"
                      onClick={handleCancelRecording}
                      className="h-9 w-9 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-rose-100 dark:hover:bg-rose-900/50"
                      aria-label="Discard recording"
                    >
                      <Trash2 className="h-4.5 w-4.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleSendRecording}
                      className="h-9 px-3.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Send
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleSend} className="flex items-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowEmojiPicker((v) => !v)}
                      className="h-11 w-10 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 transition-colors"
                      aria-label="Insert emoji"
                    >
                      <Smile className="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="h-11 w-10 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 transition-colors"
                      aria-label="Send photo"
                    >
                      <ImageIcon className="h-5 w-5" />
                    </button>
                    <textarea
                      ref={inputRef}
                      rows={1}
                      value={draft}
                      onChange={(e) => handleDraftChange(e.target.value)}
                      onKeyDown={handleKeyDown}
                      placeholder={editingMsg ? 'Update message...' : 'Message...'}
                      maxLength={2000}
                      className="flex-1 min-h-[44px] max-h-32 py-2.5 px-3.5 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-transparent focus:border-teal-600/50 focus:bg-white dark:focus:bg-slate-950 text-[15px] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none resize-none leading-snug"
                    />
                    {draft.trim() || editingMsg ? (
                      <button
                        type="submit"
                        disabled={!draft.trim()}
                        className="h-11 w-11 flex items-center justify-center rounded-2xl bg-teal-700 hover:bg-teal-800 active:scale-95 disabled:bg-slate-200 dark:disabled:bg-slate-800 text-white shrink-0 transition-all cursor-pointer"
                        aria-label={editingMsg ? 'Save edit' : 'Send message'}
                      >
                        {editingMsg ? <Check className="h-5 w-5" /> : <Send className="h-4.5 w-4.5" />}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleStartRecording}
                        className="h-11 w-11 flex items-center justify-center rounded-2xl bg-teal-700 hover:bg-teal-800 active:scale-95 text-white shrink-0 transition-all"
                        aria-label="Record voice note"
                      >
                        <Mic className="h-5 w-5" />
                      </button>
                    )}
                  </form>
                )}
              </div>
            )}
          </>
        )}
      </main>

      {/* RIGHT INFO DRAWER */}
      {showInfo && activeRoom && activeInfo && (
        <aside className="fixed inset-y-0 right-0 z-40 lg:static w-[300px] max-w-[90vw] bg-white dark:bg-[#121922] border-l border-slate-200 dark:border-slate-800 flex flex-col shadow-xl lg:shadow-none pt-safe pb-safe">
          <div className="flex items-center justify-between px-4 h-14 border-b border-slate-200 dark:border-slate-800 shrink-0">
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
              <button
                type="button"
                onClick={handleShareInvite}
                className="mt-4 inline-flex items-center gap-2 px-4 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors"
              >
                <Share2 className="h-3.5 w-3.5" />
                Share Invite
              </button>
            </div>

            {activeRoom.type === 'group' && (
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Members ({activeRoom.members.length})
                </p>
                <div className="space-y-1">
                  {activeRoom.members.map((username) => {
                    const u = userMap.get(username);
                    return (
                      <div key={username} className="flex items-center gap-2.5 py-1.5">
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
