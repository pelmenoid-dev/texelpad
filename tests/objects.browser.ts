import { Box3, Quaternion, Vector3 } from 'three';
import { strFromU8, unzipSync } from 'three/addons/libs/fflate.module.js';
import { createArchive } from '../src/export';
import { blankMap, copyPixels, MAPS } from '../src/maps';
import { captureProject, decodeProject, encodeProject, readObjectFile, restoreProject } from '../src/project';
import type { Studio } from '../src/studio';

const panels = `v -1 -1 0
v 1 -1 0
v 1 1 0
v -1 1 0
v -1 -1 0.5
v 1 -1 0.5
v 1 1 0.5
v -1 1 0.5
vt 0 0
vt 1 0
vt 1 1
vt 0 1
o Back
f 1/1 2/2 3/3 4/4
o Front
f 5/1 6/2 7/3 8/4
`;

function expect(value: unknown, message: string) {
  if (!value) throw Error(message);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export async function sceneChecks(s: Studio, check: (name: string, test: () => Promise<void>) => Promise<void>) {
  const obj = new File([panels], 'panels.obj');
  await check('OBJ parts keep their relative positions, UVs and independent texture sets', async () => {
    s.newProject();
    s.maps.diffuse.data[0] = 77;
    await s.importModels([obj]);
    const [back, front] = s.objects;
    expect(s.objects.length === 2 && back.modelName === 'Back' && front.modelName === 'Front', 'Lost OBJ part names');
    expect(front.model.position.z - back.model.position.z === .75, 'Parts were recentered separately');
    expect(back.maps.diffuse.data[0] === 77 && front.maps.diffuse.data[0] === 212, 'Prepared maps lost or shared');
    for (const k of MAPS) {
      expect(back.maps[k] !== front.maps[k] && back.textures[k] !== front.textures[k], 'Shared map ' + k);
    }
    expect(back.material !== front.material && back.history !== front.history, 'Paint state leaked');
    const original = front.processed.diffuse;
    s.setProcessing({ texels: 8 });
    expect(back.processing !== front.processing && back.processed.diffuse.width === 64 && front.processed.diffuse === original
      && front.processed.diffuse.width === 128, 'Processing touched an unselected object');
  });

  for (const parallel of [false, true]) for (const gpu of [true, false]) await check((gpu ? 'GPU' : 'CPU') + (parallel ? ' orthographic' : ' perspective') + ' paint respects front objects, hidden objects and transforms', async () => {
    s.newProject();
    await s.importModels([obj]);
    const [back, front] = s.objects;
    s.setProcessing({ enabled: false });
    s.camera.position.set(0, 1.5, 5);
    s.controls.target.set(0, 1.5, 0);
    s.controls.update();
    if (parallel) s.navigation.snap('z', 1);
    s.maps.diffuse = blankMap('diffuse', 64, 64);
    s.refresh();
    const engine = Reflect.get(s, 'gpuPainter');
    const canvas = s.renderer.domElement, rect = canvas.getBoundingClientRect();
    const pointer = (type: string) => canvas.dispatchEvent(new PointerEvent(type, {
      pointerId: 1, isPrimary: true, button: 0, pointerType: 'mouse',
      clientX: rect.left + rect.width / 2 + (parallel ? rect.height * .17 : 0), clientY: rect.top + rect.height / 2
    }));
    const capture = canvas.setPointerCapture;
    canvas.setPointerCapture = () => {};
    if (!gpu) engine.disable();
    try {
      const paint = () => {
        pointer('pointerdown');
        expect((Reflect.get(s, 'stroke')?.constructor.name === 'GpuStroke') === gpu, 'Wrong stroke path');
        pointer('pointerup');
      };
      s.setWireframeVisible(true);
      paint();
      expect(!s.history.past.length && !front.history.past.length, 'Paint went through the front panel');
      s.setVisible(front, false);
      expect(!s.wireframe.children[1].visible, 'Wireframe left behind');
      paint();
      expect(s.history.past.length === 1 && !front.history.past.length, 'Hidden panel blocked paint');
      s.undo();
      s.setVisible(front, true);
      paint();
      expect(!s.history.past.length, 'Stale visibility cache');
      front.model.position.x += 4;
      paint();
      expect(s.history.past.length === 1, 'Moving the blocker did not invalidate the projection');
      s.selectObject(front);
      expect(!s.history.past.length && s.maps.diffuse.width === 512, 'Selection still shares maps or history');
      s.setVisible(back, false);
      s.setVisible(front, false);
      pointer('pointerdown');
      expect(!Reflect.get(s, 'stroke'), 'Started painting a hidden object');
    } finally {
      canvas.setPointerCapture = capture;
      if (!gpu) engine.reset();
    }
  });

  await check('Multiple FBX parts and additional files append atomically', async () => {
    s.newProject();
    await s.importModels([obj]);
    const previous = s.current;
    const cube = await (await fetch('./fixtures/cube.fbx')).text();
    const pair = cube.replace('Model: 1001,', `Model: 1002, "Model::Right", "Mesh" {
    Version: 232
    Properties70:  {
      P: "Lcl Translation", "Lcl Translation", "", "A",4,0,0
    }
  }
  Model: 1001,`.replaceAll('  ', '\t')).replace('C: "OO",1001,0', 'C: "OO",1001,0\n\tC: "OO",1000,1002\n\tC: "OO",1002,0');
    await s.importModels([new File([pair], 'pair.fbx')]);
    expect(s.objects.length === 4 && s.objects[0] === previous && s.current === s.objects[2], 'Adding FBX erased the OBJ');
    const [a, b] = s.objects.slice(2).map(item => new Box3().setFromObject(item.model));
    expect(Math.abs(a.getCenter(new Vector3()).x - b.getCenter(new Vector3()).x) > 1, 'FBX node transform lost');
    expect(!a.intersectsBox(new Box3().setFromObject(previous.model)), 'New model obscured existing model');
    let failed = false;
    try { await s.importModels([obj, new File(['invalid'], 'bad.obj')]); } catch { failed = true; }
    expect(failed && s.objects.length === 4 && s.objects[0] === previous, 'Partial file batch was applied');
  });

  await check('Transform undo is local to the selected object and leaves painted history intact', async () => {
    s.newProject();
    await s.importModels([obj]);
    const [a, b] = s.objects, initial = a.model.position.clone();
    s.setMode('translate');
    s.beginTransform();
    s.model.position.x = 5;
    s.transformChanged();
    s.endTransform();
    s.selectObject(b);
    expect(!s.editHistory.past.length, 'Another object inherited transform history');
    s.selectObject(a);
    s.undo();
    expect(a.model.position.equals(initial) && !s.history.past.length, 'Transform undo touched maps or failed');
    s.redo();
    expect(a.model.position.x === 5, 'Transform redo failed');
    s.setVisible(a, false);
    expect(s.current === a && !s.transform.enabled, 'Visibility changed selection or retained hidden handles');
    s.setVisible(a, true);
    expect(s.transform.object === a.model, 'Restoring visibility lost the gizmo');
  });

  await check('Scene save restores selection, visibility, transforms, maps, undo and redo', async () => {
    s.newProject();
    s.setMaterialMode('material');
    await s.importModels([obj]);
    for (const [i, object] of s.objects.entries()) {
      s.selectObject(object);
      s.model.rotation.set(.25, -.18, .52);
      s.model.position.x = i + .5;
      s.model.scale.set(1.1, 2.1, .87);
      for (const kind of MAPS) {
        const before = copyPixels(s.maps[kind]);
        s.maps[kind].data[0] = i + 31;
        s.history.push({ before, after: copyPixels(s.maps[kind]), kind, label: 'Edit' });
      }
      s.undo();
    }
    s.setVisible(s.objects[0], false);
    s.setMode('rotate');
    const snapshot = captureProject(s);
    if (snapshot.version !== 2) throw Error('Expected a version 2 scene');
    const saved = await decodeProject(await encodeProject(snapshot));
    s.newProject();
    restoreProject(s, saved);
    const again = captureProject(s);
    if (again.version !== 2) throw Error('Lost scene');
    expect(s.current === s.objects[1] && !s.objects[0].model.visible, 'Visibility or selection lost');
    for (const [i, object] of s.objects.entries()) {
      expect(same(again.objects[i].maps, snapshot.objects[i].maps) && same(again.objects[i].history, snapshot.objects[i].history), 'Scene changed map or history bytes');
      expect(Math.abs(object.model.rotation.z - .52) < 1e-6 && object.model.position.x === i + .5 && Math.abs(object.model.scale.y - 2.1) < 1e-6, 'Transform lost');
    }
    s.redo();
    expect(s.maps.glow.data[0] === 32 && s.objects[0].maps.glow.data[0] === 0, 'Redo leaked');
    s.undo();
    const bad = structuredClone(snapshot), original = s.current;
    const geometry = bad.objects[1].model!.geometries![0] as { data: { attributes: { uv: { array: number[] } } } };
    geometry.data.attributes.uv.array[0] = 9;
    let failed = false;
    try { restoreProject(s, bad); } catch { failed = true; }
    expect(failed && original === s.current && s.objects.length === 2, 'Bad later object erased valid scene');
  });

  await check('Active export keeps the old paths, all-object ZIP includes hidden maps and metadata', async () => {
    const current = s.current;
    const one = unzipSync(await createArchive(s, false));
    expect(Object.keys(one).length === 4 && JSON.parse(strFromU8(one['material.json'])).model === 'Front', 'Unexpected active export');
    const all = unzipSync(await createArchive(s, true, true));
    expect(current === s.current && Object.keys(all).length === 8, 'Incomplete archive or selection changed');
    for (const folder of ['01-Back/', '02-Front/']) {
      expect(MAPS.every(k => all[folder + k + '.png']) && all[folder + 'material.json'], 'Missing folder contents');
    }
    s.removeObject(current);
    expect(!current.model.parent && !s.scene.getObjectById(current.model.id), 'Deleted model still in the scene');
    expect(s.current !== current && s.current.model.parent === s.scene, 'Surviving model lost selection or geometry');
    expect(s.wireframe.children.length === s.current.meshes.length, 'Wireframe retained deleted meshes');
    const single = captureProject(s);
    expect(single.version === 1 && s.objects.length === 1, 'Single-object schema changed');
    const last = s.current;
    s.removeObject(last);
    expect(!last.model.parent && !s.scene.getObjectById(last.model.id), 'Last model still in the scene');
    expect(!s.objects.length && !s.meshes.length && !s.wireframe.children.length, 'Removal left scene resources');
  });

  await check('Undo restores the selected object, all maps, settings, visibility and its transform history', async () => {
    s.newProject();
    await s.importModels([obj]);
    const [a, b] = s.objects;
    s.setMode('translate');
    const initial = a.model.position.x;
    s.beginTransform();
    a.model.position.x += 3;
    s.transformChanged();
    s.endTransform();
    s.setProcessing({ texels: 8, levels: 12 });
    s.setVisible(a, false);
    const original = captureProject(s);
    s.removeObject(a);
    expect(s.current === b && s.transform.object === b.model, 'Removed handles stayed attached');
    s.removeObject(b);
    expect(!s.objects.length && s.mode === 'paint' && !!s.nextObjectEdit('past'), 'Last removal cannot be undone');
    s.undo();
    expect(s.current === b && s.mode === 'translate' && s.transform.object === b.model, 'Last object was not restored');
    s.undo();
    const after = captureProject(s);
    expect(s.current === a && s.objects[0] === a && s.objects[1] === b && !a.model.visible, 'Wrong selection, order or visibility');
    expect(original.version === 2 && after.version === 2 && same(original.objects[0].maps, after.objects[0].maps)
      && same(original.objects[0].processing, after.objects[0].processing), 'Restored object lost maps or processing');
    expect(a.model.position.x === initial + 3 && !s.transform.enabled && a.processed.diffuse.width === 64, 'Wrong transform or texture');
    s.redo(); s.redo();
    expect(!s.objects.length && !s.wireframe.children.length, 'Redo left geometry behind');
    s.undo(); s.undo(); s.undo();
    expect(a.model.position.x === initial, 'Old transform history was lost');
    s.redo();
    expect(a.model.position.x === initial + 3 && !!s.nextObjectEdit('future'), 'Redo order changed');
    s.beginTransform(); a.model.position.z += 1; s.transformChanged(); s.endTransform();
    expect(!s.nextObjectEdit('future'), 'A new transform must invalidate removal redo');
  });

  await check('Newer paint takes priority over removal, and removal does not cross project boundaries', async () => {
    s.newProject();
    await s.importModels([obj]);
    const [a, b] = s.objects;
    const canvas = document.createElement('canvas');
    canvas.width = 64; canvas.height = 32;
    const png = new File([await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!)))], 'rect.png');
    await s.loadMap(png, 'diffuse');
    s.setTextureEditing(true);
    s.removeObject(b);
    expect(s.textureEditing && s.current === a, 'Inactive deletion changed the active map');
    await s.loadMap(png, 'diffuse');
    s.undo();
    expect(s.objects.length === 1 && s.history.past.length === 1, 'A newer map import was skipped');
    s.undo();
    expect(s.objects[1] === b && s.current === a && s.textureEditing, 'Inactive deletion undo changed the selection');
    s.redo(); s.redo();
    expect(s.objects.length === 1 && s.history.past.length === 2, 'Map and removal redo out of order');
    s.removeObject(a);
    expect(!s.textureEditing, 'Last removal left an empty split');
    s.undo();
    expect(s.current === a && s.textureEditing && s.maps.diffuse.width === 64 && s.history.past.length === 2, 'Texture or split lost');
    s.undo();
    expect(s.current === a && s.objects.length === 1 && s.history.past.length === 1, 'Skipped the intervening texture import');
    s.undo();
    expect(s.current === a && s.objects[1] === b, 'Previous removal was lost');
    s.removeObject(a);
    const live = captureProject(s);
    expect(live.version === 1 && live.modelName === b.modelName, 'Deleted object leaked into saved project');
    restoreProject(s, live);
    s.undo();
    expect(s.objects.length === 1 && !s.nextObjectEdit('past') && !s.nextObjectEdit('future'), 'Reopened project kept deletions');
    s.removeObject(s.current);
    s.newProject(); s.undo();
    expect(!s.objects.length, 'New project revived a previous object');
  });

  await check('Rename targets its own row, resolves conflicts and reaches projects and ZIP exports', async () => {
    s.newProject();
    await s.importModels([obj]);
    const [a, b] = s.objects;
    s.dirty = false;
    s.renameObject(b, '   ');
    expect(!s.dirty && b.modelName === 'Front', 'An empty name changed the project');
    s.renameObject(b, ' Back ');
    expect(s.current === a && b.modelName === 'Back (2)' && s.dirty, 'Rename changed selection or created a duplicate');
    s.undo();
    expect(b.modelName === 'Front', 'Rename undo lost the old name');
    s.redo();
    expect(b.modelName === 'Back (2)', 'Rename redo lost the new name');
    s.renameObject(b, ' Mug ');
    restoreProject(s, await decodeProject(await encodeProject(captureProject(s))));
    expect(s.objects[1].modelName === 'Mug', 'Name did not survive a project round trip');
    const zip = unzipSync(await createArchive(s, false, true));
    expect(JSON.parse(strFromU8(zip['02-Mug/material.json'])).model === 'Mug', 'Export used the old name');
  });

  await check('Replacing geometry preserves all maps, paint history, transforms and the live split', async () => {
    s.newProject();
    await s.importModels([obj]);
    const [a, b] = s.objects;
    s.setWireframeVisible(true);
    s.setProcessing({ texels: 2, levels: 8 });
    s.setColors({ brightness: 23, contrast: 2, saturation: -52 });
    for (const [i, kind] of MAPS.entries()) {
      const map = blankMap(kind, 16, 16), before = copyPixels(map);
      map.data[0] = 41 + i;
      s.maps[kind] = map;
      s.history.push({ kind, before, after: copyPixels(map), label: 'Paint' });
    }
    s.refresh();
    s.setTextureEditing(true);
    a.model.position.set(2, 4, 3);
    a.model.rotation.y = .4;
    a.model.scale.set(2, .75, 1);
    s.transformChanged();
    const source = new File([await (await fetch('./fixtures/cube.fbx')).arrayBuffer()], 'cube.fbx');
    const { items: [cube] } = await readObjectFile(source);
    const camera = s.camera.position.clone(), transform = a.model.matrix.clone();
    s.replaceObject(a, cube, true);
    expect(s.objects.length === 2 && s.current === cube && s.objects[1] === b && !a.model.parent, 'Wrong target');
    expect(cube.model.matrix.equals(transform), 'Replacement changed the object transform');
    expect(camera.equals(s.camera.position), 'Replacement moved the camera');
    expect(s.textureEditing && cube.processed.diffuse.width === 8 && same(cube.processing, a.processing), 'Lost split or processing');
    expect(s.wireframe.children.length === s.visibleMeshes.length && cube.triangles === 12, 'Stale geometry');
    for (const kind of MAPS) {
      expect(same(cube.maps[kind], a.maps[kind]) && cube.maps[kind].data !== a.maps[kind].data, 'Lost or shared ' + kind);
    }
    expect(s.history.past.length === 3 && s.nextObjectEdit('past')?.kind === 'replacement', 'Paint history was not carried over');
    s.undo();
    expect(s.current === a && !cube.model.parent && a.model.parent === s.scene, 'Undo left the replacement in the scene');
    s.redo();
    expect(s.current === cube && s.textureEditing && !a.model.parent, 'Redo lost the replacement');
    s.removeObject(cube);
    s.undo(); s.undo();
    expect(s.current === a && s.objects.length === 2, 'Removal and replacement did not undo in order');
    s.redo(); s.redo();
    expect(s.current === b && s.objects.length === 1, 'Removal and replacement did not redo in order');
  });

  await check('Replacement can use project maps or blank maps without changing another object', async () => {
    s.newProject();
    await s.importModels([obj]);
    s.setColors({ brightness: 10, contrast: 50, saturation: -50 });
    s.setProcessing({ texels: 8 });
    s.maps.diffuse = blankMap('diffuse', 64, 32);
    s.maps.diffuse.data[0] = 88;
    s.refresh();
    s.setTextureEditing(true);
    const project = new File([await encodeProject(captureProject(s))], 'source.pxwork');
    const [a, b] = s.objects;
    s.setVisible(b, false);
    const imported = await readObjectFile(project);
    const [replacement, unused] = imported.items;
    unused.dispose();
    s.replaceObject(b, replacement, false);
    expect(!replacement.model.visible && replacement.modelName === 'Back (2)', 'Visibility or name was lost');
    expect(s.current === a && s.textureEditing && replacement.processed.diffuse.width === 8
      && replacement.maps.diffuse.data[0] === 88 && replacement.processing.colors?.contrast === 50, 'Project maps or selection lost');
    const { items: [empty, other] } = await readObjectFile(obj);
    other.dispose();
    s.replaceObject(a, empty, false);
    expect(!s.hasTexture && !s.textureEditing && !s.processing.colors, 'Blank map kept stale settings or split');
    s.undo();
    expect(s.current === a && s.textureEditing, 'Undo did not restore the split');
    s.renameObject(a, 'Panel');
    expect(!s.nextObjectEdit('future'), 'A new edit kept a stale replacement');
    s.setMode('translate');
    const { items: [next, spare] } = await readObjectFile(obj);
    spare.dispose();
    s.replaceObject(a, next, true);
    expect(s.transform.object === next.model, 'Transform controls still target the replaced object');
    s.undo();
    expect(s.transform.object === a.model, 'Undo left stale transform controls');
  });

  await check('Adding a v1 project preserves its three maps, paint history and independent copies', async () => {
    s.newProject();
    s.setMaterialMode('material');
    await s.importModels([obj]);
    s.removeObject(s.objects[1]);
    for (const [i, kind] of MAPS.entries()) {
      const map = blankMap(kind, 8 + i, 12 + i);
      map.data.set([32 + i, 32 + i, 32 + i, i ? 255 : 0]);
      s.maps[kind] = map;
      const before = copyPixels(map);
      map.data[4] = 93 + i;
      s.history.push({ kind, before, after: copyPixels(map), label: 'Paint' });
    }
    s.undo();
    s.setProcessing({ texels: 8, dither: 0, levels: 11 });
    const source = captureProject(s);
    if (source.version !== 1) throw Error('Expected v1 fixture');
    const file = new File([await encodeProject(source)], 'back.PXWORK');
    s.newProject();
    s.setMaterialMode('material');
    s.setProcessing({ enabled: false });
    s.setRenderMode('unlit');
    s.palette = ['#123456'];
    s.brush.color = '#123456';
    await s.importModels([file]);
    const imported = captureProject(s);
    if (imported.version !== 1) throw Error('Expected one imported object');
    expect(same(imported.maps, source.maps) && same(imported.history, source.history), 'Empty scene overwrote the project maps or history');
    const original = s.current;
    await s.importModels([file, file]);
    expect(s.objects.length === 3 && s.objects[0] === original && s.current === s.objects[1], 'Project import replaced the destination');
    expect(new Set(s.objects.map(o => o.modelName)).size === 3 && new Set(s.objects.map(o => o.model.uuid)).size === 3, 'Duplicate identities');
    expect(s.dirty && s.renderMode === 'unlit' && s.brush.color === '#123456' && same(s.palette, ['#123456']), 'Destination settings changed');
    expect(same(s.processing, source.editor.processing) && s.processed.diffuse.width === 1, 'Imported v1 settings lost');
    s.redo();
    expect(s.maps.glow.data[4] === 95 && s.objects[0].maps.glow.data[4] === 0 && s.objects[2].maps.glow.data[4] === 0, 'Copies shared edit history');
    s.undo();
    const merged = await decodeProject(await encodeProject(captureProject(s)));
    restoreProject(s, merged);
    const again = captureProject(s);
    expect(again.version === 2 && again.objects.every(o => same(o.maps, source.maps) && same(o.history, source.history)), 'Merged scene lost imported data');
  });

  await check('Adding a whole scene preserves relative placement, hidden objects, and existing scene state', async () => {
    s.newProject();
    await s.importModels([obj]);
    s.objects[0].model.position.x = 3;
    s.objects[1].model.rotation.y = .42;
    s.objects[1].model.scale.set(1, 1.25, .75);
    s.setVisible(s.objects[0], false);
    const source = captureProject(s);
    const file = new File([await encodeProject(source)], 'assembly.pxwork');
    const previous = [...s.objects];
    s.camera.position.set(8, 3, 0);
    s.controls.target.set(0, 1.5, 0);
    s.controls.update();
    const view = s.camera.getWorldDirection(new Vector3());
    await s.importModels([file, obj]);
    expect(view.distanceTo(s.camera.getWorldDirection(new Vector3())) < 1e-6, 'Camera angle reset');
    const [a, b, back, front] = s.objects;
    expect(s.objects.length === 6 && previous[0] === a && previous[1] === b && s.current === front, 'Mixed import damaged the scene or selected a hidden object');
    expect(!back.model.visible && front.model.visible && Math.abs(front.model.rotation.y - .42) < 1e-6 && Math.abs(front.model.scale.y - 1.25) < 1e-6, 'Lost visibility or transforms');
    const offset = back.model.position.clone().sub(a.model.position);
    expect(offset.z < 0 && front.model.position.clone().sub(b.model.position).distanceTo(offset) < 1e-6, 'Subobjects were repositioned separately');
    expect(!new Box3().setFromObject(a.model).intersectsBox(new Box3().setFromObject(front.model)), 'Appended scene overlaps current scene');
  });

  await check('Corrupt and texture-only project imports leave the complete destination untouched', async () => {
    s.newProject();
    const empty = new File([await encodeProject(captureProject(s))], 'maps.pxwork');
    await s.importModels([obj]);
    const good = new File([await encodeProject(captureProject(s))], 'good.pxwork');
    const current = s.current, maps = s.maps, previous = [...s.objects];
    s.dirty = false;
    for (const file of [empty, new File(['not a project'], 'bad.pxwork')]) {
      let failed = false;
      try { await s.importModels([good, file]); } catch { failed = true; }
      expect(failed && s.current === current && s.maps === maps && !s.dirty && s.objects.length === previous.length
        && s.objects.every((item, i) => item === previous[i]), 'Failed project batch committed part of its objects');
    }
  });

  const coarse = { enabled: true, texels: 8.1, dither: .19, levels: 16 };
  const off = { enabled: false, texels: 15.6, dither: 0, levels: 7 };

  await check('Each object retains its grid on save, reopen and scene import', async () => {
    s.newProject();
    s.setProcessing(coarse);
    await s.importModels([obj]);
    const [a, b] = s.objects;
    expect(same(a.processing, coarse) && same(b.processing, coarse), 'New parts lost the initial settings');
    s.selectObject(b);
    s.setProcessing(off);
    s.setVisible(a, false);
    const saved = await encodeProject(captureProject(s));
    s.newProject();
    restoreProject(s, await decodeProject(saved));
    expect(s.current === s.objects[1] && same(s.processing, off) && same(s.objects[0].processing, coarse), 'Reopened the wrong settings');
    for (const kind of MAPS) {
      expect(s.objects[0].processed[kind].width === 63 && s.objects[1].processed[kind].width === 512, 'Wrong preview grid for ' + kind);
    }
    s.setProcessing({ enabled: true, texels: 4 });
    await s.importModels([new File([saved], 'pair.pxwork')]);
    const [first, second, third, fourth] = s.objects;
    expect(same(third.processing, coarse) && same(fourth.processing, off) && second.processed.diffuse.width === 128, 'Destination grid overrode imported settings');
    s.selectObject(third);
    s.setProcessing({ texels: 12 });
    expect(same(first.processing, coarse) && same(fourth.processing, off) && third.processed.diffuse.width === 42, 'Editing a copy changed another grid');
  });

  await check('Legacy scenes inherit independent copies of the shared grid and invalid overrides are rejected', async () => {
    s.newProject();
    await s.importModels([obj]);
    const legacy = captureProject(s);
    if (legacy.version !== 2) throw Error('Expected scene fixture');
    for (const o of legacy.objects) delete o.processing;
    legacy.editor.processing = { ...coarse };
    const file = await encodeProject(legacy);
    restoreProject(s, await decodeProject(file));
    expect(s.objects.every(o => same(o.processing, coarse)), 'Old scene opened with new defaults');
    s.setProcessing(off);
    await s.importModels([new File([file], 'legacy.pxwork')]);
    expect(same(s.objects[0].processing, off) && s.objects.slice(1).every(o => same(o.processing, coarse)), 'Old scene imported with destination grid');
    const selected = s.current;
    legacy.objects[1].processing = { ...coarse, levels: 999 };
    let failed = false;
    try { restoreProject(s, legacy); } catch { failed = true; }
    expect(failed && s.current === selected && s.objects.length === 4, 'Invalid settings replaced a working scene');
  });

  await check('Diffuse colors survive save and import and only affect processed PNGs for that object', async () => {
    s.newProject();
    await s.importModels([obj]);
    const colors = { brightness: -100, contrast: 25, saturation: 70 };
    s.setColors(colors);
    const saved = await encodeProject(captureProject(s));
    s.newProject();
    restoreProject(s, await decodeProject(saved));
    expect(same(s.processing.colors, colors) && s.processed.diffuse.data[0] === 0, 'Corrections missing on reopen');
    expect(!s.objects[1].processing.colors && s.objects[1].processed.diffuse.data[0] === 212, 'Colors leaked between objects');
    await s.importModels([new File([saved], 'pair.pxwork')]);
    expect(same(s.objects[2].processing.colors, colors) && !s.objects[3].processing.colors, 'Imported colors lost');
    s.setColors({ brightness: 0, contrast: 0, saturation: 0 });
    expect(same(s.objects[0].processing.colors, colors) && !s.processing.colors, 'Reset changed the original');
    s.selectObject(s.objects[0]);
    for (const processed of [false, true]) {
      const zip = unzipSync(await createArchive(s, processed));
      const image = await createImageBitmap(new Blob([new Uint8Array(zip['diffuse.png'])], { type: 'image/png' }));
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      image.close();
      expect(ctx.getImageData(10, 10, 1, 1).data[0] === (processed ? 0 : 212), 'Wrong diffuse export');
    }
  });

  await check('Color only exports diffuse alone and leaves the material maps available for both objects', async () => {
    s.newProject();
    await s.importModels([obj]);
    expect(s.materialMode === 'color' && s.active === 'diffuse', 'Unexpected material default');
    for (const processed of [false, true]) {
      const zip = unzipSync(await createArchive(s, processed, true));
      expect(Object.keys(zip).length === 4, 'Extra maps in color export');
      for (const dir of ['01-Back/', '02-Front/']) {
        const meta = JSON.parse(strFromU8(zip[dir + 'material.json']));
        expect(!!zip[dir + 'diffuse.png'] && same(meta.dither.maps, ['diffuse']) && same(Object.keys(meta.exportSizes), ['diffuse']), 'Wrong color map metadata');
      }
    }
    s.setMaterialMode('material');
    s.selectMap('glow');
    expect(s.objects.every(o => o.material.specularMap === o.textures.spec && o.material.emissiveMap === o.textures.glow), 'Material channels missing');
    s.setMaterialMode('color');
    expect(s.active === 'diffuse' && s.objects.every(o => !o.material.specularMap && !o.material.emissiveMap && !o.material.emissiveIntensity), 'Material effects still active');
    const data = captureProject(s);
    restoreProject(s, data);
    expect(s.materialMode === 'color', 'Scene forgot Color only');
    delete data.editor.materialMode;
    restoreProject(s, data);
    expect(s.materialMode === 'material', 'Legacy scene should keep all maps');
  });

  await check('All-object ZIP uses individual settings for PNGs, including hidden objects and disabled grids', async () => {
    s.newProject();
    s.setMaterialMode('material');
    await s.importModels([obj]);
    s.setProcessing(coarse);
    s.setVisible(s.current, false);
    s.selectObject(s.objects[1]);
    s.setProcessing(off);
    for (const processed of [false, true]) {
      const zip = unzipSync(await createArchive(s, processed, true));
      for (const [folder, settings] of [['01-Back/', coarse], ['02-Front/', off]] as const) {
        const meta = JSON.parse(strFromU8(zip[folder + 'material.json']));
        expect(same(meta.processing, settings) && meta.dither.bakedIntoTextures === (processed && settings.enabled), 'Wrong metadata in ' + folder);
        expect(meta.unitySurfacePixels._TexelsPerPixel === (!processed && settings.enabled ? settings.texels : 1), 'Wrong runtime grid');
        for (const kind of MAPS) {
          const png = zip[folder + kind + '.png'];
          const width = new DataView(png.buffer, png.byteOffset, png.byteLength).getUint32(16);
          expect(width === (processed && settings.enabled ? 63 : 512) && meta.exportSizes[kind][0] === width, 'Wrong PNG grid for ' + folder + kind);
        }
      }
    }
  });

  await check('Locked handles and numeric scale preserve existing proportions and bounds', async () => {
    s.newProject();
    await s.importModels([obj]);
    s.setMode('scale');
    expect(s.scaleLocked, 'Scale lock disabled initially');
    s.model.scale.set(1, 2, 3);
    s.beginTransform();
    s.model.scale.y = 4;
    s.transform.dispatchEvent({ type: 'objectChange' });
    s.endTransform();
    expect(same(s.model.scale.toArray(), [2, 4, 6]), 'Dragging Y distorted the object');
    s.beginTransform();
    s.setScale('x', 1000);
    expect(Math.abs(s.model.scale.x - 1000 / 3) < 1e-6 && s.model.scale.z === 1000, 'Maximum scale broke proportions');
    s.setScale('z', .001);
    expect(same(s.model.scale.toArray(), [.001, .002, .003]), 'Minimum scale broke proportions');
    s.endTransform();
    s.undo();
    expect(same(s.model.scale.toArray(), [2, 4, 6]), 'Scale undo failed');
    s.scaleLocked = false;
    s.beginTransform();
    s.setScale('y', 2);
    s.endTransform();
    expect(same(s.model.scale.toArray(), [2, 2, 6]), 'Unlocked scale changed other axes');
    s.scaleLocked = true;
  });

  await check('Frame fits a tiny single model and large scenes retain their camera after reopening', async () => {
    s.newProject();
    await s.importModels([obj]);
    s.removeObject(s.objects[1]);
    s.model.scale.setScalar(.02);
    s.transformChanged();
    s.frameModel();
    expect(s.controls.getDistance() < 1, 'Frame left a small model at the default camera distance');
    s.model.scale.setScalar(1000);
    s.transformChanged();
    s.frameModel();
    const snapshot = captureProject(s);
    const distance = s.controls.getDistance();
    expect(distance > 1000, 'Large scene did not exercise the initial orbit limit');
    s.scaleLocked = false;
    s.newProject();
    expect(s.scaleLocked, 'New project retained the previous unlocked scale');
    restoreProject(s, snapshot);
    s.controls.update();
    expect(Math.abs(s.controls.getDistance() - distance) < .001, 'Reopened view clipped the model');
  });

  await check('Camera snap, orthographic persistence, free orbit and relative rotations', async () => {
    s.newProject();
    await s.importModels([obj]);
    const nav = s.navigation;
    for (const axis of ['x','y','z'] as const) for (const sign of [1,-1]) {
      nav.snap(axis, sign);
      expect(nav.orthographic && nav.camera === s.transform.camera, 'Handles and render camera disagree');
      expect(Math.abs(nav.camera.getWorldDirection(new Vector3())[axis] + sign) < 1e-7, 'Wrong view axis');
    }
    const saved = await decodeProject(await encodeProject(captureProject(s)));
    s.newProject();
    expect(!nav.orthographic, 'New document retained orthographic projection');
    restoreProject(s, saved);
    expect(nav.orthographic, 'Project lost orthographic projection');
    nav.snap('x', 1);
    s.setMode('rotate');
    s.model.rotation.set(.1, .45, .9);
    const initial = s.model.quaternion.clone();
    const expected = initial.clone().premultiply(new Quaternion().setFromAxisAngle(new Vector3(-1, 0, 0), Math.PI / 2));
    s.typeTransform('9');
    s.typeTransform('0');
    expect(expected.angleTo(s.model.quaternion) < 1e-6, 'Rotation ignored the view or accumulated digits');
    s.finishEntry();
    expect(s.editHistory.past.length === 1, 'Entered angle took more than one undo step');
    s.undo();
    expect(initial.angleTo(s.model.quaternion) < 1e-6, 'Undo lost starting rotation');
    s.typeTransform('z');
    for (const key of '-12,5') s.typeTransform(key);
    const precise = initial.clone().premultiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -12.5 * Math.PI / 180));
    expect(precise.angleTo(s.model.quaternion) < 1e-6, 'Explicit axis or signed decimal ignored');
    s.finishEntry(false);
    expect(initial.angleTo(s.model.quaternion) < 1e-6 && !s.editHistory.past.length, 'Cancel modified rotation or history');
    nav.orbit(10, 4);
    expect(!nav.orthographic && nav.camera === s.camera, 'Free orbit did not restore perspective');
  });

  await check('Move and scale commands are relative, editable and local to the active object', async () => {
    s.newProject();
    await s.importModels([obj]);
    const [a, b] = s.objects;
    const beforeB = b.model.matrix.clone();
    a.model.position.set(1, 3, 5);
    a.model.scale.set(2, 3, 4);
    a.model.rotation.set(.2, -.45, .7);
    s.startEntry('translate');
    for (const key of 'x20') s.typeTransform(key);
    expect(same(s.model.position.toArray(), [21, 3, 5]), 'Move used the local axis or accumulated digits');
    s.typeTransform('backspace');
    s.finishEntry();
    expect(same(s.model.position.toArray(), [3, 3, 5]), 'Backspace did not update preview');
    s.startEntry('translate');
    for (const key of 'y-2,5') s.typeTransform(key);
    expect(same(s.model.position.toArray(), [3, .5, 5]), 'Signed movement ignored');
    s.typeTransform('z');
    expect(same(s.model.position.toArray(), [3, 3, 2.5]), 'Axis switch kept the old movement');
    s.finishEntry(false);
    expect(same(s.model.position.toArray(), [3, 3, 5]) && s.editHistory.past.length === 1, 'Move cancel left a step');
    s.startEntry('scale');
    for (const key of '0.5') s.typeTransform(key);
    s.finishEntry();
    expect(same(s.model.scale.toArray(), [1, 1.5, 2]), 'Scale replaced dimensions');
    s.startEntry('scale');
    for (const key of 'x3') s.typeTransform(key);
    s.finishEntry();
    expect(same(s.model.scale.toArray(), [3, 1.5, 2]) && s.scaleLocked, 'Scale constraint affected other axes or lock');
    s.undo();
    expect(same(s.model.scale.toArray(), [1, 1.5, 2]), 'Wrong scale undo');
    s.redo();
    s.startEntry('scale');
    for (const key of '-4') s.typeTransform(key);
    s.finishEntry();
    expect(same(s.model.scale.toArray(), [3, 1.5, 2]) && s.editHistory.past.length === 3, 'Invalid factor changed scale');
    expect(b.model.matrix.equals(beforeB) && b.transforms.past.length === 0, 'Other object changed');
    s.startEntry('translate');
    for (const key of 'z-0.5') s.typeTransform(key);
    const snapshot = captureProject(s);
    expect(!s.transformEntry && s.editHistory.past.length === 4, 'Saving did not commit preview');
    restoreProject(s, snapshot);
    // Serialization restores scale from the lengths of the rotated matrix columns.
    expect(s.model.position.distanceTo(new Vector3(3, 3, 4.5)) < 1e-10
      && s.model.scale.distanceTo(new Vector3(3, 1.5, 2)) < 1e-10, 'Transform not saved: ' + [s.model.position.toArray(), s.model.scale.toArray()]);
    s.setVisible(s.current, false);
    s.startEntry('translate');
    expect(!s.transformEntry, 'Command started on hidden model');
  });
}
