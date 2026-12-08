import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';

const HAPTICS_KEY = 'sudoku_haptics_enabled';

class HapticsService {
  private enabled: boolean = true;

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem(HAPTICS_KEY);
        if (saved !== null) {
          const parsed = JSON.parse(saved) as unknown;
          if (typeof parsed === 'boolean') {
            this.enabled = parsed;
          }
        }
      } catch {}
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(val: boolean) {
    this.enabled = val;
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(HAPTICS_KEY, JSON.stringify(val));
      } catch {}
    }
  }

  // 落子轻震 (Light impact)
  public async lightImpact() {
    if (!this.enabled) return;
    try {
      await Haptics.impact({ style: ImpactStyle.Light });
    } catch {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try { navigator.vibrate(12); } catch {}
      }
    }
  }

  // 单元/整行完成中震 (Medium impact)
  public async mediumImpact() {
    if (!this.enabled) return;
    try {
      await Haptics.impact({ style: ImpactStyle.Medium });
    } catch {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try { navigator.vibrate(28); } catch {}
      }
    }
  }

  // 冲突警告震 (Warning notification)
  public async warningNotification() {
    if (!this.enabled) return;
    try {
      await Haptics.notification({ type: NotificationType.Warning });
    } catch {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try { navigator.vibrate([25, 45, 25]); } catch {}
      }
    }
  }

  // 拒绝/阻挡短触 (Selection changed / blocked)
  public async selectionImpact() {
    if (!this.enabled) return;
    try {
      await Haptics.selectionChanged();
    } catch {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try { navigator.vibrate(8); } catch {}
      }
    }
  }
}

export const hapticsService = new HapticsService();
