import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rolldown } from 'rolldown';
import * as THREE from 'three';

const bundle = await rolldown({
  input: '\0accessible-destinations-test',
  external: (id) => id === 'three' || id.includes('i18n'),
  plugins: [{
    name: 'accessible-destinations-test',
    resolveId(id) { if (id === '\0accessible-destinations-test') return id; },
    load(id) {
      if (id === '\0accessible-destinations-test') return `
        export { Universe } from './src/core/Universe.ts';
        export { StarCatalog } from './src/data/StarCatalog.ts';
        export { PLACES, resolvePlace, accessibleDestinations, DestinationQueue } from './src/ui/places.ts';
        export { AccessibleExplorer } from './src/ui/AccessibleExplorer.ts';
        export { Overlay } from './src/render/Overlay.ts';
      `;
    },
  }],
});
const output = await bundle.generate({ format: 'cjs' });
const module = { exports: {} };
new Function('require', 'module', 'exports', output.output[0].code)(
  (id) => id === 'three' ? THREE : { _: (text) => text, fixed: String, localeTag: () => 'en', currentLocale: () => 'en' },
  module, module.exports,
);
const { Universe, StarCatalog, PLACES, resolvePlace, accessibleDestinations, DestinationQueue, AccessibleExplorer, Overlay } = module.exports;
const originalStorage = globalThis.localStorage;
globalThis.localStorage = { getItem: () => JSON.stringify({ enabled: false, speech: false, calmMotion: false, scanSpeed: 2 }) };
const preferences = Object.create(AccessibleExplorer.prototype).load();
assert.equal(preferences.enabled, true, 'Easy Explore starts even when an older preference disabled it');
assert.equal(preferences.speech, false, 'startup preserves saved speech preferences');
assert.equal(preferences.calmMotion, false, 'startup preserves saved motion preferences');
assert.equal(preferences.scanSpeed, 2, 'startup preserves saved scan speed');
globalThis.localStorage = originalStorage;
const bin = readFileSync('public/data/stars.bin');
const catalog = new StarCatalog(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength),
  JSON.parse(readFileSync('public/data/star-names.json', 'utf8')));
const universe = new Universe(catalog);
const calls = [];
const host = { universe };
for (const name of ['goToBodyId', 'goToStar', 'goToGalaxy', 'goToBlackHole', 'goToLandmark']) {
  host[name] = (...args) => calls.push([name, ...args]);
}
const destinations = accessibleDestinations(host);
const keys = new Set(destinations.map((destination) => destination.key));
assert.equal(keys.size, destinations.length, 'duplicate destination identities are removed');
for (const body of universe.system('c0').bodies) assert.ok(keys.has(`body:${body.id}`), body.id);
for (const place of PLACES.flatMap((group) => group.items)) {
  const resolved = resolvePlace(host, place);
  if (!resolved) continue;
  if (place.kind === 'landmark' && universe.landmark(place.ref)?.def.kind === 'pulsar') {
    assert.ok(!keys.has(resolved.key), `pulsar destination included: ${place.label}`);
  } else {
    assert.ok(keys.has(resolved.key), `missing ${place.label}`);
  }
}
for (const prefix of ['body:', 'star:', 'galaxy:', 'blackhole:', 'landmark:']) {
  assert.ok([...keys].some((key) => key.startsWith(prefix)), `includes ${prefix}`);
}
for (const destination of destinations) destination.go();
assert.equal(calls.length, destinations.length, 'each destination uses an existing navigation action');
const queue = new DestinationQueue(() => 0);
const first = destinations.map(() => queue.next(destinations).key);
const second = destinations.map(() => queue.next(destinations).key);
assert.equal(new Set(first).size, destinations.length, 'first cycle has no repeats');
assert.equal(new Set(second).size, destinations.length, 'second cycle has no repeats');
assert.notEqual(first.at(-1), second[0], 'cycle boundary does not immediately repeat');
assert.equal(queue.next([]), null, 'empty pool is reported');
const overlay = Object.create(Overlay.prototype);
overlay.width = 1000;
overlay.height = 600;
const selectedBody = { id: 'earth' };
overlay.items = [{ body: selectedBody, x: 290, y: 180, visible: true }];
const projectionCamera = new THREE.PerspectiveCamera(60, 1000 / 600, 0.1, 1e15);
projectionCamera.updateMatrixWorld();
assert.deepEqual(overlay.selectionPosition(selectedBody, null, projectionCamera), { x: 290, y: 180 },
  'body label follows the projected object center');
overlay.items[0].visible = false;
assert.equal(overlay.selectionPosition(selectedBody, null, projectionCamera), null, 'offscreen bodies are not labelled');
assert.deepEqual(overlay.selectionPosition(null, { dir: new THREE.Vector3(0, 0, -1) }, projectionCamera), { x: 500, y: 300 },
  'star and galaxy labels use the selected direction');
