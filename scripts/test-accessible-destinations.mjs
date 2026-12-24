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
        export { PLACES, resolvePlace, accessibleDestinations, DestinationQueue, DestinationHistory } from './src/ui/places.ts';
        export { AccessibleExplorer } from './src/ui/AccessibleExplorer.ts';
        export { Overlay } from './src/render/Overlay.ts';
        export { nearestGalaxyClouds } from './src/galaxy/galaxies.ts';
        export { CameraController } from './src/camera/CameraController.ts';
        export { accessibleFrame, accessibleModelFrame, accessibleRingDistance, smoothAccessibleFrame } from './src/ui/AccessibleFraming.ts';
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
const { Universe, StarCatalog, PLACES, resolvePlace, accessibleDestinations, DestinationQueue, DestinationHistory, AccessibleExplorer, Overlay, nearestGalaxyClouds, CameraController, accessibleFrame, accessibleModelFrame, accessibleRingDistance, smoothAccessibleFrame } = module.exports;
let settlingDistance = 100;
for (let i = 0; i < 180; i++) {
  const next = smoothAccessibleFrame(settlingDistance, 30, 1 / 60);
  assert.ok(next <= settlingDistance && next >= 30, 'arrival framing approaches without jumping past its target');
  if (i === 0) assert.ok(next > 90, 'arrival framing does not snap to the fitted distance in one frame');
  settlingDistance = next;
}
assert.ok(Math.abs(settlingDistance - 30) < 0.1, 'arrival framing settles on its target');
for (const [width, height, top, bottom] of [[1200, 800, 100, 650], [390, 844, 90, 620], [844, 390, 75, 210]]) {
  const fov = 50 * Math.PI / 180;
  const frame = accessibleFrame(width, height, top, bottom, fov);
  const focal = height / (2 * Math.tan(fov / 2));
  const radiusPx = focal * Math.tan(Math.asin(1 / frame.distancePerRadius));
  const centerY = height / 2 - frame.offsetY;
  assert.ok(radiusPx <= width / 2 && centerY - radiusPx >= top && centerY + radiusPx <= bottom,
    'a framed sphere stays clear of viewport edges, labels and controls');
  assert.ok(radiusPx >= Math.min(width, bottom - top) * 0.45, 'the framed sphere fills the usable view');
}
const ringFrame = accessibleFrame(1200, 800, 100, 650, 50 * Math.PI / 180);
const ringDistance = accessibleRingDistance(1, 0.99, ringFrame.tanX, ringFrame.tanY);
assert.ok(ringDistance < ringFrame.distancePerRadius * 0.8, 'an edge-on ring uses the available width');
for (let yaw = 0; yaw < Math.PI * 2; yaw += 0.1) {
  const normal = new THREE.Vector3(Math.sqrt(1 - 0.99 ** 2) * Math.cos(yaw), 0.99,
    Math.sqrt(1 - 0.99 ** 2) * Math.sin(yaw));
  const right = new THREE.Vector3().crossVectors(normal, new THREE.Vector3(0, 0, 1)).normalize();
  const forward = new THREE.Vector3().crossVectors(normal, right).normalize();
  for (let angle = 0; angle < Math.PI * 2; angle += 0.1) {
    const point = right.clone().multiplyScalar(Math.cos(angle)).addScaledVector(forward, Math.sin(angle));
    assert.ok(Math.abs(point.x) <= (ringDistance - point.z) * ringFrame.tanX);
    assert.ok(Math.abs(point.y) <= (ringDistance - point.z) * ringFrame.tanY);
  }
}
const testModel = new THREE.Mesh(new THREE.BoxGeometry(2, 0.2, 0.4));
testModel.position.set(0.7, 0.5, 0);
for (let yaw = 0; yaw < Math.PI * 2; yaw += 0.2) {
  const orientation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  const modelFrame = accessibleModelFrame(testModel, new THREE.Vector3(), orientation, ringFrame.tanX, ringFrame.tanY, 0.01);
  const manualFrame = accessibleModelFrame(testModel, new THREE.Vector3(), orientation, ringFrame.tanX, ringFrame.tanY, 0.01, modelFrame.distance * 2);
  assert.equal(manualFrame.distance, modelFrame.distance * 2, 'a manual zoom distance is preserved');
  const perspective = new THREE.PerspectiveCamera(50, 1200 / 800, 0.01, 100);
  const focal = 800 / (2 * Math.tan(25 * Math.PI / 180));
  perspective.position.set(0, 0, modelFrame.distance).applyQuaternion(orientation);
  perspective.quaternion.copy(orientation);
  perspective.setViewOffset(1200, 800, Math.round(modelFrame.horizontalCenter * focal),
    Math.round(ringFrame.offsetY - modelFrame.verticalCenter * focal), 1200, 800);
  perspective.updateMatrixWorld();
  const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  const projected = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (const x of [-1, 1]) for (const y of [0.4, 0.6]) for (const z of [-0.2, 0.2]) {
    const world = new THREE.Vector3(x + 0.7, y, z);
    const screen = world.clone().project(perspective);
    const sx = (screen.x + 1) * 600, sy = (1 - screen.y) * 400;
    projected.minX = Math.min(projected.minX, sx); projected.maxX = Math.max(projected.maxX, sx);
    projected.minY = Math.min(projected.minY, sy); projected.maxY = Math.max(projected.maxY, sy);
    const point = world.applyQuaternion(orientation.clone().invert());
    const depth = modelFrame.distance - point.z;
    assert.ok(depth >= 0.01, 'the spacecraft stays in front of the near plane while orbiting');
    const px = point.x / depth - modelFrame.horizontalCenter;
    const py = point.y / depth - modelFrame.verticalCenter;
    bounds.minX = Math.min(bounds.minX, px); bounds.maxX = Math.max(bounds.maxX, px);
    bounds.minY = Math.min(bounds.minY, py); bounds.maxY = Math.max(bounds.maxY, py);
    assert.ok(Math.abs(px) <= ringFrame.tanX + 1e-6, 'the spacecraft stays within the sides while orbiting');
    assert.ok(Math.abs(py) <= ringFrame.tanY + 1e-6, 'the spacecraft stays between the label and controls while orbiting');
  }
  assert.ok(Math.abs(bounds.minX + bounds.maxX) < 1e-6 && Math.abs(bounds.minY + bounds.maxY) < 1e-6,
    'the spacecraft is centered in the available view');
  assert.ok(Math.max((bounds.maxX - bounds.minX) / (2 * ringFrame.tanX),
    (bounds.maxY - bounds.minY) / (2 * ringFrame.tanY)) > 0.98,
  'the spacecraft fills at least one dimension of the available view');
  assert.ok(Math.abs((projected.minX + projected.maxX) / 2 - 600) < 1 &&
    Math.abs((projected.minY + projected.maxY) / 2 - 375) < 1,
  'the camera projection centers the spacecraft in the unobstructed view');
}
const probe = { position: new THREE.Vector3(3.8e9, 4.3e9, 1.68e10), radius: 0.0015 };
const followCamera = new CameraController({ nearestBody: () => ({ body: probe, altitude: 0 }) });
followCamera.stableOrbit = true;
followCamera.placeAt(probe, new THREE.Vector3(0.005, 0.002, 0.004));
followCamera.autoOrbit = 0.012;
const followDistance = followCamera.position.distanceTo(probe.position);
followCamera.reframeDistance(followDistance * 1.5);
assert.ok(Math.abs(followCamera.position.distanceTo(probe.position) / followDistance - 1.5) < 0.001,
  'an exploration view can be reframed around the followed object');
