import * as THREE from 'three';
import { blankMap, canvasOf, defaults, History, MAPS, processMap } from './maps';
import type { MapKind, Pixels, Processing } from './maps';
import { buildUvPadding, padUvGutters } from './uv-padding';
import type { UvPadding } from './uv-padding';
import { installSurfaceLook } from './surface-look';
import { disposeModelResources } from './model-resources';

const placeholder = (kind: MapKind): Pixels => ({ ...blankMap(kind), placeholder: true });
const blankMaps = () => ({
  diffuse: placeholder('diffuse'),
  spec: placeholder('spec'),
  glow: placeholder('glow')
});

export const projectByteLimit = 512 * 1024 * 1024;
type ObjectMaps = Record<MapKind, Pixels>;

// A paint target may contain several meshes when opening a shared-atlas v1 model.
export class PaintObject {
  material = new THREE.MeshPhongMaterial({
    color: 0xffffff,
    specular: 0xffffff,
    shininess: 65,
    combine: THREE.AddOperation,
    reflectivity: .2,
    transparent: true,
    alphaTest: .015,
    side: THREE.DoubleSide,
    emissive: 0xffffff,
    emissiveIntensity: 1.5
  });
  surfaceLook = installSurfaceLook(this.material);
  private paddingCache = new Map<string, UvPadding>();
  model: THREE.Object3D = new THREE.Group();
  meshes: THREE.Mesh[] = [];
  transforms: { past: THREE.Matrix4[]; future: THREE.Matrix4[] } = { past: [], future: [] };
  triangles = 0;
  unpaintableMeshes = 0;
  readonly processing: Processing = { ...defaults };
  processed = {} as ObjectMaps;
  private canvases = {} as Record<MapKind, HTMLCanvasElement>;
  textures = {} as Record<MapKind, THREE.CanvasTexture>;
  constructor(public modelName = 'Untitled', public maps: ObjectMaps = blankMaps(), public history = new History()) {}

  get projectBytes() {
    const maps = MAPS.reduce((n, kind) => n + this.maps[kind].data.byteLength, 0);
    return [...this.history.past, ...this.history.future].reduce(
      (n, change) => n + change.before.data.byteLength + change.after.data.byteLength, maps);
  }

  setGeometry(root: THREE.Object3D) {
    const info = inspectGeometry(root, true);
    const { meshes } = info;
    // Give legacy geometry a centered pivot without rescaling, splitting or
    // modifying its embedded transforms. Future saves already have this pivot.
    if (!root.userData.texelpadPivot) {
      const pivot = new THREE.Group(), offset = new THREE.Group();
      pivot.position.copy(new THREE.Box3().setFromObject(root).getCenter(new THREE.Vector3()));
      offset.position.copy(pivot.position).negate();
      pivot.userData.texelpadPivot = true;
      pivot.add(offset);
      offset.add(root);
      root = pivot;
    }
    this.model = root;
    this.meshes = meshes;
    this.triangles = info.triangles;
    this.unpaintableMeshes = meshes.length - info.paintableMeshes;
    for (const mesh of meshes) {
      const old = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of old) if (mat !== this.material) {
        for (const value of Object.values(mat)) if (value instanceof THREE.Texture) value.dispose();
        mat.dispose();
      }
      mesh.material = this.material;
    }
    this.model.updateMatrixWorld(true);
  }

  uvPadding(kind: MapKind) {
    const p = this.maps[kind],
      key = `${p.width}:${p.height}`;
    let padding = this.paddingCache.get(key);
    if (!padding) {
      padding = buildUvPadding(this.meshes, p.width, p.height);
      if (this.paddingCache.size >= 3) this.paddingCache.delete(this.paddingCache.keys().next().value!);
      this.paddingCache.set(key, padding);
    }
    return padding;
  }
  sourceForExport(kind: MapKind) {
    const { width, height } = this.processed[kind];
    return padUvGutters(this.maps[kind], this.uvPadding(kind), width, height);
  }
  refresh(only?: MapKind) {
    const { processing } = this;
    for (const kind of only ? [only] : MAPS) {
      const pixels = processMap(this.maps[kind], this.maps.diffuse.width, this.maps.diffuse.height,
        processing, processing.enabled ? this.uvPadding(kind) : undefined, kind);
      const canvas = this.canvases[kind];
      // WebGL texture storage is immutable after upload. Check the old canvas
      // size before canvasOf resizes it; needsUpdate alone cannot resize the GPU.
      const resize = !this.textures[kind] || !canvas || canvas.width !== pixels.width || canvas.height !== pixels.height;
      if (resize) this.textures[kind]?.dispose();
      this.processed[kind] = pixels;
      this.canvases[kind] = canvasOf(pixels, canvas);
      if (resize) {
        const texture = new THREE.CanvasTexture(this.canvases[kind]);
        texture.magFilter = THREE.NearestFilter;
        texture.minFilter = THREE.NearestFilter;
        texture.generateMipmaps = false;
        texture.colorSpace = kind === 'diffuse' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        this.textures[kind] = texture;
      }
      this.textures[kind].needsUpdate = true;
    }
  }

  bindMaps(display: MapKind, full: boolean) {
    const map = this.textures[display];
    const spec = full ? this.textures.spec : null;
    const glow = full ? this.textures.glow : null;
    const rebind = this.material.map !== map || this.material.specularMap !== spec || this.material.emissiveMap !== glow;
    this.material.map = map;
    this.material.specularMap = spec;
    this.material.emissiveMap = glow;
    if (rebind) this.material.needsUpdate = true;
  }

  // A removed object keeps its editable sources and geometry for Undo. The
  // display maps, canvases and UV caches can all be rebuilt on restoration.
  releasePreviews() {
    this.material.map = this.material.specularMap = this.material.emissiveMap = null;
    for (const texture of Object.values(this.textures)) texture.dispose();
    this.textures = {} as Record<MapKind, THREE.CanvasTexture>;
    this.canvases = {} as Record<MapKind, HTMLCanvasElement>;
    this.processed = {} as ObjectMaps;
    this.paddingCache.clear();
  }

  dispose() {
    this.model.removeFromParent();
    disposeModelResources(this.model, this.material);
    this.material.dispose();
    this.releasePreviews();
  }
}

