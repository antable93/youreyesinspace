import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { resolveObjectURL } from 'node:buffer';
import { rolldown } from 'rolldown';

const bundle = await rolldown({
  input: '\0tour-player-test',
  external: (id) => id.includes('i18n'),
  transform: { define: { 'import.meta.env.DEV': 'false', 'import.meta.env.BASE_URL': '"/"' } },
  plugins: [{
    name: 'tour-player-test',
    resolveId(id) { if (id === '\0tour-player-test') return id; },
    load(id) {
      if (id === '\0tour-player-test') return `
        export { TourPlayer, tourControlAvailability } from './src/core/TourPlayer.ts';
        export { TOURS } from './src/data/tours.ts';
      `;
    },
  }],
});
const output = await bundle.generate({ format: 'cjs' });
const module = { exports: {} };
new Function('require', 'module', 'exports', output.output[0].code)(
  () => ({ _: (text) => text, currentLocale: () => 'en' }), module, module.exports,
);
const { TourPlayer, tourControlAvailability, TOURS } = module.exports;
for (const locale of ['tr', 'en', 'de', 'es', 'fr']) {
  for (const tour of TOURS) {
    const root = join('public', 'tours', locale);
    const manifest = JSON.parse(readFileSync(join(root, `${tour.id}.json`), 'utf8'));
    for (const step of tour.steps) {
      assert.ok(manifest.steps[step.id]?.duration > 0, `missing ${locale}/${tour.id}/${step.id} timing`);
      assert.ok(statSync(join(root, tour.id, `${step.id}.mp3`)).size > 0, `missing ${locale}/${tour.id}/${step.id} audio`);
    }
  }
}

