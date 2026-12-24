export class ExplorerAudio {
  private readonly music: HTMLAudioElement;
  private readonly whoosh: HTMLAudioElement;
  private unlocked = false;
  private musicAttempt = 0;
  private musicPending = false;
  private flight: object | null = null;
  private playedFlight: object | null = null;
  private pausedWhoosh = false;

  constructor(musicUrl: string, whooshUrl: string, private enabled: boolean) {
    this.music = new Audio(musicUrl);
    this.music.loop = true;
    this.music.preload = 'none';
    this.music.volume = 0.025;
    this.whoosh = new Audio(whooshUrl);
    this.whoosh.preload = 'none';
    this.whoosh.volume = 0.2;
    this.music.addEventListener('error', () => console.warn('Exploration music could not be loaded', this.music.error));
    this.whoosh.addEventListener('error', () => console.warn('Travel sound could not be loaded', this.whoosh.error));
  }

  start(): void {
    this.unlocked = true;
    if (!this.enabled || !this.music.paused || this.musicPending) return;
    this.musicPending = true;
    const attempt = ++this.musicAttempt;
    void this.music.play().catch((error: unknown) => {
      if (attempt === this.musicAttempt) console.warn('Exploration music could not be played', error);
    }).finally(() => {
      if (attempt === this.musicAttempt) this.musicPending = false;
    });
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.musicAttempt++;
      this.musicPending = false;
      this.music.pause();
      this.stopWhoosh();
    }
  }

  update(flight: object | null, speaking: boolean, paused: boolean, dt: number): void {
    const blend = Math.min(1, Math.max(0, dt) * 4);
    this.music.volume += ((speaking ? 0.006 : 0.025) - this.music.volume) * blend;
    this.whoosh.volume += ((speaking ? 0.035 : 0.2) - this.whoosh.volume) * blend;

    if (flight !== this.flight) {
      this.stopWhoosh();
      this.flight = flight;
      this.playedFlight = null;
    }
    if (!this.enabled || !this.unlocked || !flight) return;
    if (paused) {
      if (!this.whoosh.paused) {
        this.whoosh.pause();
        this.pausedWhoosh = true;
      }
    } else if (this.playedFlight !== flight || this.pausedWhoosh) {
      this.playedFlight = flight;
      this.pausedWhoosh = false;
      void this.whoosh.play().catch((error: unknown) => {
        if (this.enabled && this.flight === flight) console.warn('Travel sound could not be played', error);
      });
    }
  }

  private stopWhoosh(): void {
    this.whoosh.pause();
    this.whoosh.currentTime = 0;
    this.pausedWhoosh = false;
  }
}