assert.equal(overlay.selectionPosition(null, { dir: new THREE.Vector3(0, 0, 1) }, projectionCamera), null,
  'objects behind the camera are not labelled');
const actions = [];
host.tours = { active: true, stop: () => actions.push('stop tour') };
const explorer = Object.create(AccessibleExplorer.prototype);
explorer.host = host;
explorer.destinations = { next: () => ({ name: 'Mars', go: () => actions.push('travel') }) };
explorer.continueExploring = () => actions.push('continue');
explorer.announce = () => {};
explorer.chooseAvailableDestination();
assert.deepEqual(actions, ['stop tour', 'travel', 'continue'], 'manual travel stops the active tour first');

const originalDocument = globalThis.document;
const originalWindow = globalThis.window;
const screens = Object.create(AccessibleExplorer.prototype);
screens.intro = {};
screens.menu = {};
screens.tours = {};
screens.refreshSettings = () => {};
screens.refreshChoices = () => {};
let screenFocuses = 0;
screens.focusFirstChoice = () => { screenFocuses++; };
screens.showScreen('tours');
assert.equal(screens.intro.hidden, true, 'the introduction is hidden in guided tours');
screens.showScreen('menu');
assert.equal(screens.intro.hidden, false, 'the introduction returns on the main menu');
assert.equal(screenFocuses, 2, 'switching screens focuses their first choice');
const toursView = Object.create(AccessibleExplorer.prototype);
const availableTours = Array.from({ length: 9 }, (_, i) => ({ id: `tour-${i + 1}`, title: `Tour ${i + 1}` }));
availableTours.splice(2, 0, { id: 'pulsars', title: 'Pulsars' });
let startedTour;
toursView.host = { tours: { available: () => availableTours, start: (id) => { startedTour = id; } } };
toursView.toursList = {
  children: [],
  replaceChildren() { this.children = []; },
  appendChild(child) { this.children.push(child); },
};
toursView.toursTitle = { textContent: '', scrollIntoView() {} };
toursView.toursNextPage = {};
toursView.toursPrevPage = {};
toursView.mode = { focus() {} };
toursView.showScreen = () => {};
toursView.refreshChoices = () => {};
let pageFocuses = 0;
toursView.focusFirstChoice = () => { pageFocuses++; };
toursView.announce = () => {};
toursView.cancelSpeech = () => {};
toursView.continueExploring = () => {};
globalThis.document = {
  createElement: () => ({
    dataset: {}, children: [], setAttribute() {}, addEventListener(_type, callback) { this.click = callback; },
    append(...children) { this.children.push(...children); },
  }),
};
toursView.openTours();
const tourLabels = () => toursView.toursList.children.map((button) => button.children[1].textContent);
assert.deepEqual(tourLabels(), ['Tour 1', 'Tour 2', 'Tour 3', 'Tour 4', 'Tour 5']);
assert.equal(toursView.toursNextPage.hidden, false);
assert.equal(toursView.toursPrevPage.hidden, true);
toursView.changeToursPage(1);
assert.deepEqual(tourLabels(), ['Tour 6', 'Tour 7', 'Tour 8', 'Tour 9']);
assert.equal(pageFocuses, 1, 'changing tour pages focuses the first choice');
assert.equal(toursView.toursNextPage.hidden, true);
assert.equal(toursView.toursPrevPage.hidden, false);
toursView.toursList.children[0].click();
assert.equal(startedTour, 'tour-6', 'a tour on the second page starts its original destination');
toursView.changeToursPage(0);
assert.equal(tourLabels()[0], 'Tour 1', 'previous page restores the original order');
toursView.changeToursPage(1);
toursView.openTours();
assert.equal(tourLabels()[0], 'Tour 1', 'reopening tours starts on the first page');
availableTours.splice(1);
toursView.openTours();
assert.deepEqual(tourLabels(), ['Tour 1'], 'a single tour does not create an empty second page');
assert.equal(toursView.toursNextPage.hidden, true);
assert.equal(toursView.toursPrevPage.hidden, true);
const detailsNodes = {
  info: { hidden: false },
  'info-name': { textContent: 'Mars' },
  'info-type': { textContent: 'Planet' },
  'info-desc': { textContent: 'A desert planet.' },
};
globalThis.document = { getElementById: (id) => detailsNodes[id] ?? null };
const details = Object.create(AccessibleExplorer.prototype);
details.mode = { hidden: true, focus() {} };
details.dock = { hidden: false };
details.details = { hidden: true, contains: () => false };
details.objectLabel = { hidden: true, style: {} };
details.descriptionPanel = { hidden: true };
details.host = { selected: { id: 'mars' }, selectedStar: null, selectedGalaxy: null, selectedLandmark: null,
  camera: { reference: null, anchor: null }, tours: { active: false } };