followCamera.reframeDistance(followDistance);
const pointCamera = new CameraController({ nearestBody: () => ({ body: null, altitude: 0 }) });
pointCamera.goToPoint(new THREE.Vector3(10, 0, 0), 5);
pointCamera.reframeDistance(12);
assert.equal(pointCamera.autopilot.dist1, 12, 'a flight arrives at the fitted distance');
const noInput = { flush: () => ({ dx: 0, dy: 0, wheel: 0, pinch: 0, panX: 0, panY: 0 }), down: () => false };
pointCamera.instantTravel = true;
const pointArrival = pointCamera.autopilot.point.clone().addScaledVector(pointCamera.autopilot.dir1, 12);
pointCamera.update(1 / 60, noInput, 1000, 600, Math.PI / 4);
assert.equal(pointCamera.autopilot, null, 'Calm Motion completes point travel in one frame');
assert.ok(pointCamera.position.distanceTo(pointArrival) < 1e-8, 'teleporting uses the flight destination');
for (let i = 0; i < 10000; i++) {
  probe.position.add(new THREE.Vector3(0.38, 0.43, 1.68));
  followCamera.update(1 / 60, noInput, 1000, 600, Math.PI / 4);
  if (i % 6 === 0) followCamera.reframeDistance(followDistance);
}
const relativeProbe = probe.position.clone().sub(followCamera.position).applyQuaternion(followCamera.quaternion.clone().invert());
assert.ok(Math.abs(followCamera.position.distanceTo(probe.position) / followDistance - 1) < 0.001,
  'following a distant spacecraft preserves the viewing distance');
assert.ok(Math.hypot(relativeProbe.x, relativeProbe.y) / -relativeProbe.z < 0.001,
  'following a distant spacecraft keeps it centred');
const distanceBeforeZoom = followCamera.position.distanceTo(probe.position);
const zoomInput = { ...noInput, flush: () => ({ dx: 0, dy: 0, wheel: 200, pinch: 0, panX: 0, panY: 0 }) };
followCamera.update(1 / 60, zoomInput, 1000, 600, Math.PI / 4);
assert.ok(Math.abs(followCamera.position.distanceTo(probe.position) / distanceBeforeZoom - Math.exp(0.24)) < 0.001,
  'manual zoom remains available while following');
followCamera.stableOrbit = false;
followCamera.update(1 / 60, noInput, 1000, 600, Math.PI / 4);
followCamera.position.add(new THREE.Vector3(0.01, 0, 0));
const repositionedDistance = followCamera.position.distanceTo(probe.position);
followCamera.stableOrbit = true;
followCamera.autoOrbit = 0;
followCamera.update(1 / 60, noInput, 1000, 600, Math.PI / 4);
assert.equal(followCamera.position.distanceTo(probe.position), repositionedDistance,
  'following does not restore an outdated offset after a mode change');
