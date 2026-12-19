import { _, currentLocale } from '../i18n';
import { accessibleDestinations, DestinationQueue } from './places';
import type { UIHost } from './UI';
import { tourControlAvailability, type TourState } from '../core/TourPlayer';
import { typeLabel } from './format';
import type { ScreenPosition } from '../render/Overlay';

interface AccessibleActions {
  openHelp(): void;
  onModeChange(enabled: boolean): void;
}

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
  private readonly menu = required<HTMLElement>('accessible-menu');
  private readonly settings = required<HTMLElement>('accessible-settings');
  private readonly tours = required<HTMLElement>('accessible-tours');
  private readonly toursList = required<HTMLElement>('accessible-tours-list');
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
  private readonly topButton = required<HTMLButtonElement>('btn-accessible');
  private readonly preferences: AccessiblePreferences;
  private readonly destinations = new DestinationQueue((max) => this.randomIndex(max));
  private choices: HTMLButtonElement[] = [];
  private choiceIndex = -1;
  private autoTimer = 0;
  private spaceDown = false;
  private enterDown = false;
  private tourActive = false;
  private pendingRead = false;
  private detailsSelection: [UIHost['selected'], UIHost['selectedStar'], UIHost['selectedGalaxy'], UIHost['selectedLandmark'], UIHost['camera']['reference'] | UIHost['camera']['anchor']] | null = null;

  constructor(private readonly host: UIHost, private readonly actions: AccessibleActions) {
    this.preferences = this.load();
    this.tourDock.setAttribute('aria-label', _('Rehberli Turlar'));
    this.bindButtons();
    this.topButton.addEventListener('click', () => this.enable());
    document.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => this.releaseKeys());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseKeys();
    });
    this.refreshSettings();
    this.actions.onModeChange(this.preferences.enabled);
    if (this.preferences.enabled) {
      this.applyMode();
      this.openMenu();
    }
  }

  private load(): AccessiblePreferences {
    const defaults: AccessiblePreferences = {
      enabled: false,
      speech: true,
      autoScan: false,
      calmMotion: true,
      scanSpeed: 1,
    };
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<AccessiblePreferences>;
      return {
        enabled: saved.enabled === true,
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
      button.addEventListener('click', () => this.activate(button.dataset.action ?? ''));
      if (button.dataset.action === 'details-back') {
        button.addEventListener('focus', () => {
          this.choiceIndex = this.choices.indexOf(button);
          this.clearHighlight();
        });
      }
    });
  }

  private applyMode(): void {
    document.body.classList.toggle('accessible-explore', this.preferences.enabled);
    document.body.classList.toggle('accessible-calm', this.preferences.enabled && this.preferences.calmMotion);
    document.body.classList.toggle('accessible-touring', this.preferences.enabled && this.host.tours.active);
    this.topButton.classList.toggle('active', this.preferences.enabled);
    this.topButton.setAttribute('aria-pressed', String(this.preferences.enabled));
    this.host.setAccessibleMode(this.preferences.enabled, this.preferences.calmMotion);
    this.actions.onModeChange(this.preferences.enabled);
  }

  private enable(): void {
    if (!this.preferences.enabled) {
      this.preferences.enabled = true;
      this.save();
      this.applyMode();
    }
    this.openMenu();
  }

  private disable(): void {
    this.preferences.enabled = false;
    this.save();
    this.stopAutoScan();
    this.clearHighlight();
    this.mode.hidden = true;
    this.dock.hidden = true;
    this.tourDock.hidden = true;
    this.details.hidden = true;
    this.pendingRead = false;
    this.applyMode();
    this.topButton.focus();
    this.announce(_('Standart keşif görünümü'));
  }

  private openMenu(): void {
    if (!this.preferences.enabled) return;
    this.stopAutoScan();
    this.details.hidden = true;
    this.pendingRead = false;
    this.mode.hidden = false;
    this.dock.hidden = true;
    this.tourDock.hidden = true;
    this.showScreen('menu');
    this.refreshChoices();
    this.mode.focus({ preventScroll: true });
    this.announce(_('Kolay Keşif menüsü. {space} sonraki seçenek, {enter} seç.', { space: 'Space', enter: 'Enter' }));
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

  private showScreen(screen: 'menu' | 'settings' | 'tours'): void {
    this.menu.hidden = screen !== 'menu';
    this.settings.hidden = screen !== 'settings';
    this.tours.hidden = screen !== 'tours';
    this.refreshSettings();
    this.refreshChoices();
  }

  private openTours(): void {
    this.toursList.replaceChildren();
    const tours = this.host.tours.available();
    for (const tour of tours) {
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
        if ('speechSynthesis' in window) speechSynthesis.cancel();
        this.host.tours.start(tour.id);
        this.continueExploring(false);
      });
      this.toursList.appendChild(button);
    }
    this.showScreen('tours');
    this.announce(tours.length ? _('Rehberli Turlar') : _('Kullanılabilir tur bulunamadı'));
  }

  private refreshSettings(): void {
    required('accessible-speech-value').textContent = this.preferences.speech ? _('Açık') : _('Kapalı');
    required('accessible-autoscan-value').textContent = this.preferences.autoScan ? _('Açık') : _('Kapalı');
    required('accessible-motion-value').textContent = this.preferences.calmMotion ? _('Açık') : _('Kapalı');
    required('accessible-speed-value').textContent = [
      _('Yavaş'),
      _('Orta'),
      _('Hızlı'),
    ][this.preferences.scanSpeed];
  }

  private activate(action: string): void {
    switch (action) {
      case 'continue': this.continueExploring(); break;
      case 'next-place': this.nextPlace(); break;
      case 'tour-next':
        if ('speechSynthesis' in window) speechSynthesis.cancel();
        this.host.tours.next();
        break;
      case 'tour-repeat':
        if ('speechSynthesis' in window) speechSynthesis.cancel();
        this.host.tours.repeat();
        break;
      case 'tour-prev':
        if ('speechSynthesis' in window) speechSynthesis.cancel();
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
      case 'help':
        this.continueExploring();
        this.stopAutoScan();
        this.actions.openHelp();
        break;
      case 'tours':
        this.openTours();
        break;
      case 'access-settings':
        this.showScreen('settings');
        this.announce(_('Erişilebilirlik ayarları'));
        break;
      case 'toggle-speech':
        this.preferences.speech = !this.preferences.speech;
        this.refreshSettings();
        this.save();
        this.announce(this.preferences.speech ? _('Konuşan etiketler açık') : _('Konuşan etiketler kapalı'));
        break;
      case 'toggle-autoscan':
        this.preferences.autoScan = !this.preferences.autoScan;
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
      case 'exit': this.disable(); break;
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
      : (!this.settings.hidden ? this.settings : !this.tours.hidden ? this.tours : this.menu);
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
  }

  private clearHighlight(): void {
    document.querySelectorAll('.accessible-selected').forEach((element) => {
      element.classList.remove('accessible-selected');
      element.removeAttribute('aria-current');
    });
  }

  private highlight(index: number): void {
    if (!this.choices.length) return;
    this.choiceIndex = (index + this.choices.length) % this.choices.length;
    this.clearHighlight();
    const button = this.choices[this.choiceIndex];
    button.classList.add('accessible-selected');
    button.setAttribute('aria-current', 'true');
    button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.announce(button.getAttribute('aria-label') || button.textContent?.replace(/\s+/g, ' ').trim() || '');
  }

  private step(): void {
    this.stopAutoScan();
    if (this.isStandardOverlayOpen()) return;
    this.highlight(this.choiceIndex + 1);
    this.startAutoScan();
  }

  private choose(): void {
    this.stopAutoScan();
    const button = this.choices[this.choiceIndex];
    if (button) button.click();
  }

  private restartAutoScan(): void {
    this.stopAutoScan();
    this.startAutoScan();
  }

  private startAutoScan(): void {
    if (!this.preferences.enabled || !this.preferences.autoScan || this.isStandardOverlayOpen()) return;
    window.clearTimeout(this.autoTimer);
    this.autoTimer = window.setTimeout(() => this.step(), SCAN_SPEEDS[this.preferences.scanSpeed]);
  }

  private stopAutoScan(): void {
    if (this.autoTimer) window.clearTimeout(this.autoTimer);
    this.autoTimer = 0;
  }

  private announce(text: string): void {
    if (!text) return;
    this.live.textContent = '';
    window.setTimeout(() => { this.live.textContent = text; }, 20);
    if (!this.preferences.speech || !('speechSynthesis' in window)) return;
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = currentLocale();
    utterance.rate = this.preferences.autoScan ? 0.95 : 1;
    speechSynthesis.speak(utterance);
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.preferences.enabled || this.isStandardOverlayOpen()) return;
    if (event.code === 'Tab' && !this.mode.hidden) {
      event.preventDefault();
      this.highlight(this.choiceIndex + (event.shiftKey ? -1 : 1));
      return;
    }
    if (event.code === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (!this.details.hidden && !this.detailsDescription.hidden) this.closeDetails();
      else if (this.mode.hidden) this.openMenu();
      else if (!this.settings.hidden || !this.tours.hidden) this.showScreen('menu');
      else this.continueExploring();
      return;
    }
    if (event.code === 'Space') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && !this.spaceDown) this.spaceDown = true;
      return;
    }
    if (event.code === 'Enter' || event.code === 'NumpadEnter') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && !this.enterDown) this.enterDown = true;
    }
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    if (!this.preferences.enabled || this.isStandardOverlayOpen()) return;
    if (event.code === 'Space' && this.spaceDown) {
      event.preventDefault();
      event.stopPropagation();
      this.spaceDown = false;
      this.step();
    } else if ((event.code === 'Enter' || event.code === 'NumpadEnter') && this.enterDown) {
      event.preventDefault();
      event.stopPropagation();
      this.enterDown = false;
      this.choose();
    }
  };

  private releaseKeys(): void {
    this.spaceDown = false;
    this.enterDown = false;
  }
}