details.preferences = { enabled: true };
details.detailsTitle = { textContent: '' };
details.detailsType = { textContent: '' };
details.detailsDescription = { textContent: '', hidden: true };
details.detailsClose = { hidden: true };
let announcement;
details.refreshChoices = () => {};
details.announce = (text) => { announcement = text; };
globalThis.window = {};
details.syncSelection();
assert.equal(details.details.hidden, false, 'selection automatically shows the object');
assert.equal(details.detailsTitle.textContent, 'Mars');
assert.equal(details.detailsType.textContent, 'Planet');
assert.equal(details.detailsDescription.hidden, true, 'description stays hidden until requested');
assert.equal(announcement, 'Mars. Planet', 'only name and type are announced automatically');
details.positionObjectLabel({ x: 290, y: 180 });
assert.deepEqual(details.objectLabel.style, { left: '290px', top: '180px' });
assert.equal(details.objectLabel.hidden, false);
details.positionObjectLabel(null);
assert.equal(details.objectLabel.hidden, true, 'the label hides when the object center is not visible');
announcement = '';
details.syncSelection();
assert.equal(announcement, '', 'the same selection is not announced repeatedly');
details.readPlace();
assert.equal(details.details.hidden, false, 'Learn More displays readable details');
assert.equal(details.mode.hidden, true, 'Learn More does not open a modal');
assert.equal(details.dock.hidden, false, 'exploration controls remain available');
assert.equal(details.detailsTitle.textContent, 'Mars');
assert.equal(details.detailsType.textContent, 'Planet');
assert.equal(details.detailsDescription.textContent, 'A desert planet.');
assert.equal(details.detailsDescription.hidden, false);
assert.equal(details.descriptionPanel.hidden, false);
assert.equal(announcement, 'A desert planet.', 'Learn More speaks only the description');
details.host.selected = { id: 'earth' };
detailsNodes['info-name'].textContent = 'Earth';
detailsNodes['info-desc'].textContent = 'Our home planet.';
details.syncSelection();
assert.equal(details.detailsTitle.textContent, 'Earth');
assert.equal(details.detailsDescription.hidden, true, 'changing selection hides the previous description');
assert.equal(announcement, 'Earth. Planet');
details.host.selected = { id: 'venus' };
details.readPlace();
assert.equal(details.detailsDescription.hidden, true, 'a pending selection does not read stale details');
detailsNodes['info-name'].textContent = 'Venus';
detailsNodes['info-desc'].textContent = 'A hot planet.';
details.syncSelection();
assert.equal(details.detailsDescription.textContent, 'A hot planet.', 'deferred details use the new selection');
assert.equal(announcement, 'Venus. Planet. A hot planet.');
let focused = false;
details.dock.querySelector = () => ({ focus() { focused = true; } });
details.closeDetails();
assert.equal(details.details.hidden, false, 'closing the details keeps the object name visible');
assert.equal(details.detailsDescription.hidden, true, 'closing the details hides the description');
assert.equal(details.descriptionPanel.hidden, true);
assert.equal(focused, true, 'closing the details restores focus to Learn More');
detailsNodes['info-desc'].textContent = '';
details.readPlace();
assert.equal(announcement, 'Bu nesne için açıklama bulunmuyor', 'missing descriptions are reported');
details.host.tours.active = true;
details.syncSelection();
assert.equal(details.details.hidden, true, 'guided tours do not show or announce the object caption');

const scanning = Object.create(AccessibleExplorer.prototype);
const scanContexts = [];
const scanOptions = [];
const scanSpeechSuppressed = [];
let resets = 0;
scanning.scanner = { sync(context, options) {
  scanContexts.push(context);
  scanOptions.push(options);
  scanSpeechSuppressed.push(scanning.suppressScanSpeech);
} };
scanning.shared = { NarbeScanManager: { resetInputState() { resets++; } } };
scanning.preferences = { enabled: true };
scanning.mode = { hidden: false };
scanning.tours = { hidden: true };
scanning.host = { tours: { active: false } };
scanning.scanStatus = {};
scanning.choiceIds = new WeakMap();
scanning.nextChoiceId = 0;
scanning.clearHighlight = () => {};
const firstChoice = { getAttribute: () => null, textContent: 'First' };
const secondChoice = { getAttribute: () => null, textContent: 'Second' };
scanning.choices = [firstChoice, secondChoice];
scanning.syncSharedChoices();
const [firstId, secondId] = scanContexts.at(-1).items.map((item) => item.id);
const firstLabel = scanContexts.at(-1).items[0].label;
assert.equal(firstLabel(), 'First');
firstChoice.textContent = 'First On';
assert.equal(firstLabel(), 'First On', 'shared scanner reads updated setting values without resetting selection');
scanning.choiceIndex = 0;
scanning.syncSharedChoices(true);
assert.equal(scanOptions.at(-1).restoreId, firstId, 'shared scanner restores the current startup choice');
assert.equal(scanSpeechSuppressed.at(-1), true, 'restoring the choice does not interrupt the welcome');
scanning.choices = [secondChoice, firstChoice];
scanning.syncSharedChoices();
assert.deepEqual(scanContexts.at(-1).items.map((item) => item.id), [secondId, firstId],
  'shared scan identities stay attached to buttons when the choices change');
