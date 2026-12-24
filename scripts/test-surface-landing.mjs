import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rolldown } from 'rolldown';
import * as THREE from 'three';

const bundle = await rolldown({
  input: '\0surface-test',
  external: (id) => id === 'three' || id.includes('i18n'),
  plugins: [{
    name: 'surface-test',
    resolveId(id) { if (id === '\0surface-test') return id; },
    load(id) {
      if (id === '\0surface-test') return `
        export { Universe } from './src/core/Universe.ts';
        export { StarCatalog } from './src/data/StarCatalog.ts';
        export { CameraController } from './src/camera/CameraController.ts';
        export { MoonSurfaceEmbed } from './src/ui/MoonSurfaceEmbed.ts';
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
const { Universe, StarCatalog, CameraController, MoonSurfaceEmbed } = module.exports;
const bin = readFileSync('public/data/stars.bin');
const catalog = new StarCatalog(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength),
  JSON.parse(readFileSync('public/data/star-names.json', 'utf8')));
const universe = new Universe(catalog);
universe.update(2461000, 0);
const mars = universe.get('mars');
assert.ok(mars);
const camera = new CameraController(universe);
camera.instantTravel = true;
camera.placeAt(mars, new THREE.Vector3(0, 0, mars.radius * 3));
let dragX = 0;
const input = {
  flush: () => { const dx = dragX; dragX = 0; return { dx, dy: 0, wheel: 0, pinch: 0, panX: 0, panY: 0 }; },
  down: () => false,
};
const step = () => camera.update(0.1, input, 1200, 800, Math.PI / 3);
camera.goToSurface(mars, 0.1);
step();
assert.equal(camera.mode, 'surface');
assert.ok(Math.abs(camera.altitude - 0.0017) < 1e-8, 'landing altitude is 1.7 m');
const local = camera.position.clone().sub(mars.position).applyQuaternion(mars.rotation.clone().invert());
const radialSurface = 1 / Math.sqrt((local.x ** 2 + local.z ** 2) / local.lengthSq() / mars.equatorialRadius ** 2
  + local.y ** 2 / local.lengthSq() / mars.polarRadius ** 2);
assert.ok(Math.abs(local.length() - radialSurface - 0.0017) < 1e-6, 'position is above the ellipsoid');
const start = camera.quaternion.clone();
dragX = 100;
step();
assert.ok(start.angleTo(camera.quaternion) > 0.05, 'drag changes view while landed');
const afterDrag = camera.quaternion.clone();
step();
assert.ok(afterDrag.angleTo(camera.quaternion) < 1e-6, 'view stays steady without input');
const bodyLocalBefore = camera.position.clone().sub(mars.position).applyQuaternion(mars.rotation.clone().invert());
mars.rotation.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.3));
step();
const bodyLocalAfter = camera.position.clone().sub(mars.position).applyQuaternion(mars.rotation.clone().invert());
assert.ok(bodyLocalBefore.distanceTo(bodyLocalAfter) < 1e-6, 'landing stays fixed to rotating body');
camera.leaveSurface();
assert.ok(camera.surfaceDeparture, 'takeoff retains the surface view during the transition');
assert.equal(camera.surfaceDeparture.body, mars);
assert.ok(Math.abs(camera.surfaceDeparture.height - 1.7) < 0.01, 'the surface transition starts at the actual 1.7 m altitude');
assert.ok(camera.surfaceFrame(new THREE.Quaternion()), 'the takeoff retains a stable local surface frame');
let takeoffPrevious = camera.quaternion.clone();
let maxTakeoffTurn = 0;
let lastDistance = camera.position.distanceTo(mars.position);
for (let i = 0; i < 150; i++) {
  universe.update(2461000 + (i + 1) / (60 * 86400), (i + 1) / 60);
  camera.update(1 / 60, input, 1200, 800, Math.PI / 3);
  maxTakeoffTurn = Math.max(maxTakeoffTurn, takeoffPrevious.angleTo(camera.quaternion));
  takeoffPrevious.copy(camera.quaternion);
  const distance = camera.position.distanceTo(mars.position);
  assert.ok(distance >= lastDistance - 0.01, 'takeoff does not descend');
  if (camera.surfaceDeparture) {
    assert.ok(Math.abs(camera.altitude * 1000 - camera.surfaceDeparture.height) < 0.01, 'HUD altitude matches the visible ascent');
    if (i === 29) assert.ok(camera.surfaceDeparture.height < 100, 'early takeoff stays close to the visible surface');
  }
  lastDistance = distance;
}
assert.ok(maxTakeoffTurn < 0.04, `takeoff rotation should be smooth: ${maxTakeoffTurn} rad per frame`);
assert.equal(camera.surfaceDeparture, null, 'the surface transition ends after takeoff');
assert.equal(camera.mode, 'orbit');
assert.ok(!camera.isLandedOn(mars), 'takeoff clears landing');
camera.goToSurface(mars, 0.1);
step();
camera.leaveSurface();
const beforeCancel = camera.quaternion.clone();
dragX = 10;
step();
assert.equal(camera.autopilot, null, 'input cancellation ends takeoff');
assert.ok(camera.surfaceDeparture, 'input cancellation finishes blending the surface instead of cutting away');
assert.ok(beforeCancel.angleTo(camera.quaternion) < 0.1, 'cancelling takeoff does not snap the view');
for (let i = 0; i < 10; i++) step();
assert.equal(camera.surfaceDeparture, null, 'the cancelled transition finishes');
assert.equal(camera.surfaceFrame(new THREE.Quaternion()), false, 'cancelled takeoff releases the surface frame');
camera.goToSurface(mars, 3);
dragX = 10;
step();
assert.equal(camera.mode, 'orbit', 'input cancels the landing flight');
assert.ok(!camera.isLandedOn(mars));
camera.placeAt(mars, new THREE.Vector3(0, 0, mars.radius * 3));
camera.goToSurface(mars, 3.2);
let previous = camera.quaternion.clone();
let finalTurn = 0;
while (camera.autopilot) {
  step();
  finalTurn = previous.angleTo(camera.quaternion);
  previous.copy(camera.quaternion);
}
assert.ok(finalTurn < 0.25, `arrival should not snap abruptly: ${finalTurn} rad`);
const sunward = universe.star.position.clone().sub(mars.position).normalize();
camera.placeAt(mars, sunward.clone().multiplyScalar(-mars.radius * 3));
camera.goToSurface(mars, 1);
for (let i = 0; i < 11; i++) {
  step();
  assert.ok(Number.isFinite(camera.position.length()), 'opposite-side approach stays finite');
  assert.ok(camera.position.distanceTo(mars.position) > mars.polarRadius, 'approach does not cross the body');
}
assert.ok(camera.isLandedOn(mars));
const moon = universe.get('moon');
assert.ok(moon);
camera.placeAt(moon, new THREE.Vector3(0, 0, moon.radius * 3));
camera.goToSurface(moon, 0.1);
step();
dragX = 400;
step();
camera.leaveSurface();
let previousMoonView = camera.quaternion.clone();
let moonTurn = 0;
while (camera.autopilot) {
  camera.update(1 / 60, input, 1200, 800, Math.PI / 3);
  moonTurn = Math.max(moonTurn, previousMoonView.angleTo(camera.quaternion));
  previousMoonView.copy(camera.quaternion);
}
assert.ok(moonTurn < 0.04, `takeoff stays smooth after looking around on the Moon: ${moonTurn} rad per frame`);
assert.equal(camera.surfaceDeparture, null);

const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
const oldWarn = console.warn;
const oldError = console.error;
const oldSetTimeout = globalThis.setTimeout;
const oldClearTimeout = globalThis.clearTimeout;
const warnings = [];
const errors = [];
const frames = [];
const overlay = {};
const messageListeners = new Set();
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {
    location: { origin: 'http://localhost:5187' },
    addEventListener(type, handler) { assert.equal(type, 'message'); messageListeners.add(handler); },
    removeEventListener(type, handler) { assert.equal(type, 'message'); messageListeners.delete(handler); },
  },
});
function controlsReady(frame, origin = 'https://antable93.github.io', source = frame.contentWindow) {
  for (const handler of messageListeners) handler({
    origin, source, data: { type: 'moon-surface:controls-ready' },
  });
}
let adapterRequests = 0;
function setGPU(gpu) {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { gpu } });
}
Object.defineProperty(globalThis, 'document', {
  configurable: true,
  value: {
    createElement(tag) {
      assert.equal(tag, 'iframe');
      const frame = {
        attributes: {}, listeners: {}, removed: false, style: {},
        contentWindow: {
          messages: [],
          postMessage(data, origin) { this.messages.push({ data, origin }); },
        },
        setAttribute(key, value) { this.attributes[key] = value; },
        addEventListener(key, handler) { this.listeners[key] = handler; },
        remove() { this.removed = true; },
      };
      return frame;
    },
    getElementById(id) { assert.equal(id, 'overlay'); return overlay; },
    body: { insertBefore(frame, sibling) { assert.equal(sibling, overlay); frames.push(frame); } },
  },
});
console.warn = (...args) => warnings.push(args);
console.error = (...args) => errors.push(args);
try {
  setGPU(undefined);
  const unsupported = new MoonSurfaceEmbed();
  assert.equal(unsupported.update(true), false);
  assert.equal(frames.length, 0, 'no iframe without WebGPU');

  setGPU({ requestAdapter: async () => null });
  const noAdapter = new MoonSurfaceEmbed();
  noAdapter.update(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(noAdapter.update(true), false);
  assert.equal(frames.length, 0, 'no iframe without an available adapter');

  setGPU({ requestAdapter: async () => { throw new Error('adapter failed'); } });
  const failed = new MoonSurfaceEmbed();
  failed.update(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(failed.update(true), false);
  assert.equal(frames.length, 0, 'failed support checks retain the built-in surface');
  assert.equal(warnings.length, 2);
  assert.equal(errors.length, 1, 'unexpected adapter failure is explicitly logged');

  let resolveAdapter;
  setGPU({ requestAdapter: (options) => {
    assert.equal(options.powerPreference, 'high-performance');
    adapterRequests++;
    return new Promise((resolve) => { resolveAdapter = resolve; });
  } });
  const supported = new MoonSurfaceEmbed();
  assert.equal(supported.update(false), false);
  assert.equal(adapterRequests, 0, 'no GPU check before landing');
  assert.equal(supported.update(true), false, 'waits for support before embedding');
  assert.equal(supported.update(true), false);
  assert.equal(adapterRequests, 1, 'pending support check is not repeated each frame');
  supported.update(false);
  resolveAdapter({});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(supported.update(false), false);
  assert.equal(frames.length, 0, 'leaving during the check cannot mount a stale iframe');
  assert.equal(supported.update(true), false, 'built-in surface remains visible while the iframe loads');
  const firstFrame = frames[0];
  assert.equal(firstFrame.src, 'https://antable93.github.io/moon-surface/?ui=0&parentOrigin=http%3A%2F%2Flocalhost%3A5187');
  assert.equal(firstFrame.attributes.sandbox, 'allow-scripts allow-same-origin', 'pointer lock is not allowed');
  assert.equal(firstFrame.inert, true, 'iframe cannot capture focus or switch input');
  assert.equal(firstFrame.tabIndex, -1);
  assert.equal(firstFrame.style.opacity, '0');
  firstFrame.listeners.load();
  assert.deepEqual(firstFrame.contentWindow.messages, [{
    data: { type: 'moon-surface:hello' }, origin: 'https://antable93.github.io',
  }], 'the parent requests a bridge handshake instead of injecting cross-origin events');
  controlsReady(firstFrame, 'https://untrusted.example');
  controlsReady(firstFrame, 'https://antable93.github.io', {});
  assert.equal(firstFrame.contentWindow.messages.length, 1, 'untrusted bridge acknowledgments are ignored');
  assert.equal(supported.update(true), true, 'loaded iframe replaces the built-in surface');
  controlsReady(firstFrame);
  assert.deepEqual(firstFrame.contentWindow.messages.at(-1), {
    data: { type: 'moon-surface:key', code: 'KeyW', pressed: true },
    origin: 'https://antable93.github.io',
  }, 'landing holds W once the remote bridge is ready');
  const heldMessages = firstFrame.contentWindow.messages.length;
  supported.update(true);
  assert.equal(firstFrame.contentWindow.messages.length, heldMessages, 'holding W does not flood messages each frame');
  supported.update(true, true, true);
  assert.equal(firstFrame.contentWindow.messages.at(-1).data.pressed, false, 'Pause releases W');
  supported.update(true, true, false);
  assert.equal(firstFrame.contentWindow.messages.at(-1).data.pressed, true, 'Continue holds W again');
  assert.equal(firstFrame.style.opacity, '1');
  supported.update(true);
  assert.equal(frames.length, 1, 'frame is reused while landed');
  supported.update(false);
  assert.equal(firstFrame.contentWindow.messages.at(-1).data.pressed, false, 'takeoff releases W before removing the frame');
  assert.equal(firstFrame.removed, true, 'takeoff/navigation unloads the remote renderer');
  assert.equal(supported.update(true), false);
  assert.equal(frames.length, 2, 'another Moon landing starts a fresh frame');
  frames[1].listeners.error();
  assert.equal(supported.update(true), false, 'load errors retain the built-in surface');
  assert.equal(frames[1].removed, true);
  assert.equal(errors.length, 2, 'iframe load failure is explicitly logged');
  firstFrame.listeners.load();
  assert.equal(supported.update(true), false, 'stale load events cannot restore an unloaded frame');

  setGPU({ requestAdapter: async () => ({}) });
  const preloaded = new MoonSurfaceEmbed();
  const beforePreload = frames.length;
  assert.equal(preloaded.update(false, true), false, 'preloading never replaces the orbital view');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(preloaded.update(false, true), false);
  assert.equal(frames.length, beforePreload + 1, 'Moon selection loads the iframe before landing');
  const warmFrame = frames.at(-1);
  assert.equal(warmFrame.style.opacity, '0', 'preloading conceals the frame without suppressing its animation loop');
  warmFrame.listeners.load();
  assert.equal(preloaded.update(false, true), false);
  controlsReady(warmFrame);
  assert.equal(warmFrame.contentWindow.messages.at(-1).data.pressed, false, 'preloading never starts forward movement');
  assert.equal(warmFrame.style.opacity, '0', 'a loaded preload cannot flash over the orbital view');
  assert.equal(preloaded.update(true, true), true, 'landing immediately reuses the loaded frame');
  assert.equal(warmFrame.contentWindow.messages.at(-1).data.pressed, true);
  assert.equal(warmFrame.style.opacity, '1');
  assert.equal(frames.length, beforePreload + 1, 'landing does not navigate or create another iframe');
  assert.equal(preloaded.update(false, true), false, 'takeoff restores the explorer view');
  assert.equal(warmFrame.contentWindow.messages.at(-1).data.pressed, false, 'a retained preload stops moving on takeoff');
  assert.equal(warmFrame.style.opacity, '0');
  assert.equal(warmFrame.removed, false, 'the selected Moon keeps its warm frame for another landing');
  assert.equal(preloaded.update(true, true), true);
  preloaded.update(false, false);
  assert.equal(warmFrame.removed, true, 'leaving the Moon unloads its preloaded renderer');
  assert.equal(messageListeners.size, 0, 'unloading removes the bridge listener');

  let timeoutCallback;
  let clearedTimer;
  globalThis.setTimeout = (callback, delay) => {
    assert.equal(delay, 30_000, 'remote loading has a bounded 30-second deadline');
    timeoutCallback = callback;
    return 123;
  };
  globalThis.clearTimeout = (timer) => { clearedTimer = timer; };
  setGPU({ requestAdapter: async () => ({}) });
  const stalled = new MoonSurfaceEmbed();
  stalled.update(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stalled.update(true), false);
  const stalledFrame = frames.at(-1);
  timeoutCallback();
  assert.equal(clearedTimer, 123);
  assert.equal(stalledFrame.removed, true, 'stalled iframe is unloaded at the deadline');
  assert.equal(stalled.update(true), false, 'timeout retains the built-in surface without repeated requests');
  assert.equal(errors.length, 3, 'load timeout is explicitly logged');

  let controlsTimeout;
  globalThis.setTimeout = (callback, delay) => {
    assert.ok(delay === 30_000 || delay === 10_000);
    if (delay === 10_000) controlsTimeout = callback;
    return delay;
  };
  const noBridge = new MoonSurfaceEmbed();
  noBridge.update(true);
  await new Promise((resolve) => setImmediate(resolve));
  noBridge.update(true);
  const noBridgeFrame = frames.at(-1);
  noBridgeFrame.listeners.load();
  controlsTimeout();
  assert.equal(warnings.length, 3, 'an unpublished remote bridge is explicitly reported');
  assert.equal(noBridgeFrame.contentWindow.messages.length, 1, 'W is not sent without the remote acknowledgment');
  noBridge.update(true);
  controlsReady(noBridgeFrame);
  assert.equal(noBridgeFrame.contentWindow.messages.at(-1).data.pressed, true, 'a delayed acknowledgment still enables movement');
  noBridge.update(false);
  assert.equal(messageListeners.size, 0);
} finally {
  if (oldNavigator) Object.defineProperty(globalThis, 'navigator', oldNavigator);
  else delete globalThis.navigator;
  if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
  else delete globalThis.document;
  if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
  else delete globalThis.window;
  console.warn = oldWarn;
  console.error = oldError;
  globalThis.setTimeout = oldSetTimeout;
  globalThis.clearTimeout = oldClearTimeout;
}
console.log('Landing altitude, body rotation, view input, cancellation, opposite-side approach and takeoff passed.');
console.log('Moon iframe WebGPU gating, pointer-lock sandbox, input isolation and unload lifecycle passed.');
console.log('Moon W hold/release, pause/continue, origin-checked handshake and missing-bridge warning passed.');
