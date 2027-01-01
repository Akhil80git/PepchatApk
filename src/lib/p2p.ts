import Gun from 'gun/gun';
import 'gun/sea';
import 'gun/lib/webrtc';
import type { AuthSession, ChatMessage, ChatRoom, PublicUser } from '../types';

const RELAYS_KEY = 'pingmesh_custom_relays_v1';
const LOCAL_USERS_KEY = 'pingmesh_p2p_users_v1';
const LOCAL_ROOMS_KEY = 'pingmesh_p2p_rooms_v1';
const LOCAL_MSGS_KEY = 'pingmesh_p2p_msgs_v1';

export const DEFAULT_GUN_RELAYS = [
  'https://gun-manhattan.herokuapp.com/gun',
  'https://peer.wallie.io/gun',
  'https://relay.peer.ooo/gun',
];

export const GLOBAL_ROOM_ID = 'global-lounge';

export function loadRelayPeers(): string[] {
  try {
    const raw = localStorage.getItem(RELAYS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((u) => typeof u === 'string' && u.startsWith('http'));
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_GUN_RELAYS;
}

export function saveRelayPeers(peers: string[]) {
  try {
    localStorage.setItem(RELAYS_KEY, JSON.stringify(peers));
  } catch {
    // ignore
  }
}

interface GunChain {
  get(key: string): GunChain;
  put(data: Record<string, unknown>): GunChain;
  map(): GunChain;
  on(cb: (data: Record<string, unknown> | undefined) => void): GunChain;
  off(): void;
  once(cb: (data: unknown) => void): GunChain;
}

let gunInstance: GunChain | null = null;
const gunNamespace = 'pingmesh-open-network-v1';

export function initGunMesh(customPeers?: string[]): GunChain | null {
  if (typeof window === 'undefined') return null;
  try {
    const peers = customPeers ?? loadRelayPeers();
    gunInstance = Gun({
      peers,
      localStorage: false,
      radisk: false,
    }) as unknown as GunChain;
    return gunInstance;
  } catch {
    return null;
  }
}

export function getGun(): GunChain | null {
  if (!gunInstance) return initGunMesh();
  return gunInstance;
}

// --- Client-side salted SHA-256 hashing for serverless APK accounts ---
async function sha256Hex(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Minimal deterministic fallback for non-secure contexts
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

interface LocalAccountRecord {
  username: string;
  displayName: string;
  avatarColor: string;
  bio: string;
  salt: string;
  passwordHash: string;
  createdAt: number;
  lastSeen: number;
}

function readLocalUsers(): Record<string, LocalAccountRecord> {
  try {
    const raw = localStorage.getItem(LOCAL_USERS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, LocalAccountRecord>) : {};
  } catch {
    return {};
  }
}

function writeLocalUsers(map: Record<string, LocalAccountRecord>) {
  try {
    localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(map));
  } catch {
    // ignore quota errors
  }
}

export function isLocalP2PToken(token: string): boolean {
  return token.startsWith('p2p:');
}

export function p2pCheckUsernameLocal(username: string): boolean {
  const users = readLocalUsers();
  return Boolean(users[username]);
}

// Best-effort decentralized username check via Gun.js with fast timeout
export function checkUsernameOnGun(username: string, timeoutMs = 1000): Promise<boolean> {
  if (p2pCheckUsernameLocal(username)) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    }, timeoutMs);
    try {
      const gun = getGun();
      if (!gun) {
        clearTimeout(timer);
        resolve(false);
        return;
      }
      gun
        .get(gunNamespace)
        .get('users')
        .get(username)
        .once((data: unknown) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(Boolean(data && typeof data === 'object' && (data as Record<string, unknown>).username));
          }
        });
    } catch {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(false);
      }
    }
  });
}

