import type { TourDef } from '../data/tours';

export interface SentenceTiming {
  start: number;
  end: number;
  text: string;
}

export interface StepTiming {
  hash?: string;
  duration: number;
  sentences: SentenceTiming[];
}

export interface TourManifest {
  steps: Record<string, StepTiming>;
}

const CACHE_NAME = 'yeits-tour-audio-v1';
const REQUEST_TIMEOUT_MS = 8000;

export class TourAudioCache {
  private cache: Promise<Cache | null> | null = null;

  manifestUrl(locale: string, tourId: string): string {
    return `${import.meta.env.BASE_URL}tours/${locale}/${tourId}.json`;
  }

  audioUrl(locale: string, tourId: string, stepId: string, hash?: string): string {
    return `${import.meta.env.BASE_URL}tours/${locale}/${tourId}/${stepId}.mp3${hash ? `?v=${hash}` : ''}`;
  }

  private open(): Promise<Cache | null> {
    if (!this.cache) {
      this.cache = (async () => {
        try {
          if (!('caches' in globalThis)) {
            console.warn('Tour narration cache is not supported by this browser');
            return null;
          }
          return await caches.open(CACHE_NAME);
        } catch (error) {
          console.warn('Tour narration cache is unavailable', error);
          return null;
        }
      })();
    }
    return this.cache;
  }

  private async request(url: string): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await fetch(url, { signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }
  }

  private async cached(url: string): Promise<Response | undefined> {
    try {
      return await (await this.open())?.match(url);
    } catch (error) {
      console.warn('Could not read cached tour narration', error);
      return undefined;
    }
  }

  async manifest(locale: string, tourId: string): Promise<TourManifest | null> {
    const url = this.manifestUrl(locale, tourId);
    try {
      const response = await this.request(url);
      if (response.ok && (response.headers.get('content-type') ?? '').includes('json')) {
        return await response.json() as TourManifest;
      }
      console.warn(`Could not load ${locale} tour narration manifest: HTTP ${response.status}`);
    } catch (error) {
      console.warn(`Could not load ${locale} tour narration manifest`, error);
    }
    try {
      const response = await this.cached(url);
      return response ? await response.json() as TourManifest : null;
    } catch (error) {
      console.warn(`Could not read cached ${locale} tour narration manifest`, error);
      return null;
    }
  }

  async cachedAudioUrl(url: string): Promise<string | null> {
    try {
      const response = await this.cached(url);
      return response ? URL.createObjectURL(await response.blob()) : null;
    } catch (error) {
      console.warn('Could not use cached tour narration', error);
      return null;
    }
  }

  async preload(locale: string, tours: readonly TourDef[]): Promise<void> {
    const cache = await this.open();
    if (!cache) return;
    let index = 0;
    const worker = async (): Promise<void> => {
      while (index < tours.length) {
        const tour = tours[index++];
        try {
          const manifestUrl = this.manifestUrl(locale, tour.id);
          const response = await this.request(manifestUrl);
          if (!response.ok || !(response.headers.get('content-type') ?? '').includes('json')) {
            throw new Error(`Invalid narration manifest: ${manifestUrl} (HTTP ${response.status})`);
          }
          const manifest = await response.clone().json() as TourManifest;
          if (!manifest.steps || tour.steps.some((step) => !manifest.steps[step.id])) {
            throw new Error(`Incomplete narration manifest: ${manifestUrl}`);
          }
          if (!(await cache.match(manifestUrl))) await cache.put(manifestUrl, response.clone());
          for (const step of tour.steps) {
            const timing = manifest.steps[step.id];
            if (!timing) throw new Error(`Missing narration timing: ${tour.id}/${step.id}`);
            const url = this.audioUrl(locale, tour.id, step.id, timing.hash);
            if (await cache.match(url)) continue;
            const audio = await this.request(url);
            if (!audio.ok || !(audio.headers.get('content-type') ?? '').startsWith('audio/')) {
              throw new Error(`Invalid narration recording: ${url} (HTTP ${audio.status})`);
            }
            await cache.put(url, audio);
          }
          await cache.put(manifestUrl, response);
        } catch (error) {
          console.warn(`Could not cache ${locale} tour narration for ${tour.id}`, error);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, tours.length) }, () => worker()));
  }
}