class FakeAudio {
  src = '';
  currentTime = 0;
  listeners = {};
  paused = true;
  addEventListener(name, callback) { this.listeners[name] = callback; }
  pause() { this.paused = true; }
  play() { this.paused = false; return Promise.resolve(); }
  removeAttribute() { this.src = ''; }
  load() {}
  end() { this.listeners.ended(); }
}
globalThis.Audio = FakeAudio;
let resolveManifest;
globalThis.fetch = () => new Promise((resolve) => { resolveManifest = resolve; });
const camera = { autopilot: null, autoOrbit: 0 };
const rates = [];
const time = { rate: 1, paused: false, jd: 1, setRate(rate) { rates.push(rate); this.rate = rate; this.paused = false; }, togglePause() { this.paused = !this.paused; } };
const flight = { t: 0, duration: 1 };
const host = {
  camera, time, universe: {},
  goToTourBody() { camera.autopilot = flight; }, setTourOverrides() {}, setSurfacePin() {}, setComparison() {}, setPulse() {},
};
const player = new TourPlayer(host, false);
player.setNarrationEnabled(false);
const manifest = JSON.parse(readFileSync(join('public', 'tours', 'en', 'solar-system.json'), 'utf8'));
const sun = manifest.steps.sun.sentences;
player.start('solar-system');
assert.equal(tourControlAvailability(player.state).previous, false, 'Previous is disabled at the start');
player.step.cues = [{ at: 1, action: 'rate', rate: 123 }];
player.update(1000);
assert.equal(player.state.stepIndex, 0, 'a pending manifest must not advance the tour');
assert.equal(player.state.progress, 0, 'narration must wait for the manifest');
resolveManifest({ ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => manifest });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.match(player.audio.src, /solar-system\/sun\.mp3/);
assert.equal(player.audio.paused, false, 'narration starts after its manifest loads');
assert.equal(player.audio.muted, true, 'Without Audio keeps guided narration muted during playback');
player.setNarrationEnabled(true);
assert.equal(player.audio.muted, false, 'spoken labels can enable narration again');
player.audio.currentTime = sun[0].end;
player.audio.listeners.timeupdate();
assert.equal(player.state.stepIndex, 0);
assert.equal(player.state.sentenceIndex, 0, 'the first sentence remains selected');
assert.equal(player.state.phase, 'waiting');
assert.equal(tourControlAvailability(player.state).continue, true, 'Continue is enabled after a sentence');
assert.equal(player.audio.paused, true, 'audio pauses at the sentence boundary even during flight');
assert.equal(time.paused, true, 'the simulation pauses while waiting');
assert.ok(!rates.includes(123), 'the next sentence cue does not fire before Continue');
player.togglePause();
player.togglePause();
assert.equal(player.audio.paused, true, 'Pause cannot resume narration past a sentence boundary');
player.update(100);
assert.equal(player.state.sentenceIndex, 0, 'waiting does not advance over time');
player.next();
assert.equal(player.state.sentenceIndex, 1, 'Continue starts the next sentence');
assert.equal(tourControlAvailability(player.state).previous, true, 'Previous is enabled after the first sentence');
assert.equal(tourControlAvailability(player.state).continue, false, 'Continue is disabled during narration');
assert.equal(player.audio.currentTime, sun[1].start);
assert.equal(player.audio.paused, false);
assert.equal(time.paused, false);
player.update(0);
assert.equal(rates.filter((rate) => rate === 123).length, 1);
player.repeat();
assert.equal(player.audio.currentTime, sun[1].start, 'Repeat restarts the current sentence');
player.update(0);
assert.equal(rates.filter((rate) => rate === 123).length, 1, 'Repeat does not replay scene cues');
player.prev();
assert.equal(player.state.sentenceIndex, 0, 'Previous replays the preceding sentence');
assert.equal(tourControlAvailability(player.state).previous, false, 'Previous is disabled again at the start');
assert.equal(player.audio.currentTime, sun[0].start);
player.prev();
assert.equal(player.state.sentenceIndex, 0, 'Previous stays at the beginning of the tour');
for (let i = 0; i < sun.length; i++) {
  player.audio.currentTime = sun[i].end;
  player.update(0.1);
  assert.equal(player.state.phase, 'waiting');
  if (i === sun.length - 1) {
    assert.equal(player.state.canContinue, false, 'the last sentence waits for flight arrival');
    player.next();
    assert.equal(player.state.stepIndex, 0);
    camera.autopilot = null;
    player.update(0);
    assert.equal(player.state.canContinue, true);
  }
  player.next();
}
assert.equal(player.state.stepIndex, 1, 'Continue after the final sentence starts the next stop');
assert.equal(tourControlAvailability(player.state).previous, true, 'Previous is enabled at the start of later stops');
await new Promise((resolve) => setTimeout(resolve, 0));
assert.match(player.audio.src, /solar-system\/mercury\.mp3/);
player.prev();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(player.state.stepIndex, 0, 'Previous crosses back to the previous stop');
assert.equal(player.state.sentenceIndex, sun.length - 1);
assert.equal(player.audio.currentTime, sun.at(-1).start);
let endReason;
player.onEnd = (reason) => { endReason = reason; };
player.playStep(player.state.tour.steps.length - 1, true);
player.step.cues = [];
await new Promise((resolve) => setTimeout(resolve, 0));
const finalSentence = manifest.steps[player.step.id].sentences.at(-1);
player.audio.currentTime = finalSentence.end;
player.update(0.1);
assert.equal(player.state.phase, 'waiting', 'the final sentence waits for Continue');
camera.autopilot = null;
player.update(0);
player.next();
assert.equal(player.active, false);
assert.equal(endReason, 'finished', 'Continue ends the tour after the final sentence');

