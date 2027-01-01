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
  WebRTCMesh,
  broadcastToGunMesh,
  initGunMesh,
  isLocalP2PToken,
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

function getApiBase(): string {
  if (typeof window === 'undefined') return '';
  const envUrl = String(import.meta.env.VITE_RELAY_URL || '').trim().replace(/\/+$/, '');
  if (envUrl) return envUrl;
  try {
    const saved = localStorage.getItem('pingmesh_server_url_v1')?.trim().replace(/\/+$/, '');
    if (saved) return saved;
  } catch {
    // ignore storage errors
  }
  return '';
}

function getWsUrl(): string {
  const base = getApiBase();
  if (base) {
    return `${base.replace(/^http/i, 'ws')}/ws`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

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
  const [wsConnected, setWsConnected] = useState(false);
  const [webrtcPeers, setWebrtcPeers] = useState<string[]>([]);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const meshRef = useRef<WebRTCMesh | null>(null);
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

  // Persist rooms & messages locally so standalone APK always retains full history offline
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
    (msg: ChatMessage, updatedRoom?: ChatRoom) => {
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

      if (updatedRoom) {
        setRooms((prev) => {
          const exists = prev.some((r) => r.id === updatedRoom.id);
          if (exists) return prev.map((r) => (r.id === updatedRoom.id ? updatedRoom : r));
          return [...prev, updatedRoom];
        });
      } else {
        setRooms((prev) =>
          prev.map((r) =>
            r.id === msg.roomId
              ? {
                  ...r,
                  lastMessageAt: Math.max(r.lastMessageAt || 0, msg.timestamp),
                  lastMessagePreview: msg.text.slice(0, 100),
                  lastMessageSender: msg.senderName,
                }
              : r
          )
        );
      }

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
            const room = updatedRoom || roomsRef.current.find((r) => r.id === msg.roomId);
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

  // Initialize Gun.js P2P mesh & BroadcastChannel for multi-tab instant sync
  useEffect(() => {
    initGunMesh(relays);
  }, [relays]);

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
      }
    };
    return () => {
      ch.close();
      broadcastRef.current = null;
    };
  }, [appendMessageIdempotent]);

  // Decentralized Gun.js presence heartbeat, user directory & public group sync (powers standalone APKs!)
  useEffect(() => {
    if (!session) return;
    p2pPublishHeartbeat(session.user);
    const heartbeat = setInterval(() => {
      if (sessionRef.current?.user) {
        p2pPublishHeartbeat(sessionRef.current.user);
      }
    }, 25000);

    const unsubUsers = p2pSubscribeUsers((remoteUser) => {
      setUsers((prev) => {
        const idx = prev.findIndex((u) => u.username === remoteUser.username);
        if (idx === -1) return [...prev, remoteUser];
        const existing = prev[idx];
        // Never overwrite fresher WebSocket presence status if WS is connected
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          return prev.map((u, i) =>
            i === idx ? { ...u, lastSeen: Math.max(u.lastSeen, remoteUser.lastSeen) } : u
          );
        }
        const merged = {
          ...existing,
          ...remoteUser,
          lastSeen: Math.max(existing.lastSeen, remoteUser.lastSeen),
          isOnline:
            remoteUser.username === sessionRef.current?.user.username
              ? true
              : Date.now() - Math.max(existing.lastSeen, remoteUser.lastSeen) < 60_000,
        };
        const next = [...prev];
        next[idx] = merged;
        return next;
      });
    });

    const unsubGroups = p2pSubscribeGroups((remoteRoom) => {
      if (remoteRoom.isPrivate && !remoteRoom.members.includes(session.user.username)) return;
      setRooms((prev) => {
        const exists = prev.some((r) => r.id === remoteRoom.id);
        if (exists) return prev;
        return [...prev, remoteRoom];
      });
    });

    return () => {
      clearInterval(heartbeat);
      unsubUsers();
      unsubGroups();
    };
  }, [session?.token]);

  // Bootstrap REST data + connect live WebSocket + WebRTC DataChannel signaling when logged in via relay server
  useEffect(() => {
    if (!session) return;
    const isP2POnly = isLocalP2PToken(session.token);
    if (isP2POnly) {
      // Ensure self is in users list and Global Lounge exists
      setUsers((prev) => {
        const local = p2pGetLocalPublicUsers();
        const map = new Map<string, PublicUser>();
        for (const u of [...local, ...prev, { ...session.user, isOnline: true }]) {
          map.set(u.username, u);
        }
        return Array.from(map.values());
      });
      setRooms((prev) => (prev.length > 0 ? prev : p2pLoadRooms()));
      setWsConnected(false);
      return;
    }

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    const apiBase = getApiBase();

    const fetchBootstrap = async () => {
      try {
        const res = await fetch(`${apiBase}/api/bootstrap`, {
          headers: { Authorization: `Bearer ${session.token}` },
        });
        if (res.status === 401) {
          localStorage.removeItem(SESSION_KEY);
          setSession(null);
          return;
        }
        const ct = res.headers.get('content-type') || '';
        if (!res.ok || !ct.includes('application/json')) return;
        const data = await res.json();
        if (cancelled) return;
        setUsers(data.users || []);
        setRooms(data.rooms || []);
        setMessagesByRoom(data.messages || {});
        if (data.me) {
          setSession((prev) => (prev ? { ...prev, user: data.me } : null));
        }
      } catch {
        // Offline fallback keeps cached state
      }
    };

    fetchBootstrap();

    // WebRTC direct P2P mesh setup
    const mesh = new WebRTCMesh(
      (toUser, signal) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({ type: 'webrtc:signal', to: toUser, signal })
          );
        }
      },
      (_fromUser, payload) => {
        if (payload.type === 'chat:message' && payload.message) {
          appendMessageIdempotent(payload.message as ChatMessage);
        }
      },
      (peers) => setWebrtcPeers(peers)
    );
    meshRef.current = mesh;

    const connectWs = () => {
      if (cancelled) return;
      let ws: WebSocket;
      try {
        ws = new WebSocket(getWsUrl());
      } catch {
        return;
      }
      wsRef.current = ws;

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'auth', token: session.token }));
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      ws.onmessage = (evt) => {
        let data: Record<string, any>;
        try {
          data = JSON.parse(String(evt.data));
        } catch {
          return;
        }

        switch (data.type) {
          case 'auth:ok':
            setWsConnected(true);
            break;
          case 'auth:error':
            localStorage.removeItem(SESSION_KEY);
            setSession(null);
            break;
          case 'presence:snapshot': {
            const onlineSet = new Set<string>(data.onlineUsers || []);
            setUsers((prev) =>
              prev.map((u) => ({ ...u, isOnline: onlineSet.has(u.username) }))
            );
            break;
          }
          case 'presence:update':
            setUsers((prev) =>
              prev.map((u) =>
                u.username === data.username
                  ? {
                      ...u,
                      isOnline: Boolean(data.isOnline),
                      lastSeen: typeof data.lastSeen === 'number' ? data.lastSeen : u.lastSeen,
                    }
                  : u
              )
            );
            break;
          case 'user:registered':
            if (data.user) {
              setUsers((prev) => {
                if (prev.some((u) => u.username === data.user.username)) return prev;
                return [...prev, data.user];
              });
            }
            break;
          case 'user:updated':
            if (data.user) {
              setUsers((prev) =>
                prev.map((u) => (u.username === data.user.username ? data.user : u))
              );
              if (data.user.username === sessionRef.current?.user.username) {
                setSession((prev) => (prev ? { ...prev, user: data.user } : null));
              }
            }
            break;
          case 'room:updated':
            if (data.room) {
              setRooms((prev) => {
                const exists = prev.some((r) => r.id === data.room.id);
                if (exists) return prev.map((r) => (r.id === data.room.id ? data.room : r));
                return [...prev, data.room];
              });
            }
            break;
          case 'chat:message':
            if (data.message) {
              appendMessageIdempotent(data.message as ChatMessage, data.room as ChatRoom);
            }
            break;
          case 'chat:reaction':
            setMessagesByRoom((prev) => {
              const list = prev[data.roomId];
              if (!list) return prev;
              return {
                ...prev,
                [data.roomId]: list.map((m) =>
                  m.id === data.messageId ? { ...m, reactions: data.reactions || {} } : m
                ),
              };
            });
            break;
          case 'chat:typing': {
            const key = `${data.roomId}:${data.username}`;
            const existing = typingTimeoutsRef.current.get(key);
            if (existing) clearTimeout(existing);
            setTypingByRoom((prev) => {
              const roomMap = { ...(prev[data.roomId] || {}) };
              if (data.isTyping) roomMap[data.username] = data.displayName || data.username;
              else delete roomMap[data.username];
              return { ...prev, [data.roomId]: roomMap };
            });
            if (data.isTyping) {
              const t = setTimeout(() => {
                setTypingByRoom((prev) => {
                  const roomMap = { ...(prev[data.roomId] || {}) };
                  delete roomMap[data.username];
                  return { ...prev, [data.roomId]: roomMap };
                });
              }, 3200);
              typingTimeoutsRef.current.set(key, t);
            }
            break;
          }
          case 'webrtc:signal':
            if (data.from && data.signal) {
              meshRef.current?.handleSignal(data.from, data.signal);
            }
            break;
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (pingTimer) clearInterval(pingTimer);
        if (!cancelled) {
          reconnectTimer = setTimeout(connectWs, 2500);
        }
      };
    };

    connectWs();

    return () => {
      cancelled = true;
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
      mesh.destroy();
      meshRef.current = null;
    };
  }, [session?.token, appendMessageIdempotent]);

  // Subscribe Gun.js P2P mesh for the currently open room (enables decentralized peer sync)
  useEffect(() => {
    if (!activeRoomId || !session) return;
    const unsub = subscribeGunRoom(activeRoomId, (msg) => {
      appendMessageIdempotent(msg);
    });
    return unsub;
  }, [activeRoomId, session?.token, appendMessageIdempotent]);

  // Automatically attempt direct WebRTC DataChannel handshake when opening a DM with an online user
  useEffect(() => {
    if (!activeRoomId || !session) return;
    if (!activeRoomId.startsWith('dm:')) return;
    const room = rooms.find((r) => r.id === activeRoomId);
    const other = room?.members.find((m) => m !== session.user.username);
    if (!other) return;
    const targetUser = users.find((u) => u.username === other);
    if (targetUser?.isOnline && wsConnected) {
      meshRef.current?.connectToPeer(other);
    }
  }, [activeRoomId, rooms, users, wsConnected, session]);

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
      // On mobile APK, go directly into the chat list (or Global Lounge feel)
      setActiveRoomId(null);
    }
  }, []);

  const handleLogout = useCallback(async () => {
    if (session && !isLocalP2PToken(session.token)) {
      try {
        await fetch(`${getApiBase()}/api/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${session.token}` },
        });
      } catch {
        // ignore
      }
    }
    localStorage.removeItem(SESSION_KEY);
    setSession(null);
    setUnreadByRoom({});
    setActiveRoomId(null);
    setShowSettings(false);
  }, [session]);

  const handleOpenDm = useCallback(
    async (targetUsername: string) => {
      if (!session) return;
      const expectedId = getDmRoomId(session.user.username, targetUsername);

      if (!isLocalP2PToken(session.token)) {
        try {
          const res = await fetch(`${getApiBase()}/api/dm/open`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.token}`,
            },
            body: JSON.stringify({ targetUsername }),
          });
          if (res.ok) {
            const data = await res.json();
            setRooms((prev) => {
              if (prev.some((r) => r.id === data.room.id)) return prev;
              return [...prev, data.room];
            });
            setMessagesByRoom((prev) => ({
              ...prev,
              [data.room.id]: data.messages || [],
            }));
            handleSelectRoom(data.room.id);
            return;
          }
        } catch {
          // Fall back to local/P2P DM room creation
        }
      }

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

      // Optimistic local delivery
      appendMessageIdempotent(message);

      // Direct WebRTC DataChannel push if connected to DM peer
      const room = roomsRef.current.find((r) => r.id === roomId);
      if (room?.type === 'dm') {
        const other = room.members.find((m) => m !== session.user.username);
        if (other && meshRef.current?.isPeerConnected(other)) {
          meshRef.current.sendDirect(other, {
            type: 'chat:message',
            message: { ...message, transport: 'webrtc' },
          });
        }
      }

      // Real-time WebSocket relay
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'chat:send',
            id,
            roomId,
            text,
            replyTo,
          })
        );
      }

      // Always mirror to Gun.js decentralized mesh + same-device BroadcastChannel
      broadcastToGunMesh(message);
      broadcastRef.current?.postMessage({ type: 'chat:message', message });
    },
    [session, appendMessageIdempotent]
  );

  const handleToggleReaction = useCallback(
    (roomId: string, messageId: string, emoji: string) => {
      if (!session) return;
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({ type: 'chat:reaction', roomId, messageId, emoji })
        );
        return;
      }
      // Local/P2P optimistic reaction toggle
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
            return { ...m, reactions };
          }),
        };
      });
    },
    [session]
  );

  const handleTyping = useCallback((roomId: string, isTyping: boolean) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'chat:typing', roomId, isTyping }));
    }
  }, []);

  const handleCreateGroup = useCallback(
    async (payload: {
      name: string;
      description: string;
      isPrivate: boolean;
      avatarColor: string;
      members: string[];
    }) => {
      if (!session) return;

      if (!isLocalP2PToken(session.token)) {
        try {
          const res = await fetch(`${getApiBase()}/api/groups`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.token}`,
            },
            body: JSON.stringify(payload),
          });
          const ct = res.headers.get('content-type') || '';
          if (ct.includes('application/json')) {
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not create group');
            setRooms((prev) =>
              prev.some((r) => r.id === data.room.id) ? prev : [...prev, data.room]
            );
            p2pPublishGroup(data.room);
            setActiveRoomId(data.room.id);
            return;
          }
        } catch (err) {
          if (err instanceof Error && err.message !== 'Failed to fetch') {
            throw err;
          }
        }
      }

      // Serverless P2P group creation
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
    async (roomId: string) => {
      if (!session) return;
      if (!isLocalP2PToken(session.token)) {
        try {
          const res = await fetch(`${getApiBase()}/api/groups/${encodeURIComponent(roomId)}/join`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${session.token}` },
          });
          if (res.ok) {
            const data = await res.json();
            setRooms((prev) => prev.map((r) => (r.id === roomId ? data.room : r)));
            setMessagesByRoom((prev) => ({
              ...prev,
              [roomId]: data.messages || prev[roomId] || [],
            }));
            return;
          }
        } catch {
          // fall back to local join
        }
      }
      setRooms((prev) =>
        prev.map((r) =>
          r.id === roomId && !r.members.includes(session.user.username)
            ? { ...r, members: [...r.members, session.user.username] }
            : r
        )
      );
    },
    [session]
  );

  const handleAddMemberToGroup = useCallback(
    async (roomId: string, username: string) => {
      if (!session) return;
      if (!isLocalP2PToken(session.token)) {
        try {
          const res = await fetch(`${getApiBase()}/api/groups/${encodeURIComponent(roomId)}/members`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.token}`,
            },
            body: JSON.stringify({ username }),
          });
          if (res.ok) {
            const data = await res.json();
            setRooms((prev) => prev.map((r) => (r.id === roomId ? data.room : r)));
            return;
          }
        } catch {
          // fall back
        }
      }
      setRooms((prev) =>
        prev.map((r) =>
          r.id === roomId && !r.members.includes(username)
            ? { ...r, members: [...r.members, username] }
            : r
        )
      );
    },
    [session]
  );

  const handleLeaveGroup = useCallback(
    async (roomId: string) => {
      if (!session) return;
      if (!isLocalP2PToken(session.token)) {
        try {
          await fetch(`${getApiBase()}/api/groups/${encodeURIComponent(roomId)}/leave`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${session.token}` },
          });
        } catch {
          // ignore
        }
      }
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
      if (!isLocalP2PToken(session.token)) {
        try {
          const res = await fetch(`${getApiBase()}/api/profile`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.token}`,
            },
            body: JSON.stringify(payload),
          });
          if (res.ok) {
            const data = await res.json();
            const nextSession = { ...session, user: data.user };
            setSession(nextSession);
            localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
            p2pUpdateLocalProfile(data.user);
            return;
          }
        } catch {
          // fall back
        }
      }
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
    mode: wsConnected
      ? 'connected'
      : relays.length > 0 && navigator.onLine
      ? 'p2p-only'
      : navigator.onLine
      ? 'connecting'
      : 'offline',
    wsConnected,
    gunConnected: relays.length > 0,
    webrtcPeers,
    relayUrls: relays,
    onlineCount: Math.max(1, users.filter((u) => u.isOnline).length),
    totalUsers: Math.max(1, users.length),
  };

  if (!session) {
    return (
      <AuthScreen
        apiBase={getApiBase()}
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
