import { MathUtils, OrthographicCamera, Spherical, Vector3 } from 'three';
import type { Camera } from 'three';
import type { Studio } from './studio';

export type Axis = 'x' | 'y' | 'z';

// OrbitControls always operates on the same camera. Its distance encodes
// the size of the orthographic view at the orbit target, including pan/zoom.
export class ViewNavigation {
  private ortho = new OrthographicCamera();
  private parallel = false;

  constructor(private studio: Studio, private bind: (camera: Camera) => void) {
    studio.controls.addEventListener('change', this.update);
  }
  dispose() {
    this.studio.controls.removeEventListener('change', this.update);
  }
  get orthographic() { return this.parallel; }
  get camera() { return this.parallel ? this.ortho : this.studio.camera; }

  private get halfHeight() {
    const { camera, controls } = this.studio;
    return controls.getDistance() * Math.tan(MathUtils.degToRad(camera.getEffectiveFOV() / 2));
  }
  private syncOrtho() {
    const { camera } = this.studio;
    const height = this.halfHeight, width = height * camera.aspect;
    const view = this.ortho;
    // Dolly changes image scale without pushing the near plane through a model.
    const setback = camera.far * .1;
    view.position.copy(camera.position);
    view.quaternion.copy(camera.quaternion);
    view.translateZ(setback);
    view.left = -width;
    view.right = width;
    view.top = height;
    view.bottom = -height;
    view.near = camera.near;
    view.far = camera.far + setback;
    view.updateProjectionMatrix();
    view.updateMatrixWorld();
  }
  update = () => {
    if (!this.parallel) return;
    if (this.ortho.quaternion.angleTo(this.studio.camera.quaternion) > 1e-5) this.setProjection(false);
    else this.syncOrtho();
  };
  setProjection(orthographic: boolean) {
    this.parallel = orthographic;
    if (orthographic) this.syncOrtho();
    this.bind(this.camera);
  }
  toggleProjection() {
    if (!this.prepare()) return;
    this.setProjection(!this.parallel);
    this.studio.changed();
  }

  private prepare() {
    const { controls, camera } = this.studio;
    if (this.studio.transform.dragging) return false;
    this.studio.endStroke();
    this.studio.finishEntry();
    // Drain damping without moving the pivot or carrying inertia into a snap.
    const position = camera.position.clone(), target = controls.target.clone();
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    camera.position.copy(position);
    controls.target.copy(target);
    controls.update();
    controls.enableDamping = damping;
    this.studio.dirty = true;
    return true;
  }

  snap(axis: Axis, sign: number, flip = false) {
    if (!this.prepare()) return;
    const { camera, controls } = this.studio;
    const eye = new Vector3().subVectors(camera.position, controls.target);
    const distance = eye.length();
    if (flip && this.parallel && eye[axis] * sign > distance * .999999) sign *= -1;
    eye.set(0, 0, 0);
    eye[axis] = sign * distance;
    camera.position.copy(controls.target).add(eye);
    controls.update();
    this.setProjection(true);
    this.studio.changed();
  }
  orbit(dx: number, dy: number) {
    if ((!dx && !dy) || !this.prepare()) return;
    const { camera, controls } = this.studio;
    const eye = camera.position.clone().sub(controls.target);
    const polar = new Spherical().setFromVector3(eye);
    polar.theta -= dx * .012;
    polar.phi = MathUtils.clamp(polar.phi - dy * .012, .000001, Math.PI - .000001);
    eye.setFromSpherical(polar);
    camera.position.copy(controls.target).add(eye);
    controls.update();
  }
}
