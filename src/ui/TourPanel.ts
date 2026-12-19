import { tourControlAvailability, type TourCard, type TourPlayer, type TourState } from '../core/TourPlayer';
import { _ } from '../i18n';

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

/** Tour list (side panel) + playback bar (bottom centre) for `TourPlayer` */
export class TourPanel {
  readonly panel = $('tours');
  private readonly list = $('tours-list');
  private readonly bar = $('tour-bar');
  private readonly title = $('tour-title');
  private readonly stepLabel = $('tour-step');
  private readonly subtitle = $('tour-subtitle');
  private readonly fill = $('tour-progress-fill');
  private readonly pauseBtn = $<HTMLButtonElement>('tour-pause');
  private readonly nextBtn = $<HTMLButtonElement>('tour-next');
  private readonly prevBtn = $<HTMLButtonElement>('tour-prev');
  private readonly btn = $<HTMLButtonElement>('btn-tours');
  private readonly card = $('tour-card');
  private readonly cardImg = $<HTMLImageElement>('tour-card-img');
  private lastSubtitle = '';
  private lastStep = -1;
  private lastPaused = false;
  private lastCard: TourCard | null = null;
  private cardHideTimer = 0;

  constructor(
    private readonly player: TourPlayer,
    private readonly onToggle: (show: boolean) => void,
    private readonly onStateChange: (state: TourState) => void = () => {},
  ) {
    this.build();
    $('tours-close').addEventListener('click', () => this.toggle(false));
    $('tour-prev').addEventListener('click', () => player.prev());
    $('tour-repeat').addEventListener('click', () => player.repeat());
    $('tour-next').addEventListener('click', () => player.next());
    $('tour-stop').addEventListener('click', () => player.stop());
    this.pauseBtn.addEventListener('click', () => player.togglePause());
    player.onChange = (s) => { this.render(s); this.onStateChange(s); };
  }

  toggle(show: boolean): void {
    this.panel.hidden = !show;
    this.btn.classList.toggle('active', show);
    this.onToggle(show);
  }

  private build(): void {
    this.list.innerHTML = '';
    this.player.available().forEach((tour, i) => {
      const el = document.createElement('button');
      el.className = 'tour-item';
      el.dataset.tour = tour.id;
      const index = String(i + 1).padStart(2, '0');
      el.innerHTML = `<span class="tour-index">${index}</span><span class="tour-text"><span class="tour-name">${_(tour.title)}</span><span class="tour-summary">${_(tour.summary)}</span></span><span class="tour-meta">${_('{n} durak', { n: tour.steps.length })}</span>`;
      el.addEventListener('click', () => {
        this.player.start(tour.id);
        this.toggle(false);
      });
      this.list.appendChild(el);
    });
  }

  private render(s: TourState): void {
    if (!s.tour) {
      if (!this.bar.hidden) this.bar.hidden = true;
      this.lastStep = -1;
      this.lastSubtitle = '';
      this.renderCard(null);
      return;
    }
    const status = s.phase !== 'waiting' ? '' : s.canContinue
      ? _('Hazır olduğunuzda tura devam edin') : _('Varış bekleniyor');
    const audioStatus = s.silent ? _('Ses kullanılamıyor; tur altyazıyla devam ediyor') : '';
    const controls = tourControlAvailability(s);
    this.pauseBtn.disabled = s.phase === 'waiting';
    this.nextBtn.disabled = !controls.continue;
    this.prevBtn.disabled = !controls.previous;
    if ($('tour-status').textContent !== status) $('tour-status').textContent = status;
    if ($('tour-audio-status').textContent !== audioStatus) $('tour-audio-status').textContent = audioStatus;
    this.renderCard(s.card);
    if (this.bar.hidden) this.bar.hidden = false;
    if (this.lastStep !== s.stepIndex) {
      this.lastStep = s.stepIndex;
      this.title.textContent = _(s.tour.title);
      this.stepLabel.textContent = `${s.stepIndex + 1} / ${s.tour.steps.length}`;
    }
    this.bar.classList.toggle('silent', s.silent);
    if (this.lastSubtitle !== s.subtitle) {
      this.lastSubtitle = s.subtitle;
      this.subtitle.textContent = s.subtitle;
    }
    if (this.lastPaused !== s.paused) {
      this.lastPaused = s.paused;
      this.pauseBtn.textContent = s.paused ? '▶\uFE0E' : '❚❚';
      this.bar.classList.toggle('paused', s.paused);
    }
    this.fill.style.width = `${(s.progress * 100).toFixed(1)}%`;
  }

  /** Corner inset: fades in with new content, fades out (keeping its content) when cleared. */
  private renderCard(c: TourCard | null): void {
    if (c === this.lastCard) return;
    this.lastCard = c;
    window.clearTimeout(this.cardHideTimer);
    if (!c) {
      this.card.classList.remove('show');
      // drop the picture once the fade-out has finished so a stale frame never flashes
      this.cardHideTimer = window.setTimeout(() => { if (!this.lastCard) { this.cardImg.hidden = true; this.cardImg.removeAttribute('src'); } }, 700);
      return;
    }
    const img = c.image ? `${import.meta.env.BASE_URL}tour-media/${c.image}` : '';
    if (img) {
      this.cardImg.hidden = false;
      if (this.cardImg.getAttribute('src') !== img) this.cardImg.src = img;
    } else {
      this.cardImg.hidden = true;
      this.cardImg.removeAttribute('src');
    }
    $('tour-card-title').textContent = c.title ? _(c.title) : '';
    $('tour-card-big').textContent = c.big ? _(c.big) : '';
    $('tour-card-text').textContent = c.text ? _(c.text) : '';
    $('tour-card-source').textContent = c.source ? _('Görsel: {source}', { source: c.source }) : '';
    // restart the entrance transition when the content changes while shown
    this.card.classList.remove('show');
    void this.card.offsetWidth;
    this.card.classList.add('show');
  }
}
