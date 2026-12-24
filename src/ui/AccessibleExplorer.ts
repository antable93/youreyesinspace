import { _, currentLocale } from '../i18n';
import { accessibleDestinations, DestinationHistory, DestinationQueue } from './places';
import type { UIHost } from './UI';
import { tourControlAvailability, type TourState } from '../core/TourPlayer';
import { typeLabel } from './format';
import type { ScreenPosition } from '../render/Overlay';
import { loadSharedAccessibility, type Choice, type ScanAdapter, type SharedGlobals, type SpeechTicket } from './SharedAccessibility';
import { ExplorerAudio } from './ExplorerAudio';

interface AccessiblePreferences {
  enabled: boolean;
  speech: boolean;
  sound: boolean;
  autoScan: boolean;
  calmMotion: boolean;
  scanSpeed: number;
}

const STORAGE_KEY = 'yeits.accessibility.v1';
const SCAN_SPEEDS = [3800, 2600, 1800];

function required<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing accessibility element #${id}`);
  return element as T;
}

export class AccessibleExplorer {
  private readonly mode = required<HTMLElement>('accessible-mode');
  private readonly intro = required<HTMLElement>('accessible-intro');
  private readonly audioMenu = required<HTMLElement>('accessible-audio');
  private audioChoicePending = true;
  private readonly menu = required<HTMLElement>('accessible-menu');
  private readonly tours = required<HTMLElement>('accessible-tours');
  private readonly toursList = required<HTMLElement>('accessible-tours-list');
  private readonly toursTitle = required<HTMLElement>('accessible-tours-title');
  private readonly toursNextPage = required<HTMLButtonElement>('accessible-tours-next-page');
  private readonly toursPrevPage = required<HTMLButtonElement>('accessible-tours-prev-page');
  private readonly details = required<HTMLElement>('accessible-details');
  private readonly objectLabel = required<HTMLElement>('accessible-object-label');
  private readonly descriptionPanel = required<HTMLElement>('accessible-description');
  private readonly detailsTitle = required<HTMLElement>('accessible-detail-title');
  private readonly detailsType = required<HTMLElement>('accessible-detail-type');
  private readonly detailsDescription = required<HTMLElement>('accessible-detail-description');
  private readonly readButton = required<HTMLButtonElement>('accessible-read');
  private readonly pauseButton = required<HTMLButtonElement>('accessible-pause');
  private readonly dock = required<HTMLElement>('accessible-dock');
  private readonly tourDock = required<HTMLElement>('accessible-tour-dock');
  private readonly tourPause = required<HTMLButtonElement>('accessible-tour-pause');
  private readonly tourNext = required<HTMLButtonElement>('accessible-tour-next');
  private readonly tourPrev = required<HTMLButtonElement>('accessible-tour-prev');
  private readonly landButton = required<HTMLButtonElement>('accessible-land');
  private readonly previousButton = required<HTMLButtonElement>('accessible-previous');
  private readonly live = required<HTMLElement>('accessible-live');
  private readonly preferences: AccessiblePreferences;
  private readonly audio: ExplorerAudio;
  private readonly destinations = new DestinationQueue((max) => this.randomIndex(max));
  private readonly history = new DestinationHistory();
  private hasNavigatedNext = false;
  private pendingLandingFocus: UIHost['selected'] = null;
  private detailSentences: string[] = [];
  private detailSentenceIndex = 0;
  private detailState: 'idle' | 'speaking' | 'paused' | 'waiting' | 'interrupted' = 'idle';
  private detailSpeech: { timer?: number } | undefined;
  private detailResumeClock = false;
  private choices: HTMLButtonElement[] = [];
  private choiceIndex = -1;
  private autoTimer = 0;
  private liveTimer = 0;
  private spaceDown = false;
  private enterDown = false;
  private tabDown = false;
  private shared: SharedGlobals | null = null;
  private scanner: ScanAdapter | null = null;
  private welcomeTicket: SpeechTicket | undefined;
  private announcementSequence: { timer?: number } | undefined;
  private suppressScanSpeech = false;
  private sharedLoading = false;
  private readonly choiceIds = new WeakMap<HTMLButtonElement, string>();
  private nextChoiceId = 0;
  private readonly scanStatus = required<HTMLElement>('accessible-scan-status');
  private tourActive = false;
  private hasExplored = false;
  private toursPage: 0 | 1 = 0;
  private pendingRead = false;
  private detailsSelection: [UIHost['selected'], UIHost['selectedStar'], UIHost['selectedGalaxy'], UIHost['selectedLandmark'], UIHost['camera']['reference'] | UIHost['camera']['anchor']] | null = null;
  private selectionFlight: { selection: NonNullable<AccessibleExplorer['detailsSelection']>; flight: NonNullable<UIHost['camera']['autopilot']> } | null = null;

