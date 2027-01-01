import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type AuthSession,
  type ChatMessage,
  type ChatRoom,
  type NetworkStatus,
  type PublicUser,
  type ReplyRef,
  type ToastNotice,
  getDmRoomId,
} from './types';
import {
  GLOBAL_ROOM_ID,
  broadcastToGunMesh,
  initGunMesh,
  loadRelayPeers,
  p2pForceRefreshUsers,
  p2pGetLocalPublicUsers,
  p2pLoadMessagesMap,
  p2pLoadRooms,
  p2pNotifyDmInbox,
  p2pPublishGroup,
  p2pPublishHeartbeat,
  p2pPublishOffline,
  p2pSaveMessagesMap,
  p2pSaveRooms,
  p2pSubscribeDmInbox,
  p2pSubscribeGroups,
  p2pSubscribeUsers,
  p2pUpdateLocalProfile,
  saveRelayPeers,
  subscribeGunRoom,
} from './lib/p2p';
import {
  dbDequeueOutbox,
  dbEnqueueOutbox,
  dbGetAllDrafts,
  dbGetAllMessages,
  dbGetAllRooms,
  dbGetAllUsers,
  dbGetOutbox,
  dbPutMessage,
  dbPutRoom,
  dbPutUser,
  dbSaveAllRooms,
  dbSaveDraft,
} from './lib/db';
import {
  nativeInit,
  nativeRegisterBackButton,
  nativeSendNotification,
  nativeSyncStatusBar,
} from './lib/native';
import {
  playMessageChime,
  showBrowserNotification,
  updateTabTitle,
} from './lib/notifications';
import { AuthScreen } from './components/AuthScreen';
import { ChatWorkspace } from './components/ChatWorkspace';
import { CreateGroupModal } from './components/CreateGroupModal';
import { SettingsModal } from './components/SettingsModal';

const SESSION_KEY = 'pingmesh_session_v1';
const THEME_KEY = 'pingmesh_theme_v1';
const MUTE_KEY = 'pingmesh_mute_v1';

