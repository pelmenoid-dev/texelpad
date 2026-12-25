import * as THREE from 'three';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { TransformEntry } from './transform-entry';
import type { TransformMode } from './transform-entry';
import { ViewNavigation } from './navigation';
import type { Axis } from './navigation';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { MAPS, copyPixels, readMap } from './maps';
import { editOrder, recordEdit } from './edit-order';
import type { ColorAdjustments, MapKind, MaterialMode, Pixels, Processing } from './maps';
import { ProjectedStroke } from './projection';
import type { Brush, StrokeProjection } from './projection';
import { StrokeQueue } from './stroke-queue';
import { TextureStroke, textureRect } from './texture-stroke';
import type { TextureRect } from './texture-stroke';
import { GpuPainter, GpuStroke } from './gpu-paint';
import { paddedIndex } from './uv-padding';
import { PaintObject, placeImportedObjects, projectByteLimit, uniqueObjectName } from './paint-object';
import { readObjectFile } from './project';
import { createDiffusePalette, createGrayPalettes, grayHex, isPaletteColor } from './palettes';
export type ViewportMode = 'paint' | 'translate' | 'rotate' | 'scale';
type ObjectEdit = Removal
  | { kind: 'rename'; item: PaintObject; name: string }
  | { kind: 'replacement'; item: PaintObject; replacement: PaintObject; split: boolean };
type Removal = {
  kind: 'removal';
  item: PaintObject;
  index: number;
  selected: boolean;
  mode: ViewportMode;
  split: boolean;
  empty?: PaintObject;
};

