import Gun from 'gun/gun';
import 'gun/sea';
import 'gun/lib/webrtc';
import type { ChatMessage } from '../types';

const RELAYS_KEY = 'pingmesh_custom_relays_v1';

export const DEFAULT_GUN_RELAYS = [
  'https://gun-manhattan.herokuapp.com/gun',
  'https://peer.wallie.io/gun',
];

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
        transport: 'p2p',
      });
  } catch {
    // Gun relay failures never block local or WebSocket messaging
  }
}

// Subscribe to incoming Gun.js P2P messages for a room
export function subscribeGunRoom(roomId: string, onMessage: (msg: ChatMessage) => void): () => void {
  try {
    const gun = getGun();
    if (!gun) return () => undefined;
    const node = gun.get(gunNamespace).get('rooms').get(roomId).get('messages');
    const handler = (data: Record<string, unknown> | undefined) => {
      if (!data || typeof data.id !== 'string' || typeof data.text !== 'string') return;
      if (typeof data.sender !== 'string') return;
      onMessage({
        id: data.id,
        roomId,
        sender: data.sender,
        senderName: typeof data.senderName === 'string' ? data.senderName : data.sender,
        senderColor: typeof data.senderColor === 'string' ? data.senderColor : '#0F766E',
        text: data.text,
        timestamp: typeof data.timestamp === 'number' ? data.timestamp : Date.now(),
        reactions: {},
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

// Best-effort decentralized username check via Gun.js (~@username) with fast timeout
export function checkUsernameOnGun(username: string, timeoutMs = 1500): Promise<boolean> {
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
      gun.get(`~@${username}`).once((data: unknown) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(Boolean(data && typeof data === 'object'));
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
