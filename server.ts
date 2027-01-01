import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), '.data');
const STORE_PATH = path.join(DATA_DIR, 'chat-store.json');
const IS_PROD = process.env.NODE_ENV === 'production';

interface StoredUser {
  username: string;
  displayName: string;
  passwordHash: string;
  salt: string;
  avatarColor: string;
  bio: string;
  createdAt: number;
  lastSeen: number;
}

interface StoredRoom {
  id: string;
  type: 'global' | 'group' | 'dm';
  name: string;
  description: string;
  avatarColor: string;
  isPrivate: boolean;
  createdBy: string;
  members: string[];
  createdAt: number;
  lastMessageAt: number;
  lastMessagePreview: string;
  lastMessageSender: string;
}

interface StoredMessage {
  id: string;
  roomId: string;
  sender: string;
  senderName: string;
  senderColor: string;
  text: string;
  timestamp: number;
  replyTo?: {
    id: string;
    sender: string;
    senderName: string;
    text: string;
  };
  reactions: Record<string, string[]>;
  transport?: 'relay' | 'p2p' | 'webrtc' | 'local';
}

interface StoreData {
  users: Record<string, StoredUser>;
  sessions: Record<string, string>; // token -> username
  rooms: Record<string, StoredRoom>;
  messages: Record<string, StoredMessage[]>; // roomId -> messages
}

const AVATAR_COLORS = [
  '#0F766E', '#0369A1', '#4338CA', '#6D28D9', '#BE185D',
  '#B45309', '#15803D', '#334155', '#0E7490', '#9A3412',
];

const GLOBAL_ROOM_ID = 'global-lounge';

function createInitialStore(): StoreData {
  const now = Date.now();
  return {
    users: {},
    sessions: {},
    rooms: {
      [GLOBAL_ROOM_ID]: {
        id: GLOBAL_ROOM_ID,
        type: 'global',
        name: 'Global Lounge',
        description: 'Open public room for everyone on PingMesh.',
        avatarColor: '#0F766E',
        isPrivate: false,
        createdBy: 'system',
        members: [],
        createdAt: now,
        lastMessageAt: now,
        lastMessagePreview: 'Say hello to start the conversation.',
        lastMessageSender: '',
      },
    },
    messages: {
      [GLOBAL_ROOM_ID]: [],
    },
  };
}

function loadStore(): StoreData {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as StoreData;
      if (!parsed.users) parsed.users = {};
      if (!parsed.sessions) parsed.sessions = {};
      if (!parsed.rooms) parsed.rooms = {};
      if (!parsed.messages) parsed.messages = {};
      if (!parsed.rooms[GLOBAL_ROOM_ID]) {
        parsed.rooms[GLOBAL_ROOM_ID] = createInitialStore().rooms[GLOBAL_ROOM_ID];
      }
      if (!parsed.messages[GLOBAL_ROOM_ID]) {
        parsed.messages[GLOBAL_ROOM_ID] = [];
      }
      return parsed;
    }
  } catch (err) {
    console.error('[store] Failed to load store, starting fresh:', err);
  }
  return createInitialStore();
}

