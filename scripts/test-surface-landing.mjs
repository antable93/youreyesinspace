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
const { Universe, StarCatalog, CameraController } = module.exports;
const bin = readFileSync('public/data/stars.bin');
const catalog = new StarCatalog(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength),
  JSON.parse(readFileSync('public/data/star-names.json', 'utf8')));
const universe = new Universe(catalog);
universe.update(2461000, 0);
const mars = universe.get('mars');
assert.ok(mars);
const camera = new CameraController(universe);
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
console.log('Landing altitude, body rotation, view input, cancellation, opposite-side approach and takeoff passed.');