globalThis.fetch = async () => ({ ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => manifest });
flight.t = 0;
player.start('solar-system', { narrateAfterArrival: true });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(player.audio.paused, true, 'accessible tour narration waits until the destination is reached');
player.update(0.5);
assert.equal(player.audio.paused, true, 'narration remains paused during flight');
flight.t = flight.duration;
camera.autopilot = null;
player.update(0);
assert.equal(player.audio.paused, false, 'accessible tour narration starts on arrival');
for (const sentence of sun) {
  player.audio.currentTime = sentence.end;
  player.update(0);
  player.next();
}
flight.t = 0;
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(player.state.stepIndex, 1, 'Continue starts the next stop');
assert.equal(player.audio.paused, true, 'the next stop also waits for arrival');
flight.t = flight.duration;
camera.autopilot = null;
player.update(0);
assert.equal(player.audio.paused, false, 'the next stop begins narrating on arrival');
player.stop();
flight.t = 0;
player.start('solar-system', { narrateAfterArrival: true });
await new Promise((resolve) => setTimeout(resolve, 0));
player.togglePause();
flight.t = flight.duration;
camera.autopilot = null;
player.update(0);
assert.equal(player.audio.paused, true, 'explicit pause prevents narration after arrival');
player.togglePause();
player.update(0);
assert.equal(player.audio.paused, false, 'resuming after arrival starts narration');
player.stop();
flight.t = 0;
player.start('solar-system', { narrateAfterArrival: true });
await new Promise((resolve) => setTimeout(resolve, 0));
camera.autopilot = null;
player.update(0);
assert.equal(player.active, false, 'an interrupted flight does not start destination narration');

globalThis.fetch = async () => ({ ok: false });
flight.t = 0;
player.start('solar-system', { narrateAfterArrival: true });
await new Promise((resolve) => setTimeout(resolve, 0));
player.update(1000);
assert.equal(player.state.phase, 'flying', 'text-only tours also wait for arrival');
flight.t = flight.duration;
camera.autopilot = null;
player.update(0);
player.update(1000);
assert.equal(player.state.phase, 'waiting', 'text-only tours advance after arrival');
player.stop();

globalThis.fetch = () => new Promise((resolve) => { resolveManifest = resolve; });
player.start('solar-system');
player.togglePause();
resolveManifest({ ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => manifest });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(player.audio.paused, true, 'pausing while the manifest loads keeps narration paused');
assert.equal(tourControlAvailability(player.state).continue, false, 'Pause does not enable Continue');
player.next();
assert.equal(player.audio.paused, true, 'Continue cannot resume an explicitly paused sentence');
player.togglePause();
assert.equal(player.audio.paused, false, 'Pause resumes an explicitly paused sentence');
player.stop();

globalThis.fetch = async () => ({ ok: false });
player.start('solar-system');
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(player.state.silent, true, 'missing narration is reported');
player.update(1000);
assert.equal(player.state.phase, 'waiting', 'text-only tours pause after each sentence');
const firstText = player.state.subtitle;
player.next();
assert.equal(player.state.sentenceIndex, 1);
assert.notEqual(player.state.subtitle, firstText);
player.repeat();
assert.equal(player.state.sentenceIndex, 1, 'text-only Repeat keeps the current sentence');
player.stop();

globalThis.fetch = async () => ({ ok: true, headers: new Headers({ 'content-type': 'application/json' }), json: async () => manifest });
let rejectPlay;
player.audio.play = () => new Promise((_, reject) => { rejectPlay = reject; });
player.start('solar-system');
await new Promise((resolve) => setTimeout(resolve, 0));
player.togglePause();
rejectPlay(new Error('play interrupted by pause'));
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(player.state.silent, false, 'a paused play attempt is not reported as an audio failure');
const warnings = [];
const warn = console.warn;
console.warn = (...args) => warnings.push(args);
player.audio.play = () => Promise.reject(new Error('blocked'));
player.togglePause();
await new Promise((resolve) => setTimeout(resolve, 0));
console.warn = warn;
assert.equal(player.state.silent, true, 'playback failure is reported');
assert.equal(warnings.length, 1, 'playback failure is logged');
player.stop();
time.paused = true;
player.start('solar-system');
player.stop();
assert.equal(time.paused, true, 'stopping restores the previously paused simulation');

