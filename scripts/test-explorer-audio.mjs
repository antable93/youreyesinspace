import assert from 'node:assert/strict';
import { rolldown } from 'rolldown';

const bundle = await rolldown({ input: 'src/ui/ExplorerAudio.ts' });
const output = await bundle.generate({ format: 'cjs' });
const module = { exports: {} };
new Function('module', 'exports', output.output[0].code)(module, module.exports);
const { ExplorerAudio } = module.exports;

class FakeAudio {
  constructor(url) {
    this.src = url;
    this.paused = true;
    this.ended = false;
    this.currentTime = 0;
    this.volume = 1;
    this.plays = 0;
    this.listeners = {};
  }
  addEventListener(type, callback) { this.listeners[type] = callback; }
  play() { this.paused = false; this.plays++; return Promise.resolve(); }
  pause() { this.paused = true; }
}
globalThis.Audio = FakeAudio;

const sound = new ExplorerAudio('music.mp3', 'whoosh.wav', true);
const music = sound.music;
const whoosh = sound.whoosh;
const flight = {};
sound.update(flight, false, false, 1);
assert.equal(music.plays, 0, 'music waits for a user gesture');
assert.equal(whoosh.plays, 0, 'travel sound waits for a user gesture');
sound.start();
sound.update(flight, false, false, 1);
assert.equal(music.plays, 1);
assert.equal(whoosh.plays, 1);
sound.update(flight, false, false, 1);
assert.equal(whoosh.plays, 1, 'one sound per flight');
const normalMusic = music.volume;
const normalWhoosh = whoosh.volume;
assert.ok(normalMusic <= 0.025, 'background music remains quiet when narration is not playing');
sound.update(flight, true, false, 1);
assert.ok(music.volume < normalMusic, 'music is lowered during speech');
assert.ok(music.volume <= 0.0065, 'background music stays especially quiet during narration');
assert.ok(whoosh.volume < normalWhoosh, 'travel audio is lowered during speech');
whoosh.currentTime = 0.5;
sound.update(flight, false, true, 1);
assert.equal(whoosh.paused, true, 'pausing stops the travel sound');
sound.update(flight, false, false, 1);
assert.equal(whoosh.plays, 2, 'travel sound resumes with the flight');
sound.update(null, false, false, 1);
assert.equal(whoosh.paused, true, 'arrival or interruption stops the travel sound');
sound.update({}, false, false, 1);
assert.equal(whoosh.plays, 3, 'a new flight plays the sound again');
sound.setEnabled(false);
assert.equal(music.paused, true);
assert.equal(whoosh.paused, true);
sound.update({}, false, false, 1);
assert.equal(whoosh.plays, 3, 'disabled audio does not play');
sound.setEnabled(true);
sound.start();
assert.equal(music.plays, 2, 'the sound setting can be re-enabled');

const muted = new ExplorerAudio('music.mp3', 'whoosh.wav', false);
muted.start();
muted.update({}, false, false, 1);
assert.equal(muted.music.plays, 0, 'a saved off preference prevents autoplay');
assert.equal(muted.whoosh.plays, 0);

const blocked = new ExplorerAudio('music.mp3', 'whoosh.wav', true);
let warnings = 0;
const warn = console.warn;
console.warn = () => { warnings++; };
blocked.music.play = () => Promise.reject(new Error('blocked'));
blocked.start();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(warnings, 1, 'playback failures are reported');
blocked.music.play = FakeAudio.prototype.play;
blocked.start();
assert.equal(blocked.music.plays, 1, 'a later gesture retries blocked playback');
console.warn = warn;
console.log('Explorer audio tests passed');
