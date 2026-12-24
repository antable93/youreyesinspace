import { Matrix4, Quaternion, Vector3 } from 'three';
import type { CelestialBody } from '../core/CelestialBody';
import type { Universe } from '../core/Universe';
import type { Input } from '../input/Input';

export type CameraMode = 'free' | 'orbit' | 'surface';

/**
 * Orbit pivot that is not a body: a fixed point of the current frame (galaxy centre, nebula, …)
 * with a "surface" radius the camera cannot descend below.
 */
export interface OrbitAnchor {
  position: Vector3;
  radius: number;
  name: string;
}

interface Autopilot {
  kind: 'goto' | 'center' | 'centerDir' | 'gotoPoint';
  target: CelestialBody | null;
  /** fixed destination (current frame, km) for 'gotoPoint' */
  point: Vector3 | null;
  /** 'gotoPoint': settle into orbit around the point on arrival, with this minimum radius */
  anchor?: { radius: number; name: string };
  t: number;
  duration: number;
  r0: Vector3; // start offset from target
  dir1: Vector3; // end direction (unit) – for 'centerDir': the direction to look at
  dist1: number;
  q0: Quaternion;
  /** 'goto': screen-up at arrival (unit); default keeps the roll the flight started with */
  up1?: Vector3;
  /** Reach departure: ease into the usual flight, matching it by one-quarter duration. */
  gentleStart?: boolean;
  /** Reach long cruise: a small, deterministic viewing drift around the flight aim. */
  cinematicCruise?: boolean;
}

interface SurfaceLanding {
  body: CelestialBody;
  localNormal: Vector3;
  localTangent: Vector3;
  altitude: number;
  yaw: number;
  pitch: number;
}

const _v = new Vector3();
const _v2 = new Vector3();
const _q = new Quaternion();
const _q2 = new Quaternion();
const _m = new Matrix4();
const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);

function smoothstep(t: number): number {
  t = Math.min(Math.max(t, 0), 1);
  return t * t * (3 - 2 * t);
}

/**
 * Space-sim camera with floating-origin semantics: `position` is the absolute
 * position in km (double precision); the three.js camera always sits at the origin.
 */
export class CameraController {
  readonly position = new Vector3();
  readonly quaternion = new Quaternion();
  mode: CameraMode = 'free';
  /** Body whose motion we inherit (frame of reference) */
  reference: CelestialBody | null = null;
  /** Body we orbit / look at in orbit mode */
  target: CelestialBody | null = null;
  /** Non-body orbit pivot (galaxy, nebula…); used when `target` is null */
  anchor: OrbitAnchor | null = null;
  speedMultiplier = 1;
  /** current speed in km/s (for HUD) */
  speed = 0;
  altitude = 0;
  nearest: CelestialBody | null = null;
  autopilot: Autopilot | null = null;
  /** Complete destination flights immediately, retaining their normal arrival setup. */
  instantTravel = false;
  /**
   * Slow automatic rotation around the orbit pivot (rad/s) — the opening view and guided tours
   * while dwelling. Any new flight or re-targeting clears it.
   */
  autoOrbit = 0;
  /** Preserve sub-kilometre orbit offsets when following distant objects. */
  stableOrbit = false;
  private landed: SurfaceLanding | null = null;
  private pendingLanding: SurfaceLanding | null = null;
  private departing: { body: CelestialBody; frame: Quaternion; surfaceRadius: number; altitude: number; progress: number } | null = null;
  mouseSensitivity = 0.0032;
  invertY = false;
  /**
   * Extra length scale (km) for free-flight speed, supplied by the app: distance to the nearest
   * procedural star / galaxy edge. Speed = min(altitude, speedHintKm) × 0.9 × multiplier.
   */
  speedHintKm = Infinity;

  private readonly refLastPos = new Vector3();
  private readonly velocity = new Vector3();
  private orbitPivot: CelestialBody | OrbitAnchor | null = null;
  private readonly orbitOffset = new Vector3();
  private readonly orbitLastPosition = new Vector3();

  constructor(private readonly universe: Universe) {}

  setReference(b: CelestialBody | null): void {
    this.reference = b;
    if (b) this.refLastPos.copy(b.position);
  }

