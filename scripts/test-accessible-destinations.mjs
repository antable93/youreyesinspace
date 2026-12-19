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
  (id) => id === 'three' ? THREE : { _: (text) => text, fixed: String, localeTag: () => 'en' },
  module, module.exports,
);
const { Universe, StarCatalog, PLACES, resolvePlace, accessibleDestinations, DestinationQueue, AccessibleExplorer, Overlay } = module.exports;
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
  if (resolved) assert.ok(keys.has(resolved.key), `missing ${place.label}`);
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
globalThis.document = originalDocument;
globalThis.window = originalWindow;
console.log(`PASS ${destinations.length} unique destinations, navigation routes and no-repeat cycles`);
