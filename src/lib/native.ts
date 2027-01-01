// Safe Capacitor Native Android Bridge (no hard npm dependency required for web builds!)
interface CapacitorPlugins {
  StatusBar?: {
    setOverlaysWebView(opts: { overlay: boolean }): Promise<void>;
    setBackgroundColor(opts: { color: string }): Promise<void>;
    setStyle(opts: { style: 'DARK' | 'LIGHT' | 'DEFAULT' }): Promise<void>;
  };
  SplashScreen?: {
    hide(opts?: { fadeOutDuration?: number }): Promise<void>;
  };
  Haptics?: {
    impact(opts?: { style?: 'LIGHT' | 'MEDIUM' | 'HEAVY' }): Promise<void>;
    notification(opts?: { type?: 'SUCCESS' | 'WARNING' | 'ERROR' }): Promise<void>;
  };
  App?: {
    addListener(
      eventName: 'backButton',
      cb: (data: { canGoBack: boolean }) => void
    ): Promise<{ remove: () => Promise<void> }>;
    exitApp(): Promise<void>;
  };
  LocalNotifications?: {
    requestPermissions(): Promise<{ display: string }>;
    schedule(opts: {
      notifications: Array<{
        id: number;
        title: string;
        body: string;
        schedule?: { at: Date };
        extra?: Record<string, unknown>;
      }>;
    }): Promise<void>;
  };
  Share?: {
    share(opts: { title?: string; text?: string; url?: string }): Promise<void>;
  };
}

interface CapacitorWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: CapacitorPlugins;
  };
}

function getCap(): { isNative: boolean; plugins: CapacitorPlugins } {
  if (typeof window === 'undefined') return { isNative: false, plugins: {} };
  const cap = (window as CapacitorWindow).Capacitor;
  return {
    isNative: Boolean(cap?.isNativePlatform?.()),
    plugins: cap?.Plugins || {},
  };
}

export function isNativeAndroidApp(): boolean {
  return getCap().isNative;
}

export async function nativeInit(isDark: boolean): Promise<void> {
  const { isNative, plugins } = getCap();
  if (!isNative) return;
  try {
    await plugins.StatusBar?.setOverlaysWebView({ overlay: false });
    await plugins.StatusBar?.setBackgroundColor({ color: isDark ? '#0B1117' : '#0F766E' });
    await plugins.StatusBar?.setStyle({ style: 'DARK' });
  } catch {
    // ignore
  }
  try {
    await plugins.SplashScreen?.hide({ fadeOutDuration: 220 });
  } catch {
    // ignore
  }
  try {
    await plugins.LocalNotifications?.requestPermissions();
  } catch {
    // ignore
  }
}

export async function nativeSyncStatusBar(isDark: boolean): Promise<void> {
  const { isNative, plugins } = getCap();
  if (!isNative) return;
  try {
    await plugins.StatusBar?.setBackgroundColor({ color: isDark ? '#0B1117' : '#0F766E' });
    await plugins.StatusBar?.setStyle({ style: 'DARK' });
  } catch {
    // ignore
  }
}

export function nativeHaptic(level: 'light' | 'medium' | 'success' = 'light'): void {
  const { isNative, plugins } = getCap();
  if (isNative) {
    try {
      if (level === 'success') {
        plugins.Haptics?.notification({ type: 'SUCCESS' }).catch(() => undefined);
      } else {
        plugins.Haptics?.impact({ style: level === 'medium' ? 'MEDIUM' : 'LIGHT' }).catch(
          () => undefined
        );
      }
      return;
    } catch {
      // fall back to navigator.vibrate
    }
  }
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(level === 'medium' ? 18 : 10);
    } catch {
      // ignore
    }
  }
}

export function nativeRegisterBackButton(handler: () => boolean): () => void {
  const { isNative, plugins } = getCap();
  if (!isNative || !plugins.App) return () => undefined;
  let removeFn: (() => Promise<void>) | null = null;
  let cancelled = false;

  plugins.App.addListener('backButton', () => {
    const handled = handler();
    if (!handled) {
      plugins.App?.exitApp().catch(() => undefined);
    }
  })
    .then((sub) => {
      if (cancelled) sub.remove().catch(() => undefined);
      else removeFn = () => sub.remove();
    })
    .catch(() => undefined);

  return () => {
    cancelled = true;
    removeFn?.().catch(() => undefined);
  };
}

let notifIdCounter = 100;
export async function nativeSendNotification(title: string, body: string): Promise<boolean> {
  const { isNative, plugins } = getCap();
  if (!isNative || !plugins.LocalNotifications) return false;
  try {
    notifIdCounter = (notifIdCounter + 1) % 900000;
    await plugins.LocalNotifications.schedule({
      notifications: [
        {
          id: notifIdCounter,
          title,
          body: body.slice(0, 140),
          schedule: { at: new Date(Date.now() + 100) },
        },
      ],
    });
    return true;
  } catch {
    return false;
  }
}

export async function nativeShareText(title: string, text: string): Promise<boolean> {
  const { isNative, plugins } = getCap();
  if (isNative && plugins.Share) {
    try {
      await plugins.Share.share({ title, text });
      return true;
    } catch {
      return false;
    }
  }
  if (typeof navigator !== 'undefined' && navigator.share) {
    try {
      await navigator.share({ title, text });
      return true;
    } catch {
      return false;
    }
  }
  try {
    await navigator.clipboard?.writeText(text);
    return true;
  } catch {
    return false;
  }
}