  /** Place camera at an offset from a body and look at it. */
  placeAt(body: CelestialBody, offset: Vector3): void {
    this.clearSurfaceMode();
    this.position.copy(body.position).add(offset);
    this.lookAt(body.position);
    this.setReference(body);
    this.target = body;
    this.anchor = null;
    this.mode = 'orbit';
    this.autopilot = null;
  }

  /** Current orbit radius, retaining the precise offset for distant moving objects. */
  get orbitDistance(): number | null {
    const pivot = this.target ?? this.anchor;
    if (this.mode !== 'orbit' || !pivot) return null;
    if (this.stableOrbit && this.orbitPivot === pivot && this.position.equals(this.orbitLastPosition))
      return this.orbitOffset.length();
    return this.position.distanceTo(pivot.position);
  }

  /** Adjust a flight's arrival distance or the current orbit without changing its direction. */
  reframeDistance(distance: number): void {
    if (this.autopilot && (this.autopilot.kind === 'goto' || this.autopilot.kind === 'gotoPoint')) {
      this.autopilot.dist1 = distance;
      return;
    }
    const pivot = this.target ?? this.anchor;
    if (this.mode !== 'orbit' || !pivot) return;
    const offset = new Vector3().copy(this.position).sub(pivot.position);
    if (this.stableOrbit && this.orbitPivot === pivot && this.position.equals(this.orbitLastPosition))
      offset.copy(this.orbitOffset);
    if (offset.lengthSq() === 0) return;
    this.position.copy(pivot.position).add(offset.setLength(distance));
    if (this.stableOrbit) {
      this.orbitPivot = pivot;
      this.orbitOffset.copy(offset);
      this.orbitLastPosition.copy(this.position);
    } else {
      this.orbitPivot = null;
    }
  }

  /** Orbit a fixed point of the current frame (galaxy centre, nebula…) without moving first. */
  orbitPoint(point: Vector3, radius: number, name: string): void {
    this.clearSurfaceMode();
    this.anchor = { position: point.clone(), radius, name };
    this.target = null;
    this.setReference(null);
    this.autopilot = null;
    this.autoOrbit = 0;
    this.mode = 'orbit';
    this.lookAt(point);
  }

  lookAt(point: Vector3): void {
    _v.copy(point).sub(this.position);
    if (_v.lengthSq() === 0) return;
    // keep current up vector where possible
    _v2.set(0, 1, 0).applyQuaternion(this.quaternion);
    _m.lookAt(new Vector3(0, 0, 0), _v, _v2);
    this.quaternion.setFromRotationMatrix(_m);
  }