const originalStorage = globalThis.localStorage;
globalThis.localStorage = { getItem: () => JSON.stringify({ enabled: false, speech: false, calmMotion: false, scanSpeed: 2 }) };
const preferences = Object.create(AccessibleExplorer.prototype).load();
assert.equal(preferences.enabled, true, 'Easy Explore starts even when an older preference disabled it');
assert.equal(preferences.speech, false, 'startup preserves saved speech preferences');
assert.equal(preferences.calmMotion, false, 'startup preserves saved motion preferences');
assert.equal(preferences.scanSpeed, 2, 'startup preserves saved scan speed');
globalThis.localStorage = { getItem: () => null };
assert.equal(Object.create(AccessibleExplorer.prototype).load().calmMotion, false, 'Calm Motion defaults to off');
globalThis.localStorage = { getItem: () => JSON.stringify({ calmMotion: true }) };
assert.equal(Object.create(AccessibleExplorer.prototype).load().calmMotion, false, 'each launch starts Calm Motion off, even after a saved On choice');
globalThis.localStorage = originalStorage;
const bin = readFileSync('public/data/stars.bin');
const catalog = new StarCatalog(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength),
  JSON.parse(readFileSync('public/data/star-names.json', 'utf8')));
const universe = new Universe(catalog);
const travelCamera = new CameraController(universe);
const travelBody = universe.get('earth');
travelCamera.position.copy(travelBody.position).add(new THREE.Vector3(1e8, 2e8, 3e8));
travelCamera.goTo(travelBody, universe.star.position);
travelCamera.update(1 / 60, noInput, 1000, 600, Math.PI / 4);
assert.ok(travelCamera.autopilot, 'normal mode still flies to destinations');
const bodyArrival = travelBody.position.clone().addScaledVector(travelCamera.autopilot.dir1, travelCamera.autopilot.dist1);
travelCamera.instantTravel = true;
travelCamera.update(1 / 60, noInput, 1000, 600, Math.PI / 4);
assert.equal(travelCamera.autopilot, null, 'enabling Calm Motion completes the current flight');
assert.ok(travelCamera.position.distanceTo(bodyArrival) < 1e-6, 'body teleport preserves the arrival pose');
assert.equal(travelCamera.target, travelBody);
assert.equal(travelCamera.reference, travelBody, 'body teleport preserves following');
const anchoredCamera = new CameraController(universe);
anchoredCamera.instantTravel = true;
const anchorPosition = new THREE.Vector3(1e9, 2e9, 3e9);
anchoredCamera.goToPoint(anchorPosition, 1000, new THREE.Vector3(0, 0, 1), { radius: 500, name: 'Galaxy' });
anchoredCamera.update(1 / 60, noInput, 1000, 600, Math.PI / 4);
assert.equal(anchoredCamera.autopilot, null);
assert.equal(anchoredCamera.mode, 'orbit');
assert.ok(anchoredCamera.anchor.position.equals(anchorPosition), 'galaxy teleport establishes its orbit anchor');
assert.ok(Math.abs(anchoredCamera.position.distanceTo(anchorPosition) - 1000) < 1e-6);
const cloudCandidates = {
  count: 5,
  positions: new Float32Array([170, 0, 0, 80, 0, 0, 26, 0, 0, 50, 0, 0, 190, 0, 0]),
  radius: new Float32Array([10, 10, 10, 10, 10]),
};
assert.deepEqual(nearestGalaxyClouds(cloudCandidates, new THREE.Vector3()), [2, 3, 1],
  'nearest galaxies take priority over previously loaded distant clouds, within the three-cloud limit');
const calls = [];
const host = { universe };
for (const name of ['goToBodyId', 'goToStar', 'goToGalaxy', 'goToBlackHole', 'goToLandmark']) {
  host[name] = (...args) => calls.push([name, ...args]);
}
const destinations = accessibleDestinations(host);
const keys = new Set(destinations.map((destination) => destination.key));
const selectionView = Object.create(AccessibleExplorer.prototype);
selectionView.host = { universe, selected: universe.get('earth'), selectedStar: null, selectedGalaxy: null,
  selectedLandmark: null, camera: { reference: null } };
assert.equal(selectionView.selectionKey(), 'body:earth', 'the initial Earth selection can seed visit history');
selectionView.host.selected = null;
selectionView.host.selectedGalaxy = 25;
assert.equal(selectionView.selectionKey(), 'galaxy:25', 'galaxy selections retain their destination identity');
selectionView.host.selectedGalaxy = null;
selectionView.host.selectedStar = 'c123';
assert.equal(selectionView.selectionKey(), 'star:c123');
selectionView.host = {
  universe: { current: { starId: 'b1' }, blackHoles: [{ systemStarId: 'b1', entry: { id: 'b1', bodyId: 'm87star' } }] },
  selected: { id: 'm87star' }, selectedStar: null, selectedGalaxy: null, selectedLandmark: null,
  camera: { reference: null },
};
assert.equal(selectionView.selectionKey(), 'blackhole:b1', 'black holes retain their destination identity');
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
const history = new DestinationHistory();
const sample = ['earth', 'mars', 'venus'].map((key) => ({ key, name: key, go() {} }));
history.record('earth');
history.record('mars');
history.record('venus');
assert.equal(history.previous(sample)?.key, 'mars');
assert.equal(history.previous(sample)?.key, 'earth');
assert.equal(history.previous(sample), null, 'previous stops at the beginning');
assert.equal(history.next(sample)?.key, 'mars');
assert.equal(history.next(sample)?.key, 'venus');
assert.equal(history.next(sample), null, 'the end returns to random exploration');
assert.equal(history.previous(sample.filter((item) => item.key !== 'mars'))?.key, 'earth',
  'unavailable history entries are skipped');
