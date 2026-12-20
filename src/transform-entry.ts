import { MathUtils, Vector2, Vector3 } from 'three';
import type { Camera, Object3D, Quaternion } from 'three';
import type { Axis } from './navigation';
import type { ViewportMode } from './studio';

export type TransformMode = Exclude<ViewportMode, 'paint'>;
const names = { translate: 'Move', rotate: 'Rotate', scale: 'Scale' };

// One command owns a fixed starting pose. Digits, pointer motion and changes
// of axis always re-evaluate that pose, never the preceding preview.
export class TransformEntry {
  readonly name: string;
  private readonly position: Vector3;
  private readonly rotation: Quaternion;
  private readonly scale: Vector3;
  private readonly direction: Vector3;
  private readonly right: Vector3;
  private readonly up: Vector3;
  private readonly pivot: Vector2;
  private readonly units: number;
  private readonly delta = new Vector2();
  private axis?: Axis;
  private text = '';
  private value = 0;
  valid = true;

  constructor(readonly mode: TransformMode, private model: Object3D, camera: Camera,
    width: number, height: number, private origin?: Vector2) {
    this.name = names[mode];
    this.position = model.position.clone();
    this.rotation = model.quaternion.clone();
    this.scale = model.scale.clone();
    this.direction = camera.getWorldDirection(new Vector3());
    this.right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    this.up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    const ndc = this.position.clone().project(camera);
    this.pivot = new Vector2((ndc.x + 1) * width / 2, (1 - ndc.y) * height / 2);
    this.units = new Vector3(0, 2 / height, ndc.z).unproject(camera)
      .distanceTo(new Vector3(0, 0, ndc.z).unproject(camera));
    // OrbitControls keeps a tiny offset at the poles. Snap that offset away.
    for (const axis of ['x', 'y', 'z'] as const) {
      if (Math.abs(this.direction[axis]) > 1 - 1e-10) {
        const sign = Math.sign(this.direction[axis]);
        this.direction.set(0, 0, 0);
        this.direction[axis] = sign;
        break;
      }
    }
    this.value = mode === 'scale' ? 1 : 0;
  }

  get label() {
    const axis = this.axis?.toUpperCase() ?? (this.mode === 'rotate' ? 'View' : this.mode === 'scale' ? 'All' : 'Free');
    const value = this.text || String(Number(this.value.toFixed(3)));
    return axis + ' · ' + (this.mode === 'scale' ? '×' : '') + value + (this.mode === 'rotate' ? '°' : '');
  }

  type(key: string) {
    if (key === 'x' || key === 'y' || key === 'z') this.axis = this.axis === key ? undefined : key;
    else if (key === 'backspace') this.text = this.text.slice(0, -1);
    else if (key === '-') this.text = this.text.startsWith('-') ? this.text.slice(1) : '-' + this.text;
    else if (key === '+') this.text = this.text.replace(/^-/, '');
    else if (key === ',' || key === '.') {
      if (!this.text.includes('.')) this.text += '.';
    } else if (/^[0-9]$/.test(key)) {
      if (this.text.length < 11) this.text += key;
    } else return false;
    this.preview();
    return true;
  }

  move(pointer: Vector2) {
    if (this.text || this.mode === 'rotate') return false;
    this.origin ??= pointer.clone();
    this.delta.subVectors(pointer, this.origin);
    this.preview();
    return true;
  }

  reset() {
    this.model.position.copy(this.position);
    this.model.quaternion.copy(this.rotation);
    this.model.scale.copy(this.scale);
    this.model.updateMatrixWorld(true);
  }

  private preview() {
    const typed = this.text ? Number(this.text) : undefined;
    this.valid = typed === undefined || Number.isFinite(typed);
    if (!this.valid) return this.reset();
    const axis = this.axis;
    const vector = new Vector3();
    if (axis) vector[axis] = 1;
    if (this.mode === 'rotate') {
      this.value = typed ?? 0;
      this.model.quaternion.setFromAxisAngle(axis ? vector : this.direction, MathUtils.degToRad(this.value % 360)).multiply(this.rotation);
    } else if (this.mode === 'translate') {
      const motion = this.right.clone().multiplyScalar(this.delta.x).addScaledVector(this.up, -this.delta.y).multiplyScalar(this.units);
      if (axis) {
        const projection = 1 - this.direction[axis] ** 2;
        this.value = typed ?? (projection > .01 ? motion[axis] / projection : -this.delta.y * this.units);
      } else {
        this.value = typed ?? motion.length();
        vector.copy(motion.lengthSq() ? motion.normalize() : this.right);
      }
      this.valid = Math.abs(this.value) <= 1000;
      if (!this.valid) return this.reset();
      this.model.position.copy(this.position).addScaledVector(vector, this.value);
    } else {
      const radius = this.origin?.distanceTo(this.pivot) ?? 0;
      this.value = typed ?? (this.origin && radius > 8
        ? this.origin.clone().add(this.delta).distanceTo(this.pivot) / radius
        : Math.exp((this.delta.x - this.delta.y) * .01));
      // An explicit axis applies to this command only, leaving the lock intact.
      const scale = this.model.scale.copy(this.scale);
      if (axis) scale[axis] *= this.value;
      else scale.multiplyScalar(this.value);
      this.valid = scale.toArray().every(n => n >= .001 && n <= 1000);
      if (!this.valid) return this.reset();
    }
    this.model.updateMatrixWorld(true);
  }
}