  /** Fly to a body (autopilot). `durationS` overrides the distance-based flight time. */
  goTo(body: CelestialBody, sunPos: Vector3, durationS?: number): void {
    this.clearSurfaceMode();
    const r0 = _v.copy(this.position).sub(body.position);
    let dist1 = body.radius * 3.6;
    if (body.data.rings) dist1 = Math.max(dist1, body.data.rings.outer * 2.2);
    if (body.data.type === 'star') dist1 = body.radius * 6;
    if (body.data.type === 'spacecraft') dist1 = body.radius * 4.5;
    // pulsars: far enough to see the sweeping beams
    if (body.data.appearance.kind === 'pulsar') dist1 = body.radius * (body.data.appearance.quiet ? 8 : Math.max(30, body.data.appearance.beamLength * 0.9));
    const bhDisk = body.data.appearance.kind === 'blackhole' && body.data.appearance.disk.brightness > 0 ? body.data.appearance.disk.outer : 0;
    if (body.data.type === 'blackhole') dist1 = body.radius * Math.max(28, bhDisk * 3.4);
    let dir1: Vector3;
    if (r0.length() < body.radius * 1.5) {
      dir1 = r0.lengthSq() > 0 ? r0.clone().normalize() : new Vector3(0, 0.3, 1).normalize();
    } else {
      dir1 = r0.clone().normalize();
      // Bias toward the sunlit hemisphere so we don't arrive over the night side
      const sunDir = _v2.copy(sunPos).sub(body.position).normalize();
      if (body.data.type !== 'star' && dir1.dot(sunDir) < 0.25) {
        dir1.lerp(sunDir, 0.45).normalize();
      }
      // Landers/rovers: come in from above so the ground stays below us
      if (body.data.orbit?.kind === 'surface' && body.parent) {
        const up = _v2.copy(body.position).sub(body.parent.position).normalize();
        dir1.lerp(up, 0.7).normalize();
      }
      // slightly above the orbital plane for a nicer composition
      dir1.addScaledVector(body.pole, 0.18).normalize();
      // black holes: arrive ~14° above the accretion-disk plane (the classic lensed-disk view)
      if (body.data.type === 'blackhole' && bhDisk > 0) {
        const inPlane = _v2.copy(dir1).addScaledVector(body.pole, -dir1.dot(body.pole));
        if (inPlane.lengthSq() < 1e-6) inPlane.set(1, 0, 0).addScaledVector(body.pole, -body.pole.x);
        inPlane.normalize();
        dir1.copy(inPlane).multiplyScalar(Math.cos(0.25)).addScaledVector(body.pole, Math.sin(0.25)).normalize();
      }
    }
    // barycentres: far enough to see both components' orbits, looking down on their plane
    if (body.data.type === 'barycenter' && body.children.length) {
      let aMax = 1;
      for (const c of body.children) aMax = Math.max(aMax, c.resolved?.a ?? 0, c.radius * 8);
      dist1 = aMax * 3.2;
      const n = body.children[0].orbitNormal;
      if (n.lengthSq() > 0) dir1.addScaledVector(n, 1.2).normalize();
    }
    // mission vehicles: three-quarter view from the sunlit side, slightly behind
    if (body.data.orbit?.kind === 'trajectory') {
      const fwd = new Vector3(0, 1, 0).applyQuaternion(body.rotation);
      const sunDir = new Vector3().copy(sunPos).sub(body.position).normalize();
      const side = new Vector3().crossVectors(fwd, sunDir);
      if (side.lengthSq() < 1e-6) side.crossVectors(fwd, new Vector3(0, 1, 0));
      side.normalize();
      dir1 = side.multiplyScalar(0.75).addScaledVector(sunDir, 0.6).addScaledVector(fwd, -0.3).normalize();
      dist1 = body.radius * 5.5;
    }
    const ratio = Math.max(r0.length(), 1) / dist1;
    const duration = durationS ?? 2.2 + Math.min(4.5, Math.max(0, Math.log10(ratio)) * 0.9);
    this.autopilot = {
      kind: 'goto', target: body, point: null, t: 0, duration,
      r0: r0.clone(), dir1, dist1, q0: this.quaternion.clone(),
    };
    this.autoOrbit = 0;
    this.setReference(body);
    this.target = body;
    this.anchor = null;
    this.mode = 'orbit';
  }

  /**
   * Fly to an explicit vantage point around a body: `dir1` (unit, from the body) and `dist1` km
   * away, ending in orbit mode around it. Used by guided tours for overviews and surface close-ups.
   * `durationS` overrides the distance-based flight time; `up1` fixes the roll at arrival.
   * `gentleStart` delays early progress, then rejoins the usual flight at one-quarter duration.
   */
  goToVantage(body: CelestialBody, dir1: Vector3, dist1: number, durationS?: number, up1?: Vector3, gentleStart = false, cinematicCruise = false): void {
    this.clearSurfaceMode();
    const r0 = _v.copy(this.position).sub(body.position);
    const ratio = Math.max(r0.length(), 1) / dist1;
    const duration = durationS ?? 2.2 + Math.min(4.5, Math.abs(Math.log10(ratio)) * 0.9);
    this.autopilot = {
      kind: 'goto', target: body, point: null, t: 0, duration,
      r0: r0.clone(), dir1: dir1.clone().normalize(), dist1, q0: this.quaternion.clone(),
      up1: up1?.clone().normalize(),
      gentleStart,
      cinematicCruise,
    };
    this.autoOrbit = 0;
    this.setReference(body);
    this.target = body;
    this.anchor = null;
    this.mode = 'orbit';
  }

