import { _ } from '../i18n';

type WebGPUNavigator = Navigator & {
  gpu?: { requestAdapter(options: { powerPreference: 'high-performance' }): Promise<object | null> };
};

export class MoonSurfaceEmbed {
  private support: 'unchecked' | 'pending' | 'available' | 'unavailable' = 'unchecked';
  private frame: HTMLIFrameElement | null = null;
  private loaded = false;
  private loadTimer: ReturnType<typeof setTimeout> | null = null;
  private controlsTimer: ReturnType<typeof setTimeout> | null = null;
  private bridgeReady = false;
  private requestedForward = false;
  private sentForward: boolean | null = null;
  private readonly url: URL;

  constructor(source = 'https://antable93.github.io/moon-surface/') {
    this.url = new URL(source);
  }

  private readonly onMessage = (event: MessageEvent<unknown>): void => {
    if (event.origin !== this.url.origin || !this.frame || event.source !== this.frame.contentWindow) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || !('type' in data) || data.type !== 'moon-surface:controls-ready') return;
    if (this.controlsTimer !== null) clearTimeout(this.controlsTimer);
    this.controlsTimer = null;
    this.bridgeReady = true;
    this.sentForward = null;
    this.sendForward();
  };

  update(active: boolean, preload = active, paused = false): boolean {
    if (!active && !preload) {
      this.removeFrame();
      return false;
    }
    if (this.support === 'unchecked') void this.checkSupport();
    if (this.support !== 'available') return false;
    if (!this.frame) {
      const frame = document.createElement('iframe');
      frame.id = 'moon-surface';
      frame.title = _('Yüzey görünümü: temsili, prosedürel arazi');
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
      // Keep switch scanning and all navigation in the parent explorer.
      frame.tabIndex = -1;
      frame.inert = true;
      // visibility:hidden would suspend the embedded renderer's animation loop.
      frame.style.opacity = '0';
      const url = new URL(this.url);
      url.searchParams.set('ui', '0');
      url.searchParams.set('parentOrigin', window.location.origin);
      frame.src = url.href;
      const fail = () => {
        console.error('Moon surface iframe failed to load; keeping the built-in surface.', frame.src);
        this.support = 'unavailable';
        this.removeFrame();
      };
      frame.addEventListener('error', fail);
      frame.addEventListener('load', () => {
        if (this.frame !== frame) return;
        if (this.loadTimer !== null) clearTimeout(this.loadTimer);
        this.loadTimer = null;
        this.loaded = true;
        frame.contentWindow?.postMessage({ type: 'moon-surface:hello' }, this.url.origin);
        if (!this.bridgeReady) this.controlsTimer = setTimeout(() => {
          console.warn('Moon surface input bridge did not respond; publish the Moon renderer update to enable movement.', frame.src);
          this.controlsTimer = null;
        }, 10_000);
      });
      this.frame = frame;
      window.addEventListener('message', this.onMessage);
      this.loadTimer = setTimeout(fail, 30_000);
      document.body.insertBefore(frame, document.getElementById('overlay'));
    }
    const visible = active && this.loaded;
    this.frame.style.opacity = visible ? '1' : '0';
    this.requestedForward = visible && !paused;
    this.sendForward();
    return visible;
  }

  private sendForward(): void {
    if (!this.bridgeReady || !this.frame?.contentWindow || this.sentForward === this.requestedForward) return;
    this.frame.contentWindow.postMessage({
      type: 'moon-surface:key', code: 'KeyW', pressed: this.requestedForward,
    }, this.url.origin);
    this.sentForward = this.requestedForward;
  }

  private removeFrame(): void {
    this.requestedForward = false;
    this.sendForward();
    if (this.loadTimer !== null) clearTimeout(this.loadTimer);
    if (this.controlsTimer !== null) clearTimeout(this.controlsTimer);
    this.loadTimer = null;
    this.controlsTimer = null;
    if (this.frame) window.removeEventListener('message', this.onMessage);
    this.frame?.remove();
    this.frame = null;
    this.loaded = false;
    this.bridgeReady = false;
    this.sentForward = null;
  }

  private async checkSupport(): Promise<void> {
    this.support = 'pending';
    const gpu = (navigator as WebGPUNavigator).gpu;
    if (!gpu) {
      this.support = 'unavailable';
      console.warn('WebGPU is unavailable; keeping the built-in Moon surface.');
      return;
    }
    try {
      const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
      this.support = adapter ? 'available' : 'unavailable';
      if (!adapter) console.warn('No WebGPU adapter is available; keeping the built-in Moon surface.');
    } catch (error) {
      this.support = 'unavailable';
      console.error('Could not check WebGPU support; keeping the built-in Moon surface.', error);
    }
  }
}