assert.equal(history.next(sample.filter((item) => item.key !== 'mars'))?.key, 'venus');
history.previous(sample);
history.record('jupiter');
assert.equal(history.next(sample), null, 'a new selection discards forward history');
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
explorer.history = new DestinationHistory();
explorer.destinations = { next: () => ({ key: 'body:mars', name: 'Mars', go: () => actions.push('travel') }) };
explorer.continueExploring = () => actions.push('continue');
explorer.announce = () => {};
explorer.cancelSpeech = () => {};
explorer.chooseAvailableDestination();
assert.deepEqual(actions, ['stop tour', 'travel', 'continue'], 'manual travel stops the active tour first');
assert.equal(explorer.hasNavigatedNext, true, 'successful Next Place navigation unlocks Previous Place');
const unavailableNext = Object.create(AccessibleExplorer.prototype);
unavailableNext.host = host;
unavailableNext.history = new DestinationHistory();
unavailableNext.destinations = { next: () => null };
unavailableNext.hasNavigatedNext = false;
let unavailableNotice;
unavailableNext.announce = (text) => { unavailableNotice = text; };
unavailableNext.chooseAvailableDestination();
assert.equal(unavailableNext.hasNavigatedNext, false, 'an unavailable next destination does not unlock Previous Place');
assert.equal(unavailableNotice, 'Seçilebilecek bir yer bulunamadı');

const originalDocument = globalThis.document;
const originalWindow = globalThis.window;
globalThis.document = { getElementById: () => ({ textContent: '' }) };
const landChoices = Object.create(AccessibleExplorer.prototype);
const landLabel = { textContent: '' };
const landChoice = { hidden: true, disabled: false };
const readChoice = { hidden: false, disabled: false };
const previousChoice = { hidden: false, disabled: false };
let canLand = false;
let isLanded = false;
landChoices.landButton = landChoice;
landChoices.previousButton = previousChoice;
landChoices.mode = { hidden: true };
landChoices.dock = { querySelectorAll: () => [readChoice, landChoice, previousChoice] };
landChoices.host = {
  tours: { active: false },
  canLandOnSelected: () => canLand,
  isLandedOnSelected: () => isLanded,
};
landChoices.clearHighlight = () => {};
landChoices.restartAutoScan = () => {};
let sharedLandChoices;
landChoices.syncSharedChoices = () => { sharedLandChoices = [...landChoices.choices]; };
const screenDocument = globalThis.document;
globalThis.document = { getElementById: () => landLabel };
landChoices.refreshChoices();
assert.equal(previousChoice.disabled, true, 'Previous Place is disabled before Next Place is pressed');
assert.equal(landChoice.hidden, false, 'Land stays visible for an unavailable destination');
assert.equal(landChoice.disabled, true, 'Land is disabled for an unavailable destination');
assert.deepEqual(landChoices.choices, [readChoice], 'built-in scanning skips disabled Land');
assert.deepEqual(sharedLandChoices, [readChoice], 'shared scanning skips disabled Land');
canLand = true;
landChoices.refreshChoices();
assert.equal(landChoice.disabled, false, 'Land becomes enabled for a solid destination');
assert.deepEqual(sharedLandChoices, [readChoice, landChoice]);
assert.equal(landLabel.textContent, 'Yüzeye İn');
isLanded = true;
landChoices.refreshChoices();
assert.equal(landChoice.disabled, false, 'takeoff remains enabled while landed');
assert.equal(landLabel.textContent, 'Yüzeyden Kalk');
canLand = false;
isLanded = false;
landChoices.refreshChoices();
assert.equal(landChoice.hidden, false, 'Land stays visible after navigating away');
assert.equal(landChoice.disabled, true, 'Land is disabled again after selecting an unavailable destination');
landChoices.hasNavigatedNext = true;
landChoices.refreshChoices();
assert.equal(previousChoice.disabled, false, 'Previous Place is enabled after Next Place navigation');
assert.deepEqual(landChoices.choices, [readChoice, previousChoice], 'built-in scanning includes the unlocked Previous Place');
assert.deepEqual(sharedLandChoices, [readChoice, previousChoice], 'shared scanning includes the unlocked Previous Place');
globalThis.document = screenDocument;
const landingView = Object.create(AccessibleExplorer.prototype);
const landingButton = {};
const landingBody = {};
const landingFocuses = [];
const landingTimers = [];
let landed = false;
landingView.preferences = { enabled: true };
landingView.mode = { hidden: true };
landingView.details = { hidden: false };
landingView.detailsSelection = [landingBody];
landingView.landButton = landingButton;
landingView.host = {
  selected: landingBody,
  tours: { active: false },
  camera: { autopilot: null },
  isLandedOnSelected: () => landed,
  landOnSelected() { this.camera.autopilot = { t: 0, duration: 3 }; return true; },
};
landingView.currentSelection = () => [landingBody];
landingView.refreshChoices = () => {};
landingView.focusChoice = (button) => landingFocuses.push(button);
landingView.announce = () => {};
const landingWindow = globalThis.window;
globalThis.window = { setTimeout: (callback) => landingTimers.push(callback) };
landingView.activate('land');
landingView.syncSelection();
assert.deepEqual(landingFocuses, [], 'Take Off is not selected before the landing completes');
landingView.host.camera.autopilot.t = 3;
landingView.host.camera.autopilot = null;
landed = true;
landingView.syncSelection();
assert.deepEqual(landingFocuses, [landingButton], 'completed landing focuses Take Off through the shared focus helper');
landingView.syncSelection();
assert.equal(landingFocuses.length, 1, 'Take Off is focused once, not on every frame');
assert.equal(landingTimers.length, 0, 'landing focus is driven by arrival rather than a delayed refresh');
landed = false;
landingView.activate('land');
landingView.syncSelection();
landingView.host.camera.autopilot = null;
landingView.syncSelection();
assert.equal(landingFocuses.length, 1, 'cancelled landings do not steal focus');
assert.equal(landingView.pendingLandingFocus, null);
landingView.activate('land');
landingView.mode.hidden = false;
landingView.syncSelection();
assert.equal(landingView.pendingLandingFocus, null, 'opening the menu cancels pending Take Off focus');
globalThis.window = landingWindow;
const screens = Object.create(AccessibleExplorer.prototype);
screens.intro = {};
screens.audioMenu = {};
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
toursView.announceTourPage = () => {};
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

