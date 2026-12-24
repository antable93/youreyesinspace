# Your Eyes In Space

**Original project: [Your Eyes In Space](https://youreyesinspace.com).** A Space Engine–style universe explorer that
runs in the browser. Fly seamlessly from the Solar System to the edge of the observable universe
(13.8 Gpc); real star/galaxy catalogues plus a deterministic procedural universe.
Vite · TypeScript · Three.js. UI in English, Turkish, German, Spanish and French.

## Features

- **Solar System** — planets, dwarf planets, moons and comets from NASA/JPL Keplerian elements;
  procedural surface/atmosphere/cloud/ring shaders, eclipse and ring shadows.
- **Real surface imagery** — Earth (NASA Blue Marble NG + Black Marble night lights), Moon (LRO WAC),
  Mars (Viking MDIM 2.1); altitude-based LOD tile streaming straight from NASA servers.
- **Humanity's spacecraft** — Voyager 1/2, Pioneer 10/11, New Horizons, Parker, ISS, Hubble, JWST (L2),
  Perseverance, Curiosity, Juno; current positions and NASA 3D models.
- **Stars** — 109,000 real stars from the HYG catalogue; procedural planetary systems; interstellar
  flight and a flyable Milky Way.
- **Galaxies** — 55 real galaxies plus a procedural cosmic web out to 13.8 Gpc; LOD chain.
- **Black holes** — Sagittarius A* (with the S2/S38/S55 orbits), M87*, M31*, Centaurus A*, Cygnus X-1,
  Gaia BH1, V404 Cygni, A0620-00, LMC X-1/X-3, M33 X-7 and more; real-time screen-space Schwarzschild
  ray tracing (null geodesics), accretion disc with Doppler beaming and gravitational redshift, shadow
  and Einstein ring.
- **Deep-sky landmarks** — the Orion, Carina, Tarantula and NGC 604 nebulae; the Pleiades, Omega Centauri
  and Mayall II clusters; the Crab, SN 1987A and Cas A remnants; record-holding stars such as Eta Carinae,
  R136a1 and WOH G64 — at their real positions in the Milky Way and neighbouring galaxies, all flyable.
- **Pulsars** — the Crab and Vela pulsars, the first pulsar PSR B1919+21, the first exoplanet host
  PSR B1257+12 (with Draugr, Poltergeist and Phobetor), the fastest pulsar J1748-2446ad (716 Hz), the
  Hulse–Taylor binary, Geminga, J0437-4715 and the magnetar SGR 1806-20; neutron stars spinning at their
  real periods, sweeping beam cones along the magnetic axis that flash when they cross the line of sight.
- **Mission planner** — pick a departure body and a target in the Solar System and get a route for the
  selected simulation time: launch-window scan with a Lambert solver, Hohmann (Earth→Moon), single
  gravity-assist transfers, elliptical capture; the Δv budget is compared against real vehicles (Voyager,
  New Horizons, Parker, Juno, Galileo, Cassini, Dawn, Orion, Starship). Sci-fi ships (Enterprise-D /
  NCC-1701 warp, Millennium Falcon / X-wing hyperspace, Rocinante constant acceleration) can reach stars,
  pulsars, black holes and galaxies. On launch the vehicle is added to the scene, the trajectory is drawn
  and the camera follows live; on interstellar arrival the reference frame switches to the target system.
- **Guided tours** — ten narrated lessons (Solar System, Mars and its rovers, Jupiter's moons, Saturn,
  spacecraft, the life of stars, black holes, pulsars, neighbouring stars, galaxies). Each stop flies the
  camera to the object while a synthetic voice (xAI TTS, voice "altair") explains it; subtitles follow the
  per-sentence timestamps. Each sentence pauses the narration and simulation until Continue Tour;
  Repeat replays the current sentence; Previous can return to the preceding stop. Pause resumes the
  current sentence without advancing. Audio exists for all five languages;
  if a locale lacks it, English audio plays with localized subtitles. The explorer downloads and
  caches the selected language's recordings in the background (about 20–22 MiB) for use if the
  server becomes unavailable. Recordings must finish downloading first; browser storage may be
  unavailable or cleared, and playback can still fail due to browser or device audio restrictions.
  This cache does not make the rest of the app available offline.
- **Camera** — free flight, orbit, follow, autopilot, pointer-locked roaming; floating origin plus a
  logarithmic depth buffer (from 1 m to 10¹³ km).
- **UI** — the interactive explorer first asks With Audio or Without Audio on every launch,
  using a silent screen with large buttons and Space/Enter scanning. With Audio enables music,
  travel sounds, spoken labels and guided-tour narration; Without Audio mutes all of them while
  retaining tour subtitles. Either choice opens the Easy Explore menu; its Spoken Labels switch
  remains available, while music and sound effects are controlled only by the opening audio choice.
  Calm Motion starts off on every launch, regardless of its saved setting. Turning it on for the current session teleports to
  destinations, including guided-tour stops, instead of flying, and fits the view immediately;
  surface landing and takeoff transitions remain unchanged. The Easy Explore menu has large controls,
  Space/Enter scanning, spoken labels, auto-scan, calm rotating
  views, random non-repeating Solar System and Places destinations, large tour choices and dedicated
  tour controls, a clean view without object markers or names, visible asteroid and Kuiper belts,
  automatic names and types above visible objects, non-modal descriptions through Learn More, and surface
  landings for solid bodies. The Land button stays visible while exploring, is disabled when landing
  is unavailable, and becomes Take Off while landed. Completing a requested landing focuses and
  selects Take Off for scanning; cancelled landings or opening the menu do not steal focus.
  Scanning skips the Land button when disabled.
  Previous Place starts disabled and is skipped by scanning until Next Place successfully selects
  a destination. It then revisits earlier destinations in this session; Next Place
  moves forward through that history before choosing a new destination. Destination order reshuffles
  after every available destination is visited. Learn More displays and reads one sentence at a time,
  combining sentences of five words or fewer with the next sentence when available; a final short
  sentence remains on its own. Pause
  becomes Continue to resume a paused sentence or read the next one. Press Learn More again to hide the description.
  Pulsars are excluded from Easy Explore's random destinations and guided-tour choices.
  Guided tours are split across two pages, with switch-accessible page controls; the first choice
  is focused and selected when a menu or tour page opens. Each tour page announces its first choice
  after the page number, unless navigation interrupts the announcement. Menus retain their original
  single-column layout and large controls, scrolling when needed on shorter screens.
  Unresolved galaxy stars use smaller footprints when viewed from
  inside their galaxy, keeping the Easy Explore background sharper without changing the Sun's glow.
  Speech, auto-scan, motion, and scan-speed controls are available directly on the main menu.
  Quiet background music and a travel whoosh are available in Easy Explore through With Audio
  on the opening screen. Teleports do not play a travel whoosh. Audio starts after a user gesture, is lowered during speech, and
  uses bundled files; playback can still be blocked by browser or device restrictions. Sound credits
  and licence terms are listed in NOTICE.md.
  The Previous Place and Next Place controls remain available while exploring. Easy Explore loads Narbehouse's
  shared scanning and voice resources on startup.
  The opening menu selects Start Exploring and announces a welcome when spoken labels are enabled;
  browser autoplay restrictions can prevent speech until interaction.
  Destination names and types are announced on arrival, not during the flight; accessible guided
  tours also begin each stop's narration on arrival. When exploring, Learn More is selected and the
  object announcement is followed by an Enter-key prompt. For these announcements, scanning waits if the shared voice manager times out while speech
  is still playing. Returning to the menu offers Continue Exploring.
  The exploration camera fits destinations between the label and controls and follows moving
  objects, including small spacecraft far from the Sun, while slowly orbiting them. Spacecraft
  framing follows their changing silhouette and eases into its final fit when Calm Motion is off,
  and manual zoom remains available. Guided-tour camera behavior is unchanged when Calm Motion is off.
  Their shared settings control scanning and speech, and their voice manager selects English
  voices; scan cycles include a blank position and Space can pause automatic scanning.
  If the resources cannot load, the built-in controls remain available and an error is logged.
  The remote scripts can change independently and require a network connection.
  The interactive explorer opens at Earth; Reach resumes its own saved journey.
  Surface landings show an offline, illustrative procedural landscape, not actual terrain or imagery;
  takeoff rises from that landscape and blends into the orbital view.
  In Easy Explore, completed Moon landings instead display
  [Moon surface](https://antable93.github.io/moon-surface/) in an iframe when WebGPU has an available
  adapter and the iframe finishes loading. Selecting the Moon preloads the hidden iframe during
  travel and orbital viewing; landing reuses it instead of starting a new navigation.
  The built-in surface stays visible if loading is still in progress;
  a load error or 30-second timeout is logged and retains that surface.
  This remote, procedural view requires a network connection and is not measured lunar
  terrain. Without WebGPU or an adapter, the built-in surface remains available. The iframe denies
  pointer lock and is display-only so scanning, menus and takeoff remain controlled by the explorer;
  takeoff hides and retains it while the Moon is selected, and navigating away unloads it.
  The remote renderer runs while preloaded, so it also uses GPU resources during Moon viewing.
  Preloading reduces startup delays, but the remote page does not provide a first-frame-ready signal.
  With the corresponding `moon-surface` input-bridge update published, the explorer holds W
  while landed, releases it on Pause or takeoff, and resumes it on Continue. It uses
  origin-checked parent/iframe messages rather than cross-origin keyboard injection.
  Preloaded or hidden views do not move. If the remote input bridge does not acknowledge
  the connection, a warning is logged and automatic movement remains disabled.
  The Moon-side changes must be published by the owner before the live iframe supports this;
  preparing both repositories locally does not change the hosted renderer.
  The remote renderer can still report its own
  initialization or GPU errors, which the cross-origin parent cannot inspect. Standard explorer
  and Reach surfaces are unchanged.
- **Mobile** — touch controls (one finger look/orbit, two fingers zoom/fly and pan, tap / double tap),
  phone layout (bottom-sheet panels, safe areas), automatic lower render scale on mobile.
- **Multilingual** — English, Turkish, German, Spanish, French. UI, info panels, the mission planner and
  all body/landmark descriptions are translated; the language is detected from the browser and can be
  selected with a URL parameter such as `?lang=de`.

## Development

```bash
npm ci
npm run dev        # http://localhost:5173
npm run typecheck
npm run build      # dist/
npm run build:static # refresh the publishable files at the repository root
```

`index.dev.html` and `src/` remain the editable Vite/TypeScript project. The development
server serves that entry at its usual `/` URL; `npm run build` still produces `dist/index.html`.
The root `index.html` is generated static HTML: do not edit it or the root `assets/` files
directly. Edit the source, then run `npm run build:static` before publishing. That command
copies the runtime data, models, imagery and audio to the root and removes only stale
compiled files recorded in `.static-assets.json`; unrelated files are preserved.

To rebuild the star catalogue (requires the HYG CSV):

```bash
node scripts/build-stars.mjs /path/to/hygdata_v41.csv
```

Translations: the source language is Turkish; `_('…')` calls, `data-i18n*` attributes and the
display fields of the data files are used as keys. Dictionaries live in
`src/i18n/locales/<lang>/{ui,data}.json`. To find missing/unused keys:

```bash
node scripts/i18n-check.mjs              # report (exit 1 if anything is missing)
node scripts/i18n-check.mjs --missing de # list missing keys for one language
```

Guided-tour narration: the scripts live in `src/data/tours.ts` (Turkish source text); the other
languages are ordinary dictionary entries in `locales/<lang>/data.json`. The audio under
`public/tours/<lang>/<tour>/<step>.mp3` and the manifests with sentence timings are generated with the
xAI TTS API (the key is read from the environment only):

```bash
XAI_API_KEY=… node scripts/translate-tours.mjs            # draft de/es/fr/en texts with Grok (review them!)
XAI_API_KEY=… node scripts/tts-tours.mjs --lang tr,en     # voice new/changed steps (skips unchanged ones)
```

## Local build and CI

The application builds to static `dist/` with `npm run build`. The fork's
`.github/workflows/ci.yml` runs typecheck and build only.

The repository also contains a generated static site at its root. To publish it
directly from the existing `main` branch:

1. Run `npm run build:static`.
2. Publish the updated root `index.html`, `.nojekyll`, `.static-assets.json`, `assets/`,
   and runtime asset files/directories alongside the preserved source.
3. In **Settings > Pages**, choose **Deploy from a branch**, **main**, and **/ (root)**.

No Pages Actions workflow, separate publishing branch, or `docs` folder is required.
The generated site uses relative URLs and can run at
`https://antable93.github.io/youreyesinspace/` or another static hosting path.
`.nojekyll` disables Jekyll processing. The owner must enable Pages and verify the
remote deployment; no publication has been performed by the agent.
Ordinary development and Reach builds retain their existing base paths, and
`build:static` refuses to publish a `REACH_PACKAGE=1` build over the explorer.
Only the human owner may publish branches, tags, releases, or deployments.

## Architecture (short)

```
src/core      Engine (renderer, post-processing), Universe, StarSystem, CelestialBody, TimeSystem, TourPlayer
src/math      Kepler solver, reference frames (ecliptic ↔ scene)
src/data      Solar System, spacecraft, black hole and deep-sky data, HYG catalogue reader, imagery providers
src/gen       Procedural star-system generator
src/galaxy    Galaxy catalogue/model, procedural stars, far-universe layers
src/render    Body/tile/star/galaxy/orbit renderers, black-hole lensing pass and GLSL shaders
src/camera    Camera controller (modes, autopilot, speed scaling)
src/ui        HUD, panels, settings, search, places menu, mission planner, tour panel
src/i18n      Translation runtime and dictionaries
```

## License

Code: [MIT](LICENSE). See [NOTICE.md](NOTICE.md) for the licences of data, models and streamed imagery
(the HYG-derived catalogue is **CC BY-SA 4.0**; NASA content is public domain). The name "Your Eyes In
Space" and the logo are trademarks of BigBrains; forks should use their own name and logo.

Your Eyes In Space is a [BigBrains](https://bigbrains.com.tr) product.