scanning.preferences.enabled = false;
scanning.syncSharedChoices();
assert.equal(scanContexts.at(-1), null, 'disabling Easy Explore suspends the shared scanner');
assert.equal(resets, 1, 'disabling clears the shared input guard');

const focusing = Object.create(AccessibleExplorer.prototype);
const focusActions = [];
const focusButton = { focus: () => focusActions.push('focus') };
focusing.choices = [focusButton];
focusing.choiceIds = new WeakMap([[focusButton, 'first']]);
focusing.highlight = (index, announce) => focusActions.push(`highlight:${index}:${announce}`);
focusing.scanner = { align(id) { focusActions.push(`align:${id}:${focusing.suppressScanSpeech}`); } };
focusing.focusFirstChoice();
assert.deepEqual(focusActions, ['highlight:0:false', 'align:first:true', 'focus'],
  'first choice receives focus and scanner selection without interrupting narration');
assert.equal(focusing.suppressScanSpeech, false);

const opening = Object.create(AccessibleExplorer.prototype);
const openingActions = [];
opening.preferences = { enabled: true };
opening.details = { hidden: true };
opening.mode = { hidden: true };
opening.dock = { hidden: false };
opening.tourDock = { hidden: false };
opening.choices = [{ focus: () => openingActions.push('focus') }];
opening.stopAutoScan = () => {};
opening.showScreen = (screen) => { openingActions.push(screen); openingActions.push('focus'); };
opening.welcome = () => openingActions.push('welcome');
opening.openMenu(true);
assert.deepEqual(openingActions, ['menu', 'focus', 'welcome'],
  'initial menu focuses its first choice before welcoming the user');

const welcomeView = Object.create(AccessibleExplorer.prototype);
const welcomeActions = [];
let finishWelcome;
const welcomeTicket = { finished: new Promise((resolve) => { finishWelcome = resolve; }), cancel() {} };
let welcomeKey;
welcomeView.announce = (text, track) => { welcomeKey = text; assert.equal(track, true); return welcomeTicket; };
welcomeView.stopAutoScan = () => welcomeActions.push('stop');
welcomeView.startAutoScan = () => welcomeActions.push('resume');
welcomeView.scanner = { setInputHeld: (held) => welcomeActions.push(held) };
welcomeView.welcome();
assert.deepEqual(welcomeActions, ['stop', true], 'auto scan waits for the welcome');
const english = JSON.parse(readFileSync('src/i18n/locales/en/ui.json', 'utf8'));
assert.equal(english[welcomeKey], 'Welcome to an accessible version of your eyes in space by No returns! Explore somewhere new every time! With no rush and nothing to lose. Press space to move to the next choice. Press enter to select, and to start exploring now.');
finishWelcome({ reason: 'end', started: true });
await Promise.resolve();
assert.deepEqual(welcomeActions, ['stop', true, false, 'resume'], 'auto scan resumes after the welcome');

const originalSpeech = globalThis.speechSynthesis;
const originalUtterance = globalThis.SpeechSynthesisUtterance;
let spoken;
globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
globalThis.speechSynthesis = { cancel() {}, speak(utterance) { spoken = utterance; } };
globalThis.window = { speechSynthesis: globalThis.speechSynthesis, setTimeout, clearTimeout };
const speechView = Object.create(AccessibleExplorer.prototype);
speechView.live = { textContent: '' };
speechView.preferences = { speech: true, autoScan: false };
speechView.shared = null;
const nativeTicket = speechView.announce(english[welcomeKey], true);
assert.equal(spoken.text, english[welcomeKey], 'welcome is sent to browser speech synthesis');
spoken.onstart();
spoken.onend();
assert.deepEqual(await nativeTicket.finished, { reason: 'end', started: true });
globalThis.speechSynthesis = originalSpeech;
globalThis.SpeechSynthesisUtterance = originalUtterance;
globalThis.document = originalDocument;
globalThis.window = originalWindow;
console.log(`PASS ${destinations.length} unique destinations, navigation routes and no-repeat cycles`);
