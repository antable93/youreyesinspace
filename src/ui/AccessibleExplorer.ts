import { _, currentLocale } from '../i18n';
import { accessibleDestinations, DestinationQueue } from './places';
import type { UIHost } from './UI';
import { tourControlAvailability, type TourState } from '../core/TourPlayer';
import { typeLabel } from './format';
import type { ScreenPosition } from '../render/Overlay';
import { loadSharedAccessibility, type Choice, type ScanAdapter, type SharedGlobals, type SpeechTicket } from './SharedAccessibility';

interface AccessiblePreferences {
  enabled: boolean;
  speech: boolean;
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
  private readonly detailsClose = required<HTMLButtonElement>('accessible-details-close');
  private readonly dock = required<HTMLElement>('accessible-dock');
  private readonly tourDock = required<HTMLElement>('accessible-tour-dock');
  private readonly tourPause = required<HTMLButtonElement>('accessible-tour-pause');
  private readonly tourNext = required<HTMLButtonElement>('accessible-tour-next');
  private readonly tourPrev = required<HTMLButtonElement>('accessible-tour-prev');
  private readonly landButton = required<HTMLButtonElement>('accessible-land');
  private readonly live = required<HTMLElement>('accessible-live');
  private readonly preferences: AccessiblePreferences;
  private readonly destinations = new DestinationQueue((max) => this.randomIndex(max));
  private choices: HTMLButtonElement[] = [];
  private choiceIndex = -1;
  private autoTimer = 0;
  private spaceDown = false;
  private enterDown = false;
  private shared: SharedGlobals | null = null;
  private scanner: ScanAdapter | null = null;
  private welcomeTicket: SpeechTicket | undefined;
  private suppressScanSpeech = false;
  private sharedLoading = false;
  private readonly choiceIds = new WeakMap<HTMLButtonElement, string>();
  private nextChoiceId = 0;
  private readonly scanStatus = required<HTMLElement>('accessible-scan-status');
  private tourActive = false;
  private toursPage: 0 | 1 = 0;
  private pendingRead = false;
  private detailsSelection: [UIHost['selected'], UIHost['selectedStar'], UIHost['selectedGalaxy'], UIHost['selectedLandmark'], UIHost['camera']['reference'] | UIHost['camera']['anchor']] | null = null;

  constructor(private readonly host: UIHost) {
    this.preferences = this.load();
    this.tourDock.setAttribute('aria-label', _('Rehberli Turlar'));
    this.bindButtons();
    document.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('keyup', this.onKeyUp);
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
    let migrateVoice = false;
    try {
      migrateScan = localStorage.getItem('narbe-scan-settings') === null;
      migrateVoice = localStorage.getItem('narbe-voice-settings') === null;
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
      if (migrateVoice) voice.updateSettings({ ttsEnabled: this.preferences.speech });
      const updatePreferences = () => {
        this.preferences.autoScan = scan.getSettings().autoScan;
        this.preferences.speech = voice.getSettings().ttsEnabled;
        this.refreshSettings();
        this.save();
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
      if (this.welcomeTicket) this.scanner.setInputHeld(true);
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
      : !this.tours.hidden ? 'tours' : 'menu';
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
      autoScan: false,
      calmMotion: true,
      scanSpeed: 1,
    };
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<AccessiblePreferences>;
      return {
        enabled: true,
        speech: saved.speech !== false,
        autoScan: saved.autoScan === true,
        calmMotion: saved.calmMotion !== false,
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
        this.activate(button.dataset.action ?? '');
      });
      if (button.dataset.action === 'details-back') {
        button.addEventListener('focus', () => {
          this.choiceIndex = this.choices.indexOf(button);
          this.clearHighlight();
          const id = this.choiceIds.get(button);
          if (id) this.scanner?.align(id);
        });
      }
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
    this.details.hidden = true;
    this.pendingRead = false;
    this.mode.hidden = false;
    this.dock.hidden = true;
    this.tourDock.hidden = true;
    this.showScreen('menu');
    if (initial && this.choices.length) {
      this.welcome();
    } else {
      this.announce(this.sharedBrakeEnabled()
        ? _('Kolay Keşif menüsü. {space} otomatik taramayı duraklatır veya sürdürür, {enter} seçer.', { space: 'Space', enter: 'Enter' })
        : _('Kolay Keşif menüsü. {space} sonraki seçenek, {enter} seç.', { space: 'Space', enter: 'Enter' }));
    }
  }