function genId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function App() {
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved) return saved === 'dark';
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    } catch {
      return false;
    }
  });

  const [muted, setMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem(MUTE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const [session, setSession] = useState<AuthSession | null>(() => {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      return raw ? (JSON.parse(raw) as AuthSession) : null;
    } catch {
      return null;
    }
  });

  const [users, setUsers] = useState<PublicUser[]>(() => p2pGetLocalPublicUsers());
  const [rooms, setRooms] = useState<ChatRoom[]>(() => p2pLoadRooms());
  const [messagesByRoom, setMessagesByRoom] = useState<Record<string, ChatMessage[]>>(() =>
    p2pLoadMessagesMap()
  );
  const [draftsByRoom, setDraftsByRoom] = useState<Record<string, string>>({});
  const [unreadByRoom, setUnreadByRoom] = useState<Record<string, number>>({});
  const [typingByRoom, setTypingByRoom] = useState<Record<string, Record<string, string>>>({});
  const [activeRoomId, setActiveRoomId] = useState<string | null>(
    typeof window !== 'undefined' && window.innerWidth >= 768 ? GLOBAL_ROOM_ID : null
  );
  const [relays, setRelays] = useState<string[]>(() => loadRelayPeers());
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  const activeRoomRef = useRef<string | null>(activeRoomId);
  const mutedRef = useRef<boolean>(muted);
  const roomsRef = useRef<ChatRoom[]>(rooms);
  const sessionRef = useRef<AuthSession | null>(session);
  const broadcastRef = useRef<BroadcastChannel | null>(null);
  const typingTimeoutsRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const showCreateGroupRef = useRef(showCreateGroup);
  const showSettingsRef = useRef(showSettings);
  const peerBeatSeqRef = useRef<Map<string, number>>(new Map());
  const peerLocalSeenAtRef = useRef<Map<string, number>>(new Map());

  activeRoomRef.current = activeRoomId;
  mutedRef.current = muted;
  roomsRef.current = rooms;
  sessionRef.current = session;
  showCreateGroupRef.current = showCreateGroup;
  showSettingsRef.current = showSettings;

  // Native Capacitor initialization (StatusBar, SplashScreen, Notifications)
  useEffect(() => {
    nativeInit(isDark);
  }, []);

  // Sync Tailwind v4 dark class + Native Android StatusBar color
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light');
    } catch {
      // ignore
    }
    nativeSyncStatusBar(isDark);
  }, [isDark]);

  // Native Android hardware back button handling
  useEffect(() => {
    return nativeRegisterBackButton(() => {
      if (showCreateGroupRef.current) {
        setShowCreateGroup(false);
        return true;
      }
      if (showSettingsRef.current) {
        setShowSettings(false);
        return true;
      }
      if (activeRoomRef.current && window.innerWidth < 768) {
        setActiveRoomId(null);
        return true;
      }
      return false;
    });
  }, []);

  // Hydrate full IndexedDB history (handles unlimited photos, voice notes, drafts, rooms)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [dbUsers, dbRooms, dbMsgs, dbDrafts] = await Promise.all([
        dbGetAllUsers(),
        dbGetAllRooms(),
        dbGetAllMessages(),
        dbGetAllDrafts(),
      ]);
      if (cancelled) return;
      if (dbUsers.length > 0) {
        setUsers((prev) => {
          const map = new Map<string, PublicUser>();
          for (const u of [...prev, ...dbUsers]) map.set(u.username, u);
          return Array.from(map.values());
        });
      }
      if (dbRooms.length > 0) {
        setRooms((prev) => {
          const map = new Map<string, ChatRoom>();
          for (const r of [...prev, ...dbRooms]) map.set(r.id, r);
          return Array.from(map.values());
        });
      }
      if (Object.keys(dbMsgs).length > 0) {
        setMessagesByRoom((prev) => {
          const next = { ...prev };
          for (const [roomId, list] of Object.entries(dbMsgs)) {
            const byId = new Map<string, ChatMessage>();
            for (const m of [...(next[roomId] || []), ...list]) byId.set(m.id, m);
            next[roomId] = Array.from(byId.values()).sort((a, b) => a.timestamp - b.timestamp);
          }
          return next;
        });
      }
      if (Object.keys(dbDrafts).length > 0) {
        setDraftsByRoom(dbDrafts);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Flush offline outbox queue automatically whenever connectivity returns
  useEffect(() => {
    const flushOutbox = async () => {
      if (!navigator.onLine) return;
      const queued = await dbGetOutbox();
      for (const msg of queued) {
        const syncedMsg = { ...msg, synced: true };
        broadcastToGunMesh(syncedMsg);
        await dbPutMessage(syncedMsg);
        await dbDequeueOutbox(msg.id);
        setMessagesByRoom((prev) => {
          const list = prev[msg.roomId];
          if (!list) return prev;
          return {
            ...prev,
            [msg.roomId]: list.map((m) => (m.id === msg.id ? syncedMsg : m)),
          };
        });
      }
    };
    flushOutbox();
    window.addEventListener('online', flushOutbox);
    return () => window.removeEventListener('online', flushOutbox);
  }, []);

  // Mirror lightweight rooms + text cache to localStorage as extra backup
  useEffect(() => {
    if (rooms.length > 0) {
      p2pSaveRooms(rooms);
      dbSaveAllRooms(rooms);
    }
  }, [rooms]);

  useEffect(() => {
    // Store only lightweight messages (no huge base64) in localStorage; full media stays in IndexedDB!
    const compact: Record<string, ChatMessage[]> = {};
    for (const [roomId, list] of Object.entries(messagesByRoom)) {
      compact[roomId] = list
        .slice(-100)
        .map((m) => ({ ...m, imageData: undefined, audioData: undefined }));
    }
    p2pSaveMessagesMap(compact);
  }, [messagesByRoom]);

  useEffect(() => {
    try {
      localStorage.setItem(MUTE_KEY, String(muted));
    } catch {
      // ignore
    }
  }, [muted]);

  useEffect(() => {
    const total = Object.values(unreadByRoom).reduce((a, b) => a + b, 0);
    updateTabTitle(total);
  }, [unreadByRoom]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((notice: ToastNotice) => {
    setToasts((prev) => [...prev.slice(-2), notice]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== notice.id));
    }, 4500);
  }, []);

  // Upsert message (supports new arrivals, edits, deletes, and reaction sync!)
  const upsertMessage = useCallback(
    (msg: ChatMessage) => {
      let wasNew = false;
      setMessagesByRoom((prev) => {
        const list = prev[msg.roomId] || [];
        const existingIdx = list.findIndex((m) => m.id === msg.id);
        if (existingIdx !== -1) {
          const existing = list[existingIdx];
          const shouldUpdate =
            Boolean(msg.deleted && !existing.deleted) ||
            (msg.editedAt || 0) > (existing.editedAt || 0) ||
            JSON.stringify(msg.reactions || {}) !== JSON.stringify(existing.reactions || {});
          if (!shouldUpdate) return prev;
          const next = [...list];
          next[existingIdx] = { ...existing, ...msg };
          return { ...prev, [msg.roomId]: next };
        }
        wasNew = true;
        return {
          ...prev,
          [msg.roomId]: [...list, msg].sort((a, b) => a.timestamp - b.timestamp),
        };
      });

      dbPutMessage(msg);

      setRooms((prev) => {
        const exists = prev.some((r) => r.id === msg.roomId);
        if (!exists && msg.roomId.startsWith('dm:')) {
          const parts = msg.roomId.slice(3).split('::');
          if (parts.length === 2) {
            const newRoom: ChatRoom = {
              id: msg.roomId,
              type: 'dm',
              name: parts.join(' & '),
              description: 'Direct private chat',
              avatarColor: msg.senderColor || '#0F766E',
              isPrivate: true,
              createdBy: msg.sender,
              members: parts,
              createdAt: msg.timestamp,
              lastMessageAt: msg.timestamp,
              lastMessagePreview: msg.deleted ? 'Message deleted' : msg.text.slice(0, 100),
              lastMessageSender: msg.senderName,
            };
            dbPutRoom(newRoom);
            return [...prev, newRoom];
          }
        }
        return prev.map((r) =>
          r.id === msg.roomId && msg.timestamp >= (r.lastMessageAt || 0)
            ? {
                ...r,
                lastMessageAt: msg.timestamp,
                lastMessagePreview: msg.deleted ? 'Message deleted' : msg.text.slice(0, 100),
                lastMessageSender: msg.senderName,
              }
            : r
        );
      });

      const me = sessionRef.current?.user;
      if (me && msg.sender !== me.username) {
        setTimeout(() => {
          if (!wasNew || msg.deleted) return;
          const isViewingThis = activeRoomRef.current === msg.roomId && !document.hidden;
          playMessageChime(mutedRef.current);

          if (!isViewingThis) {
            setUnreadByRoom((prev) => ({
              ...prev,
              [msg.roomId]: (prev[msg.roomId] || 0) + 1,
            }));
            const room = roomsRef.current.find((r) => r.id === msg.roomId);
            const roomLabel = room?.type === 'dm' ? 'Direct message' : room?.name || 'PingMesh';
            if (document.hidden) {
              nativeSendNotification(`${msg.senderName} (${roomLabel})`, msg.text).then((sent) => {
                if (!sent) {
                  showBrowserNotification(
                    `${msg.senderName} (${roomLabel})`,
                    msg.text,
                    () => setActiveRoomId(msg.roomId)
                  );
                }
              });
            } else {
              pushToast({
                id: msg.id,
                roomId: msg.roomId,
                roomName: roomLabel,
                senderName: msg.senderName,
                senderColor: msg.senderColor,
                text: msg.text,
                timestamp: msg.timestamp,
              });
            }
          }
        }, 0);
      }
    },
    [pushToast]
  );

  // Initialize Gun.js P2P mesh
  useEffect(() => {
    initGunMesh(relays);
  }, [relays]);

  // Same-device instant multi-tab sync (BroadcastChannel)
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('pingmesh-local-sync');
    broadcastRef.current = ch;
    ch.onmessage = (evt) => {
      const payload = evt.data;
      if (payload?.type === 'chat:message' && payload.message) {
        upsertMessage(payload.message as ChatMessage);
      } else if (payload?.type === 'room:updated' && payload.room) {
        const room = payload.room as ChatRoom;
        setRooms((prev) =>
          prev.some((r) => r.id === room.id)
            ? prev.map((r) => (r.id === room.id ? room : r))
            : [...prev, room]
        );
        dbPutRoom(room);
      } else if (payload?.type === 'chat:typing' && payload.roomId && payload.username) {
        const key = `${payload.roomId}:${payload.username}`;
        const existing = typingTimeoutsRef.current.get(key);
        if (existing) clearTimeout(existing);
        setTypingByRoom((prev) => {
          const roomMap = { ...(prev[payload.roomId] || {}) };
          if (payload.isTyping) roomMap[payload.username] = payload.displayName || payload.username;
          else delete roomMap[payload.username];
          return { ...prev, [payload.roomId]: roomMap };
        });
        if (payload.isTyping) {
          const t = setTimeout(() => {
            setTypingByRoom((prev) => {
              const roomMap = { ...(prev[payload.roomId] || {}) };
              delete roomMap[payload.username];
              return { ...prev, [payload.roomId]: roomMap };
            });
          }, 3000);
          typingTimeoutsRef.current.set(key, t);
        }
      } else if (payload?.type === 'user:heartbeat' && payload.user) {
        const remote = payload.user as PublicUser;
        dbPutUser(remote);
        setUsers((prev) => {
          const idx = prev.findIndex((u) => u.username === remote.username);
          if (idx === -1) return [...prev, { ...remote, isOnline: true }];
          const next = [...prev];
          next[idx] = { ...prev[idx], ...remote, isOnline: true, lastSeen: Date.now() };
          return next;
        });
      }
    };
    return () => {
      ch.close();
      broadcastRef.current = null;
    };
  }, [upsertMessage]);

  const mergeIncomingUser = useCallback((remoteUser: PublicUser) => {
    const meUsername = sessionRef.current?.user.username;
    const isMe = remoteUser.username === meUsername;
    const now = Date.now();
    const incomingSeq = remoteUser.beatSeq || remoteUser.lastSeen || 0;
    const prevSeq = peerBeatSeqRef.current.get(remoteUser.username) || 0;

    if (remoteUser.status === 'offline') {
      peerLocalSeenAtRef.current.delete(remoteUser.username);
    } else if (incomingSeq > prevSeq && remoteUser.lastSeen > 0) {
      peerBeatSeqRef.current.set(remoteUser.username, incomingSeq);
      // Mark local receipt timestamp whenever a fresh heartbeat arrives (fixes phone clock skew!)
      peerLocalSeenAtRef.current.set(remoteUser.username, now);
    } else if (!peerLocalSeenAtRef.current.has(remoteUser.username) && now - remoteUser.lastSeen < 75_000) {
      peerLocalSeenAtRef.current.set(remoteUser.username, now);
    }

    const localSeenAt = peerLocalSeenAtRef.current.get(remoteUser.username) || 0;
    const computedOnline = isMe
      ? true
      : remoteUser.status !== 'offline' &&
        (now - localSeenAt < 75_000 || now - remoteUser.lastSeen < 75_000);

    const normalizedUser: PublicUser = {
      ...remoteUser,
      lastSeen: Math.max(remoteUser.lastSeen, localSeenAt),
      isOnline: computedOnline,
    };

    dbPutUser(normalizedUser);
    setUsers((prev) => {
      const idx = prev.findIndex((u) => u.username === normalizedUser.username);
      if (idx === -1) return [...prev, normalizedUser];
      const existing = prev[idx];
      const lastSeen = Math.max(existing.lastSeen, normalizedUser.lastSeen);
      const next = [...prev];
      next[idx] = {
        ...existing,
        ...normalizedUser,
        lastSeen,
        isOnline: isMe
          ? true
          : normalizedUser.status !== 'offline' &&
            (now - (peerLocalSeenAtRef.current.get(normalizedUser.username) || 0) < 75_000 ||
              now - lastSeen < 75_000),
      };
      return next;
    });
  }, []);

  // Decentralized Gun.js presence heartbeat, user directory, DM inbox & public group sync
  useEffect(() => {
    if (!session) return;

    setUsers((prev) => {
      const local = p2pGetLocalPublicUsers();
      const map = new Map<string, PublicUser>();
      for (const u of [...local, ...prev, { ...session.user, isOnline: true }]) {
        map.set(u.username, u);
      }
      return Array.from(map.values());
    });
    dbPutUser(session.user);

    const sendHeartbeat = () => {
      if (!sessionRef.current?.user) return;
      p2pPublishHeartbeat(sessionRef.current.user);
      broadcastRef.current?.postMessage({
        type: 'user:heartbeat',
        user: { ...sessionRef.current.user, isOnline: true, status: 'online', lastSeen: Date.now() },
      });
    };

    sendHeartbeat();
    // Second burst right after Gun WebSocket relay finishes connecting
    const earlyBurst = setTimeout(sendHeartbeat, 2500);
    const heartbeat = setInterval(sendHeartbeat, 12000);

    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        sendHeartbeat();
        p2pForceRefreshUsers(mergeIncomingUser);
      }
    };
    const handleUnload = () => {
      if (sessionRef.current?.user) {
        p2pPublishOffline(sessionRef.current.user);
      }
    };
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('online', handleResume);
    window.addEventListener('pagehide', handleUnload);

    const presenceSweep = setInterval(() => {
      const now = Date.now();
      setUsers((prev) =>
        prev.map((u) => {
          const localSeenAt = peerLocalSeenAtRef.current.get(u.username) || 0;
          return {
            ...u,
            isOnline:
              u.username === sessionRef.current?.user.username
                ? true
                : u.status !== 'offline' &&
                  (now - localSeenAt < 75_000 || now - u.lastSeen < 75_000),
          };
        })
      );
    }, 10000);

    const unsubUsers = p2pSubscribeUsers(mergeIncomingUser);

    const unsubGroups = p2pSubscribeGroups((remoteRoom) => {
      if (remoteRoom.isPrivate && !remoteRoom.members.includes(session.user.username)) return;
      dbPutRoom(remoteRoom);
      setRooms((prev) => (prev.some((r) => r.id === remoteRoom.id) ? prev : [...prev, remoteRoom]));
    });

    // Live DM Inbox so direct messages from ANY online user/clone arrive immediately
    const unsubInbox = p2pSubscribeDmInbox(session.user.username, (ping) => {
      setRooms((prev) => {
        if (prev.some((r) => r.id === ping.roomId)) {
          return prev.map((r) =>
            r.id === ping.roomId && ping.timestamp >= (r.lastMessageAt || 0)
              ? {
                  ...r,
                  lastMessageAt: ping.timestamp,
                  lastMessagePreview: ping.preview || r.lastMessagePreview,
                  lastMessageSender: ping.senderName,
                }
              : r
          );
        }
        const dmRoom: ChatRoom = {
          id: ping.roomId,
          type: 'dm',
          name: `${session.user.username} & ${ping.sender}`,
          description: 'Direct private chat',
          avatarColor: ping.senderColor || '#0F766E',
          isPrivate: true,
          createdBy: ping.sender,
          members: [session.user.username, ping.sender].sort(),
          createdAt: ping.timestamp,
          lastMessageAt: ping.timestamp,
          lastMessagePreview: ping.preview,
          lastMessageSender: ping.senderName,
        };
        dbPutRoom(dmRoom);
        return [...prev, dmRoom];
      });
    });

    return () => {
      clearTimeout(earlyBurst);
      clearInterval(heartbeat);
      clearInterval(presenceSweep);
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('online', handleResume);
      window.removeEventListener('pagehide', handleUnload);
      unsubUsers();
      unsubGroups();
      unsubInbox();
    };
  }, [session?.token, mergeIncomingUser]);

  // Subscribe Gun.js P2P mesh for Global Lounge + active room + recent DM rooms
  const dmRoomIdsKey = rooms
    .filter((r) => r.type === 'dm')
    .sort((a, b) => (b.lastMessageAt || 0) - (a.lastMessageAt || 0))
    .slice(0, 20)
    .map((r) => r.id)
    .join(',');

  useEffect(() => {
    if (!session) return;
    const roomSet = new Set<string>([GLOBAL_ROOM_ID]);
    if (activeRoomId) roomSet.add(activeRoomId);
    if (dmRoomIdsKey) {
      for (const id of dmRoomIdsKey.split(',')) {
        if (id) roomSet.add(id);
      }
    }
    const unsubs: Array<() => void> = [];
    for (const id of roomSet) {
      unsubs.push(subscribeGunRoom(id, upsertMessage));
    }
    return () => {
      for (const fn of unsubs) fn();
    };
  }, [activeRoomId, dmRoomIdsKey, session?.token, upsertMessage]);

  const handleRefreshUsers = useCallback(() => {
    if (sessionRef.current?.user) {
      p2pPublishHeartbeat(sessionRef.current.user);
      broadcastRef.current?.postMessage({
        type: 'user:heartbeat',
        user: { ...sessionRef.current.user, isOnline: true, status: 'online', lastSeen: Date.now() },
      });
    }
    p2pForceRefreshUsers(mergeIncomingUser);
  }, [mergeIncomingUser]);

  const handleSelectRoom = useCallback((roomId: string | null) => {
    setActiveRoomId(roomId);
    if (roomId) {
      setUnreadByRoom((prev) => {
        if (!prev[roomId]) return prev;
        const copy = { ...prev };
        delete copy[roomId];
        return copy;
      });
    }
  }, []);

  const handleDraftChange = useCallback((roomId: string, text: string) => {
    setDraftsByRoom((prev) => {
      const next = { ...prev };
      if (text.trim()) next[roomId] = text;
      else delete next[roomId];
      return next;
    });
    dbSaveDraft(roomId, text);
  }, []);

  const handleAuthenticated = useCallback((nextSession: AuthSession) => {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
    } catch {
      // ignore
    }
    setSession(nextSession);
    dbPutUser(nextSession.user);
    setUsers((prev) => {
      if (prev.some((u) => u.username === nextSession.user.username)) return prev;
      return [...prev, { ...nextSession.user, isOnline: true }];
    });
    setRooms((prev) => (prev.length > 0 ? prev : p2pLoadRooms()));
    if (window.innerWidth >= 768) {
      setActiveRoomId(GLOBAL_ROOM_ID);
    } else {
      setActiveRoomId(null);
    }
  }, []);

  const handleLogout = useCallback(() => {
    if (sessionRef.current?.user) {
      p2pPublishOffline(sessionRef.current.user);
    }
    localStorage.removeItem(SESSION_KEY);
    setSession(null);
    setUnreadByRoom({});
    setActiveRoomId(null);
    setShowSettings(false);
  }, []);

  const handleOpenDm = useCallback(
    (targetUsername: string) => {
      if (!session) return;
      const expectedId = getDmRoomId(session.user.username, targetUsername);
      setRooms((prev) => {
        if (prev.some((r) => r.id === expectedId)) return prev;
        const now = Date.now();
        const dmRoom: ChatRoom = {
          id: expectedId,
          type: 'dm',
          name: `${session.user.username} & ${targetUsername}`,
          description: 'Direct private chat',
          avatarColor: '#0F766E',
          isPrivate: true,
          createdBy: session.user.username,
          members: [session.user.username, targetUsername].sort(),
          createdAt: now,
          lastMessageAt: now,
          lastMessagePreview: '',
          lastMessageSender: '',
        };
        dbPutRoom(dmRoom);
        return [...prev, dmRoom];
      });
      handleSelectRoom(expectedId);
    },
    [session, handleSelectRoom]
  );

  const handleSendMessage = useCallback(
    (
      roomId: string,
      payload: {
        text: string;
        kind?: 'text' | 'image' | 'audio';
        imageData?: string;
        audioData?: string;
        audioDuration?: number;
        replyTo?: ReplyRef;
      }
    ) => {
      if (!session) return;
      const id = genId();
      const onlineNow = navigator.onLine;
      const message: ChatMessage = {
        id,
        roomId,
        sender: session.user.username,
        senderName: session.user.displayName,
        senderColor: session.user.avatarColor,
        text: payload.text,
        kind: payload.kind || 'text',
        imageData: payload.imageData,
        audioData: payload.audioData,
        audioDuration: payload.audioDuration,
        timestamp: Date.now(),
        replyTo: payload.replyTo,
        reactions: {},
        synced: onlineNow,
        transport: 'p2p',
      };

      upsertMessage(message);
      broadcastRef.current?.postMessage({ type: 'chat:message', message });

      if (onlineNow) {
        broadcastToGunMesh(message);
        if (roomId.startsWith('dm:')) {
          const members = roomId.slice(3).split('::');
          const recipient = members.find((m) => m !== session.user.username);
          if (recipient) {
            p2pNotifyDmInbox(recipient, {
              roomId,
              sender: session.user.username,
              senderName: session.user.displayName,
              senderColor: session.user.avatarColor,
              preview: message.text,
              timestamp: message.timestamp,
            });
          }
        }
      } else {
        dbEnqueueOutbox(message);
      }
    },
    [session, upsertMessage]
  );

  const handleEditMessage = useCallback(
    (roomId: string, messageId: string, newText: string) => {
      setMessagesByRoom((prev) => {
        const list = prev[roomId];
        if (!list) return prev;
        const target = list.find((m) => m.id === messageId);
        if (!target) return prev;
        const updated: ChatMessage = {
          ...target,
          text: newText,
          editedAt: Date.now(),
        };
        dbPutMessage(updated);
        broadcastToGunMesh(updated);
        broadcastRef.current?.postMessage({ type: 'chat:message', message: updated });
        return {
          ...prev,
          [roomId]: list.map((m) => (m.id === messageId ? updated : m)),
        };
      });
    },
    []
  );

  const handleDeleteMessage = useCallback((roomId: string, messageId: string) => {
    setMessagesByRoom((prev) => {
      const list = prev[roomId];
      if (!list) return prev;
      const target = list.find((m) => m.id === messageId);
      if (!target) return prev;
      const updated: ChatMessage = {
        ...target,
        text: 'This message was deleted',
        imageData: undefined,
        audioData: undefined,
        deleted: true,
        editedAt: Date.now(),
      };
      dbPutMessage(updated);
      broadcastToGunMesh(updated);
      broadcastRef.current?.postMessage({ type: 'chat:message', message: updated });
      return {
        ...prev,
        [roomId]: list.map((m) => (m.id === messageId ? updated : m)),
      };
    });
  }, []);

  const handleToggleReaction = useCallback(
    (roomId: string, messageId: string, emoji: string) => {
      if (!session) return;
      setMessagesByRoom((prev) => {
        const list = prev[roomId];
        if (!list) return prev;
        const target = list.find((m) => m.id === messageId);
        if (!target) return prev;
        const reactions = { ...(target.reactions || {}) };
        const cur = reactions[emoji] || [];
        if (cur.includes(session.user.username)) {
          const next = cur.filter((u) => u !== session.user.username);
          if (next.length === 0) delete reactions[emoji];
          else reactions[emoji] = next;
        } else {
          reactions[emoji] = [...cur, session.user.username];
        }
        const updated: ChatMessage = { ...target, reactions };
        dbPutMessage(updated);
        broadcastToGunMesh(updated);
        broadcastRef.current?.postMessage({ type: 'chat:message', message: updated });
        return {
          ...prev,
          [roomId]: list.map((m) => (m.id === messageId ? updated : m)),
        };
      });
    },
    [session]
  );

  const handleTogglePinRoom = useCallback((roomId: string) => {
    setRooms((prev) =>
      prev.map((r) => {
        if (r.id !== roomId) return r;
        const updated = { ...r, isPinned: !r.isPinned };
        dbPutRoom(updated);
        return updated;
      })
    );
  }, []);

  const handleTyping = useCallback(
    (roomId: string, isTyping: boolean) => {
      if (!session) return;
      broadcastRef.current?.postMessage({
        type: 'chat:typing',
        roomId,
        username: session.user.username,
        displayName: session.user.displayName,
        isTyping,
      });
    },
    [session]
  );

  const handleCreateGroup = useCallback(
    async (payload: {
      name: string;
      description: string;
      isPrivate: boolean;
      avatarColor: string;
      members: string[];
    }) => {
      if (!session) return;
      const now = Date.now();
      const newRoom: ChatRoom = {
        id: `grp:${genId().slice(0, 12)}`,
        type: 'group',
        name: payload.name,
        description: payload.description,
        avatarColor: payload.avatarColor,
        isPrivate: payload.isPrivate,
        createdBy: session.user.username,
        members: Array.from(new Set([session.user.username, ...payload.members])),
        createdAt: now,
        lastMessageAt: now,
        lastMessagePreview: `Group created by ${session.user.displayName}`,
        lastMessageSender: session.user.username,
      };
      setRooms((prev) => [...prev, newRoom]);
      dbPutRoom(newRoom);
      p2pPublishGroup(newRoom);
      broadcastRef.current?.postMessage({ type: 'room:updated', room: newRoom });
      setActiveRoomId(newRoom.id);
    },
    [session]
  );

  const handleJoinGroup = useCallback(
    (roomId: string) => {
      if (!session) return;
      setRooms((prev) =>
        prev.map((r) => {
          if (r.id === roomId && !r.members.includes(session.user.username)) {
            const updated = { ...r, members: [...r.members, session.user.username] };
            dbPutRoom(updated);
            p2pPublishGroup(updated);
            return updated;
          }
          return r;
        })
      );
    },
    [session]
  );

  const handleAddMemberToGroup = useCallback((roomId: string, username: string) => {
    setRooms((prev) =>
      prev.map((r) => {
        if (r.id === roomId && !r.members.includes(username)) {
          const updated = { ...r, members: [...r.members, username] };
          dbPutRoom(updated);
          p2pPublishGroup(updated);
          return updated;
        }
        return r;
      })
    );
  }, []);

  const handleLeaveGroup = useCallback(
    (roomId: string) => {
      if (!session) return;
      setRooms((prev) =>
        prev
          .map((r) =>
            r.id === roomId
              ? { ...r, members: r.members.filter((m) => m !== session.user.username) }
              : r
          )
          .filter((r) => !(r.id === roomId && r.isPrivate))
      );
      if (activeRoomId === roomId) {
        setActiveRoomId(GLOBAL_ROOM_ID);
      }
    },
    [session, activeRoomId]
  );

  const handleUpdateProfile = useCallback(
    async (payload: { displayName: string; bio: string; avatarColor: string }) => {
      if (!session) return;
      const updatedUser: PublicUser = {
        ...session.user,
        displayName: payload.displayName,
        bio: payload.bio,
        avatarColor: payload.avatarColor,
      };
      const nextSession = { ...session, user: updatedUser };
      setSession(nextSession);
      localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
      dbPutUser(updatedUser);
      setUsers((prev) =>
        prev.map((u) => (u.username === updatedUser.username ? updatedUser : u))
      );
      p2pUpdateLocalProfile(updatedUser);
    },
    [session]
  );

  const handleSaveRelays = useCallback((nextRelays: string[]) => {
    setRelays(nextRelays);
    saveRelayPeers(nextRelays);
    initGunMesh(nextRelays);
  }, []);

  const networkStatus: NetworkStatus = {
    mode: navigator.onLine ? 'p2p-only' : 'offline',
    wsConnected: false,
    gunConnected: relays.length > 0 && navigator.onLine,
    webrtcPeers: [],
    relayUrls: relays,
    onlineCount: Math.max(1, users.filter((u) => u.isOnline).length),
    totalUsers: Math.max(1, users.length),
  };

  if (!session) {
    return (
      <AuthScreen
        isDark={isDark}
        onToggleTheme={() => setIsDark((v) => !v)}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  return (
    <>
      <ChatWorkspace
        me={session.user}
        users={users}
        rooms={rooms}
        messagesByRoom={messagesByRoom}
        draftsByRoom={draftsByRoom}
        unreadByRoom={unreadByRoom}
        typingByRoom={typingByRoom}
        activeRoomId={activeRoomId}
        onSelectRoom={handleSelectRoom}
        onDraftChange={handleDraftChange}
        onOpenDm={handleOpenDm}
        onSendMessage={handleSendMessage}
        onEditMessage={handleEditMessage}
        onDeleteMessage={handleDeleteMessage}
        onToggleReaction={handleToggleReaction}
        onTogglePinRoom={handleTogglePinRoom}
        onTyping={handleTyping}
        onOpenCreateGroup={() => setShowCreateGroup(true)}
        onJoinGroup={handleJoinGroup}
        onAddMemberToGroup={handleAddMemberToGroup}
        onLeaveGroup={handleLeaveGroup}
        onOpenSettings={() => setShowSettings(true)}
        onRefreshUsers={handleRefreshUsers}
        networkStatus={networkStatus}
        muted={muted}
        onToggleMute={() => setMuted((v) => !v)}
        isDark={isDark}
        onToggleTheme={() => setIsDark((v) => !v)}
        toasts={toasts}
        onDismissToast={dismissToast}
      />
      <CreateGroupModal
        open={showCreateGroup}
        onClose={() => setShowCreateGroup(false)}
        users={users}
        meUsername={session.user.username}
        onCreate={handleCreateGroup}
      />
      <SettingsModal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        me={session.user}
        muted={muted}
        onToggleMute={() => setMuted((v) => !v)}
        networkStatus={networkStatus}
        relays={relays}
        onSaveRelays={handleSaveRelays}
        onUpdateProfile={handleUpdateProfile}
        onLogout={handleLogout}
      />
    </>
  );
}