const store = loadStore();
let saveTimer: NodeJS.Timeout | null = null;

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmp = `${STORE_PATH}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(store));
      fs.renameSync(tmp, STORE_PATH);
    } catch (err) {
      console.error('[store] Failed to persist store:', err);
    }
  }, 250);
}

function normalizeUsername(input: string): string {
  return String(input || '').trim().toLowerCase().replace(/^@+/, '');
}

function validateUsername(username: string): { ok: boolean; error?: string } {
  if (!username) return { ok: false, error: 'Username is required.' };
  if (username.length < 3) return { ok: false, error: 'Username must be at least 3 characters.' };
  if (username.length > 24) return { ok: false, error: 'Username cannot exceed 24 characters.' };
  if (!/^[a-z0-9_.-]+$/.test(username)) {
    return { ok: false, error: 'Only letters, numbers, _, ., and - are allowed.' };
  }
  return { ok: true };
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPassword(password: string, salt: string, storedHex: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(storedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function pickColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function getDmRoomId(a: string, b: string): string {
  const sorted = [a.toLowerCase(), b.toLowerCase()].sort();
  return `dm:${sorted[0]}::${sorted[1]}`;
}

function sanitizeText(val: unknown, maxLen: number): string {
  return String(val ?? '').trim().slice(0, maxLen);
}

// Live presence: username -> set of active sockets
const activeSockets = new Map<string, Set<WebSocket>>();
const socketToUser = new WeakMap<WebSocket, string>();

function isUserOnline(username: string): boolean {
  const set = activeSockets.get(username);
  return Boolean(set && set.size > 0);
}

function toPublicUser(u: StoredUser) {
  return {
    username: u.username,
    displayName: u.displayName,
    avatarColor: u.avatarColor,
    bio: u.bio,
    createdAt: u.createdAt,
    lastSeen: u.lastSeen,
    isOnline: isUserOnline(u.username),
  };
}

function canUserAccessRoom(username: string, room: StoredRoom): boolean {
  if (room.type === 'global') return true;
  if (!room.isPrivate && room.type === 'group') return true;
  return room.members.includes(username);
}

function getAuthUser(req: express.Request): StoredUser | null {
  const authHeader = req.headers.authorization || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const token = bearer || String(req.headers['x-session-token'] || '');
  if (!token) return null;
  const username = store.sessions[token];
  if (!username) return null;
  return store.users[username] || null;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastAll(payload: Record<string, unknown>) {
  const msg = JSON.stringify(payload);
  for (const sockets of activeSockets.values()) {
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(msg);
      }
    }
  }
}

function broadcastToRoom(room: StoredRoom, payload: Record<string, unknown>, excludeSocket?: WebSocket) {
  const msg = JSON.stringify(payload);
  for (const [username, sockets] of activeSockets.entries()) {
    if (!canUserAccessRoom(username, room)) continue;
    for (const ws of sockets) {
      if (ws !== excludeSocket && ws.readyState === WebSocket.OPEN) {
        ws.send(msg);
      }
    }
  }
}

function getOrCreateDmRoom(userA: string, userB: string): StoredRoom {
  const id = getDmRoomId(userA, userB);
  let room = store.rooms[id];
  if (!room) {
    const now = Date.now();
    room = {
      id,
      type: 'dm',
      name: `${userA} & ${userB}`,
      description: 'Direct private chat',
      avatarColor: '#0F766E',
      isPrivate: true,
      createdBy: userA,
      members: [userA, userB].sort(),
      createdAt: now,
      lastMessageAt: now,
      lastMessagePreview: '',
      lastMessageSender: '',
    };
    store.rooms[id] = room;
    if (!store.messages[id]) store.messages[id] = [];
    scheduleSave();
  }
  return room;
}

function ensureRoomMessages(roomId: string): StoredMessage[] {
  if (!store.messages[roomId]) store.messages[roomId] = [];
  return store.messages[roomId];
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // Basic CORS for APK / Capacitor / external web clients hitting this relay
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-session-token');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      onlineCount: activeSockets.size,
      totalUsers: Object.keys(store.users).length,
      totalGroups: Object.values(store.rooms).filter((r) => r.type === 'group').length,
    });
  });

  app.get('/api/check-username', (req, res) => {
    const raw = String(req.query.username || '');
    const normalized = normalizeUsername(raw);
    const check = validateUsername(normalized);
    if (!check.ok) {
      res.json({ available: false, normalized, reason: check.error });
      return;
    }
    const exists = Boolean(store.users[normalized]);
    res.json({
      available: !exists,
      normalized,
      reason: exists ? 'This username is already registered.' : undefined,
    });
  });

  app.post('/api/register', (req, res) => {
    const normalized = normalizeUsername(req.body?.username);
    const password = String(req.body?.password || '');
    const displayName = sanitizeText(req.body?.displayName || normalized, 36) || normalized;
    const bio = sanitizeText(req.body?.bio || '', 120);
    const avatarColor = /^#[0-9a-fA-F]{6}$/.test(String(req.body?.avatarColor || ''))
      ? String(req.body.avatarColor)
      : pickColor(normalized);

    const check = validateUsername(normalized);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    if (password.length < 4) {
      res.status(400).json({ error: 'Password must be at least 4 characters.' });
      return;
    }
    if (store.users[normalized]) {
      res.status(409).json({ error: 'This username is already registered. Choose another.' });
      return;
    }

    const now = Date.now();
    const salt = crypto.randomBytes(16).toString('hex');
    const user: StoredUser = {
      username: normalized,
      displayName,
      passwordHash: hashPassword(password, salt),
      salt,
      avatarColor,
      bio,
      createdAt: now,
      lastSeen: now,
    };
    store.users[normalized] = user;

    // Ensure user is listed in Global Lounge
    const globalRoom = store.rooms[GLOBAL_ROOM_ID];
    if (globalRoom && !globalRoom.members.includes(normalized)) {
      globalRoom.members.push(normalized);
    }

    const token = crypto.randomBytes(32).toString('hex');
    store.sessions[token] = normalized;
    scheduleSave();

    const publicUser = toPublicUser(user);
    broadcastAll({ type: 'user:registered', user: publicUser });
    res.status(201).json({ token, user: publicUser });
  });

  app.post('/api/login', (req, res) => {
    const normalized = normalizeUsername(req.body?.username);
    const password = String(req.body?.password || '');
    const user = store.users[normalized];
    if (!user || !verifyPassword(password, user.salt, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }
    user.lastSeen = Date.now();
    const token = crypto.randomBytes(32).toString('hex');
    store.sessions[token] = normalized;
    scheduleSave();
    res.json({ token, user: toPublicUser(user) });
  });

  app.post('/api/logout', (req, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : String(req.headers['x-session-token'] || '');
    if (token && store.sessions[token]) {
      delete store.sessions[token];
      scheduleSave();
    }
    res.json({ ok: true });
  });

  app.post('/api/profile', (req, res) => {
    const user = getAuthUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const displayName = sanitizeText(req.body?.displayName, 36);
    const bio = sanitizeText(req.body?.bio, 120);
    const avatarColor = String(req.body?.avatarColor || '');
    if (displayName) user.displayName = displayName;
    if (typeof req.body?.bio === 'string') user.bio = bio;
    if (/^#[0-9a-fA-F]{6}$/.test(avatarColor)) user.avatarColor = avatarColor;
    scheduleSave();
    const pub = toPublicUser(user);
    broadcastAll({ type: 'user:updated', user: pub });
    res.json({ user: pub });
  });

  app.get('/api/bootstrap', (req, res) => {
    const user = getAuthUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const users = Object.values(store.users).map(toPublicUser);
    const rooms = Object.values(store.rooms).filter((r) => canUserAccessRoom(user.username, r));
    const messages: Record<string, StoredMessage[]> = {};
    for (const room of rooms) {
      const list = store.messages[room.id] || [];
      messages[room.id] = list.slice(-250);
    }
    res.json({
      me: toPublicUser(user),
      users,
      rooms,
      messages,
      onlineCount: activeSockets.size,
    });
  });

  app.post('/api/dm/open', (req, res) => {
    const user = getAuthUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const targetUsername = normalizeUsername(req.body?.targetUsername);
    const target = store.users[targetUsername];
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (target.username === user.username) {
      res.status(400).json({ error: 'Cannot start a DM with yourself.' });
      return;
    }
    const room = getOrCreateDmRoom(user.username, target.username);
    const msgs = (store.messages[room.id] || []).slice(-250);
    broadcastToRoom(room, { type: 'room:updated', room });
    res.json({ room, messages: msgs });
  });

  app.post('/api/groups', (req, res) => {
    const user = getAuthUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const name = sanitizeText(req.body?.name, 48);
    if (name.length < 2) {
      res.status(400).json({ error: 'Group name must be at least 2 characters.' });
      return;
    }
    const description = sanitizeText(req.body?.description || '', 140);
    const isPrivate = Boolean(req.body?.isPrivate);
    const avatarColor = /^#[0-9a-fA-F]{6}$/.test(String(req.body?.avatarColor || ''))
      ? String(req.body.avatarColor)
      : pickColor(name + Date.now());
    const rawMembers: string[] = Array.isArray(req.body?.members) ? req.body.members : [];
    const memberSet = new Set<string>([user.username]);
    for (const m of rawMembers) {
      const n = normalizeUsername(m);
      if (store.users[n]) memberSet.add(n);
    }

    const now = Date.now();
    const id = `grp:${crypto.randomBytes(8).toString('hex')}`;
    const room: StoredRoom = {
      id,
      type: 'group',
      name,
      description,
      avatarColor,
      isPrivate,
      createdBy: user.username,
      members: Array.from(memberSet),
      createdAt: now,
      lastMessageAt: now,
      lastMessagePreview: `Group created by ${user.displayName}`,
      lastMessageSender: user.username,
    };
    store.rooms[id] = room;
    store.messages[id] = [];
    scheduleSave();

    if (room.isPrivate) {
      broadcastToRoom(room, { type: 'room:updated', room });
    } else {
      broadcastAll({ type: 'room:updated', room });
    }
    res.status(201).json({ room });
  });

  app.post('/api/groups/:roomId/join', (req, res) => {
    const user = getAuthUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const room = store.rooms[req.params.roomId];
    if (!room || room.type !== 'group') {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    if (room.isPrivate && !room.members.includes(user.username)) {
      res.status(403).json({ error: 'This group is private.' });
      return;
    }
    if (!room.members.includes(user.username)) {
      room.members.push(user.username);
      scheduleSave();
    }
    broadcastToRoom(room, { type: 'room:updated', room });
    res.json({ room, messages: (store.messages[room.id] || []).slice(-250) });
  });

  app.post('/api/groups/:roomId/members', (req, res) => {
    const user = getAuthUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const room = store.rooms[req.params.roomId];
    if (!room || room.type !== 'group') {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    if (!room.members.includes(user.username)) {
      res.status(403).json({ error: 'You are not a member of this group.' });
      return;
    }
    const targetUsername = normalizeUsername(req.body?.username);
    if (!store.users[targetUsername]) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (!room.members.includes(targetUsername)) {
      room.members.push(targetUsername);
      scheduleSave();
      broadcastToRoom(room, { type: 'room:updated', room });
    }
    res.json({ room });
  });

  app.post('/api/groups/:roomId/leave', (req, res) => {
    const user = getAuthUser(req);
    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    const room = store.rooms[req.params.roomId];
    if (!room || room.type !== 'group') {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    room.members = room.members.filter((m) => m !== user.username);
    scheduleSave();
    broadcastAll({ type: 'room:updated', room });
    res.json({ ok: true });
  });

  const httpServer = http.createServer(app);

  // Real-time WebSocket server for instant messaging, presence, typing, and WebRTC signaling
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    }
  });

  wss.on('connection', (ws) => {
    let authedUsername: string | null = null;

    const sendPresenceSnapshot = () => {
      sendJson(ws, {
        type: 'presence:snapshot',
        onlineUsers: Array.from(activeSockets.keys()),
        onlineCount: activeSockets.size,
      });
    };

    ws.on('message', (rawBuf) => {
      let data: Record<string, any>;
      try {
        data = JSON.parse(rawBuf.toString());
      } catch {
        return;
      }

      if (data.type === 'auth') {
        const token = String(data.token || '');
        const username = store.sessions[token];
        if (!username || !store.users[username]) {
          sendJson(ws, { type: 'auth:error', error: 'Invalid session' });
          return;
        }
        authedUsername = username;
        socketToUser.set(ws, username);

        let set = activeSockets.get(username);
        const wasOnline = Boolean(set && set.size > 0);
        if (!set) {
          set = new Set<WebSocket>();
          activeSockets.set(username, set);
        }
        set.add(ws);
        store.users[username].lastSeen = Date.now();

        sendJson(ws, { type: 'auth:ok', username });
        sendPresenceSnapshot();

        if (!wasOnline) {
          broadcastAll({
            type: 'presence:update',
            username,
            isOnline: true,
            lastSeen: Date.now(),
            onlineCount: activeSockets.size,
          });
        }
        return;
      }

      if (data.type === 'ping') {
        sendJson(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      if (!authedUsername) return;
      const user = store.users[authedUsername];
      if (!user) return;

      if (data.type === 'chat:send') {
        const roomId = String(data.roomId || '');
        const text = sanitizeText(data.text, 2000);
        if (!roomId || !text) return;

        let room = store.rooms[roomId];
        if (!room && roomId.startsWith('dm:')) {
          const parts = roomId.slice(3).split('::');
          if (parts.length === 2 && parts.includes(authedUsername)) {
            const other = parts.find((p) => p !== authedUsername)!;
            if (store.users[other]) {
              room = getOrCreateDmRoom(authedUsername, other);
            }
          }
        }
        if (!room || !canUserAccessRoom(authedUsername, room)) return;

        const msgId = sanitizeText(data.id || crypto.randomUUID(), 64);
        const list = ensureRoomMessages(room.id);
        // Idempotent guard
        if (list.some((m) => m.id === msgId)) return;

        const replyRaw = data.replyTo;
        const replyTo =
          replyRaw && typeof replyRaw === 'object' && replyRaw.id
            ? {
                id: sanitizeText(replyRaw.id, 64),
                sender: normalizeUsername(replyRaw.sender || ''),
                senderName: sanitizeText(replyRaw.senderName || '', 40),
                text: sanitizeText(replyRaw.text || '', 180),
              }
            : undefined;

        const message: StoredMessage = {
          id: msgId,
          roomId: room.id,
          sender: user.username,
          senderName: user.displayName,
          senderColor: user.avatarColor,
          text,
          timestamp: Date.now(),
          replyTo,
          reactions: {},
          transport: 'relay',
        };
        list.push(message);
        if (list.length > 500) {
          list.splice(0, list.length - 500);
        }

        room.lastMessageAt = message.timestamp;
        room.lastMessagePreview = text.slice(0, 100);
        room.lastMessageSender = user.displayName;
        if (room.type === 'group' && !room.members.includes(user.username)) {
          room.members.push(user.username);
        }
        scheduleSave();

        broadcastToRoom(room, { type: 'chat:message', message, room });
        return;
      }

      if (data.type === 'chat:reaction') {
        const roomId = String(data.roomId || '');
        const messageId = String(data.messageId || '');
        const emoji = sanitizeText(data.emoji, 12);
        const room = store.rooms[roomId];
        if (!room || !canUserAccessRoom(authedUsername, room) || !emoji) return;
        const list = store.messages[roomId] || [];
        const msg = list.find((m) => m.id === messageId);
        if (!msg) return;
        if (!msg.reactions) msg.reactions = {};
        const current = msg.reactions[emoji] || [];
        if (current.includes(authedUsername)) {
          msg.reactions[emoji] = current.filter((u) => u !== authedUsername);
          if (msg.reactions[emoji].length === 0) delete msg.reactions[emoji];
        } else {
          msg.reactions[emoji] = [...current, authedUsername];
        }
        scheduleSave();
        broadcastToRoom(room, {
          type: 'chat:reaction',
          roomId,
          messageId,
          reactions: msg.reactions,
        });
        return;
      }

      if (data.type === 'chat:typing') {
        const roomId = String(data.roomId || '');
        const room = store.rooms[roomId];
        if (!room || !canUserAccessRoom(authedUsername, room)) return;
        broadcastToRoom(
          room,
          {
            type: 'chat:typing',
            roomId,
            username: user.username,
            displayName: user.displayName,
            isTyping: Boolean(data.isTyping),
          },
          ws
        );
        return;
      }

      // Direct WebRTC DataChannel signaling relay
      if (data.type === 'webrtc:signal') {
        const toUser = normalizeUsername(data.to || '');
        const targets = activeSockets.get(toUser);
        if (targets && targets.size > 0) {
          const payload = JSON.stringify({
            type: 'webrtc:signal',
            from: user.username,
            signal: data.signal,
          });
          for (const targetWs of targets) {
            if (targetWs.readyState === WebSocket.OPEN) {
              targetWs.send(payload);
            }
          }
        }
      }
    });

    ws.on('close', () => {
      const username = socketToUser.get(ws) || authedUsername;
      if (!username) return;
      const set = activeSockets.get(username);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          activeSockets.delete(username);
          const now = Date.now();
          if (store.users[username]) {
            store.users[username].lastSeen = now;
            scheduleSave();
          }
          broadcastAll({
            type: 'presence:update',
            username,
            isOnline: false,
            lastSeen: now,
            onlineCount: activeSockets.size,
          });
        }
      }
    });
  });

  if (IS_PROD) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`PingMesh server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
