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
  p2pGetLocalPublicUsers,
  p2pLoadMessagesMap,
  p2pLoadRooms,
  p2pPublishGroup,
  p2pPublishHeartbeat,
  p2pSaveMessagesMap,
  p2pSaveRooms,
  p2pSubscribeGroups,
  p2pSubscribeUsers,
  p2pUpdateLocalProfile,
  saveRelayPeers,
  subscribeGunRoom,
} from './lib/p2p';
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

  activeRoomRef.current = activeRoomId;
  mutedRef.current = muted;
  roomsRef.current = rooms;
  sessionRef.current = session;

  // Persist rooms & messages locally so standalone APK / GitHub Pages retains full history offline
  useEffect(() => {
    if (rooms.length > 0) p2pSaveRooms(rooms);
  }, [rooms]);

  useEffect(() => {
    p2pSaveMessagesMap(messagesByRoom);
  }, [messagesByRoom]);

  // Sync Tailwind v4 dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
    try {
      localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [isDark]);

  useEffect(() => {
    try {
      localStorage.setItem(MUTE_KEY, String(muted));
    } catch {
      // ignore
    }
  }, [muted]);

  // Update browser tab unread badge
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

  const appendMessageIdempotent = useCallback(
    (msg: ChatMessage) => {
      let wasNew = false;
      setMessagesByRoom((prev) => {
        const list = prev[msg.roomId] || [];
        if (list.some((m) => m.id === msg.id)) return prev;
        wasNew = true;
        return {
          ...prev,
          [msg.roomId]: [...list, msg],
        };
      });

      setRooms((prev) => {
        const exists = prev.some((r) => r.id === msg.roomId);
        if (!exists && msg.roomId.startsWith('dm:')) {
          const parts = msg.roomId.slice(3).split('::');
          if (parts.length === 2) {
            return [
              ...prev,
              {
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
                lastMessagePreview: msg.text.slice(0, 100),
                lastMessageSender: msg.senderName,
              },
            ];
          }
        }
        return prev.map((r) =>
          r.id === msg.roomId
            ? {
                ...r,
                lastMessageAt: Math.max(r.lastMessageAt || 0, msg.timestamp),
                lastMessagePreview: msg.text.slice(0, 100),
                lastMessageSender: msg.senderName,
              }
            : r
        );
      });

      const me = sessionRef.current?.user;
      if (me && msg.sender !== me.username) {
        setTimeout(() => {
          if (!wasNew) return;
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
              showBrowserNotification(
                `${msg.senderName} (${roomLabel})`,
                msg.text,
                () => setActiveRoomId(msg.roomId)
              );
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

  // Same-device instant multi-tab sync (BroadcastChannel — zero server!)
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('pingmesh-local-sync');
    broadcastRef.current = ch;
    ch.onmessage = (evt) => {
      const payload = evt.data;
      if (payload?.type === 'chat:message' && payload.message) {
        appendMessageIdempotent(payload.message as ChatMessage);
      } else if (payload?.type === 'room:updated' && payload.room) {
        const room = payload.room as ChatRoom;
        setRooms((prev) =>
          prev.some((r) => r.id === room.id)
            ? prev.map((r) => (r.id === room.id ? room : r))
            : [...prev, room]
        );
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
        setUsers((prev) => {
          const idx = prev.findIndex((u) => u.username === remote.username);
          if (idx === -1) return [...prev, { ...remote, isOnline: true }];
          const next = [...prev];
          next[idx] = { ...prev[idx], ...remote, isOnline: true, lastSeen: Date.now() };
          return next;
        });
      } else if (payload?.type === 'chat:reaction' && payload.roomId && payload.messageId) {
        setMessagesByRoom((prev) => {
          const list = prev[payload.roomId];
          if (!list) return prev;
          return {
            ...prev,
            [payload.roomId]: list.map((m) =>
              m.id === payload.messageId ? { ...m, reactions: payload.reactions || {} } : m
            ),
          };
        });
      }
    };
    return () => {
      ch.close();
      broadcastRef.current = null;
    };
  }, [appendMessageIdempotent]);

  // Decentralized Gun.js presence heartbeat, user directory & public group sync (zero backend!)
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

    const sendHeartbeat = () => {
      if (!sessionRef.current?.user) return;
      p2pPublishHeartbeat(sessionRef.current.user);
      broadcastRef.current?.postMessage({
        type: 'user:heartbeat',
        user: { ...sessionRef.current.user, isOnline: true, lastSeen: Date.now() },
      });
    };

    sendHeartbeat();
    const heartbeat = setInterval(sendHeartbeat, 20000);

    // Periodically refresh online/offline computed from lastSeen
    const presenceSweep = setInterval(() => {
      const now = Date.now();
      setUsers((prev) =>
        prev.map((u) => ({
          ...u,
          isOnline:
            u.username === sessionRef.current?.user.username
              ? true
              : now - u.lastSeen < 60_000,
        }))
      );
    }, 15000);

    const unsubUsers = p2pSubscribeUsers((remoteUser) => {
      setUsers((prev) => {
        const idx = prev.findIndex((u) => u.username === remoteUser.username);
        if (idx === -1) return [...prev, remoteUser];
        const existing = prev[idx];
        const lastSeen = Math.max(existing.lastSeen, remoteUser.lastSeen);
        const next = [...prev];
        next[idx] = {
          ...existing,
          ...remoteUser,
          lastSeen,
          isOnline:
            remoteUser.username === sessionRef.current?.user.username
              ? true
              : Date.now() - lastSeen < 60_000,
        };
        return next;
      });
    });

    const unsubGroups = p2pSubscribeGroups((remoteRoom) => {
      if (remoteRoom.isPrivate && !remoteRoom.members.includes(session.user.username)) return;
      setRooms((prev) => (prev.some((r) => r.id === remoteRoom.id) ? prev : [...prev, remoteRoom]));
    });

    return () => {
      clearInterval(heartbeat);
      clearInterval(presenceSweep);
      unsubUsers();
      unsubGroups();
    };
  }, [session?.token]);

  // Subscribe Gun.js P2P mesh for active room + Global Lounge
  useEffect(() => {
    if (!session) return;
    const unsubs: Array<() => void> = [];
    unsubs.push(subscribeGunRoom(GLOBAL_ROOM_ID, appendMessageIdempotent));
    if (activeRoomId && activeRoomId !== GLOBAL_ROOM_ID) {
      unsubs.push(subscribeGunRoom(activeRoomId, appendMessageIdempotent));
    }
    return () => {
      for (const fn of unsubs) fn();
    };
  }, [activeRoomId, session?.token, appendMessageIdempotent]);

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

  const handleAuthenticated = useCallback((nextSession: AuthSession) => {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
    } catch {
      // ignore
    }
    setSession(nextSession);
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
        return [
          ...prev,
          {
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
          },
        ];
      });
      handleSelectRoom(expectedId);
    },
    [session, handleSelectRoom]
  );

  const handleSendMessage = useCallback(
    (roomId: string, text: string, replyTo?: ReplyRef) => {
      if (!session) return;
      const id = genId();
      const message: ChatMessage = {
        id,
        roomId,
        sender: session.user.username,
        senderName: session.user.displayName,
        senderColor: session.user.avatarColor,
        text,
        timestamp: Date.now(),
        replyTo,
        reactions: {},
        transport: 'p2p',
      };

      appendMessageIdempotent(message);
      broadcastToGunMesh(message);
      broadcastRef.current?.postMessage({ type: 'chat:message', message });
    },
    [session, appendMessageIdempotent]
  );

  const handleToggleReaction = useCallback(
    (roomId: string, messageId: string, emoji: string) => {
      if (!session) return;
      setMessagesByRoom((prev) => {
        const list = prev[roomId];
        if (!list) return prev;
        return {
          ...prev,
          [roomId]: list.map((m) => {
            if (m.id !== messageId) return m;
            const reactions = { ...(m.reactions || {}) };
            const cur = reactions[emoji] || [];
            if (cur.includes(session.user.username)) {
              const next = cur.filter((u) => u !== session.user.username);
              if (next.length === 0) delete reactions[emoji];
              else reactions[emoji] = next;
            } else {
              reactions[emoji] = [...cur, session.user.username];
            }
            broadcastRef.current?.postMessage({
              type: 'chat:reaction',
              roomId,
              messageId,
              reactions,
            });
            return { ...m, reactions };
          }),
        };
      });
    },
    [session]
  );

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
        unreadByRoom={unreadByRoom}
        typingByRoom={typingByRoom}
        activeRoomId={activeRoomId}
        onSelectRoom={handleSelectRoom}
        onOpenDm={handleOpenDm}
        onSendMessage={handleSendMessage}
        onToggleReaction={handleToggleReaction}
        onTyping={handleTyping}
        onOpenCreateGroup={() => setShowCreateGroup(true)}
        onJoinGroup={handleJoinGroup}
        onAddMemberToGroup={handleAddMemberToGroup}
        onLeaveGroup={handleLeaveGroup}
        onOpenSettings={() => setShowSettings(true)}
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
