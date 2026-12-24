import assert from 'node:assert/strict';
import { rolldown } from 'rolldown';
import * as THREE from 'three';

const bundle = await rolldown({
  input: '\0galaxy-cloud-test',
  external: (id) => id === 'three' || id.includes('i18n'),
  plugins: [{
    name: 'galaxy-cloud-test',
    resolveId(id) {
      if (id === '\0galaxy-cloud-test') return id;
      if (id === './shaders') return '\0mock-shaders';
    },
    load(id) {
      if (id === '\0galaxy-cloud-test') return `export { GalaxyCloud } from './src/render/GalaxyCloud.ts';`;
      if (id === '\0mock-shaders') return `export const Shaders = { galaxyCloudVert: '', pointsFrag: '' };`;
    },
  }],
});
const output = await bundle.generate({ format: 'cjs' });
const module = { exports: {} };
new Function('require', 'module', 'exports', output.output[0].code)(
  (id) => id === 'three' ? THREE : { _: (text) => text }, module, module.exports,
);
const { GalaxyCloud } = module.exports;
const scene = new THREE.Scene();
const model = {
  p: { seed: 1, type: 'E', catalog: true },
  radius: 140,
  luminosity: 100,
  center: new THREE.Vector3(),
  basis: new THREE.Matrix3(),
  sample: (_rng, position) => { position.set(1, 0, 0); return 'disc'; },
};
const cloud = new GalaxyCloud(0, model, scene, 1, 64);
const scale = () => cloud.points.material.uniforms.uFootprintScale.value;
cloud.update(new THREE.Vector3(), 1000, 1, true, true);
assert.equal(scale(), 0.5, 'Easy Explore sharpens clouds when inside their galaxy');
cloud.update(new THREE.Vector3(175, 0, 0), 1000, 1, true, true);
assert.ok(scale() > 0.5 && scale() < 1, 'the cloud footprint transitions smoothly outside the galaxy');
cloud.update(new THREE.Vector3(280, 0, 0), 1000, 1, true, true);
assert.equal(scale(), 1, 'distant galaxies keep their original appearance');
cloud.update(new THREE.Vector3(), 1000, 1, true, false);
assert.equal(scale(), 1, 'other presentation modes keep their original cloud footprints');
cloud.dispose(scene);
console.log('Galaxy cloud sharpness checks passed.');