function inspectGeometry(object: THREE.Object3D, allowUnwrapped = false) {
  object.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  let triangles = 0,
    paintableMeshes = 0;
  object.traverse(o => {
    if (o instanceof THREE.Mesh) {
      if (!o.matrixWorld.elements.every(Number.isFinite)) throw Error('Invalid object transform.');
      let uv = o.geometry.getAttribute('uv');
      const pos = o.geometry.getAttribute('position');
      if (!pos || pos.itemSize !== 3 || pos.count < 3) throw new Error('A mesh has invalid vertex positions.');
      for (let i = 0; i < pos.count; i++) if (![pos.getX(i), pos.getY(i), pos.getZ(i)].every(Number.isFinite)) throw new Error('A mesh has invalid vertex positions.');
      const index = o.geometry.index,
        count = index?.count ?? pos.count;
      if (index && (index.itemSize !== 1 || !(index.array instanceof Uint8Array || index.array instanceof Uint16Array || index.array instanceof Uint32Array))) throw new Error('A mesh has invalid triangle indices.');
      if (count < 3 || count % 3 !== 0) throw new Error('A mesh has incomplete triangles.');
      if (index) for (let i = 0; i < index.count; i++) {
        const vertex = index.getX(i);
        if (!Number.isInteger(vertex) || vertex < 0 || vertex >= pos.count) throw new Error('A mesh has invalid triangle indices.');
      }
      if (!uv || uv.count !== pos.count) {
        uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
        o.geometry.setAttribute('uv', uv);
      }
      if (uv.itemSize !== 2) throw new Error('The model contains invalid UV coordinates.');
      let minU = Infinity,
        minV = Infinity,
        maxU = -Infinity,
        maxV = -Infinity;
      for (let i = 0; i < uv.count; i++) {
        const u = uv.getX(i),
          v = uv.getY(i);
        if (!Number.isFinite(u) || !Number.isFinite(v)) throw new Error('The model contains invalid UV coordinates.');
        minU = Math.min(minU, u);
        minV = Math.min(minV, v);
        maxU = Math.max(maxU, u);
        maxV = Math.max(maxV, v);
      }
      if (minU < -.001 || minV < -.001 || maxU > 1.001 || maxV > 1.001) throw new Error('This version uses one 0–1 UV tile. Pack your UVs into this tile.');
      let usable = false;
      for (let t = 0; t < count; t += 3) {
        const a = index ? index.getX(t) : t,
          b = index ? index.getX(t + 1) : t + 1,
          c = index ? index.getX(t + 2) : t + 2;
        const area = (uv.getX(b) - uv.getX(a)) * (uv.getY(c) - uv.getY(a)) - (uv.getY(b) - uv.getY(a)) * (uv.getX(c) - uv.getX(a));
        if (Math.abs(area) > 1e-10) {
          usable = true;
          break;
        }
      }
      if (usable) paintableMeshes++;
      meshes.push(o);
      triangles += (o.geometry.index?.count ?? pos.count) / 3;
    }
  });
  if (!meshes.length) throw new Error('No model geometry was found in this file.');
  if (!paintableMeshes && !allowUnwrapped) throw new Error('The model has no usable UVs. Unwrap it in a 3D editor first.');
  if (triangles > 200000) throw new Error('Use a model with no more than 200,000 triangles.');
  const box = new THREE.Box3().setFromObject(object),
    size = box.getSize(new THREE.Vector3()),
    center = box.getCenter(new THREE.Vector3()),
    scale = 3 / Math.max(size.x, size.y, size.z);
  if (!Number.isFinite(scale) || scale <= 0) throw new Error('The model has no measurable size.');
  return { meshes, paintableMeshes, triangles, box, scale, center };
}

