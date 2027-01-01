import React, { useState } from 'react';
import {
  X,
  Bell,
  Volume2,
  VolumeX,
  Download,
  Plus,
  Trash2,
  Copy,
  Check,
  LogOut,
  Smartphone,
  Upload,
} from 'lucide-react';
import {
  AVATAR_PALETTE,
  type NetworkStatus,
  type PublicUser,
} from '../types';
import { Avatar } from './Avatar';
import {
  getNotificationPermission,
  playMessageChime,
  requestBrowserNotificationPermission,
} from '../lib/notifications';
import { usePWAInstall } from '../lib/usePWAInstall';
import { dbExportSnapshot, dbImportSnapshot } from '../lib/db';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  me: PublicUser;
  muted: boolean;
  onToggleMute: () => void;
  networkStatus: NetworkStatus;
  relays: string[];
  onSaveRelays: (relays: string[]) => void;
  onUpdateProfile: (payload: {
    displayName: string;
    bio: string;
    avatarColor: string;
  }) => Promise<void>;
  onLogout: () => void;
}

const CAPACITOR_CMD = `npm install @capacitor/core @capacitor/cli @capacitor/android
npx cap init PingMesh com.pingmesh.chat --web-dir=dist
npm run build
npx cap add android && npx cap sync && npx cap open android`;

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  me,
  muted,
  onToggleMute,
  networkStatus,
  relays,
  onSaveRelays,
  onUpdateProfile,
  onLogout,
}) => {
  const [tab, setTab] = useState<'profile' | 'alerts' | 'network'>('profile');
  const [displayName, setDisplayName] = useState(me.displayName);
  const [bio, setBio] = useState(me.bio || '');
  const [avatarColor, setAvatarColor] = useState(me.avatarColor);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const [newRelay, setNewRelay] = useState('');
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission()
  );
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const importInputRef = React.useRef<HTMLInputElement | null>(null);

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  if (!open) return null;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onUpdateProfile({ displayName: displayName.trim() || me.username, bio: bio.trim(), avatarColor });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const handleAddRelay = () => {
    const clean = newRelay.trim();
    if (!clean.startsWith('http://') && !clean.startsWith('https://')) return;
    if (!relays.includes(clean)) {
      onSaveRelays([...relays, clean]);
    }
    setNewRelay('');
  };

  const handleEnableNotifications = async () => {
    const perm = await requestBrowserNotificationPermission();
    setNotifPerm(perm);
  };

  const handleCopyCmd = () => {
    navigator.clipboard?.writeText(CAPACITOR_CMD).catch(() => undefined);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 2000);
  };

  const handleExportBackup = async () => {
    try {
      const snapshot = await dbExportSnapshot();
      const blob = new Blob([JSON.stringify(snapshot)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pingmesh-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupStatus(`Exported ${snapshot.messages.length} messages.`);
      setTimeout(() => setBackupStatus(null), 3500);
    } catch {
      setBackupStatus('Could not export backup.');
      setTimeout(() => setBackupStatus(null), 3500);
    }
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const count = await dbImportSnapshot(parsed);
      setBackupStatus(`Restored ${count} messages. Reloading...`);
      setTimeout(() => window.location.reload(), 900);
    } catch {
      setBackupStatus('Invalid backup JSON file.');
      setTimeout(() => setBackupStatus(null), 3500);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg bg-white dark:bg-[#121922] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl max-h-[88dvh] flex flex-col shadow-xl pb-safe"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
            Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="h-9 w-9 flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Segmented Tabs */}
        <div className="px-5 pt-4">
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl">
            {(
              [
                { id: 'profile', label: 'Profile' },
                { id: 'alerts', label: 'Alerts & App' },
                { id: 'network', label: 'P2P & APK' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  tab === t.id
                    ? 'bg-white dark:bg-[#1C2530] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-5 overflow-y-auto chat-scroll flex-1 space-y-5">
          {tab === 'profile' && (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="flex items-center gap-4">
                <Avatar name={displayName || me.username} color={avatarColor} size="lg" />
                <div>
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {displayName || me.username}
                  </p>
                  <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    @{me.username}
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Display name
                </label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={36}
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Bio / Status line
                </label>
                <input
                  type="text"
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  maxLength={120}
                  placeholder="Hey there, I am using PingMesh."
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                />
              </div>

              <div>
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                  Avatar color
                </span>
                <div className="flex flex-wrap gap-2">
                  {AVATAR_PALETTE.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setAvatarColor(c)}
                      className={`h-7 w-7 rounded-full ${
                        avatarColor === c
                          ? 'ring-2 ring-offset-2 ring-teal-600 dark:ring-offset-[#121922]'
                          : ''
                      }`}
                      style={{ backgroundColor: c }}
                      aria-label={`Select color ${c}`}
                    />
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={onLogout}
                  className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors"
                >
                  <LogOut className="h-4 w-4" />
                  Sign out
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 h-10 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium transition-colors"
                >
                  {savedNotice ? 'Saved' : saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          )}

          {tab === 'alerts' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4 py-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-start gap-3">
                  {muted ? (
                    <VolumeX className="h-5 w-5 text-slate-400 mt-0.5" />
                  ) : (
                    <Volume2 className="h-5 w-5 text-teal-700 dark:text-teal-400 mt-0.5" />
                  )}
                  <div>
                    <p className="text-sm font-medium text-slate-900 dark:text-white">
                      Message chime sound
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Instant synthesized tone whenever a new message arrives.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => playMessageChime(false)}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                  >
                    Test
                  </button>
                  <button
                    type="button"
                    onClick={onToggleMute}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                      muted
                        ? 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
                        : 'bg-teal-700 text-white'
                    }`}
                  >
                    {muted ? 'Muted' : 'On'}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 py-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-start gap-3">
                  <Bell className="h-5 w-5 text-teal-700 dark:text-teal-400 mt-0.5" />
                  <div>
                    <p className="text-sm font-medium text-slate-900 dark:text-white">
                      Background notifications
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {notifPerm === 'granted'
                        ? 'Enabled for background message alerts.'
                        : notifPerm === 'denied'
                        ? 'Blocked in browser settings.'
                        : notifPerm === 'unsupported'
                        ? 'Not supported on this device browser.'
                        : 'Get alerted even when PingMesh is minimized.'}
                    </p>
                  </div>
                </div>
                {notifPerm === 'default' && (
                  <button
                    type="button"
                    onClick={handleEnableNotifications}
                    className="px-3.5 py-2 text-xs font-medium bg-teal-700 hover:bg-teal-800 text-white rounded-lg whitespace-nowrap"
                  >
                    Enable Alerts
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-4 py-3">
                <div className="flex items-start gap-3">
                  <Smartphone className="h-5 w-5 text-teal-700 dark:text-teal-400 mt-0.5" />
                  <div>
                    <p className="text-sm font-medium text-slate-900 dark:text-white">
                      Install as mobile / desktop app
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {isInstalled
                        ? 'Already installed on this device.'
                        : 'Opens standalone like a native APK with offline caching.'}
                    </p>
                  </div>
                </div>
                {!isInstalled && isInstallable && (
                  <button
                    type="button"
                    onClick={install}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-teal-700 hover:bg-teal-800 text-white rounded-lg whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Install
                  </button>
                )}
                {!isInstalled && !isInstallable && isIOS && (
                  <button
                    type="button"
                    onClick={() => setShowIOSGuide((v) => !v)}
                    className="px-3 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    iOS Guide
                  </button>
                )}
              </div>

              {showIOSGuide && (
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  1. Tap the <strong>Share</strong> button in Safari.<br />
                  2. Scroll down and select <strong>Add to Home Screen</strong>.
                </div>
              )}
            </div>
          )}

          {tab === 'network' && (
            <div className="space-y-5">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Architecture</span>
                  <span className="font-medium text-teal-700 dark:text-teal-400">
                    Serverless P2P · No Backend
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Gun.js relay peers</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                    {networkStatus.relayUrls.length} configured
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Users seen online</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                    {networkStatus.onlineCount} / {networkStatus.totalUsers}
                  </span>
                </div>
              </div>

              {/* Gun.js relay peers */}
              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Gun.js P2P relay peers
                </p>
                <div className="space-y-1.5">
                  {relays.map((url) => (
                    <div
                      key={url}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono"
                    >
                      <span className="truncate text-slate-700 dark:text-slate-300">{url}</span>
                      <button
                        type="button"
                        onClick={() => onSaveRelays(relays.filter((r) => r !== url))}
                        className="text-slate-400 hover:text-rose-500 shrink-0"
                        aria-label={`Remove ${url}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={newRelay}
                    onChange={(e) => setNewRelay(e.target.value)}
                    placeholder="https://your-relay.onrender.com/gun"
                    className="flex-1 h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-teal-600/40"
                  />
                  <button
                    type="button"
                    onClick={handleAddRelay}
                    className="h-10 px-3 rounded-lg bg-slate-900 dark:bg-teal-700 text-white text-xs font-medium inline-flex items-center gap-1"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                </div>
              </div>

              {/* Offline Backup Export / Restore */}
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Local chat backup (IndexedDB)
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Save all rooms, photos, and voice notes to a JSON file before uninstalling or switching phones.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleExportBackup}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Backup
                  </button>
                  <button
                    type="button"
                    onClick={() => importInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Restore Backup
                  </button>
                  <input
                    ref={importInputRef}
                    type="file"
                    accept="application/json,.json"
                    onChange={handleImportBackup}
                    className="hidden"
                  />
                </div>
                {backupStatus && (
                  <p className="text-xs font-medium text-teal-700 dark:text-teal-400">
                    {backupStatus}
                  </p>
                )}
              </div>

              {/* GitHub + APK Export Instructions */}
              <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Automated GitHub Actions APK
                  </p>
                  <button
                    type="button"
                    onClick={handleCopyCmd}
                    className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline"
                  >
                    {copiedCmd ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedCmd ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Push this repo to GitHub and GitHub Actions automatically builds the full native Android APK (<strong>PingMesh-Android-APK</strong>). To build locally on your PC:
                </p>
                <pre className="p-3 rounded-xl bg-slate-900 text-slate-100 text-[11px] font-mono overflow-x-auto leading-relaxed">
                  {CAPACITOR_CMD}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
