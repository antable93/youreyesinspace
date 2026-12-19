import {
  AmbientLight, BackSide, BufferAttribute, Color, DataTexture, DirectionalLight, Fog, IcosahedronGeometry,
  InstancedMesh, Mesh, MeshBasicMaterial, MeshLambertMaterial, Object3D, OrthographicCamera,
  PerspectiveCamera, PlaneGeometry, Quaternion, RepeatWrapping, RGBAFormat, Scene, ShaderMaterial,
  SphereGeometry, SRGBColorSpace, Vector2, WebGLRenderer, WebGLRenderTarget,
} from 'three';
import type { CelestialBody } from '../core/CelestialBody';
import type { CameraController } from '../camera/CameraController';

/** A local, illustrative surface in metres; it is not a map or elevation model. */
export class SurfaceScene {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(50, 1, 0.05, 5000);
  private readonly frame = new Quaternion();
  private readonly target = new WebGLRenderTarget(1, 1);
  private readonly targetSize = new Vector2();
  private readonly composite = new Scene();
  private readonly compositeCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 2);
  private readonly compositeMaterial = new MeshBasicMaterial({
    map: this.target.texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
  });
  private body: CelestialBody | null = null;
  private readonly objects: Mesh[] = [];
  private groundTexture: DataTexture | null = null;

  constructor() {
    this.scene.add(new AmbientLight(0xffffff, 1.15));
    const sun = new DirectionalLight(0xffeddb, 2);
    sun.position.set(-1, 2, 1);
    this.scene.add(sun);
    this.camera.position.set(0, 1.7, 0);
    this.target.texture.colorSpace = SRGBColorSpace;
    this.compositeCamera.position.z = 1;
    this.composite.add(new Mesh(new PlaneGeometry(2, 2), this.compositeMaterial));
  }

  render(renderer: WebGLRenderer, source: PerspectiveCamera, controller: CameraController, body: CelestialBody): void {
    if (!this.prepare(source, controller, body, 1.7)) return;
    renderer.render(this.scene, this.camera);
  }

  renderDeparture(renderer: WebGLRenderer, source: PerspectiveCamera, controller: CameraController,
    body: CelestialBody, progress: number, height: number): void {
    if (!this.prepare(source, controller, body, height)) return;
    const fade = Math.max(0, Math.min(1, (progress - 0.1) / 0.32));
    this.compositeMaterial.opacity = 1 - fade * fade * (3 - 2 * fade);
    renderer.getDrawingBufferSize(this.targetSize);
    this.target.setSize(this.targetSize.x, this.targetSize.y);
    const previousTarget = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.setRenderTarget(this.target);
    renderer.autoClear = true;
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(previousTarget);
    renderer.autoClear = false;
    renderer.render(this.composite, this.compositeCamera);
    renderer.autoClear = autoClear;
  }

  private prepare(source: PerspectiveCamera, controller: CameraController, body: CelestialBody, height: number): boolean {
    if (this.body !== body) this.build(body);
    if (!controller.surfaceFrame(this.frame)) return false;
    this.camera.position.y = height;
    this.camera.fov = source.fov;
    this.camera.aspect = source.aspect;
    this.camera.updateProjectionMatrix();
    this.camera.quaternion.copy(this.frame.invert()).multiply(controller.quaternion);
    return true;
  }

  private build(body: CelestialBody): void {
    for (const mesh of this.objects) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
      else mesh.material.dispose();
    }
    this.objects.length = 0;
    this.groundTexture?.dispose();
    this.groundTexture = null;
    this.body = body;
    const appearance = body.data.appearance;
    if (appearance.kind !== 'terrestrial') return;
    const base = new Color(...(appearance.landMid ?? appearance.landLow))
      .lerp(new Color(...appearance.landLow), 0.45);
    const horizon = body.data.atmosphere
      ? new Color(...body.data.atmosphere.color).lerp(base, 0.38).multiplyScalar(0.65)
      : new Color(0x03050a);
    const zenith = body.data.atmosphere ? horizon.clone().multiplyScalar(0.52) : horizon.clone();
    this.scene.background = horizon;
    this.scene.fog = body.data.atmosphere ? new Fog(horizon, 350, 1300) : null;

    const sky = new Mesh(new SphereGeometry(3000, 32, 16), new ShaderMaterial({
      side: BackSide, depthWrite: false,
      uniforms: { top: { value: zenith }, horizon: { value: horizon } },
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec3 top; uniform vec3 horizon; varying vec3 vDir;
        void main() {
          float h = clamp(normalize(vDir).y, 0.0, 1.0);
          gl_FragColor = vec4(mix(horizon, top, pow(h, 0.55)), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.scene.add(sky);
    this.objects.push(sky);

    const seed = appearance.seed;
    const height = (x: number, z: number): number => {
      const fade = Math.min(1, Math.hypot(x, z) / 35);
      return fade * (4 * Math.sin(x * 0.012 + seed) * Math.cos(z * 0.009)
        + 1.3 * Math.sin(x * 0.045 + z * 0.032 + seed));
    };
    const geometry = new PlaneGeometry(1600, 1600, 200, 200);
    geometry.rotateX(-Math.PI / 2);
    const pos = geometry.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    const color = new Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      pos.setY(i, height(x, z));
      const variation = 0.82 + 0.16 * (0.5 + 0.5 * Math.sin(x * 0.07 + Math.sin(z * 0.04) + seed));
      color.copy(base).multiplyScalar(variation);
      colors.set([color.r, color.g, color.b], i * 3);
    }
    geometry.setAttribute('color', new BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    let textureState = Math.floor(seed * 1000) >>> 0;
    const pixels = new Uint8Array(128 * 128 * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      textureState = (Math.imul(textureState, 1664525) + 1013904223) >>> 0;
      const shade = 160 + (textureState >>> 27);
      pixels.set([shade, shade, shade, 255], i);
    }
    this.groundTexture = new DataTexture(pixels, 128, 128, RGBAFormat);
    this.groundTexture.wrapS = RepeatWrapping;
    this.groundTexture.wrapT = RepeatWrapping;
    this.groundTexture.repeat.set(200, 200);
    this.groundTexture.needsUpdate = true;
    const ground = new Mesh(geometry, new MeshLambertMaterial({ vertexColors: true, map: this.groundTexture }));
    this.scene.add(ground);
    this.objects.push(ground);

    let state = Math.floor(seed * 1000) >>> 0;
    const random = (): number => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const rocks = new InstancedMesh(new IcosahedronGeometry(1, 1),
      new MeshLambertMaterial({ color: base.clone().multiplyScalar(0.55) }), 240);
    const dummy = new Object3D();
    for (let i = 0; i < rocks.count; i++) {
      const angle = random() * Math.PI * 2;
      const distance = 8 + random() ** 2 * 180;
      const x = Math.cos(angle) * distance, z = Math.sin(angle) * distance;
      const size = 0.04 + random() ** 3 * 0.55;
      dummy.position.set(x, height(x, z) + size * 0.25, z);
      dummy.rotation.set(random(), random() * Math.PI, random());
      dummy.scale.set(size, size * (0.35 + random() * 0.5), size * (0.7 + random()));
      dummy.updateMatrix();
      rocks.setMatrixAt(i, dummy.matrix);
    }
    rocks.instanceMatrix.needsUpdate = true;
    this.scene.add(rocks);
    this.objects.push(rocks);
  }
}