  private continueExploring(announce = true): void {
    this.stopAutoScan();
    this.details.hidden = true;
    this.mode.hidden = true;
    this.dock.hidden = this.host.tours.active;
    this.tourDock.hidden = !this.host.tours.active;
    this.refreshChoices();
    if (announce) this.announce(_('Keşfetmeye devam. Sonraki Yer, Daha Fazla Öğren veya menüyü seçin.'));
  }

  private showScreen(screen: 'menu' | 'tours'): void {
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
    this.announce(hasTours ? this.toursTitle.textContent! : _('Kullanılabilir tur bulunamadı'));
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
        this.cancelSpeech();
        this.host.tours.start(tour.id);
        this.continueExploring(false);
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
    this.announce(this.toursTitle.textContent!);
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
      case 'continue': this.continueExploring(); break;
      case 'next-place': this.nextPlace(); break;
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
      case 'read': this.readPlace(); break;
      case 'details-back': this.closeDetails(); break;
      case 'land':
        {
          const wasLanded = this.host.isLandedOnSelected();
        if (this.host.landOnSelected()) {
          this.refreshChoices();
          this.announce(wasLanded ? _('Yüzeyden kalkılıyor') : _('Yüzeye iniliyor'));
          if (!wasLanded) window.setTimeout(() => this.refreshChoices(), 3400);
        }
        else this.announce(_('Bu nesneye yüzey inişi yapılamaz'));
        }
        break;
      case 'pause':
        this.host.time.togglePause();
        required('accessible-pause-label').textContent = this.host.time.paused ? _('Sürdür') : _('Duraklat');
        this.announce(this.host.time.paused ? _('Duraklatıldı') : _('Sürdürülüyor'));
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
        this.announce(_('Kolay Keşif menüsü'));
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
    const destination = this.destinations.next(accessibleDestinations(this.host));
    if (!destination) {
      this.announce(_('Seçilebilecek bir yer bulunamadı'));
      return;
    }
    if (this.host.tours.active) this.host.tours.stop();
    destination.go();
    this.continueExploring(false);
  }

  private nextPlace(): void {
    this.chooseAvailableDestination();
  }

  private readPlace(includeObject = false): void {
    const selection = this.detailsSelection;
    if (this.details.hidden || !selection || !this.currentSelection().every((value, index) => value === selection[index])) {
      this.pendingRead = true;
      return;
    }
    const info = document.getElementById('info');
    const description = (info && !info.hidden ? document.getElementById('info-desc')?.textContent?.trim() : '')
      || _('Bu nesne için açıklama bulunmuyor');
    this.detailsDescription.textContent = description;
    this.detailsDescription.hidden = false;
    this.descriptionPanel.hidden = false;
    this.detailsClose.hidden = false;
    this.refreshChoices();
    this.announce(includeObject
      ? [this.detailsTitle.textContent, this.detailsType.textContent, description].filter(Boolean).join('. ')
      : description);
  }

  private closeDetails(): void {
    this.detailsDescription.hidden = true;
    this.descriptionPanel.hidden = true;
    this.detailsClose.hidden = true;
    this.refreshChoices();
    this.dock.querySelector<HTMLButtonElement>('[data-action="read"]')?.focus({ preventScroll: true });
    this.announce(_('Keşfetmeye devam. Sonraki Yer, Daha Fazla Öğren veya menüyü seçin.'));
  }

  private currentSelection(): NonNullable<AccessibleExplorer['detailsSelection']> {
    const { selected, selectedStar, selectedGalaxy, selectedLandmark, camera } = this.host;
    const reference = selected || selectedStar !== null || selectedGalaxy !== null || selectedLandmark !== null
      ? null : camera.reference ?? camera.anchor;
    return [selected, selectedStar, selectedGalaxy, selectedLandmark, reference];
  }

  syncSelection(): void {
    if (!this.preferences.enabled || !this.mode.hidden || this.host.tours.active) {
      this.details.hidden = true;
      return;
    }
    const current = this.currentSelection();
    const previous = this.detailsSelection;
    if (!this.details.hidden && previous
      && current.every((value, index) => value === previous[index])) return;
    const focused = !this.detailsDescription.hidden && this.details.contains(document.activeElement);
    const info = document.getElementById('info');
    const reference = this.host.camera.reference;
    this.detailsTitle.textContent = (info && !info.hidden && document.getElementById('info-name')?.textContent?.trim())
      || reference?.name || this.host.camera.anchor?.name || _('Güneş Sistemi');
    this.detailsType.textContent = info && !info.hidden
      ? document.getElementById('info-type')?.textContent?.trim() ?? ''
      : reference ? typeLabel(reference.data.type) : '';
    this.detailsSelection = current;
    this.detailsDescription.textContent = '';
    this.detailsDescription.hidden = true;
    this.descriptionPanel.hidden = true;
    this.detailsClose.hidden = true;
    this.details.hidden = false;
    this.refreshChoices();
    if (focused) this.dock.querySelector<HTMLButtonElement>('[data-action="read"]')?.focus({ preventScroll: true });
    if (this.pendingRead) {
      this.pendingRead = false;
      this.readPlace(true);
    } else {
      this.announce([this.detailsTitle.textContent, this.detailsType.textContent].filter(Boolean).join('. '));
    }
  }