const backView = Object.create(AccessibleExplorer.prototype);
const backActions = [];
backView.showScreen = (screen) => backActions.push(screen);
backView.announce = (text) => backActions.push(text);
backView.activate('back');
assert.deepEqual(backActions, ['menu', 'Keşfetmeye Başla'], 'returning to the menu announces its first choice');
backView.hasExplored = true;
backView.activate('back');
assert.deepEqual(backActions.slice(-2), ['menu', 'Keşfe Devam Et'], 'returning after exploration announces Continue Exploring');

const timers = new Map();
let nextTimer = 0;
globalThis.window = {
  setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
  clearTimeout(id) { timers.delete(id); },
};
const pageSpeech = Object.create(AccessibleExplorer.prototype);
const pageSpeechActions = [];
const completions = [];
pageSpeech.choices = [{ getAttribute: () => null, lastElementChild: { textContent: 'Solar System Tour' } }];
pageSpeech.choiceIndex = 0;
pageSpeech.toursTitle = { textContent: 'Page 1 of 2' };
pageSpeech.mode = { hidden: false };
pageSpeech.tours = { hidden: false };
pageSpeech.isStandardOverlayOpen = () => false;
pageSpeech.stopAutoScan = () => pageSpeechActions.push('stop scan');
pageSpeech.startAutoScan = () => pageSpeechActions.push('resume scan');
pageSpeech.scanner = { setInputHeld: (held) => pageSpeechActions.push(`held:${held}`) };
pageSpeech.announce = (text, track) => {
  pageSpeechActions.push(`say:${text}:${track}`);
  return { finished: new Promise((resolve) => completions.push(resolve)), cancel() {} };
};
pageSpeech.announceTourPage();
assert.deepEqual(pageSpeechActions, ['stop scan', 'held:true', 'say:Page 1 of 2:true']);
completions.shift()({ reason: 'end', started: true });
await Promise.resolve();
const [timerId, timer] = [...timers.entries()][0];
assert.equal(timer.delay, 400, 'the first choice follows the page announcement after a short pause');
timers.delete(timerId);
timer.callback();
assert.equal(pageSpeechActions.at(-1), 'say:Solar System Tour:true');
completions.shift()({ reason: 'end', started: true });
await Promise.resolve();
assert.deepEqual(pageSpeechActions.slice(-2), ['held:false', 'resume scan'], 'scanning resumes after the first choice');
pageSpeech.announceTourPage();
completions.shift()({ reason: 'end', started: true });
await Promise.resolve();
pageSpeech.stopAnnouncementSequence();
assert.equal(timers.size, 0, 'navigation cancels the pending first-choice announcement');

pageSpeech.mode.hidden = true;
pageSpeech.host = { tours: { active: false } };
pageSpeech.details = { hidden: false };
pageSpeech.detailsSelection = ['earth'];
pageSpeech.currentSelection = () => ['earth'];
pageSpeech.detailsTitle = { textContent: 'Earth' };
pageSpeech.detailsType = { textContent: 'Planet' };
pageSpeech.choices[0].dataset = { action: 'read' };
pageSpeech.announceObject();
assert.equal(pageSpeechActions.at(-1), 'say:Earth. Planet:true');
completions.shift()({ reason: 'end', started: true });
await Promise.resolve();
const [objectTimerId, objectTimer] = [...timers.entries()][0];
assert.equal(objectTimer.delay, 400);
timers.delete(objectTimerId);
objectTimer.callback();
assert.equal(pageSpeechActions.at(-1), 'say:Daha fazla öğrenmek için Enter tuşuna basın:true',
  'the object announcement is followed by the Learn More instruction');
completions.shift()({ reason: 'end', started: true });
await Promise.resolve();
pageSpeech.announceObject();
completions.shift()({ reason: 'end', started: true });
await Promise.resolve();
const [staleTimerId, staleTimer] = [...timers.entries()][0];
timers.delete(staleTimerId);
pageSpeech.currentSelection = () => ['venus'];
const speechCount = pageSpeechActions.length;
staleTimer.callback();
assert.equal(pageSpeechActions.length, speechCount + 2, 'a changed destination only releases the scan hold');
assert.deepEqual(pageSpeechActions.slice(-2), ['held:false', 'resume scan'], 'a stale object prompt is not spoken');