export function prepareModel(root: THREE.Object3D) {
  const { meshes, box, center, scale } = inspectGeometry(root);
  const normalize = new THREE.Matrix4().makeScale(scale, scale, scale);
  normalize.setPosition(-center.x * scale, -box.min.y * scale, -center.z * scale);
  return { meshes, normalize };
}

async function parseModel(file: File) {
  if (file.size > 100 * 1024 * 1024) throw new Error('The model must be smaller than 100 MB.');
  const ext = file.name.split('.').pop()?.toLowerCase();
  let object: THREE.Object3D;
  if (ext === 'obj') {
    const {
      OBJLoader
    } = await import('three/addons/loaders/OBJLoader.js');
    object = new OBJLoader().parse(await file.text());
  } else if (ext === 'fbx') {
    const {
      FBXLoader
    } = await import('three/addons/loaders/FBXLoader.js');
    const manager = new THREE.LoadingManager();
    manager.setURLModifier(() => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==');
    object = new FBXLoader(manager).parse(await file.arrayBuffer(), '');
  } else throw new Error('Choose an OBJ or FBX with UVs.');
  return object;
}

export function uniqueObjectName(value: string, names: Set<string>) {
  const base = value.trim().slice(0, 1024) || 'Object';
  let name = base;
  for (let i = 2; names.has(name); i++) name = `${base.slice(0, 1000)} (${i})`;
  return name;
}

// Apply a single offset to the group, including hidden parts. Saved transforms
// and relative distances survive adding the same assembly more than once.
export function placeImportedObjects(items: PaintObject[], existing: PaintObject[], right: THREE.Vector3) {
  const names = new Set(existing.map(item => item.modelName));
  const occupied = new THREE.Box3(), incoming = new THREE.Box3();
  for (const item of existing) occupied.expandByObject(item.model);
  for (const item of items) {
    incoming.expandByObject(item.model);
    item.modelName = uniqueObjectName(item.modelName, names);
    names.add(item.modelName);
  }
  if (occupied.isEmpty()) return;
  // Separate the two bounds along the screen's horizontal axis on the floor.
  const span = (box: THREE.Box3) => {
    const size = box.getSize(new THREE.Vector3());
    return Math.abs(right.x) * size.x + Math.abs(right.z) * size.z;
  };
  const shift = occupied.getCenter(new THREE.Vector3()).sub(incoming.getCenter(new THREE.Vector3()));
  shift.y = 0;
  shift.addScaledVector(right, (span(occupied) + span(incoming)) / 2 + .25);
  for (const item of items) {
    item.model.position.add(shift);
    item.model.updateMatrixWorld(true);
  }
}

// A file has a single coordinate system. Normalize it once, then give each
// mesh its own centered pivot. Never normalize the individual parts to fit.
export async function importObjects(file: File, availableBytes: number) {
  const root = await parseModel(file);
  const result: PaintObject[] = [];
  try {
    const { meshes, normalize } = prepareModel(root);
    // Each new set of three 512² RGBA sources needs 3 MiB, before history.
    if (meshes.length * 3 * 512 * 512 * 4 > availableBytes)
      throw Error('The combined maps and history exceed the 512 MB project limit. Import fewer objects.');
    for (const source of meshes) {
      const name = meshes.length === 1 ? file.name : source.name.trim() || file.name.replace(/\.[^.]+$/, '');
      const item = new PaintObject(name.slice(0, 1000));
      result.push(item);
      // Static painting geometry is independent of the imported hierarchy,
      // including instances that shared a geometry or material in the FBX.
      const geometry = new THREE.BufferGeometry().copy(source.geometry);
      if (source instanceof THREE.SkinnedMesh || source.morphTargetInfluences?.length) {
        const pos = geometry.getAttribute('position'), vertex = new THREE.Vector3();
        for (let i = 0; i < pos.count; i++) {
          source.getVertexPosition(i, vertex);
          pos.setXYZ(i, vertex.x, vertex.y, vertex.z);
        }
        geometry.morphAttributes = {};
        geometry.computeVertexNormals();
        geometry.computeBoundingBox();
        geometry.computeBoundingSphere();
      }
      const mesh = new THREE.Mesh(geometry, item.material);
      mesh.name = source.name;
      mesh.matrixAutoUpdate = false;
      mesh.matrix.multiplyMatrices(normalize, source.matrixWorld);
      item.setGeometry(mesh);
    }
    return result;
  } catch (error) {
    for (const item of result) item.dispose();
    throw error;
  } finally {
    disposeModelResources(root);
  }
}