export async function p2pRegisterAccount(params: {
  username: string;
  displayName: string;
  password: string;
  avatarColor: string;
}): Promise<{ ok: true; session: AuthSession } | { ok: false; error: string }> {
  const { username, displayName, password, avatarColor } = params;
  const users = readLocalUsers();
  if (users[username]) {
    return { ok: false, error: 'This username is already registered. Choose another.' };
  }
  const takenRemote = await checkUsernameOnGun(username, 700);
  if (takenRemote) {
    return { ok: false, error: 'This username is already taken on the P2P network.' };
  }

  const salt = `${username}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
  const passwordHash = await sha256Hex(`${salt}:${password}`);
  const now = Date.now();
  const record: LocalAccountRecord = {
    username,
    displayName: displayName || username,
    avatarColor,
    bio: '',
    salt,
    passwordHash,
    createdAt: now,
    lastSeen: now,
  };
  users[username] = record;
  writeLocalUsers(users);

  const publicUser: PublicUser = {
    username: record.username,
    displayName: record.displayName,
    avatarColor: record.avatarColor,
    bio: '',
    createdAt: now,
    lastSeen: now,
    isOnline: true,
  };

  p2pPublishUser(publicUser, salt, passwordHash);

  return {
    ok: true,
    session: {
      token: `p2p:${username}:${now}`,
      user: publicUser,
    },
  };
}

export async function p2pLoginAccount(params: {
  username: string;
  password: string;
}): Promise<{ ok: true; session: AuthSession } | { ok: false; error: string }> {
  const { username, password } = params;
  const users = readLocalUsers();
  let record = users[username];

  if (!record) {
    // Try fetching from Gun.js decentralized directory (for cross-device APK login)
    const remote = await new Promise<LocalAccountRecord | null>((resolve) => {
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          resolve(null);
        }
      }, 1500);
      try {
        const gun = getGun();
        if (!gun) {
          clearTimeout(timer);
          resolve(null);
          return;
        }
        gun
          .get(gunNamespace)
          .get('users')
          .get(username)
          .once((data: unknown) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            const d = data as Record<string, unknown> | undefined;
            if (d && typeof d.username === 'string' && typeof d.salt === 'string' && typeof d.passwordHash === 'string') {
              resolve({
                username: d.username,
                displayName: typeof d.displayName === 'string' ? d.displayName : d.username,
                avatarColor: typeof d.avatarColor === 'string' ? d.avatarColor : '#0F766E',
                bio: typeof d.bio === 'string' ? d.bio : '',
                salt: d.salt,
                passwordHash: d.passwordHash,
                createdAt: typeof d.createdAt === 'number' ? d.createdAt : Date.now(),
                lastSeen: Date.now(),
              });
            } else {
              resolve(null);
            }
          });
      } catch {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve(null);
        }
      }
    });
    if (remote) {
      record = remote;
      users[username] = remote;
      writeLocalUsers(users);
    }
  }

  if (!record) {
    return { ok: false, error: 'Account not found. Switch to Create Account first.' };
  }

  const checkHash = await sha256Hex(`${record.salt}:${password}`);
  if (checkHash !== record.passwordHash) {
    return { ok: false, error: 'Incorrect password. Please try again.' };
  }

  const now = Date.now();
  record.lastSeen = now;
  users[username] = record;
  writeLocalUsers(users);

  const publicUser: PublicUser = {
    username: record.username,
    displayName: record.displayName,
    avatarColor: record.avatarColor,
    bio: record.bio || '',
    createdAt: record.createdAt,
    lastSeen: now,
    isOnline: true,
  };
  p2pPublishHeartbeat(publicUser);

  return {
    ok: true,
    session: {
      token: `p2p:${username}:${now}`,
      user: publicUser,
    },
  };
}

export function p2pPublishUser(user: PublicUser, salt?: string, passwordHash?: string) {
  try {
    const gun = getGun();
    if (!gun) return;
    const payload: Record<string, unknown> = {
      username: user.username,
      displayName: user.displayName,
      avatarColor: user.avatarColor,
      bio: user.bio || '',
      createdAt: user.createdAt,
      lastSeen: Date.now(),
    };
    if (salt && passwordHash) {
      payload.salt = salt;
      payload.passwordHash = passwordHash;
    }
    gun.get(gunNamespace).get('users').get(user.username).put(payload);
  } catch {
    // ignore relay errors
  }
}

export function p2pUpdateLocalProfile(user: PublicUser) {
  const users = readLocalUsers();
  if (users[user.username]) {
    users[user.username] = {
      ...users[user.username],
      displayName: user.displayName,
      bio: user.bio,
      avatarColor: user.avatarColor,
      lastSeen: Date.now(),
    };
    writeLocalUsers(users);
  }
  p2pPublishHeartbeat(user);
}

let localBeatSeq = Date.now();

export function p2pPublishHeartbeat(user: PublicUser) {
  try {
    const gun = getGun();
    if (!gun) return;
    const now = Date.now();
    localBeatSeq = Math.max(localBeatSeq + 1, now);
    const payload = {
      username: user.username,
      displayName: user.displayName,
      avatarColor: user.avatarColor,
      bio: user.bio || '',
      createdAt: user.createdAt || now,
      lastSeen: now,
      beatSeq: localBeatSeq,
      status: 'online',
    };
    const root = gun.get(gunNamespace);
    root.get('users').get(user.username).put(payload);
    // Dedicated lightweight live presence node so cloned apps & fresh peers discover online users fast
    root.get('online_now').get(user.username).put(payload);
  } catch {
    // ignore
  }
}

export function p2pPublishOffline(user: PublicUser) {
  try {
    const gun = getGun();
    if (!gun) return;
    const now = Date.now();
    localBeatSeq = Math.max(localBeatSeq + 1, now);
    const payload = {
      username: user.username,
      displayName: user.displayName,
      avatarColor: user.avatarColor,
      bio: user.bio || '',
      lastSeen: now,
      beatSeq: localBeatSeq,
      status: 'offline',
    };
    const root = gun.get(gunNamespace);
    root.get('users').get(user.username).put(payload);
    root.get('online_now').get(user.username).put(payload);
  } catch {
    // ignore
  }
}

export function p2pGetLocalPublicUsers(): PublicUser[] {
  const map = readLocalUsers();
  const now = Date.now();
  return Object.values(map).map((r) => ({
    username: r.username,
    displayName: r.displayName,
    avatarColor: r.avatarColor,
    bio: r.bio || '',
    createdAt: r.createdAt,
    lastSeen: r.lastSeen,
    isOnline: now - r.lastSeen < 75_000,
  }));
}

function parseGunUserRecord(data: Record<string, unknown> | undefined): PublicUser | null {
  if (!data || typeof data.username !== 'string' || !data.username.trim()) return null;
  const lastSeen = typeof data.lastSeen === 'number' ? data.lastSeen : 0;
  const status = data.status === 'offline' ? 'offline' : 'online';
  const beatSeq = typeof data.beatSeq === 'number' ? data.beatSeq : lastSeen;
  const isRecent = Date.now() - lastSeen < 75_000;
  return {
    username: data.username.trim().toLowerCase(),
    displayName: typeof data.displayName === 'string' && data.displayName ? data.displayName : data.username,
    avatarColor: typeof data.avatarColor === 'string' && data.avatarColor ? data.avatarColor : '#0F766E',
    bio: typeof data.bio === 'string' ? data.bio : '',
    createdAt: typeof data.createdAt === 'number' ? data.createdAt : lastSeen,
    lastSeen,
    beatSeq,
    status,
    isOnline: status !== 'offline' && isRecent,
  };
}

export function p2pSubscribeUsers(onUser: (user: PublicUser) => void): () => void {
  try {
    const gun = getGun();
    if (!gun) return () => undefined;
    const root = gun.get(gunNamespace);
    const usersNode = root.get('users');
    const onlineNode = root.get('online_now');

    const handleRecord = (data: Record<string, unknown> | undefined) => {
      const parsed = parseGunUserRecord(data);
      if (parsed) onUser(parsed);
    };

    usersNode.map().on(handleRecord);
    onlineNode.map().on(handleRecord);

    return () => {
      try { usersNode.map().off(); } catch { /* ignore */ }
      try { onlineNode.map().off(); } catch { /* ignore */ }
    };
  } catch {
    return () => undefined;
  }
}

export function p2pForceRefreshUsers(onUser: (user: PublicUser) => void) {
  try {
    const gun = getGun();
    if (!gun) return;
    const root = gun.get(gunNamespace);
    root.get('online_now').map().once((data: unknown) => {
      const parsed = parseGunUserRecord(data as Record<string, unknown> | undefined);
      if (parsed) onUser(parsed);
    });
    root.get('users').map().once((data: unknown) => {
      const parsed = parseGunUserRecord(data as Record<string, unknown> | undefined);
      if (parsed) onUser(parsed);
    });
  } catch {
    // ignore
  }
}

export interface DmInboxPing {
  roomId: string;
  sender: string;
  senderName: string;
  senderColor: string;
  preview: string;
  timestamp: number;
}

export function p2pNotifyDmInbox(recipientUsername: string, ping: DmInboxPing) {
  try {
    const gun = getGun();
    if (!gun) return;
    const key = recipientUsername.trim().toLowerCase();
    if (!key) return;
    gun.get(gunNamespace).get('inbox').get(key).get(ping.roomId).put({
      roomId: ping.roomId,
      sender: ping.sender,
      senderName: ping.senderName,
      senderColor: ping.senderColor,
      preview: ping.preview.slice(0, 120),
      timestamp: ping.timestamp,
    });
  } catch {
    // ignore
  }
}

export function p2pSubscribeDmInbox(
  myUsername: string,
  onPing: (ping: DmInboxPing) => void
): () => void {
  try {
    const gun = getGun();
    if (!gun) return () => undefined;
    const key = myUsername.trim().toLowerCase();
    if (!key) return () => undefined;
    const node = gun.get(gunNamespace).get('inbox').get(key);
    node.map().on((data) => {
      if (!data || typeof data.roomId !== 'string' || typeof data.sender !== 'string') return;
      if (data.sender === key) return;
      onPing({
        roomId: data.roomId,
        sender: data.sender,
        senderName: typeof data.senderName === 'string' ? data.senderName : data.sender,
        senderColor: typeof data.senderColor === 'string' ? data.senderColor : '#0F766E',
        preview: typeof data.preview === 'string' ? data.preview : '',
        timestamp: typeof data.timestamp === 'number' ? data.timestamp : Date.now(),
      });
    });
    return () => {
      try { node.map().off(); } catch { /* ignore */ }
    };
  } catch {
    return () => undefined;
  }
}

// --- Local persistent rooms & messages for instant offline-first APK experience ---
export function getDefaultGlobalRoom(): ChatRoom {
  const now = Date.now();
  return {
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
    lastMessagePreview: 'Say hello to start chatting.',
    lastMessageSender: '',
  };
}

export function p2pLoadRooms(): ChatRoom[] {
  try {
    const raw = localStorage.getItem(LOCAL_ROOMS_KEY);
    const list = raw ? (JSON.parse(raw) as ChatRoom[]) : [];
    const hasGlobal = list.some((r) => r.id === GLOBAL_ROOM_ID);
    return hasGlobal ? list : [getDefaultGlobalRoom(), ...list];
  } catch {
    return [getDefaultGlobalRoom()];
  }
}

export function p2pSaveRooms(rooms: ChatRoom[]) {
  try {
    localStorage.setItem(LOCAL_ROOMS_KEY, JSON.stringify(rooms));
  } catch {
    // ignore
  }
}

export function p2pPublishGroup(room: ChatRoom) {
  if (room.isPrivate) return;
  try {
    const gun = getGun();
    if (!gun) return;
    gun.get(gunNamespace).get('groups').get(room.id).put({
      id: room.id,
      type: room.type,
      name: room.name,
      description: room.description,
      avatarColor: room.avatarColor,
      isPrivate: room.isPrivate,
      createdBy: room.createdBy,
      membersJson: JSON.stringify(room.members),
      createdAt: room.createdAt,
      lastMessageAt: room.lastMessageAt,
      lastMessagePreview: room.lastMessagePreview,
      lastMessageSender: room.lastMessageSender,
    });
  } catch {
    // ignore
  }
}

export function p2pSubscribeGroups(onRoom: (room: ChatRoom) => void): () => void {
  try {
    const gun = getGun();
    if (!gun) return () => undefined;
    const node = gun.get(gunNamespace).get('groups');
    node.map().on((data) => {
      if (!data || typeof data.id !== 'string' || typeof data.name !== 'string') return;
      let members: string[] = [];
      try {
        if (typeof data.membersJson === 'string') members = JSON.parse(data.membersJson);
      } catch {
        members = [];
      }
      onRoom({
        id: data.id,
        type: 'group',
        name: data.name,
        description: typeof data.description === 'string' ? data.description : '',
        avatarColor: typeof data.avatarColor === 'string' ? data.avatarColor : '#0369A1',
        isPrivate: Boolean(data.isPrivate),
        createdBy: typeof data.createdBy === 'string' ? data.createdBy : '',
        members: Array.isArray(members) ? members : [],
        createdAt: typeof data.createdAt === 'number' ? data.createdAt : Date.now(),
        lastMessageAt: typeof data.lastMessageAt === 'number' ? data.lastMessageAt : Date.now(),
        lastMessagePreview: typeof data.lastMessagePreview === 'string' ? data.lastMessagePreview : '',
        lastMessageSender: typeof data.lastMessageSender === 'string' ? data.lastMessageSender : '',
      });
    });
    return () => {
      try { node.map().off(); } catch { /* ignore */ }
    };
  } catch {
    return () => undefined;
  }
}

export function p2pLoadMessagesMap(): Record<string, ChatMessage[]> {
  try {
    const raw = localStorage.getItem(LOCAL_MSGS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, ChatMessage[]>) : {};
  } catch {
    return {};
  }
}

export function p2pSaveMessagesMap(map: Record<string, ChatMessage[]>) {
  try {
    // Cap cached messages per room to protect mobile storage quota
    const trimmed: Record<string, ChatMessage[]> = {};
    for (const [k, v] of Object.entries(map)) {
      trimmed[k] = v.slice(-150);
    }
    localStorage.setItem(LOCAL_MSGS_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore
  }
}

// Mirror a message to the decentralized Gun.js graph so standalone APK / GitHub Pages peers sync directly
export function broadcastToGunMesh(message: ChatMessage) {
  try {
    const gun = getGun();
    if (!gun) return;
    gun
      .get(gunNamespace)
      .get('rooms')
      .get(message.roomId)
      .get('messages')
      .get(message.id)
      .put({
        id: message.id,
        roomId: message.roomId,
        sender: message.sender,
        senderName: message.senderName,
        senderColor: message.senderColor,
        text: message.text,
        timestamp: message.timestamp,
        kind: message.kind || 'text',
        imageData: message.imageData || '',
        audioData: message.audioData || '',
        audioDuration: message.audioDuration || 0,
        editedAt: message.editedAt || 0,
        deleted: Boolean(message.deleted),
        reactionsJson: JSON.stringify(message.reactions || {}),
        replyToJson: message.replyTo ? JSON.stringify(message.replyTo) : '',
        transport: 'p2p',
      });
  } catch {
    // Gun relay failures never block local or IndexedDB messaging
  }
}

// Subscribe to incoming Gun.js P2P messages for a room
export function subscribeGunRoom(roomId: string, onMessage: (msg: ChatMessage) => void): () => void {
  try {
    const gun = getGun();
    if (!gun) return () => undefined;
    const node = gun.get(gunNamespace).get('rooms').get(roomId).get('messages');
    const handler = (data: Record<string, unknown> | undefined) => {
      if (!data || typeof data.id !== 'string' || typeof data.sender !== 'string') return;
      let reactions: Record<string, string[]> = {};
      let replyTo: ChatMessage['replyTo'];
      try {
        if (typeof data.reactionsJson === 'string' && data.reactionsJson) {
          reactions = JSON.parse(data.reactionsJson);
        }
      } catch {
        reactions = {};
      }
      try {
        if (typeof data.replyToJson === 'string' && data.replyToJson) {
          replyTo = JSON.parse(data.replyToJson);
        }
      } catch {
        replyTo = undefined;
      }
      const kind: ChatMessage['kind'] =
        data.kind === 'image' || data.kind === 'audio' ? data.kind : 'text';
      onMessage({
        id: data.id,
        roomId,
        sender: data.sender,
        senderName: typeof data.senderName === 'string' ? data.senderName : data.sender,
        senderColor: typeof data.senderColor === 'string' ? data.senderColor : '#0F766E',
        text: typeof data.text === 'string' ? data.text : '',
        timestamp: typeof data.timestamp === 'number' ? data.timestamp : Date.now(),
        kind,
        imageData: typeof data.imageData === 'string' && data.imageData ? data.imageData : undefined,
        audioData: typeof data.audioData === 'string' && data.audioData ? data.audioData : undefined,
        audioDuration: typeof data.audioDuration === 'number' && data.audioDuration > 0 ? data.audioDuration : undefined,
        editedAt: typeof data.editedAt === 'number' && data.editedAt > 0 ? data.editedAt : undefined,
        deleted: Boolean(data.deleted),
        replyTo,
        reactions,
        synced: true,
        transport: 'p2p',
      });
    };
    node.map().on(handler);
    return () => {
      try {
        node.map().off();
      } catch {
        // ignore
      }
    };
  } catch {
    return () => undefined;
  }
}

// Direct browser-to-browser WebRTC DataChannel manager (zero server storage once connected)
type SignalSender = (toUser: string, signal: Record<string, unknown>) => void;
type DataHandler = (fromUser: string, payload: Record<string, unknown>) => void;
type PeerStateHandler = (peers: string[]) => void;

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export class WebRTCMesh {
  private pcs = new Map<string, RTCPeerConnection>();
  private channels = new Map<string, RTCDataChannel>();
  private openPeers = new Set<string>();
  private sendSignal: SignalSender;
  private onData: DataHandler;
  private onPeersChange: PeerStateHandler;

  constructor(sendSignal: SignalSender, onData: DataHandler, onPeersChange: PeerStateHandler) {
    this.sendSignal = sendSignal;
    this.onData = onData;
    this.onPeersChange = onPeersChange;
  }

  private emitPeers() {
    this.onPeersChange(Array.from(this.openPeers));
  }

  private setupChannel(peerUsername: string, ch: RTCDataChannel) {
    this.channels.set(peerUsername, ch);
    ch.onopen = () => {
      this.openPeers.add(peerUsername);
      this.emitPeers();
    };
    ch.onclose = () => {
      this.openPeers.delete(peerUsername);
      this.channels.delete(peerUsername);
      this.emitPeers();
    };
    ch.onmessage = (evt) => {
      try {
        const parsed = JSON.parse(String(evt.data));
        this.onData(peerUsername, parsed);
      } catch {
        // ignore malformed packet
      }
    };
  }

  private getOrCreatePC(peerUsername: string): RTCPeerConnection {
    let pc = this.pcs.get(peerUsername);
    if (pc) return pc;
    pc = new RTCPeerConnection(RTC_CONFIG);
    this.pcs.set(peerUsername, pc);

    pc.onicecandidate = (evt) => {
      if (evt.candidate) {
        this.sendSignal(peerUsername, { type: 'candidate', candidate: evt.candidate });
      }
    };
    pc.ondatachannel = (evt) => {
      this.setupChannel(peerUsername, evt.channel);
    };
    pc.onconnectionstatechange = () => {
      if (pc?.connectionState === 'failed' || pc?.connectionState === 'closed' || pc?.connectionState === 'disconnected') {
        this.openPeers.delete(peerUsername);
        this.emitPeers();
      }
    };
    return pc;
  }

  async connectToPeer(peerUsername: string) {
    if (typeof RTCPeerConnection === 'undefined') return;
    if (this.openPeers.has(peerUsername) || this.pcs.has(peerUsername)) return;
    try {
      const pc = this.getOrCreatePC(peerUsername);
      const ch = pc.createDataChannel('pingmesh-dm', { ordered: true });
      this.setupChannel(peerUsername, ch);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.sendSignal(peerUsername, { type: 'offer', sdp: offer });
    } catch {
      // Fall back silently to relay WebSocket
    }
  }

  async handleSignal(fromUser: string, signal: Record<string, unknown>) {
    if (typeof RTCPeerConnection === 'undefined') return;
    try {
      const pc = this.getOrCreatePC(fromUser);
      if (signal.type === 'offer' && signal.sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp as RTCSessionDescriptionInit));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.sendSignal(fromUser, { type: 'answer', sdp: answer });
      } else if (signal.type === 'answer' && signal.sdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp as RTCSessionDescriptionInit));
      } else if (signal.type === 'candidate' && signal.candidate) {
        await pc.addIceCandidate(new RTCIceCandidate(signal.candidate as RTCIceCandidateInit));
      }
    } catch {
      // ignore negotiation races
    }
  }

  sendDirect(peerUsername: string, payload: Record<string, unknown>): boolean {
    const ch = this.channels.get(peerUsername);
    if (ch && ch.readyState === 'open') {
      try {
        ch.send(JSON.stringify(payload));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  isPeerConnected(peerUsername: string): boolean {
    return this.openPeers.has(peerUsername);
  }

  destroy() {
    for (const ch of this.channels.values()) {
      try { ch.close(); } catch { /* ignore */ }
    }
    for (const pc of this.pcs.values()) {
      try { pc.close(); } catch { /* ignore */ }
    }
    this.channels.clear();
    this.pcs.clear();
    this.openPeers.clear();
  }
}