pageSpeech.currentSelection = () => ['earth'];
pageSpeech.shared = {};
globalThis.window.speechSynthesis = { speaking: true, pending: false };
pageSpeech.announceObject();
completions.shift()({ reason: 'timeout', started: true });
await Promise.resolve();
const [waitTimerId, waitTimer] = [...timers.entries()][0];
assert.equal(waitTimer.delay, 100, 'a shared watchdog timeout waits while native speech is still playing');
timers.delete(waitTimerId);
globalThis.window.speechSynthesis.speaking = false;
waitTimer.callback();
const [followTimerId, followTimer] = [...timers.entries()][0];
assert.equal(followTimer.delay, 400, 'the prompt waits for the native speech to finish');
timers.delete(followTimerId);
followTimer.callback();
assert.equal(pageSpeechActions.at(-1), 'say:Daha fazla öğrenmek için Enter tuşuna basın:true');
globalThis.window.speechSynthesis.speaking = true;
completions.shift()({ reason: 'timeout', started: true });
await Promise.resolve();
const [promptWaitId, promptWait] = [...timers.entries()][0];
assert.equal(promptWait.delay, 100, 'auto-scan also waits for a timed-out prompt to finish');
timers.delete(promptWaitId);
globalThis.window.speechSynthesis.speaking = false;
promptWait.callback();
assert.deepEqual(pageSpeechActions.slice(-2), ['held:false', 'resume scan'], 'scanning resumes after the prompt finishes');
globalThis.window.speechSynthesis.speaking = true;
pageSpeech.announceObject();
completions.shift()({ reason: 'timeout', started: true });
await Promise.resolve();
const pendingWait = [...timers.values()][0];
pageSpeech.stopAnnouncementSequence();
assert.equal(timers.size, 0, 'navigation cancels a pending native-speech wait');
const afterCancel = pageSpeechActions.length;
pendingWait.callback();
assert.equal(pageSpeechActions.length, afterCancel, 'a stale wait cannot restart the announcement');
const staleLive = Object.create(AccessibleExplorer.prototype);
staleLive.live = { textContent: '' };
staleLive.preferences = { speech: true };
staleLive.shared = { NarbeVoiceManager: { speak() {}, cancel() {} } };
staleLive.announce('Old destination');
assert.equal(timers.size, 1, 'a live-region update is scheduled');
staleLive.cancelSpeech();
assert.equal(timers.size, 0, 'starting a new flight cancels the previous pending announcement');
globalThis.window = originalWindow;
const detailsNodes = {
  info: { hidden: false },
  'info-name': { textContent: 'Mars' },
  'info-type': { textContent: 'Planet' },
  'info-desc': { textContent: 'A desert planet. It is 6.5 billion years old! Another fact. Here is a longer final sentence with several words. Final short.' },
  'accessible-pause-label': { textContent: 'Pause' },
  'accessible-pause-icon': { textContent: 'Ⅱ' },
};
globalThis.document = { getElementById: (id) => detailsNodes[id] ?? null };
const details = Object.create(AccessibleExplorer.prototype);
details.mode = { hidden: true, focus() {} };
details.dock = { hidden: false };
details.details = { hidden: true, contains: () => false };
details.objectLabel = { hidden: true, style: {} };
details.descriptionPanel = { hidden: true };
const frameUI = Object.create(AccessibleExplorer.prototype);
frameUI.mode = { hidden: true };
frameUI.dock = { hidden: false, getBoundingClientRect: () => ({ top: 650 }) };
frameUI.objectLabel = { hidden: false, getBoundingClientRect: () => ({ bottom: 80 }) };
frameUI.descriptionPanel = { hidden: true, getBoundingClientRect: () => ({ top: 400 }) };
assert.deepEqual(frameUI.framingBounds(800), { top: 96, bottom: 634 }, 'framing avoids the label and dock');
frameUI.descriptionPanel.hidden = false;
assert.deepEqual(frameUI.framingBounds(800), { top: 96, bottom: 384 }, 'framing also avoids open details');
frameUI.mode.hidden = false;
assert.equal(frameUI.framingBounds(800), null, 'the menu does not apply exploration framing');
details.host = { selected: { id: 'mars' }, selectedStar: null, selectedGalaxy: null, selectedLandmark: null,
  camera: { reference: null, anchor: null }, tours: { active: false },
  time: { paused: false, togglePause() { this.paused = !this.paused; } } };