const defaultBrush: Brush = {
  tool: 'brush',
  size: 24,
  opacity: 1,
  color: '#e9aa72',
  value: .75,
  hardness: .65
};
export class Studio {
  scene = new THREE.Scene();
  grid = new THREE.GridHelper(12, 24, 0xb4afbe, 0xd3d0d9);
  camera = new THREE.PerspectiveCamera(38, 1, .01, 100);
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  readonly navigation: ViewNavigation;
  composer: EffectComposer;
  bloom: UnrealBloomPass;
  readonly transform: TransformControls;
  mode: ViewportMode = 'paint';
  objects: PaintObject[] = [];
  current = new PaintObject();
  // The same texture tools work with an empty document and a selected object.
  get model() { return this.current.model; }
  get meshes() { return this.current.meshes; }
  get material() { return this.current.material; }
  get maps() { return this.current.maps; }
  get history() { return this.current.history; }
  get modelName() { return this.current.modelName; }
  get processing() { return this.current.processing; }
  get processed() { return this.current.processed; }
  get visibleMeshes() {
    return this.objects.flatMap(item => item.model.visible ? item.meshes : []);
  }
  private get targets() {
    return this.objects.length ? this.objects : [this.current];
  }
  wireframe = new THREE.Group();
  private wireMaterial = new THREE.MeshBasicMaterial({
    color: 0x000000,
    wireframe: true,
    transparent: true,
    opacity: 1,
    depthTest: true,
    depthWrite: false,
    toneMapped: false
  });
  private wireMeshes: {
    source: THREE.Mesh;
    overlay: THREE.Mesh;
  }[] = [];
  materialMode: MaterialMode = 'color';
  adjustmentTool?: 'pixelisation' | 'colors';
  active: MapKind = 'diffuse';
  uvVisible = false;
  brush: Brush = {
    ...defaultBrush
  };
  lightAngle = 35;
  glowStrength = 1.5;
  specStrength = .7;
  private documentDirty = false;
  get dirty() { return this.documentDirty || this.stroke instanceof GpuStroke && this.stroke.changed; }
  set dirty(value: boolean) { this.documentDirty = value; }
  view: 'material' | 'map' = 'material';
  renderMode: 'lit' | 'unlit' = 'lit';
  palette = createDiffusePalette();
  grayPalettes = createGrayPalettes();
  private colorPick?: {
    tool: Brush['tool'];
    accept: (color: string) => void;
    cancel: () => void;
  };
  private frame = 0;
  private lastFrameTime = 0;
  private frameInterval = 1000 / 60;
  private paintPending?: MapKind;
  private textureListeners = new Set<(kind: MapKind, pixels: Pixels) => void>();
  private observer: ResizeObserver;
  private stroke?: ProjectedStroke | GpuStroke | TextureStroke;
  private gpuPainter: GpuPainter;
  private strokeProjection?: StrokeProjection;
  private strokeQueue?: StrokeQueue;
  private strokeKind?: MapKind;
  private pointerId?: number;
  private pointerElement?: HTMLCanvasElement;
  private rotation = new THREE.Group();
  private envTarget: THREE.WebGLCubeRenderTarget;
  private disposed = false;
  private cleanups: (() => void)[] = [];
  private light = new THREE.DirectionalLight(0xffedcd, 3.4);
  private fill = new THREE.DirectionalLight(0xb4cae9, 1.7);
  constructor(public host: HTMLDivElement, public changed: () => void, public warn: (text: string) => void, public cursor: (x: number, y: number, visible: boolean) => void) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false
    });
    this.gpuPainter = new GpuPainter(this.renderer);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // The model shader uses Unity SurfacePixels' roll-off before dithering.
    // A second ACES curve in OutputPass would change those quantized colors.
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.setAttribute('aria-label', '3D model: paint with the left mouse button, orbit with the right');
    this.scene.background = new THREE.Color('#eeedf1');
    this.scene.add(new THREE.HemisphereLight(0xd8d4ee, 0x52596c, 1.3));
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(1024, 1024);
    this.light.shadow.camera.left = -5;
    this.light.shadow.camera.right = 5;
    this.light.shadow.camera.top = 5;
    this.light.shadow.camera.bottom = -5;
    this.light.shadow.normalBias = .03;
    this.rotation.add(this.light, this.fill);
    this.light.position.set(4, 6, 4);
    this.fill.position.set(-4, 3, -3);
    this.scene.add(this.rotation);
    this.grid.position.y = -.015;
    this.scene.add(this.grid);
    this.wireframe.name = "Model wireframe";
    this.wireframe.visible = false;
    this.scene.add(this.wireframe);
    this.envTarget = new THREE.WebGLCubeRenderTarget(128, {
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter
    });
    this.updateEnvironment();
    this.current.material.envMap = this.envTarget.texture;
    const canvas = this.renderer.domElement;
    // Register the gizmo first so it can claim a handle before orbit/pan.
    this.transform = new TransformControls(this.camera, canvas);
    this.transform.enabled = false;
    this.transform.addEventListener('mouseDown', () => this.beginTransform());
    this.transform.addEventListener('mouseUp', () => this.endTransform());
    this.scene.add(this.transform.getHelper());
    this.transform.addEventListener('dragging-changed', () => {
      this.controls.enabled = !this.transform.dragging;
    });
    this.transform.addEventListener('objectChange', () => this.handleTransform());
    const select = (e: PointerEvent) => {
      if (this.mode === 'paint' || e.button !== 0 || !e.isPrimary || this.transform.dragging) return;
      const rect = canvas.getBoundingClientRect();
      const hit = this.hitTest(e.clientX - rect.left, e.clientY - rect.top);
      const item = this.objects.find(o => o.meshes.some(m => m === hit?.object));
      if (item) this.selectObject(item);
    };
    canvas.addEventListener('pointerdown', select);
    this.cleanups.push(() => canvas.removeEventListener('pointerdown', select));
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = .15;
    this.controls.mouseButtons = {
      LEFT: undefined as unknown as THREE.MOUSE,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.ROTATE
    };
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN
    };
    this.controls.minDistance = .04;
    this.controls.maxDistance = 1000;
    this.composer = new EffectComposer(this.renderer);
    const renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(renderPass);
    this.navigation = new ViewNavigation(this, camera => {
      renderPass.camera = camera;
      this.transform.camera = camera;
    });
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), .25, .25, 1.1);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.refresh();
    this.frameModel();
    this.controls.saveState();
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
    this.bindEvents();
    const contextLost = () => this.endStroke();
    const contextRestored = () => {
      this.gpuPainter.reset();
      // Render targets lose their contents with the context. Source textures
      // can be uploaded again, but the reflection cubemap must be rendered.
      this.updateEnvironment();
      this.refresh();
    };
    this.renderer.domElement.addEventListener('webglcontextlost', contextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', contextRestored);
    this.cleanups.push(() => {
      this.renderer.domElement.removeEventListener('webglcontextlost', contextLost);
      this.renderer.domElement.removeEventListener('webglcontextrestored', contextRestored);
    });
    this.controls.addEventListener('start', () => {
      this.dirty = true;
      this.changed();
    });
    this.render();
  }
  private updateEnvironment() {
    const environment = new THREE.Scene();
    // Broad, feathered light lobes approximate a rough reflection. A solid
    // rectangle becomes a sharp stripe on curved surfaces. Keep the background
    // black so unlit directions add no reflection or diffuse tint.
    environment.background = new THREE.Color(0x000000);
    const size = 64, data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u = (x + .5) / size * 2 - 1, v = (y + .5) / size * 2 - 1;
      const intensity = Math.round(255 * Math.max(0, 1 - u * u - v * v) ** 2);
      data.set([intensity, intensity, intensity, 255], (y * size + x) * 4);
    }
    const profile = new THREE.DataTexture(data, size, size);
    profile.minFilter = profile.magFilter = THREE.LinearFilter;
    profile.needsUpdate = true;
    const geometry = new THREE.PlaneGeometry(10, 8);
    const material = new THREE.MeshBasicMaterial({ map: profile, side: THREE.DoubleSide,
      transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false });
    for (const pos of [[-3, -1, 4], [4, 1, -3], [0, 5, 0]]) {
      const panel = new THREE.Mesh(geometry, material);
      panel.position.set(...(pos as [number, number, number]));
      panel.lookAt(0, 0, 0);
      environment.add(panel);
    }
    try {
      new THREE.CubeCamera(.1, 30, this.envTarget).update(this.renderer, environment);
    } finally {
      geometry.dispose();
      material.dispose();
      profile.dispose();
    }
  }
  // The split layout can make the viewport taller than it is wide. Keep the
  // same framing on the shorter side without saving a layout-specific zoom.
  private unsplitZoom?: number;
  get hasTexture() { return !this.maps[this.active].placeholder; }
  get textureEditing() { return this.unsplitZoom !== undefined; }
  get projectZoom() { return this.unsplitZoom ?? this.camera.zoom; }

  private syncTextureTarget(kind = this.active) {
    this.active = kind;
    if (kind !== 'diffuse' && this.adjustmentTool === 'colors') this.adjustmentTool = undefined;
    if (!this.hasTexture) this.setTextureEditing(false);
  }

  setTextureEditing(open: boolean) {
    if (open === this.textureEditing || (open && !this.hasTexture)) return;
    this.endStroke();
    if (open) {
      if (this.mode !== 'paint') this.setMode('paint');
      this.unsplitZoom = this.camera.zoom;
    } else {
      this.camera.zoom = this.projectZoom;
      this.unsplitZoom = undefined;
      this.camera.updateProjectionMatrix();
      this.navigation.update();
    }
    this.changed();
  }

  resize() {
    const w = this.host.clientWidth,
      h = this.host.clientHeight;
    if (!w || !h) return;
    const size = this.renderer.getSize(new THREE.Vector2());
    if (size.x === w && size.y === h && this.camera.aspect === w / h) return;
    if (this.stroke) this.endStroke();
    // Keep handles easy to grab in the short mobile viewport.
    this.transform.setSize(THREE.MathUtils.clamp(390 / h, .78, 1.6));
    this.camera.aspect = w / h;
    if (this.unsplitZoom !== undefined) this.camera.zoom = this.unsplitZoom * Math.min(1, w / h);
    this.camera.updateProjectionMatrix();
    this.navigation.update();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  }
  render = (time = performance.now()) => {
    if (this.disposed) return;
    this.frame = requestAnimationFrame(this.render);
    const interval = time - this.lastFrameTime;
    // Learn display cadence while idle, so a busy paint frame cannot increase
    // its own budget. Leave time for texture upload, rendering and input.
    if (!this.stroke && interval > 4 && interval < 34) {
      this.frameInterval = Math.min(interval, this.frameInterval + (interval - this.frameInterval) * .01);
    }
    this.lastFrameTime = time;
    if (!this.stroke && !this.transform.dragging && !this.transformEntry) this.controls.update();
    this.processPaint(performance.now() + Math.min(10, this.frameInterval * .75));
    this.flushPaint();
    if (this.wireframe.visible) this.syncWireframe();
    this.composer.render();
  };
  frameModel(keepAngle = false) {
    this.finishEntry();
    if (!keepAngle) this.navigation.setProjection(false);
    if (this.stroke) this.endStroke();
    const box = new THREE.Box3();
    for (const item of this.objects) if (item.model.visible) box.expandByObject(item.model);
    const target = new THREE.Vector3(0, 1.5, 0), eye = new THREE.Vector3(4.1, 2.8, 5.6).sub(target);
    if (keepAngle) eye.subVectors(this.camera.position, this.controls.target);
    if (!box.isEmpty()) {
      box.getCenter(target);
      const direction = eye.clone().normalize();
      const right = new THREE.Vector3().crossVectors(this.camera.up, direction).normalize();
      const up = new THREE.Vector3().crossVectors(direction, right);
      const slope = Math.tan(THREE.MathUtils.degToRad(this.camera.getEffectiveFOV() / 2));
      // Fit the actual bounds, including a single model scaled below its import size.
      let distance = this.controls.minDistance;
      for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
        const p = new THREE.Vector3(x, y, z).sub(target);
        const radius = Math.max(Math.abs(p.dot(right)) / this.camera.aspect, Math.abs(p.dot(up)));
        distance = Math.max(distance, p.dot(direction) + radius * 1.2 / slope);
      }
      eye.setLength(distance);
      this.camera.far = Math.max(100, distance * 4);
      this.camera.updateProjectionMatrix();
    }
    this.controls.maxDistance = Math.max(1000, eye.length() * 2);
    this.controls.target.copy(target);
    this.camera.position.copy(target).add(eye);
    this.controls.update();
  }
  setWireframeVisible(visible: boolean) {
    this.wireframe.visible = visible;
    this.grid.visible = true;
    this.updateMaterial();
    this.dirty = true;
    this.changed();
  }
  private syncWireframe() {
    for (const {
      source,
      overlay
    } of this.wireMeshes) {
      source.updateWorldMatrix(true, false);
      overlay.matrix.copy(source.matrixWorld);
      overlay.matrixWorldNeedsUpdate = true;
      overlay.visible = true;
      for (let parent: THREE.Object3D | null = source; parent; parent = parent.parent) {
        if (!parent.visible) {
          overlay.visible = false;
          break;
        }
      }
    }
  }
  private rebuildWireframe() {
    // Separate scene overlays share source geometry; painting and project serialization use only the original meshes.
    this.wireframe.clear();
    this.wireMeshes = this.objects.flatMap(item => item.meshes).map(source => {
      const overlay = source.clone(false);
      overlay.name = `Wireframe: ${source.name}`;
      overlay.material = this.wireMaterial;
      overlay.matrixAutoUpdate = false;
      overlay.castShadow = false;
      overlay.receiveShadow = false;
      overlay.renderOrder = 1;
      overlay.morphTargetInfluences = source.morphTargetInfluences;
      this.wireframe.add(overlay);
      return {
        source,
        overlay
      };
    });
    this.syncWireframe();
  }
  toggleAdjustmentTool(tool: 'pixelisation' | 'colors') {
    if (tool === 'colors' && this.active !== 'diffuse') return;
    this.cancelColorPick();
    this.endStroke();
    // Keep the last brush available while adjusting the preview.
    this.adjustmentTool = this.adjustmentTool === tool ? undefined : tool;
    this.changed();
  }
  setTool(tool: Brush['tool']) {
    this.adjustmentTool = undefined;
    if (this.mode !== 'paint') this.setMode('paint');
    if (this.colorPick && tool !== 'pick') {
      const pending = this.colorPick;
      this.colorPick = undefined;
      pending.cancel();
    }
    this.endStroke();
    this.brush.tool = tool;
    this.dirty = true;
    this.controls.mouseButtons.LEFT = tool === 'hand' ? THREE.MOUSE.ROTATE : undefined as unknown as THREE.MOUSE;
    this.changed();
  }
  paletteFor(kind: MapKind) {
    return kind === 'diffuse' ? this.palette : this.grayPalettes[kind];
  }
  brushColorFor(kind: MapKind) {
    return kind === 'diffuse' ? this.brush.color.toLowerCase() : grayHex(this.brush.value);
  }
  setBrushColor(color: string, kind: MapKind = 'diffuse') {
    if (!isPaletteColor(color, kind !== 'diffuse')) return;
    if (kind === 'diffuse') this.brush.color = color.toLowerCase();else this.brush.value = parseInt(color.slice(1, 3), 16) / 255;
    this.dirty = true;
    this.changed();
  }
  pickColorOnce(accept: (color: string) => void, cancel: () => void) {
    if (this.mode !== 'paint') this.setMode('paint');
    this.cancelColorPick(false);
    this.colorPick = {
      tool: this.brush.tool === 'pick' ? 'brush' : this.brush.tool,
      accept,
      cancel
    };
    this.setTool('pick');
  }
  cancelColorPick(notify = true) {
    const pending = this.colorPick;
    if (!pending) return false;
    this.colorPick = undefined;
    this.setTool(pending.tool);
    if (notify) pending.cancel();
    return true;
  }
  private replacePalette(kind: MapKind, colors: string[]) {
    if (kind === 'diffuse') this.palette = colors;else this.grayPalettes = {
      ...this.grayPalettes,
      [kind]: colors
    };
  }
  addPaletteColor(value = this.brush.color, kind: MapKind = 'diffuse') {
    const color = value.toLowerCase(),
      colors = this.paletteFor(kind);
    if (!isPaletteColor(color, kind !== 'diffuse') || colors.includes(color) || colors.length >= 256) return false;
    this.replacePalette(kind, [...colors, color]);
    this.setBrushColor(color, kind);
    return true;
  }
  editPaletteColor(index: number, value: string, kind: MapKind = 'diffuse') {
    const color = value.toLowerCase(),
      colors = this.paletteFor(kind);
    if (!Number.isInteger(index) || index < 0 || index >= colors.length || !isPaletteColor(color, kind !== 'diffuse') || colors.some((c, i) => i !== index && c === color)) return false;
    this.replacePalette(kind, colors.map((c, i) => i === index ? color : c));
    this.setBrushColor(color, kind);
    return true;
  }
  removePaletteColor(index = this.palette.indexOf(this.brush.color.toLowerCase()), kind: MapKind = 'diffuse') {
    const colors = this.paletteFor(kind);
    if (!Number.isInteger(index) || index < 0 || index >= colors.length) return;
    this.replacePalette(kind, colors.filter((_, i) => i !== index));
    this.dirty = true;
    this.changed();
  }
  setMaterialMode(mode: MaterialMode) {
    if (mode === this.materialMode) return;
    this.cancelColorPick(false);
    this.endStroke();
    this.materialMode = mode;
    if (mode === 'color') this.syncTextureTarget('diffuse');
    this.updateMaterial();
    this.dirty = true;
    this.changed();
  }
  setRenderMode(mode: 'lit' | 'unlit') {
    this.endStroke();
    this.renderMode = mode;
    this.updateMaterial();
    this.dirty = true;
    this.changed();
  }
  updateMaterial() {
    this.rotation.rotation.y = THREE.MathUtils.degToRad(this.lightAngle);
    const lit = this.renderMode === 'lit';
    const full = this.materialMode === 'material';
    this.bloom.enabled = lit && full;
    for (const item of this.targets) {
      const { material, surfaceLook, meshes } = item;
      item.bindMaps(this.displayMap, full);
      material.polygonOffset = this.wireframe.visible;
      material.polygonOffsetFactor = material.polygonOffsetUnits = 1;
      surfaceLook.setSpecularStrength(full ? this.specStrength : 0);
      surfaceLook.setUnlit(!lit);
      material.envMapRotation.y = this.rotation.rotation.y;
      material.emissiveIntensity = full ? this.glowStrength : 0;
      for (const mesh of meshes) {
        mesh.castShadow = lit;
        mesh.receiveShadow = lit;
      }
    }
  }
  sourceForExport(kind: MapKind) {
    return this.current.sourceForExport(kind);
  }
  private get displayMap() {
    return this.view === 'material' ? 'diffuse' : this.active;
  }
  refresh(only?: MapKind) {
    this.current.refresh(only);
    this.notifyTextures(only);
    this.updateMaterial();
  }
  private notifyTextures(only?: MapKind) {
    for (const kind of only ? [only] : MAPS)
      for (const listener of this.textureListeners) listener(kind, this.processed[kind]);
  }
  subscribeTexture(kind: MapKind, draw: (pixels: Pixels) => void) {
    const listener = (updated: MapKind, pixels: Pixels) => {
      if (updated === kind) draw(pixels);
    };
    this.textureListeners.add(listener);
    return () => { this.textureListeners.delete(listener); };
  }
  private paintSampling() {
    const source = this.maps[this.active], processed = this.processed[this.active];
    const { width, height } = processed, sampling = new Uint32Array(width * height);
    const padding = this.processing.enabled ? this.current.uvPadding(this.active) : undefined;
    const rx = Math.ceil(source.width / width), ry = Math.ceil(source.height / height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const sx = Math.min(source.width - 1, Math.floor((x + .5) / width * source.width));
      const sy = Math.min(source.height - 1, Math.floor((y + .5) / height * source.height));
      const index = sy * source.width + sx;
      sampling[y * width + x] = padding ? paddedIndex(padding, index, rx, ry) : index;
    }
    return { width, height, indices: sampling };
  }
  private beginGpuStroke(rect?: TextureRect) {
    if (!this.gpuPainter.supported) return;
    const source = this.maps[this.active], { width, height, indices: sampling } = this.paintSampling();
    try {
      if (rect) return this.gpuPainter.beginTexture(source, rect, sampling, width, height, this.active !== 'diffuse', this.processing);
      return this.gpuPainter.begin(source, this.meshes, this.navigation.camera, this.host.clientWidth, this.host.clientHeight, sampling, width, height, this.active !== 'diffuse', this.processing, this.visibleMeshes);
    } catch {
      this.gpuPainter.disable();
      this.warn('GPU painting could not start. Painting will use the CPU until the graphics context is restored.');
    }
  }
  setProcessing(p: Partial<Processing>) {
    this.endStroke();
    Object.assign(this.processing, p);
    this.dirty = true;
    this.refresh();
    this.changed();
  }
  setColors(colors: ColorAdjustments) {
    this.endStroke();
    if (colors.brightness || colors.contrast || colors.saturation) this.processing.colors = colors;
    else delete this.processing.colors;
    this.dirty = true;
    this.refresh('diffuse');
    this.changed();
  }
  setUvVisible(visible: boolean) {
    this.uvVisible = visible;
    this.dirty = true;
    this.changed();
  }
  selectMap(kind: MapKind) {
    if (this.materialMode === 'color' && kind !== 'diffuse') return;
    this.cancelColorPick(false);
    this.endStroke();
    this.syncTextureTarget(kind);
    this.dirty = true;
    if (this.view === 'map') this.updateMaterial();
    this.changed();
  }
  newProject() {
    this.setTextureEditing(false);
    this.installObjects([new PaintObject()], 0);
    this.scaleLocked = true;
    this.palette = createDiffusePalette();
    this.grayPalettes = createGrayPalettes();
    this.brush = {
      ...defaultBrush
    };
    this.materialMode = 'color';
    this.active = 'diffuse';
    this.uvVisible = false;
    this.view = 'material';
    this.renderMode = 'lit';
    this.lightAngle = 35;
    this.specStrength = .7;
    this.glowStrength = 1.5;
    this.setWireframeVisible(false);
    this.setTool('brush');
    this.navigation.setProjection(false);
    this.camera.up.set(0, 1, 0);
    this.camera.fov = 38;
    this.camera.near = .01;
    this.camera.far = 100;
    this.camera.zoom = 1;
    this.camera.updateProjectionMatrix();
    const damping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.controls.update();
    this.frameModel();
    this.controls.saveState();
    this.controls.enableDamping = damping;
    this.refresh();
    this.dirty = false;
    this.changed();
  }
  // Build and validate a complete replacement before releasing the current scene.
  installObjects(items: PaintObject[], selected: number) {
    for (const item of items) {
      item.material.envMap = this.envTarget.texture;
      item.refresh();
    }
    this.cancelColorPick(false);
    this.endStroke();
    this.setMode('paint');
    this.disposeModel();
    this.current = items[selected];
    this.objects = items.filter(item => item.meshes.length);
    this.syncTextureTarget();
    for (const item of this.objects) this.scene.add(item.model);
    this.rebuildWireframe();
    this.updateMaterial();
    this.notifyTextures();
    this.cursor(0, 0, false);
  }
  async importModels(files: File[]) {
    if (!files.length) return;
    this.endStroke();
    const existing = this.objects;
    const keepAngle = existing.length > 0 || files.some(file => /\.pxwork$/i.test(file.name));
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    right.y = 0;
    if (!keepAngle || right.lengthSq() < 1e-8) right.set(1, 0, 0);
    right.normalize();
    const added: PaintObject[] = [];
    let available = projectByteLimit - existing.reduce((n, item) => n + item.projectBytes, 0);
    let prepared = !this.objects.length;
    let selected = 0;
    try {
      for (const file of files) {
        const { items, fromProject } = await readObjectFile(file, available);
        const previous = [...existing, ...added];
        added.push(...items);
        // Raw geometry starts with a copy of the current grid. Project objects
        // already own the settings that produced their saved appearance.
        if (!fromProject) for (const item of items) {
          Object.assign(item.processing, this.processing);
          // Only the first model that takes over a prepared texture inherits its corrections.
          if (!prepared || item !== items[0]) delete item.processing.colors;
        }
        // Only a raw model needs a texture set from the empty document.
        if (prepared && !fromProject) {
          items[0].maps = this.maps;
          items[0].history = this.history;
          prepared = false;
        }
        available -= items.reduce((n, item) => n + item.projectBytes, 0);
        if (available < 0) throw Error('The combined maps and history exceed the 512 MB project limit. Import fewer objects.');
        placeImportedObjects(items, previous, right);
      }
      selected = Math.max(0, added.findIndex(item => item.model.visible));
      if (existing.length) {
        for (const item of added) {
          item.material.envMap = this.envTarget.texture;
          item.refresh();
        }
      } else {
        this.installObjects(added, selected);
      }
    } catch (error) {
      for (const item of added) item.dispose();
      throw error;
    }
    if (existing.length) {
      this.clearObjectRedo();
      this.objects.push(...added);
      for (const item of added) this.scene.add(item.model);
      this.rebuildWireframe();
      this.updateMaterial();
      this.selectObject(added[selected]);
    }
    this.dirty = true;
    this.frameModel(keepAngle);
    this.changed();
    const unpaintable = added.reduce((n, item) => n + item.unpaintableMeshes, 0);
    if (unpaintable) this.warn(`${unpaintable} meshes have no usable UVs and can only be viewed.`);
  }
  selectObject(item: PaintObject) {
    if (!this.objects.includes(item) || this.current === item) return;
    this.cancelColorPick();
    this.endStroke();
    this.finishEntry();
    this.transform.pointerUp(null);
    this.endTransform();
    this.current = item;
    this.syncTextureTarget();
    this.syncTransform();
    this.notifyTextures();
    this.dirty = true;
    this.changed();
  }
  setVisible(item: PaintObject, visible: boolean) {
    if (!this.objects.includes(item)) return;
    this.endStroke();
    this.finishEntry();
    item.model.visible = visible;
    this.syncTransform();
    this.syncWireframe();
    this.dirty = true;
    this.changed();
  }
  private objectEdits: { past: ObjectEdit[]; future: ObjectEdit[] } = { past: [], future: [] };

  private clearObjectRedo() {
    // The old objects are live again. Release only the detached redo targets.
    for (const step of this.objectEdits.future) {
      if (step.kind === 'replacement') step.replacement.dispose();
      if (step.kind === 'removal') step.empty?.dispose();
    }
    this.objectEdits.future.length = 0;
  }

  nextObjectEdit(side: 'past' | 'future') {
    const step = this.objectEdits[side].at(-1);
    return step && editOrder(step) > editOrder(this.editHistory[side].at(-1)) ? step : undefined;
  }

  private availableName(value: string, except?: PaintObject) {
    return uniqueObjectName(value, new Set(this.objects.filter(o => o !== except).map(o => o.modelName)));
  }

  renameObject(item: PaintObject, value: string) {
    if (!this.objects.includes(item) || !value.trim()) return;
    const name = this.availableName(value, item);
    if (name !== item.modelName) this.applyObjectEdit({ kind: 'rename', item, name });
  }

  replaceObject(item: PaintObject, replacement: PaintObject, keepMaps: boolean) {
    if (!this.objects.includes(item) || this.objects.includes(replacement) || !replacement.meshes.length)
      throw Error('Choose a valid replacement for an object in this scene.');
    this.endStroke();
    this.finishEntry();
    this.endTransform();
    const otherBytes = this.objects.reduce((n, o) => o === item ? n : n + o.projectBytes, 0);
    if (otherBytes + (keepMaps ? item : replacement).projectBytes > projectByteLimit)
      throw Error('The combined maps and history exceed the 512 MB project limit.');
    if (keepMaps) {
      // Editable buffers must stay independent of the object retained for Undo.
      for (const kind of MAPS) replacement.maps[kind] = copyPixels(item.maps[kind]);
      replacement.history.past = item.history.past.map(change => ({ ...change }));
      replacement.history.future = item.history.future.map(change => ({ ...change }));
      Object.assign(replacement.processing, item.processing, { colors: item.processing.colors });
    }
    const model = replacement.model;
    model.position.copy(item.model.position);
    model.quaternion.copy(item.model.quaternion);
    model.scale.copy(item.model.scale);
    model.visible = item.model.visible;
    model.updateMatrixWorld(true);
    this.applyObjectEdit({ kind: 'replacement', item, replacement, split: this.current === item && this.textureEditing });
    if (replacement.unpaintableMeshes) this.warn('Meshes without usable UVs can only be viewed.');
  }

  removeObject(item: PaintObject) {
    const index = this.objects.indexOf(item);
    if (index < 0 || this.transform.dragging) return;
    this.endStroke();
    this.finishEntry();
    this.endTransform();
    this.applyObjectEdit({ kind: 'removal', item, index, selected: this.current === item, mode: this.mode, split: this.textureEditing });
  }

  private applyObjectEdit(step: ObjectEdit, action: 'new' | 'undo' | 'redo' = 'new') {
    const undo = action === 'undo';
    const { past, future } = this.objectEdits;
    if (step.kind === 'rename') {
      const name = this.availableName(step.name, step.item);
      step.name = step.item.modelName;
      step.item.modelName = name;
    } else {
      this.cancelColorPick();
      if (step.kind === 'replacement') {
        const outgoing = undo ? step.replacement : step.item;
        const incoming = undo ? step.item : step.replacement;
        // Prepare all new GPU resources before changing the live scene.
        incoming.material.envMap = this.envTarget.texture;
        incoming.refresh();
        incoming.modelName = this.availableName(incoming.modelName, outgoing);
        this.objects[this.objects.indexOf(outgoing)] = incoming;
        outgoing.model.removeFromParent();
        outgoing.releasePreviews();
        this.scene.add(incoming.model);
        if (this.current === outgoing) this.current = incoming;
      } else if (undo) {
        this.restoreObject(step);
      } else {
        this.detachObject(step);
      }
      this.syncSceneObjects();
      if (undo && this.current === step.item && step.split && !this.textureEditing && this.hasTexture) {
        const mode = this.mode;
        this.setTextureEditing(true);
        this.setMode(mode);
      }
    }
    if (action === 'new') this.clearObjectRedo();
    else (undo ? past : future).pop();
    (undo ? future : past).push(recordEdit(step));
    if (!undo) {
      // Only removals and replacements retain a detached object.
      const bytesOf = (edit: ObjectEdit) => edit.kind === 'rename' ? 0 : edit.item.projectBytes;
      let bytes = past.reduce((sum, entry) => sum + bytesOf(entry), 0);
      while (past.length > 30 || (past.length > 1 && bytes > projectByteLimit)) {
        const discarded = past.shift()!;
        bytes -= bytesOf(discarded);
        if (discarded.kind !== 'rename') discarded.item.dispose();
      }
    }
    this.dirty = true;
    this.changed();
  }

  private detachObject(step: Removal) {
    const { item } = step;
    this.objects.splice(this.objects.indexOf(item), 1);
    item.model.removeFromParent();
    if (!this.objects.length) {
      this.mode = 'paint';
      this.current = step.empty ?? new PaintObject();
      step.empty = undefined;
      this.current.material.envMap = this.envTarget.texture;
      this.current.refresh();
    } else if (this.current === item) {
      this.current = this.objects.find(other => other.model.visible) ?? this.objects[0];
    }
    item.releasePreviews();
  }

  private restoreObject(step: Removal) {
    step.item.refresh();
    if (!this.objects.length) {
      step.empty = this.current;
      step.empty.releasePreviews();
    }
    step.item.modelName = this.availableName(step.item.modelName);
    this.objects.splice(step.index, 0, step.item);
    this.scene.add(step.item.model);
    if (step.selected) {
      this.current = step.item;
      this.mode = step.mode;
    }
  }

  private syncSceneObjects() {
    this.gpuPainter.clearSurface();
    this.strokeProjection = undefined;
    this.syncTextureTarget();
    this.syncTransform();
    this.rebuildWireframe();
    this.updateMaterial();
    this.notifyTextures();
  }

  setMode(mode: ViewportMode) {
    if (mode !== 'paint' && !this.meshes.length) return;
    this.cancelColorPick();
    this.endStroke();
    this.finishEntry();
    this.endTransform();
    this.mode = mode;
    this.syncTransform();
    this.changed();
  }
  private syncTransform() {
    this.cursor(0, 0, false);
    this.transform.pointerUp(null);
    this.transform.detach();
    this.transform.enabled = this.mode !== 'paint' && this.model.visible;
    if (this.mode !== 'paint' && this.transform.enabled) {
      this.transform.setMode(this.mode);
      this.transform.attach(this.model);
    }
    this.controls.mouseButtons.LEFT = this.mode === 'paint' && this.brush.tool === 'hand'
      ? THREE.MOUSE.ROTATE : undefined as unknown as THREE.MOUSE;
  }
  // Numeric edits and handle drags share one starting scale and one undo step.
  scaleLocked = true;
  private scaleStart = new THREE.Vector3();
  setScale(axis: Axis, value: number) {
    if (this.scaleLocked) {
      const base = this.transformStart ? this.scaleStart : this.model.scale;
      this.scaleBy(base, value / base[axis]);
    } else this.model.scale[axis] = value;
    this.transformChanged();
  }
  private scaleBy(base: THREE.Vector3, factor: number) {
    const min = .001 / Math.min(base.x, base.y, base.z);
    const max = 1000 / Math.max(base.x, base.y, base.z);
    this.model.scale.copy(base).multiplyScalar(THREE.MathUtils.clamp(factor, min, max));
  }
  private handleTransform() {
    if (this.mode === 'scale' && this.scaleLocked && this.transformStart) {
      // Plane handles change two components. Use the stronger drag so neither
      // the untouched axis nor the smaller adjustment breaks the proportion.
      let factor = 1;
      for (const axis of ['x', 'y', 'z'] as const) {
        const ratio = this.model.scale[axis] / this.scaleStart[axis];
        if (Number.isFinite(ratio) && Math.abs(ratio - 1) > Math.abs(factor - 1)) factor = ratio;
      }
      this.scaleBy(this.scaleStart, factor);
    }
    this.transformChanged();
  }

  private lastPointer?: THREE.Vector2;
  transformEntry?: TransformEntry;

  startEntry(mode: TransformMode) {
    if (!this.meshes.length || !this.model.visible || this.transform.dragging) return;
    this.setMode(mode);
    this.beginTransform();
    this.transformEntry = new TransformEntry(mode, this.model, this.navigation.camera,
      this.host.clientWidth, this.host.clientHeight, this.lastPointer?.clone());
    this.changed();
  }
  typeTransform(key: string) {
    // Preserve direct angle entry after selecting Rotate in the toolbar.
    if (!this.transformEntry && this.mode === 'rotate' && /^[xyz0-9.,+-]$/.test(key)) this.startEntry('rotate');
    if (!this.transformEntry?.type(key)) return false;
    this.changed();
    return true;
  }
  finishEntry(commit = true) {
    const entry = this.transformEntry;
    if (!entry) return;
    this.transformEntry = undefined;
    if (!commit || !entry.valid) {
      entry.reset();
      this.transformStart = undefined;
    } else {
      if (this.transformStart && !this.model.matrix.equals(this.transformStart)) this.dirty = true;
      this.endTransform();
    }
    this.changed();
  }
  // Transform gestures have their own session history. Moving a handle
  // should never undo a texture stroke or allocate a copy of a large map.
  private transformStart?: THREE.Matrix4;
  beginTransform() {
    this.model.updateMatrix();
    this.transformStart = this.model.matrix.clone();
    this.scaleStart.copy(this.model.scale);
  }
  endTransform() {
    const before = this.transformStart;
    this.transformStart = undefined;
    if (!before || this.model.matrix.equals(before)) return;
    const history = this.current.transforms;
    this.clearObjectRedo();
    history.past.push(recordEdit(before));
    if (history.past.length > 60) history.past.shift();
    history.future.length = 0;
    this.changed();
  }
  get editHistory() {
    if (this.mode !== 'paint') return this.current.transforms;
    if (this.materialMode === 'material') return this.history;
    return {
      past: this.history.past.filter(c => c.kind === 'diffuse'),
      future: this.history.future.filter(c => c.kind === 'diffuse')
    };
  }
  private restoreTransform(redo: boolean) {
    if (this.transform.dragging) return;
    const { past, future } = this.current.transforms;
    const snapshot = (redo ? future : past).pop();
    if (!snapshot) return;
    (redo ? past : future).push(recordEdit(this.model.matrix.clone()));
    snapshot.decompose(this.model.position, this.model.quaternion, this.model.scale);
    this.transformChanged();
  }
  transformChanged() {
    // A zero scale would make both raycasting and the next scale drag singular.
    for (const axis of ['x', 'y', 'z'] as const) {
      const value = this.model.scale[axis];
      this.model.scale[axis] = Number.isFinite(value) ? THREE.MathUtils.clamp(value, .001, 1000) : 1;
    }
    this.model.updateMatrixWorld(true);
    this.dirty = true;
    this.changed();
  }
  private hitTest(x: number, y: number) {
    const ray = new THREE.Raycaster();
    this.navigation.camera.updateMatrixWorld();
    ray.setFromCamera(new THREE.Vector2(x / this.host.clientWidth * 2 - 1, 1 - y / this.host.clientHeight * 2), this.navigation.camera);
    return ray.intersectObjects(this.visibleMeshes, false)[0];
  }
  async loadMap(file: File, kind: MapKind) {
    const next = await readMap(file, kind);
    if (this.mode !== 'paint') this.setMode('paint');
    this.endStroke();
    this.clearObjectRedo();
    this.history.push({
      kind,
      before: copyPixels(this.maps[kind]),
      after: copyPixels(next),
      label: 'Import map'
    });
    this.maps[kind] = next;
    this.dirty = true;
    this.refresh();
    this.changed();
  }
  undo() {
    if (this.transformEntry) return this.finishEntry(false);
    this.endStroke();
    if (this.transform.dragging) return;
    const edit = this.nextObjectEdit('past');
    if (edit) return this.applyObjectEdit(edit, 'undo');
    if (this.mode !== 'paint') return this.restoreTransform(false);
    const c = this.history.undo(this.materialMode === 'color' ? 'diffuse' : undefined);
    if (c) {
      this.maps[c.kind] = copyPixels(c.before);
      this.syncTextureTarget(c.kind);
      this.dirty = true;
      this.refresh();
      this.changed();
    }
  }
  redo() {
    if (this.transformEntry) return this.finishEntry(false);
    this.endStroke();
    if (this.transform.dragging) return;
    const edit = this.nextObjectEdit('future');
    if (edit) return this.applyObjectEdit(edit, 'redo');
    if (this.mode !== 'paint') return this.restoreTransform(true);
    const c = this.history.redo(this.materialMode === 'color' ? 'diffuse' : undefined);
    if (c) {
      this.maps[c.kind] = copyPixels(c.after);
      this.syncTextureTarget(c.kind);
      this.dirty = true;
      this.refresh();
      this.changed();
    }
  }
  sample(x: number, y: number) {
    if (!this.model.visible) return;
    const hit = this.hitTest(x, y);
    if (!hit?.uv || (this.objects.length > 1 && !this.meshes.some(m => m === hit.object))) return;
    this.sampleUv(hit.uv.x, hit.uv.y);
  }
  private sampleUv(u: number, v: number) {
    const p = this.maps[this.active],
      i = (Math.max(0, Math.min(p.height - 1, Math.floor((1 - v) * p.height))) * p.width + Math.max(0, Math.min(p.width - 1, Math.floor(u * p.width)))) * 4;
    if (this.active === 'diffuse') this.brush.color = '#' + [0, 1, 2].map(c => p.data[i + c].toString(16).padStart(2, '0')).join('');else this.brush.value = p.data[i] / 255;
    this.dirty = true;
    const pending = this.colorPick;
    if (pending) {
      this.colorPick = undefined;
      this.setTool(pending.tool);
      pending.accept(this.brushColorFor(this.active));
    }
    this.changed();
  }
  bindTextureCanvas(el: HTMLCanvasElement) {
    const local = (e: PointerEvent) => {
      const box = el.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top, box };
    };
    const begin = (e: PointerEvent) => {
      if (this.pointerId !== undefined || e.button !== 0 || !e.isPrimary || this.brush.tool === 'hand') return;
      if (this.mode !== 'paint') this.setMode('paint');
      const { x, y, box } = local(e), pixels = this.processed[this.active];
      const rect = textureRect(box.width, box.height, pixels.width, pixels.height);
      if (x < rect.left || y < rect.top || x >= rect.left + rect.width || y >= rect.top + rect.height) return;
      e.preventDefault();
      if (this.brush.tool === 'pick' || e.altKey) {
        this.sampleUv((x - rect.left) / rect.width, 1 - (y - rect.top) / rect.height);
        return;
      }
      try { this.stroke = this.beginGpuStroke(rect) ?? new TextureStroke(this.maps[this.active], rect, this.paintSampling()); }
      catch (error) { this.warn(`Could not start painting: ${String(error)}`); return; }
      this.strokeKind = this.active;
      this.controls.enabled = false;
      this.pointerId = e.pointerId;
      this.pointerElement = el;
      if (e.pointerType !== 'touch') el.setPointerCapture(e.pointerId);
      this.strokeQueue = new StrokeQueue(this.stroke, this.active !== 'diffuse');
      this.strokeQueue.add(x, y, this.brush);
    };
    // Defer a finger dab until the gesture resolves into a drag or tap.
    // A pinch takes capture away from the canvas before any pixels change.
    let pending: PointerEvent | undefined;
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return begin(e);
      if (!e.isPrimary || this.pointerId !== undefined) return;
      el.setPointerCapture(e.pointerId);
      pending = e;
    };
    const move = (e: PointerEvent) => {
      if (pending?.pointerId === e.pointerId) {
        if (Math.hypot(e.clientX - pending.clientX, e.clientY - pending.clientY) < 4) return;
        begin(pending);
        pending = undefined;
      }
      if (this.pointerElement !== el || this.pointerId !== e.pointerId) return;
      const { x, y } = local(e);
      this.strokeQueue?.add(x, y, this.brush);
    };
    const finish = (e: PointerEvent) => {
      if (pending?.pointerId === e.pointerId) {
        if (e.type === 'pointerup') begin(pending);
        pending = undefined;
      }
      if (this.pointerElement === el && this.pointerId === e.pointerId) this.endStroke();
    };
    const preventMenu = (e: Event) => e.preventDefault();
    const events = { pointerdown: down, pointermove: move, pointerup: finish, pointercancel: finish, lostpointercapture: finish };
    for (const [name, handler] of Object.entries(events)) el.addEventListener(name, handler as EventListener);
    el.addEventListener('contextmenu', preventMenu);
    let size = '';
    const observer = new ResizeObserver(() => {
      const box = el.getBoundingClientRect(), next = `${box.width}:${box.height}`;
      if (size && next !== size && this.pointerElement === el) this.endStroke();
      size = next;
    });
    observer.observe(el);
    return () => {
      if (this.pointerElement === el) this.endStroke();
      observer.disconnect();
      for (const [name, handler] of Object.entries(events)) el.removeEventListener(name, handler as EventListener);
      el.removeEventListener('contextmenu', preventMenu);
    };
  }
  private bindEvents() {
    const el = this.renderer.domElement;
    const on = (name: string, fn: EventListener, opts?: AddEventListenerOptions) => {
      el.addEventListener(name, fn, opts);
      this.cleanups.push(() => el.removeEventListener(name, fn, opts));
    };
    const local = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      return new THREE.Vector2(e.clientX - r.left, e.clientY - r.top);
    };
    on('pointerdown', ((e: PointerEvent) => {
      if (this.pointerId !== undefined) {
        e.stopImmediatePropagation();
        return;
      }
      if (this.mode !== 'paint' || !this.model.visible || !this.meshes.length || e.button !== 0 || this.brush.tool === 'hand') return;
      e.stopImmediatePropagation();
      if (!e.isPrimary) return;
      const p = local(e);
      if (this.brush.tool === 'pick' || e.altKey) {
        this.sample(p.x, p.y);
        return;
      }
      // Construct the stroke before taking ownership, so a setup failure
      // cannot leave orbit controls disabled or a pointer captured.
      try {
        this.stroke = this.beginGpuStroke() ?? new ProjectedStroke(this.maps[this.active], this.meshes, this.navigation.camera, this.host.clientWidth, this.host.clientHeight, this.strokeProjection, this.visibleMeshes);
      } catch (error) {
        this.warn(`Could not start painting: ${String(error)}`);
        return;
      }
      this.strokeKind = this.active;
      this.controls.enabled = false;
      this.pointerId = e.pointerId;
      this.pointerElement = el;
      el.setPointerCapture(e.pointerId);
      if (this.stroke instanceof ProjectedStroke) this.strokeProjection = this.stroke.projection;
      this.strokeQueue = new StrokeQueue(this.stroke, this.active !== 'diffuse');
      this.strokeQueue.add(p.x, p.y, this.brush);
    }) as EventListener, {
      capture: true
    });
    on('pointermove', ((e: PointerEvent) => {
      const p = local(e);
      if (e.isPrimary && e.pointerType !== 'touch') {
        this.lastPointer = p;
        if (!e.buttons && this.transformEntry?.move(p)) this.changed();
      }
      this.cursor(p.x, p.y, this.mode === 'paint' && this.model.visible && this.meshes.length > 0 && this.brush.tool !== 'hand');
      if (this.pointerElement === el && this.pointerId === e.pointerId) this.strokeQueue?.add(p.x, p.y, this.brush);
    }) as EventListener);
    const finish = ((e: PointerEvent) => {
      if (this.pointerElement === el && e.pointerId === this.pointerId) this.endStroke();
    }) as EventListener;
    on('pointerup', finish);
    on('pointercancel', finish);
    const stopTransform = () => {
      if (this.transform.dragging) this.transform.pointerUp(null);
    };
    on('pointercancel', stopTransform);
    on('lostpointercapture', stopTransform);
    window.addEventListener('blur', stopTransform);
    this.cleanups.push(() => window.removeEventListener('blur', stopTransform));
    on('lostpointercapture', finish);
    on('pointerleave', (() => {
      this.lastPointer = undefined;
      this.cursor(0, 0, false);
    }) as EventListener);
    on('contextmenu', ((e: Event) => e.preventDefault()) as EventListener);
  }
  get paintingStroke() { return this.stroke !== undefined; }
  get hasPendingPaint() { return this.strokeQueue?.pending ?? false; }
  private recoverGpuStroke(notify: boolean) {
    const gpu = this.stroke;
    if (!(gpu instanceof GpuStroke)) return;
    this.gpuPainter.disable();
    // A failed readback may have partially overwritten the source buffer.
    // Replay from the original bytes, including dabs already flushed to GPU.
    gpu.pixels.data.set(gpu.base);
    const fallback = gpu.textureRect ? new TextureStroke(gpu.pixels, gpu.textureRect,
      { width: gpu.output.width, height: gpu.output.height, indices: gpu.sampling.image.data as Uint32Array })
      : new ProjectedStroke(gpu.pixels, this.meshes, this.navigation.camera, this.host.clientWidth, this.host.clientHeight, undefined, this.visibleMeshes);
    gpu.recover(fallback);
    gpu.dispose();
    this.stroke = fallback;
    if (fallback instanceof ProjectedStroke) this.strokeProjection = fallback.projection;
    this.strokeQueue?.replaceSink(fallback);
    this.paintPending = this.strokeKind;
    if (fallback.changed) this.dirty = true;
    if (notify) this.warn('GPU painting was interrupted. The stroke was recovered using the CPU painter.');
  }
  private processPaint(deadline = Infinity) {
    try {
      if (this.strokeQueue?.advance(deadline)) {
        if (this.stroke instanceof GpuStroke) this.stroke.flush();
        this.paintPending = this.strokeKind;
        if (!(this.stroke instanceof GpuStroke)) this.dirty = true;
      }
    } catch (error) {
      if (!(this.stroke instanceof GpuStroke)) throw error;
      this.recoverGpuStroke(true);
      this.processPaint(deadline);
    }
  }
  private flushPaint() {
    const kind = this.paintPending;
    if (!kind) return;
    this.paintPending = undefined;
    if (this.stroke instanceof GpuStroke) {
      const stroke = this.stroke;
      try { stroke.present(); }
      catch {
        this.recoverGpuStroke(true);
        this.paintPending = undefined;
        this.refresh(kind);
        return;
      }
      const texture = stroke.output.texture;
      if (kind === 'diffuse' && this.view === 'material' || this.view === 'map' && this.active === kind) this.material.map = texture;
      if (kind === 'spec') this.material.specularMap = texture;
      if (kind === 'glow') this.material.emissiveMap = texture;
      void stroke.preview(pixels => {
        if (this.stroke !== stroke || this.disposed) return;
        this.processed[kind] = pixels;
        for (const listener of this.textureListeners) listener(kind, pixels);
      }).catch(error => { if (this.stroke === stroke && !this.disposed && !this.renderer.getContext().isContextLost()) this.warn(String(error)); });
    } else this.refresh(kind);
  }
  endStroke() {
    // Save, export, map/tool changes and pointer cancellation must see the last
    // input, even if the next animation frame has not presented it yet.
    this.processPaint();
    if (this.stroke instanceof GpuStroke) {
      if (this.renderer.getContext().isContextLost()) {
        this.recoverGpuStroke(false);
      } else {
        try { this.stroke.commit(); }
        catch { this.recoverGpuStroke(true); }
      }
      this.paintPending = undefined;
      this.refresh(this.strokeKind);
    } else this.flushPaint();
    if (this.stroke && this.strokeKind && this.stroke.changed) {
      const p = this.maps[this.strokeKind];
      const before = { ...p, data: this.stroke.base };
      delete p.placeholder;
      this.clearObjectRedo();
      this.history.push({
        kind: this.strokeKind,
        before,
        after: copyPixels(p),
        label: this.brush.tool
      });
      this.dirty = true;
    }
    const pointer = this.pointerId, el = this.pointerElement;
    if (this.stroke instanceof GpuStroke) this.stroke.dispose();
    this.stroke = undefined;
    this.strokeKind = undefined;
    this.strokeQueue = undefined;
    this.pointerId = undefined;
    this.pointerElement = undefined;
    if (pointer !== undefined && el?.hasPointerCapture(pointer)) el.releasePointerCapture(pointer);
    this.controls.enabled = !this.transform.dragging;
    this.changed();
  }
  private disposeModel() {
    this.clearObjectRedo();
    for (const step of this.objectEdits.past) if (step.kind !== 'rename') step.item.dispose();
    this.objectEdits.past.length = 0;
    this.strokeProjection = undefined;
    this.gpuPainter.clearSurface();
    this.wireframe.clear();
    this.wireMeshes = [];
    for (const item of this.targets) item.dispose();
  }
  dispose() {
    if (this.disposed) return;
    this.colorPick = undefined;
    this.disposed = true;
    this.strokeQueue = undefined;
    if (this.stroke instanceof GpuStroke) this.stroke.dispose();
    this.stroke = undefined;
    this.textureListeners.clear();
    const pointer = this.pointerId, element = this.pointerElement;
    this.pointerId = undefined;
    this.pointerElement = undefined;
    if (pointer !== undefined && element?.hasPointerCapture(pointer)) element.releasePointerCapture(pointer);
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.cleanups.forEach(f => f());
    this.navigation.dispose();
    this.controls.dispose();
    this.transform.detach();
    this.scene.remove(this.transform.getHelper());
    this.transform.dispose();
    this.disposeModel();
    this.scene.traverse(o => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
        o.geometry.dispose();
        for (const material of Array.isArray(o.material) ? o.material : [o.material]) material.dispose();
      }
    });
    this.wireMaterial.dispose();
    this.envTarget.dispose();
    this.light.shadow.dispose();
    this.fill.shadow.dispose();
    for (const pass of this.composer.passes) pass.dispose();
    this.composer.dispose();
    this.gpuPainter.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