  /**
   * Tour close-up: arrive on the far side of the body from the Sun, a little above it, so the
   * Sun (and the inner system) hangs in the sky just over the planet's limb. `elevRad` is the
   * angle of the Sun above the body's centre as seen from the camera.
   */
  goToBacklit(body: CelestialBody, sunPos: Vector3, durationS?: number, elevRad = 0.36): void {
    let dist1 = body.radius * 3.6;
    if (body.data.rings) dist1 = Math.max(dist1, body.data.rings.outer * 2.2);
    if (body.data.type === 'spacecraft') dist1 = body.radius * 4.5;
    const toSun = new Vector3().copy(sunPos).sub(body.position).normalize();
    // "up" = the body's pole, made perpendicular to the Sun direction (so the Sun rises straight up the screen)
    const up = new Vector3().copy(body.pole).addScaledVector(toSun, -body.pole.dot(toSun));
    if (up.lengthSq() < 1e-6) up.set(0, 1, 0).addScaledVector(toSun, -toSun.y);
    up.normalize();
    // camera a little above the body–Sun line, looking slightly down at the body: the Sun then
    // sits `elevRad` above the body's centre on screen
    const dir1 = new Vector3().copy(toSun).multiplyScalar(-Math.cos(elevRad)).addScaledVector(up, Math.sin(elevRad));
    this.goToVantage(body, dir1, dist1, durationS, up);
  }

  /**
   * Fly to a fixed point of the current frame (e.g. a galaxy centre) and stop `arriveDist` km
   * away, approaching along `approachDir` (unit, from the point toward the camera's final spot).
   */
  goToPoint(point: Vector3, arriveDist: number, approachDir?: Vector3, anchor?: { radius: number; name: string }): void {
    this.clearSurfaceMode();
    const r0 = _v.copy(this.position).sub(point);
    const dir1 = approachDir ? approachDir.clone().normalize() : (r0.lengthSq() > 0 ? r0.clone().normalize() : new Vector3(0, 0.3, 1).normalize());
    const ratio = Math.max(r0.length(), 1) / arriveDist;
    const duration = 3 + Math.min(6, Math.abs(Math.log10(ratio)) * 1.1);
    this.autopilot = {
      kind: 'gotoPoint', target: null, point: point.clone(), anchor, t: 0, duration,
      r0: r0.clone(), dir1, dist1: arriveDist, q0: this.quaternion.clone(),
    };
    this.autoOrbit = 0;
    this.target = null;
    this.anchor = null;
    this.mode = 'free';
  }

  /** Rotate to look at a body without moving. */
  centerOn(body: CelestialBody): void {
    this.clearSurfaceMode();
    this.autopilot = {
      kind: 'center', target: body, point: null, t: 0, duration: 0.9,
      r0: new Vector3(), dir1: new Vector3(), dist1: 0, q0: this.quaternion.clone(),
    };
    this.autoOrbit = 0;
    this.target = body;
  }

  /** Rotate to look along a fixed direction (e.g. toward a distant star) without moving. */
  centerOnDirection(dir: Vector3): void {
    this.clearSurfaceMode();
    this.autopilot = {
      kind: 'centerDir', target: null, point: null, t: 0, duration: 0.9,
      r0: new Vector3(), dir1: dir.clone().normalize(), dist1: 0, q0: this.quaternion.clone(),
    };
    this.autoOrbit = 0;
  }

  /**
   * Re-express the camera in another system's frame (pos_new = pos_old + delta) and reset
   * per-system state (reference body, target, autopilot).
   */
  shiftFrame(delta: Vector3, newReference: CelestialBody): void {
    this.clearSurfaceMode();
    this.position.add(delta);
    this.autopilot = null;
    this.autoOrbit = 0;
    this.mode = 'free';
    this.target = null;
    this.anchor = null;
    this.setReference(newReference);
    // velocity is kept: star frames are static relative to each other, so free flight stays smooth
  }

  setMode(mode: CameraMode): void {
    if (mode === 'orbit' && !this.target && !this.anchor) return;
    if (mode !== 'surface') this.clearSurfaceMode();
    this.mode = mode;
    this.autoOrbit = 0;
    if (mode === 'orbit') {
      if (this.target) {
        this.setReference(this.target);
        this.lookAt(this.target.position);
      } else if (this.anchor) {
        this.lookAt(this.anchor.position);
      }
    }
  }

  toggleMode(): void {
    this.setMode(this.mode === 'free' ? 'orbit' : 'free');
  }

  isLandedOn(body: CelestialBody | null): boolean {
    return !!body && this.landed?.body === body;
  }

  get surfaceTransition(): boolean {
    return !!this.landed || !!this.pendingLanding || !!this.departing;
  }