const entries = new Map();
let completedManifests = 0;
let finishWarmup;
const warmup = new Promise((resolve) => { finishWarmup = resolve; });
const cache = {
  async match(url) { return entries.get(url)?.clone(); },
  async put(url, response) {
    entries.set(url, response.clone());
    if (url.endsWith('.json') && ++completedManifests === 2 * TOURS.length) finishWarmup();
  },
};
globalThis.caches = { async open() { return cache; } };
let online = true;
let downloads = 0;
globalThis.fetch = async (url) => {
  if (!online) throw new Error('server unavailable');
  downloads++;
  const path = String(url).split('?')[0].replace(/^\/tours\//, '');
  if (path.endsWith('.json')) {
    return new Response(readFileSync(join('public', 'tours', ...path.split('/'))), {
      headers: { 'content-type': 'application/json' },
    });
  }
  return new Response('recorded audio', { headers: { 'content-type': 'audio/mpeg' } });
};
const cachedPlayer = new TourPlayer(host);
let warmupTimeout;
await Promise.race([
  warmup,
  new Promise((_, reject) => { warmupTimeout = setTimeout(() => reject(new Error('tour recordings did not cache at startup')), 5000); }),
]);
clearTimeout(warmupTimeout);
assert.equal(downloads, TOURS.length + TOURS.reduce((n, tour) => n + tour.steps.length, 0), 'all recordings and manifests are downloaded');
online = false;
cachedPlayer.start('solar-system');
await new Promise((resolve) => setTimeout(resolve, 0));
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(cachedPlayer.state.silent, false, 'a cached tour remains narrated when the server is unavailable');
assert.match(cachedPlayer.audio.src, /^blob:/, 'the player uses the cached recording');
const firstObjectUrl = cachedPlayer.audio.src;
assert.ok(resolveObjectURL(firstObjectUrl), 'cached audio is available while playing');
assert.equal(cachedPlayer.audio.paused, false, 'cached narration starts playing');
cachedPlayer.audio.currentTime = sun[0].end;
cachedPlayer.update(0);
assert.equal(cachedPlayer.state.phase, 'waiting', 'cached narration still pauses at sentence boundaries');
cachedPlayer.next();
assert.equal(cachedPlayer.state.sentenceIndex, 1, 'Continue advances cached narration');
cachedPlayer.stop();
assert.equal(resolveObjectURL(firstObjectUrl), undefined, 'stopping releases the cached audio object URL');

online = true;
downloads = 0;
await cachedPlayer.audioCache.preload('en', TOURS);
assert.equal(downloads, TOURS.length, 'unchanged recordings are not downloaded again');

const oldManifest = await entries.get('/tours/en/solar-system.json').clone().text();
const normalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (String(url) === '/tours/en/solar-system.json') {
    const updated = JSON.parse(oldManifest);
    updated.steps.sun.hash = 'new-version';
    return new Response(JSON.stringify(updated), { headers: { 'content-type': 'application/json' } });
  }
  if (String(url).includes('new-version')) throw new Error('interrupted update');
  return normalFetch(url, options);
};
const cacheWarnings = [];
console.warn = (...args) => cacheWarnings.push(args);
const solarTour = TOURS.find((tour) => tour.id === 'solar-system');
await cachedPlayer.audioCache.preload('en', [solarTour]);
console.warn = warn;
assert.ok(cacheWarnings.length, 'an interrupted update is reported');
assert.equal(await entries.get('/tours/en/solar-system.json').clone().text(), oldManifest, 'an interrupted update keeps the previous complete manifest');

entries.clear();
globalThis.fetch = async (url, options) => {
  if (String(url).includes(`/${solarTour.steps[1].id}.mp3`)) throw new Error('interrupted download');
  return normalFetch(url, options);
};
cacheWarnings.length = 0;
console.warn = (...args) => cacheWarnings.push(args);
await cachedPlayer.audioCache.preload('en', [solarTour]);
console.warn = warn;
assert.ok(cacheWarnings.length, 'an interrupted background download is reported');
assert.ok(entries.has('/tours/en/solar-system.json'), 'the manifest is retained when a first download is interrupted');
online = false;
globalThis.fetch = normalFetch;
cachedPlayer.start('solar-system');
await new Promise((resolve) => setTimeout(resolve, 0));
await new Promise((resolve) => setTimeout(resolve, 0));
assert.match(cachedPlayer.audio.src, /^blob:/, 'recordings downloaded before interruption remain usable offline');
cachedPlayer.stop();
console.log('PASS sentence navigation, audio boundaries, text fallback and tour restoration');