details.preferences = { enabled: true };
details.history = new DestinationHistory();
details.selectionKey = () => null;
details.detailsTitle = { textContent: '' };
details.detailsType = { textContent: '' };
details.detailsDescription = { textContent: '', hidden: true };
details.pauseButton = { hidden: false };
details.readButton = { setAttribute(name, value) { this[name] = value; } };
details.detailSentences = [];
details.detailSentenceIndex = 0;
let announcement;
let finishDetailSpeech;
details.refreshChoices = () => {};
let learnMoreFocuses = 0;
details.focusLearnMore = () => { learnMoreFocuses++; };
let focusedDetailButton;
details.focusChoice = (button) => { focusedDetailButton = button; globalThis.document.activeElement = button; };
details.announceObject = () => details.announce([details.detailsTitle.textContent, details.detailsType.textContent].filter(Boolean).join('. '));
details.announce = (text) => {
  announcement = text;
  return { finished: new Promise((resolve) => { finishDetailSpeech = resolve; }), cancel() {} };
};
details.announceSequence = (text) => details.announce(text);
let detailSpeechCancelled = false;
details.cancelSpeech = () => { detailSpeechCancelled = true; };
let speechPaused = false;
globalThis.window = {
  setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
  clearTimeout(id) { timers.delete(id); },
  speechSynthesis: {
  pause() { speechPaused = true; }, resume() { speechPaused = false; },
  get paused() { return speechPaused; },
  speaking: true, pending: false,
} };
details.host.camera.autopilot = { t: 1, duration: 5 };
details.syncSelection();
assert.equal(announcement, undefined, 'the destination is not announced during its flight');
details.host.camera.autopilot.t = 5;
details.host.camera.autopilot = null;
details.syncSelection();
assert.equal(details.details.hidden, false, 'selection automatically shows the object');
assert.equal(details.detailsTitle.textContent, 'Mars');
assert.equal(details.detailsType.textContent, 'Planet');
assert.equal(details.detailsDescription.hidden, true, 'description stays hidden until requested');
assert.equal(announcement, 'Mars. Planet', 'the name and type are announced automatically');
assert.equal(learnMoreFocuses, 1, 'a newly selected destination focuses Learn More');
details.host.selected = { id: 'interrupted' };
details.host.camera.autopilot = { t: 1, duration: 5 };
details.syncSelection();
details.host.camera.autopilot = null;
announcement = '';
details.syncSelection();
assert.equal(announcement, '', 'an interrupted flight does not announce an arrival');
details.host.selected = { id: 'mars' };
detailsNodes['info-name'].textContent = 'Mars';
details.host.camera.autopilot = { t: 5, duration: 5 };
details.syncSelection();
details.host.camera.autopilot = null;
details.syncSelection();
details.positionObjectLabel({ x: 290, y: 180 });
assert.deepEqual(details.objectLabel.style, {}, 'the label is not placed over the object');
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
assert.equal(details.detailsDescription.textContent, 'A desert planet. It is 6.5 billion years old!',
  'only the current sentence group is displayed');
assert.equal(details.detailsDescription.hidden, false);
assert.equal(details.descriptionPanel.hidden, false);
assert.equal(announcement, 'A desert planet. It is 6.5 billion years old!',
  'a short sentence is spoken together with the next sentence');
details.activate('read');
assert.equal(details.descriptionPanel.hidden, true, 'Learn More closes an open description');
assert.equal(details.readButton['aria-expanded'], 'false', 'Learn More reports that the description is closed');
details.activate('read');
assert.equal(details.descriptionPanel.hidden, false, 'Learn More can reopen the description');
assert.equal(details.readButton['aria-expanded'], 'true', 'Learn More reports that the description is open');
assert.equal(focusedDetailButton, details.pauseButton, 'Pause is focused while a sentence is being read');
details.activate('pause');
assert.equal(detailsNodes['accessible-pause-label'].textContent, 'Sürdür', 'Pause becomes Continue when clicked');
assert.equal(speechPaused, true, 'Pause pauses the current narration');
assert.equal(details.host.time.paused, true, 'Pause still pauses simulation time');
details.activate('pause');
assert.equal(speechPaused, false, 'Continue resumes the current sentence');
assert.equal(details.host.time.paused, false, 'Continue resumes simulation time after a manual pause');
finishDetailSpeech({ reason: 'end', started: true });
await Promise.resolve();
assert.equal(detailsNodes['accessible-pause-label'].textContent, 'Sürdür', 'Pause becomes Continue after a sentence ends');
assert.equal(details.host.time.paused, false, 'finishing a sentence does not pause the simulation');
details.activate('pause');
assert.equal(announcement, 'Another fact. Here is a longer final sentence with several words.',
  'Continue reads the next sentence group');
assert.equal(details.detailsDescription.textContent, announcement, 'the display advances with narration');
finishDetailSpeech({ reason: 'cancelled', started: true });
await Promise.resolve();
assert.equal(detailsNodes['accessible-pause-label'].textContent, 'Sürdür', 'interrupted narration can be continued');
details.activate('pause');
assert.equal(announcement, 'Another fact. Here is a longer final sentence with several words.',
  'continuing interrupted narration restarts the same group');