  goToSurface(body: CelestialBody, durationS = 3.2): void {
    const worldNormal = _v.copy(this.universe.star.position).sub(body.position);
    if (worldNormal.lengthSq() < 1e-12) worldNormal.copy(this.position).sub(body.position);
    if (worldNormal.lengthSq() < 1e-12) worldNormal.set(0.4, 0.3, 0.9);
    worldNormal.normalize();
    const inverse = body.rotation.clone().invert();
    const localNormal = worldNormal.clone().applyQuaternion(inverse).normalize();
    const localTangent = new Vector3().crossVectors(new Vector3(0, 1, 0), localNormal);
    if (localTangent.lengthSq() < 1e-8) localTangent.crossVectors(new Vector3(1, 0, 0), localNormal);
    localTangent.normalize();
    const surfaceRadius = 1 / Math.sqrt(
      (localNormal.x ** 2 + localNormal.z ** 2) / body.equatorialRadius ** 2
      + localNormal.y ** 2 / body.polarRadius ** 2,
    );
    const altitude = 0.0017;
    const worldTangent = localTangent.clone().applyQuaternion(body.rotation);
    this.goToVantage(body, worldNormal, surfaceRadius + altitude, durationS, worldTangent);
    this.pendingLanding = { body, localNormal, localTangent, altitude, yaw: 0, pitch: 0 };
  }

  leaveSurface(): void {
    const landing = this.landed;
    if (!landing) return;
    const { body } = landing;
    const dir = new Vector3().copy(this.position).sub(body.position).normalize();
    const up = landing.localTangent.clone().applyQuaternion(body.rotation).applyAxisAngle(dir, landing.yaw);
    const frame = new Quaternion();
    this.surfaceFrame(frame);
    const surfaceRadius = this.position.distanceTo(body.position) - landing.altitude;
    this.goToVantage(body, dir, body.radius * 2.5, 2.4, up);
    this.departing = { body, frame, surfaceRadius, altitude: landing.altitude, progress: 0 };
  }

  get surfaceDeparture(): { body: CelestialBody; progress: number; height: number } | null {
    if (!this.departing) return null;
    return {
      body: this.departing.body,
      progress: this.autopilot ? Math.min(1, this.autopilot.t / this.autopilot.duration) : this.departing.progress,
      height: Math.max(0, this.position.distanceTo(this.departing.body.position) - this.departing.surfaceRadius) * 1000,
    };
  }

  private clearSurfaceMode(): void {
    this.landed = null;
    this.pendingLanding = null;
    this.departing = null;
    if (this.mode === 'surface') this.mode = 'free';
  }

  surfaceFrame(out: Quaternion): boolean {
    if (this.departing) {
      out.copy(this.departing.frame);
      return true;
    }
    if (!this.landed) return false;
    const up = this.landed.localNormal.clone().applyQuaternion(this.landed.body.rotation);
    const forward = this.landed.localTangent.clone().applyQuaternion(this.landed.body.rotation);
    const right = new Vector3().crossVectors(forward, up).normalize();
    _m.makeBasis(right, up, forward.negate());
    out.setFromRotationMatrix(_m);
    return true;
  }

  private finishLanding(body: CelestialBody): void {
    if (!this.pendingLanding || this.pendingLanding.body !== body) return;
    this.landed = this.pendingLanding;
    this.pendingLanding = null;
    this.target = body;
    this.anchor = null;
    this.mode = 'surface';
    this.autoOrbit = 0;
    this.setReference(body);
    this.updateSurfacePose();
  }

  private updateSurfacePose(): void {
    if (!this.landed) return;
    const { body, localNormal, altitude } = this.landed;
    const normal = _v.copy(localNormal).applyQuaternion(body.rotation).normalize();
    const surfaceRadius = 1 / Math.sqrt(
      (localNormal.x ** 2 + localNormal.z ** 2) / body.equatorialRadius ** 2
      + localNormal.y ** 2 / body.polarRadius ** 2,
    );
    this.position.copy(body.position).addScaledVector(normal, surfaceRadius + altitude);
    this.surfaceOrientation(this.landed, this.quaternion);
    this.nearest = body;
    this.altitude = altitude;
  }

