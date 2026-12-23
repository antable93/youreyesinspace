const BASE_URL = 'https://narbehouse.github.io/bennyshub/shared/';

interface SpeechTicket {
  finished: Promise<{ reason: string; started: boolean }>;
  cancel(): void;
}

interface ScanSettings {
  autoScan: boolean;
  scanSpeedIndex: number;
  scanInterval: number;
  spaceBrake: boolean;
}

interface Choice {
  id: string;
  label: () => string;
  element: HTMLButtonElement;
}

interface ScanAdapter {
  sync(context: { key: string; items: Choice[]; statusHost: HTMLElement } | null,
    options?: { fresh?: boolean; restoreId?: string | null }): boolean;
  step(direction?: number): boolean;
  select(): boolean;
  align(id: string): boolean;
  brakePress(): boolean;
  brakeRelease(): boolean;
  setInputHeld(value: boolean): void;
  cancelInput(): void;
}

interface SharedPlatform {
  input: { capture(handler: (event: KeyboardEvent) => void): () => void };
}

interface SharedScanManager {
  getSettings(): ScanSettings;
  getAvailableSpeeds(): number[];
  updateSettings(patch: Partial<ScanSettings>): void;
  cycleScanSpeed(): number;
  subscribe(callback: (settings: ScanSettings) => void): void;
  resetInputState(): void;
}

interface SharedVoiceManager {
  getSettings(): { ttsEnabled: boolean };
  updateSettings(patch: { ttsEnabled: boolean }): void;
  onSettingsChange(callback: (settings: { ttsEnabled: boolean }) => void): void;
  speak(text: string): SpeechTicket;
  cancel(): void;
}

interface SharedGlobals {
  NarbePlatform: SharedPlatform;
  NarbeScanManager: SharedScanManager;
  NarbeVoiceManager: SharedVoiceManager;
  NarbeChoiceScanAdapter: {
    create(options: {
      holdThreshold: number;
      statusHost: HTMLElement;
      speak(text: string): SpeechTicket | undefined;
      onHighlight(item: Choice | null): void;
      onSelect(item: Choice): void;
    }): ScanAdapter;
  };
}

declare global {
  interface Window extends Partial<SharedGlobals> {}
}

function loadResource(file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const element = file.endsWith('.css') ? document.createElement('link') : document.createElement('script');
    if (element instanceof HTMLLinkElement) {
      element.rel = 'stylesheet';
      element.href = BASE_URL + file;
    } else {
      element.src = BASE_URL + file;
    }
    const timer = window.setTimeout(() => {
      element.remove();
      reject(new Error(`Timed out loading ${file}`));
    }, 12000);
    element.onload = () => { window.clearTimeout(timer); resolve(); };
    element.onerror = () => { window.clearTimeout(timer); element.remove(); reject(new Error(`Failed to load ${file}`)); };
    document.head.appendChild(element);
  });
}

let loading: Promise<SharedGlobals> | undefined;

export function loadSharedAccessibility(isActive: () => boolean): Promise<SharedGlobals> {
  if (loading) return loading;
  loading = (async () => {
    await loadResource('safe-audio.js');
    await loadResource('platform.js');
    const platform = window.NarbePlatform;
    if (!platform) throw new Error('Shared platform did not initialize');
    const capture = platform.input.capture;
    platform.input.capture = (handler) => capture((event) => {
      if (isActive()) handler(event);
    });
    for (const file of [
      'scan-status-badge.js', 'choice-scan.js', 'choice-scan-adapter.js',
      'scan-status-badge.css', 'voice-manager.js', 'communication-channel.js',
      'communication-speech.js', 'scan-manager.js', 'ios-audio-fix.js',
    ]) await loadResource(file);
    if (!window.NarbeScanManager || !window.NarbeVoiceManager || !window.NarbeChoiceScanAdapter) {
      throw new Error('Shared accessibility resources did not initialize');
    }
    return {
      NarbePlatform: platform,
      NarbeScanManager: window.NarbeScanManager,
      NarbeVoiceManager: window.NarbeVoiceManager,
      NarbeChoiceScanAdapter: window.NarbeChoiceScanAdapter,
    };
  })();
  return loading;
}

export type { Choice, ScanAdapter, SharedGlobals, SpeechTicket };