finishDetailSpeech({ reason: 'end', started: true });
await Promise.resolve();
details.activate('pause');
assert.equal(announcement, 'Final short.', 'a final short sentence remains readable without a following sentence');
assert.equal(details.detailsDescription.textContent, 'Final short.');
const focusBeforeLastSentence = learnMoreFocuses;
finishDetailSpeech({ reason: 'end', started: true });
await Promise.resolve();
assert.equal(learnMoreFocuses, focusBeforeLastSentence + 1, 'Learn More is focused after the last sentence');
details.readPlace();
details.activate('pause');
finishDetailSpeech({ reason: 'timeout', started: true });
await Promise.resolve();
assert.equal(details.detailState, 'paused', 'a shared speech timeout does not end a paused sentence');
const [detailTimerId, detailTimer] = [...timers.entries()][0];
assert.equal(detailTimer.delay, 100, 'timed-out narration is checked until speech actually ends');
details.activate('pause');
globalThis.window.speechSynthesis.speaking = false;
timers.delete(detailTimerId);
detailTimer.callback();
assert.equal(details.detailState, 'waiting', 'continuation becomes available when timed-out speech really ends');
globalThis.window.speechSynthesis.speaking = true;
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
details.host.time.paused = true;
details.activate('pause');
details.activate('pause');
assert.equal(details.host.time.paused, true, 'resuming narration does not unpause a previously paused simulation');
details.activate('pause');
const finishAfterClose = finishDetailSpeech;
const focusBeforeClose = learnMoreFocuses;
details.closeDetails();
finishAfterClose({ reason: 'end', started: true });
await Promise.resolve();
assert.equal(details.details.hidden, false, 'closing the details keeps the object name visible');
assert.equal(details.detailsDescription.hidden, true, 'closing the details hides the description');
assert.equal(details.descriptionPanel.hidden, true);
assert.equal(learnMoreFocuses, focusBeforeClose + 1, 'closing the details restores focus to Learn More');
assert.equal(detailSpeechCancelled, true, 'closing details stops the current narration');
assert.equal(speechPaused, false, 'closing paused details releases the speech engine');
assert.equal(detailsNodes['accessible-pause-label'].textContent, 'Sürdür', 'closing details preserves a paused simulation');
const speakDetails = details.announce;
details.announce = (text) => { announcement = text; };
detailsNodes['info-desc'].textContent = 'This first sentence contains six distinct words. Second sentence.';
details.readPlace();
assert.equal(details.detailState, 'waiting', 'Continue is available when spoken labels are unavailable');
details.activate('pause');
assert.equal(announcement, 'Second sentence.', 'Continue advances without spoken labels');
detailsNodes['info-desc'].textContent = 'One two — three four five. Also short! This is the next longer sentence. One two three four five six. End.';
details.readPlace();
assert.deepEqual(details.detailSentences, [
  'One two — three four five. Also short! This is the next longer sentence.',
  'One two three four five six.',
  'End.',
], 'five-word and consecutive short sentences merge forward, but six-word and final sentences remain separate');
assert.equal(details.detailsDescription.textContent, details.detailSentences[0]);
details.activate('pause');
assert.equal(details.detailsDescription.textContent, details.detailSentences[1]);
details.activate('pause');
assert.equal(details.detailsDescription.textContent, 'End.');
details.closeDetails();
details.announce = speakDetails;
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
const readButton = { dataset: { action: 'read' }, focus: () => focusActions.push('read focus') };
focusButton.dataset = { action: 'next-place' };
focusing.choices = [focusButton, readButton];
focusing.choiceIds.set(readButton, 'read');
focusActions.length = 0;
focusing.focusLearnMore();
assert.deepEqual(focusActions, ['highlight:1:false', 'align:read:true', 'read focus'],
  'Learn More is selected silently even when it is not the first dock button');

const opening = Object.create(AccessibleExplorer.prototype);
const openingActions = [];
opening.preferences = { enabled: true };
opening.details = { hidden: true };
opening.readButton = { setAttribute() {} };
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
openingActions.length = 0;
opening.audioChoicePending = true;
opening.openMenu(true);
assert.deepEqual(openingActions, ['audio', 'focus'], 'startup asks about audio without a welcome announcement');
for (const enabled of [false, true]) {
  const audioChoice = Object.create(AccessibleExplorer.prototype);
  const audioActions = [];
  audioChoice.audioChoicePending = true;
  audioChoice.preferences = { speech: !enabled, sound: !enabled };
  audioChoice.audio = {
    setEnabled: (value) => audioActions.push(['sound', value]),
    start: () => audioActions.push(['play']),
  };
  audioChoice.shared = { NarbeVoiceManager: { updateSettings: (settings) => audioActions.push(['voice', settings.ttsEnabled]) } };
  audioChoice.host = { tours: { setNarrationEnabled: (value) => audioActions.push(['narration', value]) } };
  audioChoice.save = () => audioActions.push(['save']);
  audioChoice.openMenu = (initial) => audioActions.push(['menu', initial]);
  audioChoice.chooseAudio(enabled);
  assert.equal(audioChoice.audioChoicePending, false);
  assert.equal(audioChoice.preferences.speech, enabled);
  assert.equal(audioChoice.preferences.sound, enabled);
  assert.ok(audioActions.some(([key, value]) => key === 'voice' && value === enabled));
  assert.ok(audioActions.some(([key, value]) => key === 'narration' && value === enabled));
  assert.equal(audioActions.some(([key]) => key === 'play'), enabled, 'only With Audio starts playback');
  assert.deepEqual(audioActions.at(-1), ['menu', true], 'both choices enter the existing opening menu');
}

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
speechView.audioChoicePending = true;
assert.equal(speechView.announce('Do not speak before audio is selected', true), undefined);
assert.equal(spoken, undefined, 'the pre-menu stays silent');
speechView.audioChoicePending = false;
const nativeTicket = speechView.announce(english[welcomeKey], true);
assert.equal(spoken.text, english[welcomeKey], 'welcome is sent to browser speech synthesis');
spoken.onstart();
spoken.onend();
assert.deepEqual(await nativeTicket.finished, { reason: 'end', started: true });
speechView.preferences.speech = false;
let sharedSpeech = 0;
speechView.shared = { NarbeVoiceManager: { speak: () => { sharedSpeech++; } } };
speechView.announce('Muted speech must not reach the remote voice manager');
assert.equal(sharedSpeech, 0, 'muting speech also gates the shared voice manager');
globalThis.speechSynthesis = originalSpeech;
globalThis.SpeechSynthesisUtterance = originalUtterance;
globalThis.document = originalDocument;
globalThis.window = originalWindow;
console.log(`PASS ${destinations.length} unique destinations, navigation routes and no-repeat cycles`);