  private surfaceOrientation(landing: SurfaceLanding, out: Quaternion): void {
    const up = landing.localNormal.clone().applyQuaternion(landing.body.rotation).normalize();
    const forward = landing.localTangent.clone().applyQuaternion(landing.body.rotation)
      .normalize().applyAxisAngle(up, landing.yaw);
    forward.multiplyScalar(Math.cos(landing.pitch)).addScaledVector(up, Math.sin(landing.pitch));
    _m.lookAt(new Vector3(), forward, up);
    out.setFromRotationMatrix(_m);
  }

  update(dt: number, input: Input, viewportW: number, viewportH: number, fovRad: number): void {
    if (!this.stableOrbit || this.autopilot || this.mode !== 'orbit') this.orbitPivot = null;
    // 1. Inherit reference-frame motion
    if (this.reference) {
      _v.copy(this.reference.position).sub(this.refLastPos);
      this.position.add(_v);
      if (this.orbitPivot) this.orbitLastPosition.add(_v);
      this.refLastPos.copy(this.reference.position);
    }

    const { dx, dy, wheel, pinch, panX, panY } = input.flush();
    const ySign = this.invertY ? -1 : 1;
    const touching = pinch !== 0 || panX !== 0 || panY !== 0;

    // 2. Autopilot
    if (this.autopilot) {
      const ap = this.autopilot;
      if (this.instantTravel && (ap.kind === 'goto' || ap.kind === 'gotoPoint') &&
        !this.pendingLanding && !this.departing) ap.t = ap.duration;
      else ap.t += dt;
      const raw = Math.min(1, ap.t / ap.duration);
      const progress = ap.gentleStart && raw < 0.25 ? raw * smoothstep(raw / 0.25) : raw;
      const s = smoothstep(progress);
      const tgt = ap.target;
      const tgtPos = tgt ? tgt.position : ap.point;
      if (ap.kind === 'centerDir' || !tgtPos) {
        _m.lookAt(new Vector3(), ap.dir1, _v2.set(0, 1, 0).applyQuaternion(ap.q0));
        _q.setFromRotationMatrix(_m);
        this.quaternion.copy(ap.q0).slerp(_q, s);
      } else if (ap.kind === 'goto' || ap.kind === 'gotoPoint') {
        const d0 = Math.max(ap.r0.length(), 1e-3);
        const departure = this.departing?.body === tgt ? this.departing : null;
        const dist = departure
          ? departure.surfaceRadius + Math.exp((1 - s) * Math.log(departure.altitude)
            + s * Math.log(Math.max(departure.altitude, ap.dist1 - departure.surfaceRadius)))
          : Math.exp((1 - s) * Math.log(d0) + s * Math.log(ap.dist1));
        const from = _v.copy(ap.r0).normalize();
        // slerp direction
        const dot = Math.min(Math.max(from.dot(ap.dir1), -1), 1);
        const ang = Math.acos(dot);
        let dir: Vector3;
        if (ang < 1e-4) dir = from;
        else {
          const sa = Math.sin(ang);
          dir = _v2.copy(from).multiplyScalar(Math.sin((1 - s) * ang) / sa).addScaledVector(ap.dir1, Math.sin(s * ang) / sa);
        }
        this.position.copy(tgtPos).addScaledVector(dir, dist);
        // orientation: blend toward looking at target
        _m.lookAt(new Vector3(), _v.copy(tgtPos).sub(this.position), ap.up1 ? _v2.copy(ap.up1) : _v2.set(0, 1, 0).applyQuaternion(ap.q0));
        _q.setFromRotationMatrix(_m);
        this.quaternion.copy(ap.q0).slerp(_q, smoothstep(Math.min(1, s * 1.6)));
        if (ap.cinematicCruise && ap.duration >= 120) {
          const elapsed = Math.min(ap.t, ap.duration);
          const envelope = smoothstep(Math.min(1, elapsed / 24))
            * smoothstep(Math.min(1, (ap.duration - elapsed) / 45));
          const yaw = envelope * 0.1 * Math.sin(elapsed * Math.PI * 2 / 260);
          const pitch = envelope * 0.04 * Math.sin(elapsed * Math.PI * 2 / 330 + 0.8);
          this.quaternion.multiply(_q2.setFromAxisAngle(Y, yaw));
          this.quaternion.multiply(_q2.setFromAxisAngle(X, pitch));
        }
        if (this.pendingLanding?.body === tgt) {
          this.surfaceOrientation(this.pendingLanding, _q2);
          this.quaternion.slerp(_q2, smoothstep((raw - 0.7) / 0.3));
        }
      } else {
        _m.lookAt(new Vector3(), _v.copy(tgtPos).sub(this.position), _v2.set(0, 1, 0).applyQuaternion(ap.q0));
        _q.setFromRotationMatrix(_m);
        this.quaternion.copy(ap.q0).slerp(_q, s);
      }
      if (ap.t >= ap.duration || dx !== 0 || dy !== 0 || touching || input.down('KeyW') || input.down('KeyS')) {
        if (ap.kind === 'goto' && tgt) {
          if (this.pendingLanding?.body === tgt && ap.t >= ap.duration) {
            this.finishLanding(tgt);
          } else {
            this.pendingLanding = null;
            this.mode = 'orbit';
            this.setReference(tgt);
            if (!this.departing || ap.t >= ap.duration) this.lookAt(tgt.position);
          }
        } else if (ap.kind === 'gotoPoint' && ap.anchor && ap.point) {
          // settle into orbit around the point so drag / wheel keep working
          this.anchor = { position: ap.point.clone(), radius: ap.anchor.radius, name: ap.anchor.name };
          this.target = null;
          this.setReference(null);
          this.mode = 'orbit';
          this.lookAt(ap.point);
        }
        if (this.departing && ap.t < ap.duration) this.departing.progress = raw;
        else this.departing = null;
        this.autopilot = null;
      }
      this.velocity.set(0, 0, 0);
    }

    if (this.departing && !this.autopilot) {
      this.departing.progress += dt / 0.8;
      if (this.departing.progress >= 0.42) this.departing = null;
    }

    // 3. Mouse look / orbit
    if (!this.autopilot) {
      if (this.landed) {
        this.landed.yaw -= dx * this.mouseSensitivity;
        this.landed.pitch = Math.max(-1.45, Math.min(1.45, this.landed.pitch - dy * this.mouseSensitivity * ySign));
        this.updateSurfacePose();
        this.speed = 0;
        return;
      }
      const pivot = this.target ?? this.anchor;
      if (this.mode === 'orbit' && pivot) {
        const tgt = pivot;
        const offset = _v.copy(this.position).sub(tgt.position);
        if (this.stableOrbit && this.orbitPivot === pivot && this.position.equals(this.orbitLastPosition))
          offset.copy(this.orbitOffset);
        if (dx !== 0 || dy !== 0) {
          const up = _v2.set(0, 1, 0).applyQuaternion(this.quaternion);
          _q.setFromAxisAngle(up, -dx * this.mouseSensitivity);
          const right = new Vector3(1, 0, 0).applyQuaternion(this.quaternion);
          _q2.setFromAxisAngle(right, -dy * this.mouseSensitivity * ySign);
          _q.multiply(_q2);
          offset.applyQuaternion(_q);
          this.quaternion.premultiply(_q);
        } else if (this.autoOrbit !== 0) {
          const up = _v2.set(0, 1, 0).applyQuaternion(this.quaternion);
          _q.setFromAxisAngle(up, this.autoOrbit * dt);
          offset.applyQuaternion(_q);
          this.quaternion.premultiply(_q);
        }
        if (wheel !== 0 || pinch !== 0) {
          const minD = tgt.radius * 1.02;
          // wheel down / fingers together ⇒ farther
          const f = Math.exp(wheel * 0.0012 - pinch);
          const len = Math.max(minD, offset.length() * f);
          offset.setLength(len);
        }
        // Roll with Q/E in orbit mode
        const roll = (input.down('KeyQ') ? 1 : 0) - (input.down('KeyE') ? 1 : 0);
        if (roll !== 0) {
          _q.setFromAxisAngle(Z.clone().applyQuaternion(this.quaternion), roll * dt * 1.2);
          this.quaternion.premultiply(_q);
        }
        this.position.copy(tgt.position).add(offset);
        // Keyboard movement in orbit mode: W/S dolly, A/D & R/F orbit
        const dolly = (input.down('KeyW') ? 1 : 0) - (input.down('KeyS') ? 1 : 0);
        if (dolly !== 0) {
          const minD = tgt.radius * 1.02;
          const len = Math.max(minD, offset.length() * Math.exp(-dolly * dt * 1.5));
          offset.setLength(len);
          this.position.copy(tgt.position).add(offset);
        }
        const strafe = (input.down('KeyD') ? 1 : 0) - (input.down('KeyA') ? 1 : 0);
        const climb = (input.down('KeyR') ? 1 : 0) - (input.down('KeyF') ? 1 : 0);
        if (strafe !== 0 || climb !== 0) {
          const up = new Vector3(0, 1, 0).applyQuaternion(this.quaternion);
          const right = new Vector3(1, 0, 0).applyQuaternion(this.quaternion);
          _q.setFromAxisAngle(up, -strafe * dt * 1.2);
          _q2.setFromAxisAngle(right, climb * dt * 1.2);
          _q.multiply(_q2);
          offset.applyQuaternion(_q);
          this.quaternion.premultiply(_q);
          this.position.copy(tgt.position).add(offset);
        }
        if (this.stableOrbit) {
          this.orbitPivot = pivot;
          this.orbitOffset.copy(offset);
          this.orbitLastPosition.copy(this.position);
        }
        this.speed = 0;
      } else {
        // Free flight
        if (dx !== 0 || dy !== 0) {
          _q.setFromAxisAngle(Y, -dx * this.mouseSensitivity);
          _q2.setFromAxisAngle(X, -dy * this.mouseSensitivity * ySign);
          this.quaternion.multiply(_q).multiply(_q2);
        }
        const roll = (input.down('KeyQ') ? 1 : 0) - (input.down('KeyE') ? 1 : 0);
        if (roll !== 0) {
          _q.setFromAxisAngle(Z, roll * dt * 1.2);
          this.quaternion.multiply(_q);
        }
        if (wheel !== 0) {
          this.speedMultiplier *= Math.exp(-wheel * 0.0015);
          this.speedMultiplier = Math.min(Math.max(this.speedMultiplier, 1e-4), 1e6);
        }
        // Speed scales with altitude above the nearest body
        const { body, altitude } = this.universe.nearestBody(this.position);
        this.nearest = body;
        this.altitude = altitude;
        let base = Math.max(Math.min(altitude, this.speedHintKm), 0.002) * 0.9;
        base *= this.speedMultiplier;
        if (input.down('ShiftLeft') || input.down('ShiftRight')) base *= 10;
        if (input.down('ControlLeft') || input.down('ControlRight')) base *= 0.1;

        const move = _v.set(
          (input.down('KeyD') ? 1 : 0) - (input.down('KeyA') ? 1 : 0),
          (input.down('KeyR') ? 1 : 0) - (input.down('KeyF') ? 1 : 0),
          (input.down('KeyS') ? 1 : 0) - (input.down('KeyW') ? 1 : 0),
        );
        if (move.lengthSq() > 0) move.normalize().multiplyScalar(base).applyQuaternion(this.quaternion);
        // inertia
        const k = 1 - Math.exp(-dt * 6);
        this.velocity.lerp(move, k);
        // touch: pinch flies forward/back, two-finger drag slides the same way the fingers move
        // (fly metaphor, like one-finger look). Impulses decay through the same inertia
        // (∫v·e^(-6t) = v/6), so a doubling pinch (ln 2) travels ≈ 0.45·base
        if (touching) {
          const impulse = _v2.set(panX / 160, -panY / 160, -pinch).multiplyScalar(base * 4).applyQuaternion(this.quaternion);
          this.velocity.add(impulse);
        }
        if (this.velocity.lengthSq() < 1e-12) this.velocity.set(0, 0, 0);
        this.position.addScaledVector(this.velocity, dt);
        this.speed = this.velocity.length();

        // Collision: don't go below the surface
        if (body) {
          const d = _v2.copy(this.position).sub(body.position);
          const minD = body.radius * 1.0005;
          if (d.length() < minD) {
            d.setLength(minD);
            this.position.copy(body.position).add(d);
            this.velocity.set(0, 0, 0);
          }
        }
      }
    }

    // altitude/nearest for HUD (orbit mode too)
    if (this.mode === 'orbit' || this.autopilot) {
      const departure = this.surfaceDeparture;
      if (departure) {
        this.nearest = departure.body;
        this.altitude = departure.height / 1000;
      } else {
        const { body, altitude } = this.universe.nearestBody(this.position);
        this.nearest = body;
        this.altitude = altitude;
      }
    }
    void viewportW; void viewportH; void fovRad;
  }
}