  positionObjectLabel(position: ScreenPosition | null): void {
    this.objectLabel.hidden = this.details.hidden || !position;
    if (!position || this.details.hidden) return;
    this.objectLabel.style.left = `${position.x}px`;
    this.objectLabel.style.top = `${position.y}px`;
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
      this.details.hidden = true;
      this.pendingRead = false;
    }
    document.body.classList.toggle('accessible-touring', this.preferences.enabled && active);
    const controls = tourControlAvailability(state);
    const pauseDisabled = active && state.phase === 'waiting';
    const nextDisabled = !controls.continue;
    const prevDisabled = !controls.previous;
    const choicesChanged = this.tourPause.disabled !== pauseDisabled || this.tourNext.disabled !== nextDisabled
      || this.tourPrev.disabled !== prevDisabled;
    this.tourPause.disabled = pauseDisabled;
    this.tourNext.disabled = nextDisabled;
    this.tourPrev.disabled = prevDisabled;
    const pauseLabel = required('accessible-tour-pause-label');
    const text = state.paused ? _('Devam ettir') : _('Duraklat');
    if (pauseLabel.textContent !== text) pauseLabel.textContent = text;
    if (active === this.tourActive) {
      if (choicesChanged && active && this.preferences.enabled && this.mode.hidden) this.refreshChoices();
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
      : (!this.tours.hidden ? this.tours : this.menu);
    this.landButton.hidden = this.mode.hidden ? !this.host.canLandOnSelected() : true;
    required('accessible-land-label').textContent = this.host.isLandedOnSelected()
      ? _('Yüzeyden Kalk')
      : _('Yüzeye İn');
    this.choices = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-access-choice]'))
      .filter((button) => !button.hidden && !button.disabled);
    if (this.mode.hidden && !this.details.hidden && !this.detailsClose.hidden && !this.host.tours.active) {
      this.choices.push(...this.details.querySelectorAll<HTMLButtonElement>('[data-access-choice]'));
    }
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
    const button = this.choices[0];
    if (!button) return;
    this.highlight(0, false);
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
    if (this.scanner || this.welcomeTicket || !this.preferences.enabled || !this.preferences.autoScan || this.isStandardOverlayOpen()) return;
    window.clearTimeout(this.autoTimer);
    this.autoTimer = window.setTimeout(() => this.step(), SCAN_SPEEDS[this.preferences.scanSpeed]);
  }

  private stopAutoScan(): void {
    if (this.autoTimer) window.clearTimeout(this.autoTimer);
    this.autoTimer = 0;
  }

  private cancelSpeech(): void {
    if (this.shared) this.shared.NarbeVoiceManager.cancel();
    else if ('speechSynthesis' in window) speechSynthesis.cancel();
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
    if (!text) return;
    this.live.textContent = '';
    window.setTimeout(() => { this.live.textContent = text; }, 20);
    if (this.shared) return this.shared.NarbeVoiceManager.speak(text);
    if (!this.preferences.speech || !('speechSynthesis' in window)) return;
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
        console.warn('Welcome narration could not start; browser audio may require interaction');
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
      console.warn('Welcome narration failed', event.error);
      complete('error');
    };
    speechSynthesis.speak(utterance);
    return { finished, cancel: () => { complete('cancelled'); speechSynthesis.cancel(); } };
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.preferences.enabled || this.isStandardOverlayOpen()) return;
    if (['Tab', 'Escape', 'Space', 'Enter', 'NumpadEnter'].includes(event.code)) this.stopWelcome();
    if (event.code === 'Tab' && !this.mode.hidden) {
      event.preventDefault();
      if (this.scanner) this.scanner.step(event.shiftKey ? -1 : 1);
      else this.highlight(this.choiceIndex + (event.shiftKey ? -1 : 1));
      return;
    }
    if (event.code === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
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
      this.scanner?.setInputHeld(false);
    }
  };

  private releaseKeys(): void {
    this.spaceDown = false;
    this.enterDown = false;
    this.scanner?.cancelInput();
    if (this.welcomeTicket) this.scanner?.setInputHeld(true);
    this.shared?.NarbeScanManager.resetInputState();
  }
}