  constructor(private readonly host: UIHost) {
    this.preferences = this.load();
    this.preferences.speech = false;
    this.preferences.sound = false;
    this.host.tours.setNarrationEnabled(false);
    this.audio = new ExplorerAudio(`${import.meta.env.BASE_URL}audio/drifting-through-the-nebula.mp3`,
      `${import.meta.env.BASE_URL}audio/whoosh-1.wav`, this.preferences.sound);
    this.tourDock.setAttribute('aria-label', _('Rehberli Turlar'));
    this.bindButtons();
    document.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('pointerdown', () => this.startAudio(), { passive: true });
    window.addEventListener('blur', () => this.releaseKeys());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseKeys();
    });
    this.refreshSettings();
    this.applyMode();
    this.openMenu(true);
    this.initializeShared();
  }

  private initializeShared(): void {
    if (this.shared || this.sharedLoading) return;
    this.sharedLoading = true;
    let migrateScan = false;
    try {
      migrateScan = localStorage.getItem('narbe-scan-settings') === null;
    } catch (error) {
      console.warn('Unable to inspect shared accessibility preferences', error);
    }
    void loadSharedAccessibility(() => !!this.scanner && this.preferences.enabled && !this.isStandardOverlayOpen()).then((shared) => {
      this.shared = shared;
      const scan = shared.NarbeScanManager;
      const voice = shared.NarbeVoiceManager;
      if (migrateScan) scan.updateSettings({
        autoScan: this.preferences.autoScan,
        scanSpeedIndex: [3, 2, 1][this.preferences.scanSpeed],
      });
      voice.updateSettings({ ttsEnabled: this.preferences.speech });
      const updatePreferences = () => {
        this.preferences.autoScan = scan.getSettings().autoScan;
        this.preferences.speech = !this.audioChoicePending && voice.getSettings().ttsEnabled;
        this.host.tours.setNarrationEnabled(this.preferences.speech);
        this.refreshSettings();
        if (!this.audioChoicePending) this.save();
      };
      scan.subscribe(updatePreferences);
      voice.onSettingsChange(updatePreferences);
      updatePreferences();
      this.stopAutoScan();
      this.scanner = shared.NarbeChoiceScanAdapter.create({
        holdThreshold: 500,
        statusHost: this.scanStatus,
        speak: (text) => this.suppressScanSpeech ? undefined : this.announce(text),
        onHighlight: (item) => this.paintSharedChoice(item),
        onSelect: (item) => item.element.click(),
      });
      const observer = new MutationObserver(() => this.syncSharedChoices());
      for (const id of ['help', 'settings', 'mission', 'tours']) {
        const element = document.getElementById(id);
        if (element) observer.observe(element, { attributes: true, attributeFilter: ['hidden'] });
      }
      this.syncSharedChoices(true);
      if (this.welcomeTicket || this.announcementSequence) this.scanner.setInputHeld(true);
    }).catch((error: unknown) => {
      this.shared = null;
      this.scanner = null;
      this.refreshSettings();
      this.startAutoScan();
      console.error('Shared accessibility resources unavailable; using built-in controls', error);
    });
  }

  private syncSharedChoices(restoreSelection = false): void {
    if (!this.scanner) return;
    if (!this.preferences.enabled || this.isStandardOverlayOpen()) {
      this.scanner.sync(null);
      this.spaceDown = false;
      this.enterDown = false;
      this.shared?.NarbeScanManager.resetInputState();
      this.clearHighlight();
      return;
    }
    const root = this.mode.hidden ? (this.host.tours.active ? 'tour-dock' : 'dock')
      : this.audioChoicePending ? 'audio' : !this.tours.hidden ? 'tours' : 'menu';
    const items = this.choices.map((element) => {
      let id = this.choiceIds.get(element);
      if (!id) {
        id = String(++this.nextChoiceId);
        this.choiceIds.set(element, id);
      }
      return {
        id,
        label: () => element.getAttribute('aria-label') || element.textContent?.replace(/\s+/g, ' ').trim() || '',
        element,
      };
    });
    const restoreId = restoreSelection ? items[this.choiceIndex]?.id : undefined;
    this.suppressScanSpeech = restoreSelection;
    try {
      this.scanner.sync({ key: root, items, statusHost: this.scanStatus },
        restoreId === undefined ? undefined : { restoreId });
    } finally {
      this.suppressScanSpeech = false;
    }
  }

  private paintSharedChoice(item: Choice | null): void {
    this.choiceIndex = item ? this.choices.indexOf(item.element) : -1;
    this.clearHighlight();
    if (!item) return;
    item.element.classList.add('accessible-selected');
    item.element.setAttribute('aria-current', 'true');
    item.element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private load(): AccessiblePreferences {
    const defaults: AccessiblePreferences = {
      enabled: true,
      speech: true,
      sound: true,
      autoScan: false,
      calmMotion: false,
      scanSpeed: 1,
    };
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<AccessiblePreferences>;
      return {
        enabled: true,
        speech: saved.speech !== false,
        sound: saved.sound !== false,
        autoScan: saved.autoScan === true,
        calmMotion: false,
        scanSpeed: Number.isInteger(saved.scanSpeed) && saved.scanSpeed! >= 0 && saved.scanSpeed! < SCAN_SPEEDS.length
          ? saved.scanSpeed!
          : defaults.scanSpeed,
      };
    } catch {
      return defaults;
    }
  }

  private save(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.preferences));
    } catch {
      // Preferences are optional; the current session remains fully usable without storage.
    }
  }

  private bindButtons(): void {
    document.querySelectorAll<HTMLButtonElement>('[data-access-choice]').forEach((button) => {
      button.addEventListener('click', () => {
        this.stopWelcome();
        this.stopAnnouncementSequence();
        this.activate(button.dataset.action ?? '');
      });
      button.addEventListener('focus', () => {
        if (!this.mode.hidden || !this.tabDown) return;
        const index = this.choices.indexOf(button);
        if (index < 0) return;
        const id = this.choiceIds.get(button);
        if (id && this.scanner) this.scanner.align(id);
        else this.highlight(index);
      });
    });
  }

  private applyMode(): void {
    document.body.classList.toggle('accessible-explore', this.preferences.enabled);
    document.body.classList.toggle('accessible-calm', this.preferences.enabled && this.preferences.calmMotion);
    document.body.classList.toggle('accessible-touring', this.preferences.enabled && this.host.tours.active);
    this.host.setAccessibleMode(this.preferences.enabled, this.preferences.calmMotion);
  }

  private openMenu(initial = false): void {
    if (!this.preferences.enabled) return;
    this.stopAutoScan();
    this.stopDetailNarration();
    this.details.hidden = true;
    this.readButton.setAttribute('aria-expanded', 'false');
    this.pendingRead = false;
    this.mode.hidden = false;
    this.dock.hidden = true;
    this.tourDock.hidden = true;
    if (this.audioChoicePending) {
      this.showScreen('audio');
      return;
    }
    this.showScreen('menu');
    if (initial && this.choices.length) {
      this.welcome();
    } else {
      this.announce(this.exploreLabel());
    }
  }

  private exploreLabel(): string {
    return this.hasExplored ? _('Keşfe Devam Et') : _('Keşfetmeye Başla');
  }

  private continueExploring(): void {
    this.hasExplored = true;
    this.stopAutoScan();
    this.stopDetailNarration();
    this.details.hidden = true;
    this.readButton.setAttribute('aria-expanded', 'false');
    this.mode.hidden = true;
    this.dock.hidden = this.host.tours.active;
    this.tourDock.hidden = !this.host.tours.active;
    this.refreshChoices();
    if (!this.host.tours.active) this.focusLearnMore();
  }

  private chooseAudio(enabled: boolean): void {
    this.audioChoicePending = false;
    this.preferences.speech = enabled;
    this.preferences.sound = enabled;
    this.audio.setEnabled(enabled);
    this.shared?.NarbeVoiceManager.updateSettings({ ttsEnabled: enabled });
    this.host.tours.setNarrationEnabled(enabled);
    if (enabled) this.audio.start();
    this.save();
    this.openMenu(true);
  }

  private startAudio(): void {
    if (!this.audioChoicePending) this.audio.start();
  }

  private showScreen(screen: 'audio' | 'menu' | 'tours'): void {
    if (screen === 'menu') required('accessible-continue-label').textContent = this.exploreLabel();
    this.audioMenu.hidden = screen !== 'audio';
    this.intro.hidden = screen !== 'menu';
    this.menu.hidden = screen !== 'menu';
    this.tours.hidden = screen !== 'tours';
    this.refreshSettings();
    this.refreshChoices();
    this.focusFirstChoice();
  }

  private openTours(): void {
    this.toursPage = 0;
    const hasTours = this.renderToursPage();
    this.showScreen('tours');
    if (hasTours) this.announceTourPage();
    else this.announce(_('Kullanılabilir tur bulunamadı'));
  }

  private renderToursPage(): boolean {
    const tours = this.host.tours.available().filter((tour) => tour.id !== 'pulsars');
    const hasSecondPage = tours.length > 1;
    const pageSize = Math.ceil(tours.length / 2);
    this.toursTitle.textContent = hasSecondPage
      ? _('Rehberli Turlar: Sayfa {page} / {total}', { page: this.toursPage + 1, total: 2 })
      : _('Rehberli Turlar');
    this.toursNextPage.hidden = !hasSecondPage || this.toursPage === 1;
    this.toursPrevPage.hidden = !hasSecondPage || this.toursPage === 0;
    this.toursList.replaceChildren();
    for (const tour of tours.slice(this.toursPage * pageSize, (this.toursPage + 1) * pageSize)) {
      const button = document.createElement('button');
      button.className = 'accessible-choice tone-orange';
      button.dataset.accessChoice = '';
      const icon = document.createElement('span');
      icon.className = 'accessible-choice-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = '♪';
      const label = document.createElement('span');
      label.textContent = _(tour.title);
      button.append(icon, label);
      button.addEventListener('click', () => {
        this.stopAnnouncementSequence();
        this.cancelSpeech();
        this.host.tours.start(tour.id, { narrateAfterArrival: true });
        this.continueExploring();
      });
      this.toursList.appendChild(button);
    }
    return tours.length > 0;
  }

  private changeToursPage(page: 0 | 1): void {
    this.toursPage = page;
    this.renderToursPage();
    this.refreshChoices();
    this.focusFirstChoice();
    this.toursTitle.scrollIntoView({ block: 'start', inline: 'nearest' });
    this.announceTourPage();
  }

  private refreshSettings(): void {
    required('accessible-space-hint').textContent = this.sharedBrakeEnabled()
      ? _('otomatik taramayı duraklat veya sürdür')
      : _('sonraki seçeneğe geç');
    required('accessible-speech-value').textContent = this.preferences.speech ? _('Açık') : _('Kapalı');
    required('accessible-autoscan-value').textContent = this.preferences.autoScan ? _('Açık') : _('Kapalı');
    required('accessible-motion-value').textContent = this.preferences.calmMotion ? _('Açık') : _('Kapalı');
    required('accessible-speed-value').textContent = this.shared
      ? `${this.shared.NarbeScanManager.getSettings().scanInterval / 1000} s`
      : [
      _('Yavaş'),
      _('Orta'),
      _('Hızlı'),
    ][this.preferences.scanSpeed];
  }

  private sharedBrakeEnabled(): boolean {
    const settings = this.shared?.NarbeScanManager.getSettings();
    return !!settings?.autoScan && settings.spaceBrake;
  }

  private activate(action: string): void {
    switch (action) {
      case 'audio-on': this.chooseAudio(true); break;
      case 'audio-off': this.chooseAudio(false); break;
      case 'continue': this.continueExploring(); break;
      case 'next-place': this.nextPlace(); break;
      case 'previous-place': this.previousPlace(); break;
      case 'tour-next':
        this.cancelSpeech();
        this.host.tours.next();
        break;
      case 'tour-repeat':
        this.cancelSpeech();
        this.host.tours.repeat();
        break;
      case 'tour-prev':
        this.cancelSpeech();
        this.host.tours.prev();
        break;
      case 'tour-pause':
        this.host.tours.togglePause();
        break;
      case 'tour-stop':
        this.host.tours.stop();
        break;
      case 'read':
        if (!this.details.hidden && !this.descriptionPanel.hidden) this.closeDetails();
        else this.readPlace();
        break;
      case 'land': {
        const wasLanded = this.host.isLandedOnSelected();
        if (this.host.landOnSelected()) {
          this.pendingLandingFocus = wasLanded ? null : this.host.selected;
          this.refreshChoices();
          this.announce(wasLanded ? _('Yüzeyden kalkılıyor') : _('Yüzeye iniliyor'));
        }
        else this.announce(_('Bu nesneye yüzey inişi yapılamaz'));
        break;
      }
      case 'pause':
        if (this.detailState !== 'idle') this.toggleDetailNarration();
        else {
          this.host.time.togglePause();
          this.updatePauseLabel();
          this.announce(this.host.time.paused ? _('Duraklatıldı') : _('Sürdürülüyor'));
        }
        break;
      case 'menu': this.openMenu(); break;
      case 'tours':
        this.openTours();
        break;
      case 'tours-next-page': this.changeToursPage(1); break;
      case 'tours-prev-page': this.changeToursPage(0); break;
      case 'toggle-speech':
        if (this.shared) this.shared.NarbeVoiceManager.updateSettings({ ttsEnabled: !this.preferences.speech });
        else this.preferences.speech = !this.preferences.speech;
        this.host.tours.setNarrationEnabled(this.preferences.speech);
        this.refreshSettings();
        this.save();
        this.announce(this.preferences.speech ? _('Konuşan etiketler açık') : _('Konuşan etiketler kapalı'));
        break;
      case 'toggle-autoscan':
        if (this.shared) this.shared.NarbeScanManager.updateSettings({ autoScan: !this.preferences.autoScan });
        else this.preferences.autoScan = !this.preferences.autoScan;
        this.refreshSettings();
        this.save();
        this.restartAutoScan();
        this.announce(this.preferences.autoScan ? _('Otomatik tarama açık') : _('Otomatik tarama kapalı'));
        break;
      case 'toggle-motion':
        this.preferences.calmMotion = !this.preferences.calmMotion;
        this.refreshSettings();
        this.host.setAccessibleMode(true, this.preferences.calmMotion);
        document.body.classList.toggle('accessible-calm', this.preferences.calmMotion);
        this.save();
        this.announce(this.preferences.calmMotion ? _('Sakin hareket açık') : _('Sakin hareket kapalı'));
        break;
      case 'cycle-speed':
        if (this.shared) {
          this.shared.NarbeScanManager.cycleScanSpeed();
          this.refreshSettings();
          this.announce(`${_('Tarama Hızı')}: ${this.shared.NarbeScanManager.getSettings().scanInterval / 1000} s`);
          break;
        }
        this.preferences.scanSpeed = (this.preferences.scanSpeed + 1) % SCAN_SPEEDS.length;
        this.refreshSettings();
        this.save();
        this.restartAutoScan();
        this.announce(_('Tarama hızı: {speed}', { speed: [ _('Yavaş'), _('Orta'), _('Hızlı') ][this.preferences.scanSpeed] }));
        break;
      case 'back':
        this.showScreen('menu');
        this.announce(this.exploreLabel());
        break;
    }
  }

  private randomIndex(max: number): number {
    if (max <= 1) return 0;
    if (globalThis.crypto?.getRandomValues) {
      const values = new Uint32Array(1);
      globalThis.crypto.getRandomValues(values);
      return values[0] % max;
    }
    return Math.floor(Math.random() * max);
  }

  private chooseAvailableDestination(): void {
    const available = accessibleDestinations(this.host);
    const destination = this.history.next(available) ?? this.destinations.next(available, this.history.current);
    if (!destination) {
      this.announce(_('Seçilebilecek bir yer bulunamadı'));
      return;
    }
    if (this.host.tours.active) this.host.tours.stop();
    this.cancelSpeech();
    this.hasNavigatedNext = true;
    this.history.record(destination.key);
    destination.go();
    this.continueExploring();
  }

  private nextPlace(): void {
    this.chooseAvailableDestination();
  }

  private previousPlace(): void {
    const destination = this.history.previous(accessibleDestinations(this.host));
    if (!destination) {
      this.announce(_('Önceki yer bulunamadı'));
      return;
    }
    this.cancelSpeech();
    destination.go();
    this.continueExploring();
  }

  private selectionKey(): string | null {
    const { selected, selectedStar, selectedGalaxy, selectedLandmark, universe, camera } = this.host;
    if (selectedGalaxy !== null) return `galaxy:${selectedGalaxy}`;
    if (selectedLandmark !== null) return `landmark:${universe.landmarks[selectedLandmark].def.id}`;
    if (selectedStar !== null) return `star:${selectedStar}`;
    const body = selected ?? camera.reference;
    if (!body) return null;
    const hole = universe.blackHoles.find((candidate) =>
      candidate.systemStarId === universe.current.starId && candidate.entry.bodyId === body.id);
    if (hole) return `blackhole:${hole.entry.id}`;
    if (body === universe.star && universe.current.starId !== 'c0') return `star:${universe.current.starId}`;
    return universe.current.starId === 'c0' ? `body:${body.id}` : null;
  }

  private readPlace(includeObject = false): void {
    const selection = this.detailsSelection;
    if (this.details.hidden || !selection || !this.currentSelection().every((value, index) => value === selection[index])) {
      this.pendingRead = true;
      return;
    }
    this.stopDetailNarration();
    const info = document.getElementById('info');
    const description = (info && !info.hidden ? document.getElementById('info-desc')?.textContent?.trim() : '')
      || _('Bu nesne için açıklama bulunmuyor');
    this.detailsDescription.hidden = false;
    this.descriptionPanel.hidden = false;
    this.readButton.setAttribute('aria-expanded', 'true');
    const sentences = (description.match(/[\s\S]*?(?:[.!?…]+(?:["»”']+)?(?=\s|$)|$)/g) ?? [])
      .map((sentence) => sentence.trim()).filter(Boolean);
    this.detailSentences = [];
    let group = '';
    for (const sentence of sentences) {
      group = group ? `${group} ${sentence}` : sentence;
      if (sentence.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length > 5) {
        this.detailSentences.push(group);
        group = '';
      }
    }
    if (group) this.detailSentences.push(group);
    this.detailSentenceIndex = 0;
    this.readDetailSentence(includeObject);
  }

  private readDetailSentence(includeObject: boolean): void {
    const sentence = this.detailSentences[this.detailSentenceIndex];
    this.detailsDescription.textContent = sentence;
    this.detailState = 'speaking';
    this.updatePauseLabel();
    this.refreshChoices();
    this.focusChoice(this.pauseButton);
    this.stopAnnouncementSequence();
    this.stopAutoScan();
    this.scanner?.setInputHeld(true);
    const speech: { timer?: number } = {};
    this.detailSpeech = speech;
    const ticket = this.announce(includeObject
      ? [this.detailsTitle.textContent, this.detailsType.textContent, sentence].filter(Boolean).join('. ')
      : sentence, true);
    if (!ticket) {
      this.finishDetailSentence(speech, false);
      return;
    }
    void ticket.finished.then((result) => {
      if (this.detailSpeech !== speech) return;
      if (result.reason === 'timeout' && result.started && window.speechSynthesis) {
        let deadline = Date.now() + 30000;
        const wait = () => {
          if (this.detailSpeech !== speech) return;
          if (this.detailState === 'paused') {
            deadline = Date.now() + 30000;
            speech.timer = window.setTimeout(wait, 100);
          } else if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
            this.finishDetailSentence(speech, false);
          } else if (Date.now() >= deadline) {
            console.warn('Narration did not finish after the shared voice timeout');
            this.finishDetailSentence(speech, true);
          } else {
            speech.timer = window.setTimeout(wait, 100);
          }
        };
        wait();
      } else {
        this.finishDetailSentence(speech, result.reason === 'cancelled' || result.reason === 'error');
      }
    });
  }

  private finishDetailSentence(speech: { timer?: number }, interrupted: boolean): void {
    if (this.detailSpeech !== speech) return;
    this.detailSpeech = undefined;
    this.detailState = interrupted ? 'interrupted'
      : this.detailSentenceIndex + 1 < this.detailSentences.length ? 'waiting' : 'idle';
    this.updatePauseLabel();
    this.scanner?.setInputHeld(this.enterDown || !!this.welcomeTicket || !!this.announcementSequence);
    this.startAutoScan();
    if (this.detailState === 'idle' && document.activeElement === this.pauseButton) this.focusLearnMore();
  }

  private updatePauseLabel(): void {
    const continuing = this.detailState === 'paused' || this.detailState === 'waiting' || this.detailState === 'interrupted'
      || (this.detailState === 'idle' && this.host.time.paused);
    required('accessible-pause-label').textContent = continuing ? _('Sürdür') : _('Duraklat');
    required('accessible-pause-icon').textContent = continuing ? '▶' : 'Ⅱ';
  }

  private toggleDetailNarration(): void {
    if (this.detailState === 'speaking') {
      this.detailState = 'paused';
      this.detailResumeClock = !this.host.time.paused;
      if (this.detailResumeClock) this.host.time.togglePause();
      window.speechSynthesis?.pause();
      this.updatePauseLabel();
      return;
    }
    if (this.detailResumeClock && this.host.time.paused) this.host.time.togglePause();
    this.detailResumeClock = false;
    if (this.detailState === 'paused') {
      this.detailState = 'speaking';
      window.speechSynthesis?.resume();
      this.updatePauseLabel();
    } else {
      if (this.detailState === 'waiting') this.detailSentenceIndex++;
      this.readDetailSentence(false);
    }
  }

  private stopDetailNarration(): void {
    if (!this.detailState || this.detailState === 'idle') return;
    if (this.detailSpeech?.timer !== undefined) window.clearTimeout(this.detailSpeech.timer);
    this.detailSpeech = undefined;
    if (window.speechSynthesis?.paused) window.speechSynthesis.resume();
    this.detailState = 'idle';
    this.detailResumeClock = false;
    this.cancelSpeech();
    this.updatePauseLabel();
    this.scanner?.setInputHeld(this.enterDown || !!this.welcomeTicket || !!this.announcementSequence);
    this.startAutoScan();
  }

  private closeDetails(): void {
    this.stopAnnouncementSequence();
    this.stopDetailNarration();
    this.cancelSpeech();
    this.detailsDescription.hidden = true;
    this.descriptionPanel.hidden = true;
    this.readButton.setAttribute('aria-expanded', 'false');
    this.refreshChoices();
    this.focusLearnMore();
  }

  private currentSelection(): NonNullable<AccessibleExplorer['detailsSelection']> {
    const { selected, selectedStar, selectedGalaxy, selectedLandmark, camera } = this.host;
    const reference = selected || selectedStar !== null || selectedGalaxy !== null || selectedLandmark !== null
      ? null : camera.reference ?? camera.anchor;
    return [selected, selectedStar, selectedGalaxy, selectedLandmark, reference];
  }

  syncSelection(): void {
    if (!this.preferences.enabled || !this.mode.hidden || this.host.tours.active) {
      this.pendingLandingFocus = null;
      this.details.hidden = true;
      return;
    }

    const focusTakeoff = !!this.pendingLandingFocus && this.pendingLandingFocus === this.host.selected
      && this.host.isLandedOnSelected();
    if (this.pendingLandingFocus
      && (this.pendingLandingFocus !== this.host.selected || !this.host.camera.autopilot)) {
      this.pendingLandingFocus = null;
    }
    const current = this.currentSelection();
    const flight = this.host.camera.autopilot;
    if (flight) {
      this.selectionFlight = { selection: current, flight };
      return;
    }
    if (this.selectionFlight) {
      const pending = this.selectionFlight;
      const sameSelection = current.every((value, index) => value === pending.selection[index]);
      if (sameSelection && pending.flight.t < pending.flight.duration) return;
      this.selectionFlight = null;
    }
    const previous = this.detailsSelection;
    if (!this.details.hidden && previous
      && current.every((value, index) => value === previous[index])) {
      if (focusTakeoff) {
        this.refreshChoices();
        this.focusChoice(this.landButton);
      }
      return;
    }
    this.stopDetailNarration();
    const info = document.getElementById('info');
    const reference = this.host.camera.reference;
    this.detailsTitle.textContent = (info && !info.hidden && document.getElementById('info-name')?.textContent?.trim())
      || reference?.name || this.host.camera.anchor?.name || _('Güneş Sistemi');
    this.detailsType.textContent = info && !info.hidden
      ? document.getElementById('info-type')?.textContent?.trim() ?? ''
      : reference ? typeLabel(reference.data.type) : '';
    this.detailsSelection = current;
    const key = this.selectionKey();
    if (key && accessibleDestinations(this.host).some((destination) => destination.key === key)) this.history.record(key);
    this.detailsDescription.textContent = '';
    this.detailsDescription.hidden = true;
    this.descriptionPanel.hidden = true;
    this.readButton.setAttribute('aria-expanded', 'false');
    this.details.hidden = false;
    this.refreshChoices();
    if (this.pendingRead) {
      this.pendingRead = false;
      this.readPlace(true);
    } else {
      if (focusTakeoff) this.focusChoice(this.landButton);
      else this.focusLearnMore();
      this.announceObject();
    }
  }

  updateAudio(dt: number): void {
    const tour = this.host.tours.state;
    const speaking = !!(window.speechSynthesis?.speaking || window.speechSynthesis?.pending)
      || (tour.tour !== null && !tour.paused && tour.phase === 'dwell' && !tour.silent);
    this.audio.update(this.host.camera.autopilot, speaking,
      tour.tour !== null ? tour.paused : this.host.time.paused, dt);
  }

  positionObjectLabel(position: ScreenPosition | null): void {
    this.objectLabel.hidden = this.details.hidden || !position;
  }

  framingBounds(height: number): { top: number; bottom: number } | null {
    if (!this.mode.hidden || this.dock.hidden) return null;
    const top = this.objectLabel.hidden ? Math.min(105, height * 0.2)
      : this.objectLabel.getBoundingClientRect().bottom + 16;
    const bottom = this.descriptionPanel.hidden ? this.dock.getBoundingClientRect().top - 16
      : Math.min(this.dock.getBoundingClientRect().top, this.descriptionPanel.getBoundingClientRect().top) - 16;
    return { top, bottom };
  }

  private isStandardOverlayOpen(): boolean {
    return ['help', 'settings', 'mission', 'tours'].some((id) => {
      const element = document.getElementById(id);
      return element && !element.hidden;
    });
  }

  syncTour(state: TourState): void {
    const active = state.tour !== null;
    if (active) {
      this.stopDetailNarration();
      this.details.hidden = true;
      this.readButton.setAttribute('aria-expanded', 'false');
      this.pendingRead = false;
    }
    document.body.classList.toggle('accessible-touring', this.preferences.enabled && active);
    const controls = tourControlAvailability(state);
    const pauseDisabled = active && state.phase === 'waiting';
    const nextDisabled = !controls.continue;
    const prevDisabled = !controls.previous;
    const continueBecameAvailable = this.tourNext.disabled && !nextDisabled;
    const choicesChanged = this.tourPause.disabled !== pauseDisabled || this.tourNext.disabled !== nextDisabled
      || this.tourPrev.disabled !== prevDisabled;
    this.tourPause.disabled = pauseDisabled;
    this.tourNext.disabled = nextDisabled;
    this.tourPrev.disabled = prevDisabled;
    const pauseLabel = required('accessible-tour-pause-label');
    const text = state.paused ? _('Devam ettir') : _('Duraklat');
    if (pauseLabel.textContent !== text) pauseLabel.textContent = text;
    if (active === this.tourActive) {
      if (choicesChanged && active && this.preferences.enabled && this.mode.hidden) {
        this.refreshChoices();
        if (continueBecameAvailable) this.focusChoice(this.tourNext);
      }
      return;
    }
    this.tourActive = active;
    if (!this.preferences.enabled || !this.mode.hidden) return;
    this.dock.hidden = active;
    this.tourDock.hidden = !active;
    this.refreshChoices();
  }

  private refreshChoices(): void {
    const root = this.mode.hidden ? (this.host.tours.active ? this.tourDock : this.dock)
      : (this.audioChoicePending ? this.audioMenu : !this.tours.hidden ? this.tours : this.menu);
    this.landButton.hidden = false;
    this.landButton.disabled = !this.host.canLandOnSelected();
    this.previousButton.disabled = !this.hasNavigatedNext;
    required('accessible-land-label').textContent = this.host.isLandedOnSelected()
      ? _('Yüzeyden Kalk')
      : _('Yüzeye İn');
    this.choices = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-access-choice]'))
      .filter((button) => !button.hidden && !button.disabled);
    this.choiceIndex = -1;
    this.clearHighlight();
    this.restartAutoScan();
    this.syncSharedChoices();
  }

  private clearHighlight(): void {
    document.querySelectorAll('.accessible-selected').forEach((element) => {
      element.classList.remove('accessible-selected');
      element.removeAttribute('aria-current');
    });
  }

  private highlight(index: number, announce = true): void {
    if (!this.choices.length) return;
    this.choiceIndex = (index + this.choices.length) % this.choices.length;
    this.clearHighlight();
    const button = this.choices[this.choiceIndex];
    button.classList.add('accessible-selected');
    button.setAttribute('aria-current', 'true');
    button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (announce) this.announce(button.getAttribute('aria-label') || button.textContent?.replace(/\s+/g, ' ').trim() || '');
  }

  private focusFirstChoice(): void {
    this.focusChoice(this.choices[0]);
  }

  private focusLearnMore(): void {
    this.focusChoice(this.choices.find((button) => button.dataset.action === 'read'));
  }

  private focusChoice(button: HTMLButtonElement | undefined): void {
    if (!button) return;
    const index = this.choices.indexOf(button);
    if (index < 0) return;
    this.highlight(index, false);
    const id = this.choiceIds.get(button);
    if (id && this.scanner) {
      this.suppressScanSpeech = true;
      try {
        this.scanner.align(id);
      } finally {
        this.suppressScanSpeech = false;
      }
    }
    button.focus({ preventScroll: true });
  }

  private step(): void {
    if (this.scanner) {
      this.scanner.step();
      return;
    }
    this.stopAutoScan();
    if (this.isStandardOverlayOpen()) return;
    this.highlight(this.choiceIndex + 1);
    this.startAutoScan();
  }

  private choose(): void {
    if (this.scanner) {
      this.scanner.select();
      return;
    }
    this.stopAutoScan();
    const button = this.choices[this.choiceIndex];
    if (button) button.click();
  }

  private restartAutoScan(): void {
    this.stopAutoScan();
    this.startAutoScan();
  }

  private startAutoScan(): void {
    if (this.scanner || this.welcomeTicket || this.announcementSequence || !this.preferences.enabled || !this.preferences.autoScan || this.isStandardOverlayOpen()) return;
    window.clearTimeout(this.autoTimer);
    this.autoTimer = window.setTimeout(() => this.step(), SCAN_SPEEDS[this.preferences.scanSpeed]);
  }

  private stopAutoScan(): void {
    if (this.autoTimer) window.clearTimeout(this.autoTimer);
    this.autoTimer = 0;
  }

  private cancelSpeech(): void {
    window.clearTimeout(this.liveTimer);
    this.liveTimer = 0;
    if (this.shared) this.shared.NarbeVoiceManager.cancel();
    else if ('speechSynthesis' in window) speechSynthesis.cancel();
  }

  private announceTourPage(): void {
    const first = this.choices[0];
    if (!first) return;
    this.announceSequence(this.toursTitle.textContent!, () => {
      if (this.mode.hidden || this.tours.hidden || this.isStandardOverlayOpen()
        || this.choiceIndex !== 0 || this.choices[0] !== first) return null;
      return first.getAttribute('aria-label') || first.lastElementChild?.textContent?.trim() || null;
    });
  }

  private announceObject(): void {
    const object = [this.detailsTitle.textContent, this.detailsType.textContent].filter(Boolean).join('. ');
    const selection = this.detailsSelection;
    const button = this.choices.find((choice) => choice.dataset.action === 'read');
    this.announceSequence(object, () => {
      if (!selection || !button || !this.mode.hidden || this.host.tours.active || this.details.hidden
        || this.isStandardOverlayOpen() || this.choices[this.choiceIndex] !== button
        || !this.currentSelection().every((value, index) => value === selection[index])) return null;
      return _('Daha fazla öğrenmek için Enter tuşuna basın');
    });
  }

  private announceSequence(text: string, followUp: () => string | null): void {
    this.stopAnnouncementSequence();
    const sequence: { timer?: number } = {};
    this.announcementSequence = sequence;
    this.stopAutoScan();
    this.scanner?.setInputHeld(true);
    const ticket = this.announce(text, true);
    if (!ticket) {
      this.stopAnnouncementSequence();
      return;
    }
    this.waitForSequenceSpeech(ticket, sequence, () => {
      sequence.timer = window.setTimeout(() => {
        if (this.announcementSequence !== sequence) return;
        const label = followUp();
        if (!label) {
          this.stopAnnouncementSequence();
          return;
        }
        const labelTicket = this.announce(label, true);
        if (!labelTicket) {
          this.stopAnnouncementSequence();
          return;
        }
        this.waitForSequenceSpeech(labelTicket, sequence, () => this.stopAnnouncementSequence());
      }, 400);
    });
  }

  private waitForSequenceSpeech(ticket: SpeechTicket, sequence: { timer?: number }, onEnd: () => void): void {
    void ticket.finished.then((result) => {
      if (this.announcementSequence !== sequence) return;
      if (result.reason === 'end' && result.started) {
        onEnd();
        return;
      }
      if (result.reason !== 'timeout' || !result.started || !this.shared || !window.speechSynthesis) {
        this.stopAnnouncementSequence();
        return;
      }
      const deadline = Date.now() + 30000;
      const wait = () => {
        if (this.announcementSequence !== sequence) return;
        if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
          onEnd();
        } else if (Date.now() >= deadline) {
          console.warn('Narration did not finish after the shared voice timeout');
          this.stopAnnouncementSequence();
        } else {
          sequence.timer = window.setTimeout(wait, 100);
        }
      };
      wait();
    });
  }

  private stopAnnouncementSequence(): void {
    const sequence = this.announcementSequence;
    if (!sequence) return;
    this.announcementSequence = undefined;
    if (sequence.timer !== undefined) window.clearTimeout(sequence.timer);
    this.scanner?.setInputHeld(this.enterDown || !!this.welcomeTicket);
    this.startAutoScan();
  }

  private welcome(): void {
    const ticket = this.announce(_('No Returns tarafından sunulan Your Eyes in Space uygulamasının erişilebilir sürümüne hoş geldiniz! Her seferinde yeni bir yer keşfedin! Acele yok, kaybedecek bir şey yok. Sonraki seçeneğe geçmek için Space tuşuna basın. Seçmek ve hemen keşfetmeye başlamak için Enter tuşuna basın.'), true);
    if (!ticket) return;
    this.welcomeTicket = ticket;
    this.stopAutoScan();
    this.scanner?.setInputHeld(true);
    void ticket.finished.then(() => {
      if (this.welcomeTicket !== ticket) return;
      this.welcomeTicket = undefined;
      this.scanner?.setInputHeld(false);
      this.startAutoScan();
    });
  }

  private stopWelcome(): void {
    if (!this.welcomeTicket) return;
    const ticket = this.welcomeTicket;
    this.welcomeTicket = undefined;
    ticket.cancel();
    this.scanner?.setInputHeld(false);
    this.startAutoScan();
  }

  private announce(text: string, trackCompletion = false): SpeechTicket | undefined {
    if (!text || this.audioChoicePending) return;
    if (this.detailState === 'paused' && window.speechSynthesis?.paused) window.speechSynthesis.resume();
    window.clearTimeout(this.liveTimer);
    this.live.textContent = '';
    this.liveTimer = window.setTimeout(() => {
      this.liveTimer = 0;
      this.live.textContent = text;
    }, 20);
    if (!this.preferences.speech) return;
    if (this.shared) return this.shared.NarbeVoiceManager.speak(text);
    if (!('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = currentLocale();
    utterance.rate = this.preferences.autoScan ? 0.95 : 1;
    if (!trackCompletion) {
      speechSynthesis.speak(utterance);
      return;
    }
    let started = false;
    let done = false;
    let finish!: (result: { reason: string; started: boolean }) => void;
    const finished = new Promise<{ reason: string; started: boolean }>((resolve) => { finish = resolve; });
    const timer = window.setTimeout(() => complete('timeout'), 30000);
    const startTimer = window.setTimeout(() => {
      if (!started) {
        console.warn('Narration could not start; browser audio may require interaction');
        complete('failed-to-start');
      }
    }, 2000);
    const complete = (reason: string) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      window.clearTimeout(startTimer);
      finish({ reason, started });
    };
    utterance.onstart = () => { started = true; };
    utterance.onend = () => complete('end');
    utterance.onerror = (event) => {
      console.warn('Narration failed', event.error);
      complete('error');
    };
    speechSynthesis.speak(utterance);
    return { finished, cancel: () => { complete('cancelled'); speechSynthesis.cancel(); } };
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.preferences.enabled || this.isStandardOverlayOpen()) return;
    this.startAudio();
    if (['Tab', 'Escape', 'Space', 'Enter', 'NumpadEnter'].includes(event.code)) {
      this.stopWelcome();
      this.stopAnnouncementSequence();
    }
    if (event.code === 'Tab' && !this.mode.hidden) {
      event.preventDefault();
      if (this.scanner) this.scanner.step(event.shiftKey ? -1 : 1);
      else this.highlight(this.choiceIndex + (event.shiftKey ? -1 : 1));
      return;
    }
    if (event.code === 'Tab') {
      this.tabDown = true;
      return;
    }
    if (event.code === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (this.audioChoicePending) return;
      if (!this.details.hidden && !this.detailsDescription.hidden) this.closeDetails();
      else if (this.mode.hidden) this.openMenu();
      else if (!this.tours.hidden) this.showScreen('menu');
      else this.continueExploring();
      return;
    }
    if (event.code === 'Space') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && !this.spaceDown) {
        this.spaceDown = true;
        this.scanner?.brakePress();
      }
      return;
    }
    if (event.code === 'Enter' || event.code === 'NumpadEnter') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && !this.enterDown) {
        this.enterDown = true;
        this.scanner?.setInputHeld(true);
      }
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    if (event.code === 'Tab') this.tabDown = false;
    if (!this.preferences.enabled || this.isStandardOverlayOpen()) return;
    if (event.code === 'Space' && this.spaceDown) {
      event.preventDefault();
      event.stopPropagation();
      this.spaceDown = false;
      if (!this.scanner?.brakeRelease()) this.step();
    } else if ((event.code === 'Enter' || event.code === 'NumpadEnter') && this.enterDown) {
      event.preventDefault();
      event.stopPropagation();
      this.enterDown = false;
      this.choose();
      this.scanner?.setInputHeld(!!this.announcementSequence || !!this.welcomeTicket
        || (!!this.detailSpeech && this.detailState === 'speaking'));
    }
  };

  private releaseKeys(): void {
    this.spaceDown = false;
    this.enterDown = false;
    this.tabDown = false;
    this.scanner?.cancelInput();
    if (this.welcomeTicket || this.announcementSequence) this.scanner?.setInputHeld(true);
    this.shared?.NarbeScanManager.resetInputState();
  }
}
