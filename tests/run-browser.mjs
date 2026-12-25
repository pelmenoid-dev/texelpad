import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { chromium } from 'playwright';
import { createServer, preview } from 'vite';
import { unzipSync } from 'three/addons/libs/fflate.module.js';
const root = path.resolve(import.meta.dirname, '..');
const reports = [];
let browser, server, production;
function monitor(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text() + " " + message.location().url);
  });
  page.on('request', request => {
    if (request.url().includes('/__qa/')) errors.push('Obsolete QA endpoint requested');
  });
  return errors;
}
async function suite(name, baseURL) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = monitor(page);
  try {
    await page.goto(`${baseURL}tests/${name}.html`);
    await page.waitForFunction(() => window.__testReport, undefined, {
      timeout: 180_000
    });
    const report = await page.evaluate(() => window.__testReport);
    reports.push(report);
    assert.equal(report.error, undefined, report.error);
    assert.ok(report.tests.length, `${name}: no tests ran`);
    assert.deepEqual(report.tests.filter(test => !test.pass), [], JSON.stringify(report, null, 2));
    assert.deepEqual(errors, [], `${name}: browser errors`);
    console.log(`${name}: ${report.tests.length} passed`);
    if (name === 'paint-performance') for (const test of report.tests) console.log(`  ${test.name}: ${test.detail}`);
  } finally {
    await context.close();
  }
}
async function productionSmoke(baseURL) {
  const context = await browser.newContext({
    viewport: {
      width: 1440,
      height: 900
    },
    reducedMotion: 'reduce'
  });
  const page = await context.newPage();
  const errors = monitor(page);
  try {
    await page.goto(baseURL);
    await page.getByRole('button', {
      name: 'Add model',
      exact: true
    }).waitFor();
    assert.equal(await page.evaluate(() => typeof window.__workshop), 'undefined', 'Production exposes the dev studio');
    assert.equal(await page.locator('.swatch').count(), 11);
    const emptyHeader = page.locator('.scene-objects .setting-heading');
    assert.equal(await emptyHeader.locator('h2').innerText(), 'Objects');
    assert.equal(await emptyHeader.locator('button').innerText(), 'Add');
    assert.equal(await page.locator('.object-list').count(), 0);
    assert.deepEqual(await page.locator('.tools-grid button').evaluateAll(items => items.map(el => el.getAttribute('aria-label'))),
      ['Brush · B', 'Eraser · E', 'Pixelisation', 'Colors']);
    await page.keyboard.press('p');
    assert.equal(await page.locator('.tools-grid button').first().getAttribute('aria-pressed'), 'true');
    const editTexture = page.getByRole('button', { name: 'Edit texture', exact: true });
    assert.equal(await editTexture.isDisabled(), true, 'Empty document offered texture painting');
    const renderToggle = page.getByRole('button', { name: 'Lighting', exact: true });
    assert.equal(await renderToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('.render-panel').isVisible(), false);
    await renderToggle.click();
    assert.equal(await page.getByRole('switch', { name: 'Lighting' }).isVisible(), true);
    const pixelTool = page.getByRole('button', { name: 'Pixelisation', exact: true });
    const chooseMode = async name => {
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('menuitemradio', { name, exact: true }).click();
    };
    assert.equal(await page.getByRole('tab').count(), 0);
    assert.equal(await page.getByRole('spinbutton', { name: 'Specular' }).count(), 0);
    assert.equal(await page.locator('.render-panel .pixelisation-settings').count(), 0);
    const colorTool = page.getByRole('button', { name: 'Colors', exact: true });
    assert.equal(await page.locator('.tools-grid button').last().getAttribute('aria-label'), 'Colors');
    await pixelTool.click();
    assert.equal(await page.locator('.swatch').count(), 0);
    assert.equal(await page.locator('.paint-settings .pixelisation-settings').count(), 1);
    await chooseMode('Full material');
    assert.equal(await page.getByRole('tab').count(), 3);
    // Typing bypasses a native number input's step constraint. Every numeric
    // control must still produce settings accepted by the project format.
    await page.getByRole('spinbutton', { name: 'Color levels', exact: true }).fill('12.5');
    assert.equal(await page.getByRole('spinbutton', { name: 'Color levels', exact: true }).inputValue(), '13');
    await page.getByRole('spinbutton', { name: 'Specular', exact: true }).fill('0.73');
    assert.equal(await page.getByRole('spinbutton', { name: 'Specular', exact: true }).inputValue(), '0.75');
    await page.getByLabel('Model file', {
      exact: true
    }).setInputFiles(path.join(root, 'tests/fixtures/cube.fbx'));
    await page.getByRole('button', {
      name: 'Actions for cube.fbx',
      exact: true
    }).waitFor();
    await page.waitForFunction(() => !document.querySelector('.busy-overlay'));
    assert.equal(await page.locator('.object-select svg').count(), 0);
    const objectHeader = page.locator('.scene-objects .setting-heading');
    assert.equal(await objectHeader.locator('h2').innerText(), 'Objects');
    assert.equal(await objectHeader.getByRole('button', { name: 'Add model', exact: true }).innerText(), 'Add');
    const mini = page.locator('.texture-preview');
    const readPreview = () => mini.locator('canvas').first().evaluate(el => el.toDataURL());
    const large = page.locator('.texture-paint-canvas');
    const uv = page.getByRole('button', { name: 'Show UV layout' });
    assert.equal(await large.count(), 0);
    assert.equal(await editTexture.isDisabled(), true, 'A bare model offered texture painting');
    await page.locator('canvas[aria-label^="3D model"]').click();
    assert.equal(await editTexture.isEnabled(), true, 'First model stroke did not create a texture');
    await page.keyboard.press('Control+z');
    assert.equal(await editTexture.isDisabled(), true, 'Undo left the blank map editable');
    await page.keyboard.press('Control+y');
    assert.equal(await editTexture.isEnabled(), true);
    const original = await readPreview();
    await mini.click();
    assert.equal(await readPreview(), original, 'Clicking the preview painted before Edit');
    await editTexture.click();
    await large.waitFor();
    const splitView = await page.locator('.studio-panel').boundingBox();
    const editor = await page.locator('.texture-editor').boundingBox();
    assert.ok(Math.abs(splitView.width - editor.width) <= 1 && editor.x + editor.width <= splitView.x);
    const divider = page.getByRole('separator', { name: 'Texture size' });
    const handle = await divider.boundingBox();
    const middle = handle.x + handle.width / 2;
    await page.mouse.move(middle, handle.y + handle.height / 2);
    await page.mouse.down();
    const shift = 80;
    await page.mouse.move(middle + shift, handle.y + handle.height / 2, { steps: 4 });
    await page.mouse.up();
    const textureWidth = async () => (await page.locator('.texture-editor').boundingBox()).width;
    assert.ok(Math.abs(await textureWidth() - editor.width - shift) < 1);
    assert.ok(Math.abs((await page.locator('.studio-panel').boundingBox()).width - splitView.width + shift) < 1);
    await divider.press('ArrowLeft');
    assert.ok(Math.abs(await textureWidth() - editor.width - shift + 10) < 1);
    await divider.press('End');
    assert.equal((await page.locator('.studio-panel').boundingBox()).width, 320);
    await divider.dblclick();
    assert.ok(Math.abs(await textureWidth() - editor.width) < 1);
    assert.equal(await large.evaluate(el => el.toDataURL()), original, 'The divider left a paint mark');
    assert.ok((await large.boundingBox()).width > (await mini.boundingBox()).width);
    await uv.click();
    assert.equal(await page.locator('.texture-uv-overlay').count(), 1);
    assert.equal(await mini.locator('canvas').count(), 0);
    const strip = await mini.boundingBox();
    assert.ok(strip.height <= 44 && strip.height > (await editTexture.boundingBox()).height);
    assert.equal(await mini.evaluate(el => getComputedStyle(el).borderTopWidth), '1px');
    const targetPixel = () => large.evaluate(el => el.getContext('2d').getImageData(Math.floor(el.width * .4), Math.floor(el.height * .5), 1, 1).data.join(','));
    const originalPixel = await targetPixel();
    const baseSheet = await large.boundingBox();
    const px = baseSheet.x + baseSheet.width * .4, py = baseSheet.y + baseSheet.height * .5;
    await page.mouse.move(px, py);
    await page.mouse.wheel(0, -400);
    await page.waitForFunction(w => document.querySelector('.texture-paint-canvas').getBoundingClientRect().width > 2 * w, baseSheet.width);
    const zoomed = await large.boundingBox();
    assert.ok(Math.abs((px - zoomed.x) / zoomed.width - .4) < .005, 'Pointer zoom moved the target texel');
    await page.mouse.down({button:'middle'});
    await page.mouse.move(px + 40, py + 15);
    await page.mouse.up({button:'middle'});
    // React commits the sheet position after the pointer handler has returned.
    await page.waitForFunction(({x, y}) => {
      const rect = document.querySelector('.texture-paint-canvas').getBoundingClientRect();
      return Math.abs(rect.x - x) < 1 && Math.abs(rect.y - y) < 1;
    }, { x: zoomed.x + 40, y: zoomed.y + 15 });
    assert.equal(await large.evaluate(el => el.toDataURL()), original, 'Navigation left a paint mark');
    await uv.click();
    await page.mouse.click(px + 40, py + 15);
    await page.waitForFunction(data => document.querySelector('.texture-paint-canvas').toDataURL() !== data, original);
    // The preview is quantized to 13 color levels. Compare the painted cell
    // with its original value instead of the unprocessed brush RGB.
    assert.notEqual(await targetPixel(), originalPixel, 'The stroke missed the texel under the cursor');
    await page.locator('.texture-editor').press('Home');
    await page.waitForFunction(w => document.querySelector('.texture-paint-canvas').getBoundingClientRect().width === w, baseSheet.width);
    await page.keyboard.press('Control+z');
    await page.waitForFunction(data => document.querySelector('.texture-paint-canvas').toDataURL() === data, original);
    await page.getByRole('tab', { name: 'Glow' }).click();
    assert.equal(await large.count(), 0, 'The split stayed open for an empty mask');
    assert.equal(await colorTool.isDisabled(), true);
    assert.equal(await divider.count(), 0);
    assert.equal(await editTexture.isDisabled(), true);
    await page.getByRole('tab', { name: 'Diffuse' }).click();
    await editTexture.click();
    await page.keyboard.press('Escape');
    assert.equal(await large.count(), 0);
    assert.equal(await readPreview(), original);
    assert.equal(await editTexture.evaluate(el => document.activeElement === el), true);
    await page.keyboard.press('Control+z');
    assert.equal(await editTexture.isDisabled(), true);
    await page.getByRole('button', {
      name: 'Brush · B',
      exact: true
    }).click();
    await page.getByRole('spinbutton', {
      name: 'Hardness',
      exact: true
    }).fill('40');
    await pixelTool.click();
    const texels = page.getByRole('spinbutton', { name: 'Texels per pixel', exact: true });
    assert.equal(await page.locator('.pixelisation-settings h2, .pixelisation-settings [role="switch"]').count(), 0);
    await texels.fill('1');
    await page.waitForFunction(() => document.querySelector('.texture-preview canvas').width === 512);
    await texels.fill('4');
    await page.waitForFunction(() => document.querySelector('.texture-preview canvas').width === 128);
    await texels.blur();
    await page.keyboard.press('b');
    assert.equal(await pixelTool.getAttribute('aria-pressed'), 'false');
    assert.equal(await page.getByRole('spinbutton', { name: 'Hardness' }).inputValue(), '40');
    await page.getByRole('tab', {
      name: 'Specular',
      exact: true
    }).click();
    assert.equal(await page.locator('.swatch').count(), 5);
    await chooseMode('Color only');
    assert.equal(await page.getByRole('tab').count(), 0);
    assert.equal(await page.getByRole('img', { name: 'Diffuse texture preview' }).count(), 1);
    assert.equal(await page.locator('.swatch').count(), 11);
    await chooseMode('Full material');
    await page.getByRole('tab', {
      name: 'Diffuse',
      exact: true
    }).click();
    await page.locator('.swatch').first().focus();
    await page.keyboard.press('F2');
    await page.getByRole('dialog', {
      name: 'Color',
      exact: true
    }).waitFor();
    const pickerRect = await page.locator('.color-popover').boundingBox();
    assert.ok(pickerRect.x > (await page.locator('.paint-panel').boundingBox()).width);
    const plane = page.getByRole('slider', { name: 'Saturation and brightness', exact: true });
    const planeBox = await plane.boundingBox();
    await page.mouse.move(planeBox.x + planeBox.width * .25, planeBox.y + planeBox.height * .25);
    await page.mouse.down();
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    assert.equal(await plane.evaluate(element => element.hasPointerCapture(1)), false, 'Color picker held capture after window blur');
    const pausedColor = await page.getByRole('textbox', { name: 'Hex color' }).inputValue();
    await page.mouse.move(planeBox.x + planeBox.width * .75, planeBox.y + planeBox.height * .75);
    assert.equal(await page.getByRole('textbox', { name: 'Hex color' }).inputValue(), pausedColor, 'Blurred color drag continued changing the brush');
    await page.mouse.up();
    await page.mouse.click(planeBox.x + planeBox.width * .75, planeBox.y + planeBox.height * .75);
    assert.notEqual(await page.getByRole('textbox', { name: 'Hex color' }).inputValue(), pausedColor, 'Color picker did not accept the next gesture');
    await page.keyboard.press('Escape');
    // A brush frame must reach the actual React-mounted preview before release,
    // even though the rest of the editor no longer rerenders for each dab.
    await page.getByRole('spinbutton', { name: 'Size', exact: true }).fill('40');
    await page.locator('.swatch').first().click();
    const previewBefore = await page.locator('.texture-preview canvas').evaluate(canvas => canvas.toDataURL());
    const viewport = await page.locator('canvas[aria-label^="3D model"]').boundingBox();
    const paintX = viewport.x + viewport.width / 2, paintY = viewport.y + viewport.height / 2;
    await page.mouse.move(paintX - 30, paintY);
    await page.mouse.down();
    await page.mouse.move(paintX + 30, paintY, { steps: 10 });
    await page.waitForFunction(before => document.querySelector('.texture-preview canvas').toDataURL() !== before, previewBefore);
    await page.mouse.up();
    const previewAfter = await page.locator('.texture-preview canvas').evaluate(canvas => canvas.toDataURL());
    await page.keyboard.press('Control+z');
    await page.waitForFunction(before => document.querySelector('.texture-preview canvas').toDataURL() === before, previewBefore);
    await page.keyboard.press('Control+y');
    await page.waitForFunction(after => document.querySelector('.texture-preview canvas').toDataURL() === after, previewAfter);
    // Release immediately after movement, while the live preview's GPU-to-CPU
    // transfer may still be pending. The last segment must survive that race.
    await page.mouse.move(paintX, paintY + 15);
    await page.mouse.down();
    await page.mouse.move(paintX + 25, paintY + 20, {steps: 4});
    await page.mouse.up();
    await page.waitForFunction(before => document.querySelector('.texture-preview canvas').toDataURL() !== before, previewAfter);
    await page.keyboard.press('Control+z');
    await page.waitForFunction(before => document.querySelector('.texture-preview canvas').toDataURL() === before, previewAfter);
    const png = await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 32;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#123456';
      ctx.fillRect(0, 0, 64, 32);
      const blob = await new Promise(resolve => canvas.toBlob(resolve));
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    await page.getByLabel('Texture file', {
      exact: true
    }).setInputFiles({
      name: 'test.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png)
    });
    await page.waitForFunction(() => document.querySelector('.texture-preview canvas').width === 16 && !document.querySelector('.busy-overlay'));
    await page.getByRole('button', {
      name: 'Edit',
      exact: true
    }).click();
    await page.getByRole('menuitem', {
      name: /^Undo/
    }).click();
    await page.waitForFunction(() => document.querySelector('.texture-preview canvas').width === 128);
    await page.keyboard.press('Control+y');
    await page.waitForFunction(() => document.querySelector('.texture-preview canvas').width === 16);
    const sourcePreview = await readPreview();
    await colorTool.click();
    const colorField = name => page.getByRole('spinbutton', { name, exact: true });
    for (const name of ['Brightness', 'Contrast', 'Saturation']) assert.equal(await colorField(name).inputValue(), '0');
    await colorField('Brightness').fill('30');
    await colorField('Contrast').fill('12');
    await colorField('Saturation').fill('-60');
    assert.notEqual(await readPreview(), sourcePreview);
    await page.getByRole('button', { name: 'Reset colors' }).click();
    assert.equal(await readPreview(), sourcePreview);
    await colorField('Saturation').fill('-62');

    // Exercise the browser-download fallback without opening a native OS file dialog.
    await page.evaluate(() => {
      window.showSaveFilePicker = undefined;
    });
    await page.getByRole('button', {
      name: 'Project',
      exact: true
    }).click();
    const saved = page.waitForEvent('download');
    await page.getByRole('menuitem', {
      name: /^Save project/
    }).click();
    const projectPath = await (await saved).path();
    const document = JSON.parse(gunzipSync(await fs.readFile(projectPath)).toString());
    assert.equal(document.modelName, 'cube.fbx');
    assert.equal(document.editor.brush.hardness, 0.4);
    assert.equal(document.editor.processing.levels, 13);
    assert.equal(document.editor.processing.colors.saturation, -62);
    assert.equal(document.editor.specStrength, 0.75);
    assert.equal(document.palette.length, 11);
    await page.getByRole('button', {
      name: 'Export',
      exact: true
    }).click();
    const exported = page.waitForEvent('download');
    await page.getByRole('button', {
      name: 'Download ZIP',
      exact: true
    }).click();
    const archive = unzipSync(await fs.readFile(await (await exported).path()));
    assert.deepEqual(Object.keys(archive).sort(), ['diffuse.png', 'glow.png', 'material.json', 'spec.png']);
    page.on('dialog', dialog => dialog.accept());
    await page.getByRole('button', {
      name: 'Project',
      exact: true
    }).click();
    await page.getByRole('menuitem', {
      name: /^New project/
    }).click();
    await page.getByRole('button', {
      name: 'Add model',
      exact: true
    }).waitFor();
    await page.getByLabel('Project file', {
      exact: true
    }).setInputFiles({
      name: 'saved.pxwork',
      mimeType: 'application/octet-stream',
      buffer: await fs.readFile(projectPath)
    });
    await page.getByRole('button', {
      name: 'Actions for cube.fbx',
      exact: true
    }).waitFor();
    await page.waitForFunction(() => !document.querySelector('.busy-overlay') && document.querySelector('.texture-preview canvas').width === 16);
    assert.equal(await page.getByRole('spinbutton', {
      name: 'Hardness',
      exact: true
    }).inputValue(), '40');
    assert.equal(await page.locator('.error-banner').count(), 0);
    await page.getByRole('button', { name: 'Project', exact: true }).click();
    assert.equal(await page.getByRole('menuitem', { name: 'Import from another project' }).count(), 0);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.object-row [aria-haspopup="menu"]').count(), 1);
    assert.match(await page.locator('.object-select').getAttribute('title'), /cube\.fbx · 12 triangles/);
    const chooseProject = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Add model', exact: true }).click();
    const chooser = await chooseProject;
    assert.equal(await chooser.element().getAttribute('accept'), '.obj,.fbx,.pxwork');
    assert.equal(chooser.isMultiple(), true);
    await chooser.setFiles({ name: 'second.pxwork', mimeType: 'application/octet-stream', buffer: await fs.readFile(projectPath) });
    await page.waitForFunction(() => document.querySelectorAll('.object-row').length === 2 && !document.querySelector('.busy-overlay'));
    assert.equal(await page.locator('.object-row.selected .object-select').innerText(), 'cube.fbx (2)');
    assert.equal(await page.locator('.texture-preview canvas').evaluate(canvas => canvas.width), 16);
    await colorTool.click();
    assert.equal(await colorField('Saturation').inputValue(), '-62');
    await pixelTool.click();
    const previewWidth = () => page.locator('.texture-preview canvas').evaluate(canvas => canvas.width);
    await texels.fill('8');
    await page.getByRole('button', { name: 'cube.fbx', exact: true }).click();
    assert.equal(await texels.inputValue(), '4');
    assert.equal(await previewWidth(), 16);
    await texels.fill('1');
    assert.equal(await previewWidth(), 64);
    await page.getByRole('button', { name: 'cube.fbx (2)', exact: true }).click();
    assert.equal(await texels.inputValue(), '8');
    assert.equal(await previewWidth(), 8);
    await page.getByRole('button', { name: 'cube.fbx', exact: true }).click();
    assert.equal(await texels.inputValue(), '1');
    assert.equal(await previewWidth(), 64);
    await editTexture.click();
    await large.waitFor();
    assert.equal(await large.evaluate(el => el.width), 64);
    const sheet = await large.boundingBox();
    assert.ok(Math.abs(sheet.width / sheet.height - 2) < .01, 'Rectangular texture stretched');
    await page.locator('.texture-editor').press('=');
    await page.waitForFunction(w => document.querySelector('.texture-paint-canvas').getBoundingClientRect().width > w, sheet.width);
    const enlarged = await large.boundingBox();
    assert.ok(enlarged.width > sheet.width && Math.abs(enlarged.width / enlarged.height - 2) < .01);
    await page.getByRole('button', { name: 'cube.fbx (2)', exact: true }).click();
    assert.equal(await large.evaluate(el => el.width), 8);
    await page.getByRole('button', { name: 'cube.fbx', exact: true }).click();
    await editTexture.click();
    assert.equal(await editTexture.getAttribute('aria-pressed'), 'false');
    const toolbar = page.getByRole('group', { name: 'Viewport tools' });
    const mode = name => toolbar.getByRole('button', { name, exact: true }).click();
    const axis = name => toolbar.getByRole('spinbutton', { name, exact: true });
    assert.equal(await toolbar.getByRole('spinbutton').count(), 0);
    await mode('Move');
    assert.equal(await toolbar.getByRole('spinbutton').count(), 3);
    assert.equal(await page.locator('.scene-objects .object-transform').count(), 0);
    const x = axis('Position X');
    const initialX = await x.inputValue();
    await x.press('Delete');
    assert.equal(await page.locator('.object-row').count(), 2);
    await x.fill('-0.929');
    await x.press('Enter');
    await page.keyboard.press('Control+z');
    assert.equal(await x.inputValue(), initialX);
    await page.keyboard.press('Control+Shift+z');
    assert.equal(await x.inputValue(), '-0.929');
    await page.getByRole('button', { name: 'cube.fbx (2)', exact: true }).click();
    assert.notEqual(await x.inputValue(), '-0.929');
    await page.getByRole('button', { name: 'cube.fbx', exact: true }).click();
    assert.equal(await x.inputValue(), '-0.929');
    await mode('Rotate');
    await axis('Rotation Y').fill('25');
    await mode('Scale');
    await axis('Scale Z').fill('1.5');
    await mode('Rotate');
    assert.equal(await axis('Rotation Y').inputValue(), '25');
    await mode('Scale');
    assert.equal(await axis('Scale Z').inputValue(), '1.5');
    const lock = toolbar.getByRole('button', { name: 'Lock proportions' });
    assert.equal(await lock.getAttribute('aria-pressed'), 'true');
    assert.equal(await axis('Scale X').inputValue(), '1.5');
    await lock.click();
    await axis('Scale Y').fill('3');
    await lock.click();
    await axis('Scale X').fill('2');
    await axis('Scale X').press('Enter');
    assert.equal(await axis('Scale Y').inputValue(), '4');
    assert.equal(await axis('Scale Z').inputValue(), '2');
    await page.keyboard.press('Control+z');
    assert.equal(await axis('Scale Y').inputValue(), '3');
    assert.equal(await axis('Scale X').inputValue(), '1.5');
    await mode('Rotate');
    await axis('Rotation Y').fill('0');
    const viewButton = name => page.getByRole('button', { name, exact: true });
    await viewButton('Right view').click();
    assert.equal(await viewButton('Orthographic view').getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('r');
    await page.keyboard.type('90');
    assert.match(await toolbar.locator('output').innerText(), /90°/);
    await page.keyboard.press('Enter');
    assert.equal(await axis('Rotation X').inputValue(), '-90');
    await page.keyboard.press('Control+z');
    assert.equal(await axis('Rotation X').inputValue(), '0');
    await page.keyboard.press('r');
    await page.keyboard.type('z-22,5');
    await page.keyboard.press('Escape');
    assert.equal(await axis('Rotation Z').inputValue(), '0');
    await page.keyboard.press('Numpad7');
    assert.equal(await viewButton('Top view').getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('r');
    await page.keyboard.press('Numpad3');
    await page.keyboard.press('Numpad0');
    await page.keyboard.press('Enter');
    assert.equal(await axis('Rotation Y').inputValue(), '-30');
    await viewButton('Top view').click();
    assert.equal(await viewButton('Bottom view').getAttribute('aria-pressed'), 'true');
    await viewButton('Bottom view').press('ArrowUp');
    await viewButton('Bottom view').press('ArrowDown');
    assert.equal(await viewButton('Orthographic view').getAttribute('aria-pressed'), 'false');
    await page.keyboard.type('gx2');
    assert.match(await toolbar.locator('output').innerText(), /X · 2/);
    await page.keyboard.press('Enter');
    assert.equal(await x.inputValue(), '1.071', 'G must add 2 to -0.929');
    await page.keyboard.press('Control+z');
    assert.equal(await x.inputValue(), '-0.929');
    await page.keyboard.type('gx-1,25');
    await page.keyboard.press('Escape');
    assert.equal(await x.inputValue(), '-0.929');
    await page.keyboard.type('s0.5');
    await page.keyboard.press('Enter');
    assert.equal(await axis('Scale X').inputValue(), '0.75');
    assert.equal(await axis('Scale Y').inputValue(), '1.5');
    assert.equal(await axis('Scale Z').inputValue(), '0.75');
    await page.keyboard.type('sx2');
    await page.keyboard.press('Enter');
    assert.equal(await axis('Scale X').inputValue(), '1.5');
    assert.equal(await axis('Scale Y').inputValue(), '1.5');
    assert.equal(await axis('Scale Z').inputValue(), '0.75');
    assert.equal(await lock.getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Control+z');
    assert.equal(await axis('Scale X').inputValue(), '0.75');
    await page.keyboard.type('s0');
    assert.equal(await viewButton('Apply scale').isDisabled(), true);
    // Num Lock off reports the decimal key as Delete, still part of the command.
    await page.keyboard.press('NumpadDecimal');
    await page.keyboard.press('Numpad5');
    assert.match(await toolbar.locator('output').innerText(), /0\.5/);
    assert.equal(await page.locator('.object-row').count(), 2);
    await viewButton('Cancel scale').click();
    assert.equal(await axis('Scale X').inputValue(), '0.75');
    await page.keyboard.press('g');
    await page.keyboard.press('y');
    await page.keyboard.press('Numpad3');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Numpad2');
    await viewButton('Apply move').click();
    assert.equal(await toolbar.locator('output').count(), 0);
    assert.equal(await viewButton('Pan view').count(), 0);
    assert.equal(await viewButton('Zoom view').count(), 0);
    const settings = viewButton('Settings');
    await settings.click();
    await page.getByRole('menuitem', { name: 'Shortcuts' }).click();
    const shortcuts = page.getByRole('dialog', { name: 'Shortcuts' });
    await shortcuts.waitFor();
    assert.match(await shortcuts.innerText(), /Move 2 units along X/);
    assert.match(await shortcuts.innerText(), /Remove the selected object/);
    assert.doesNotMatch(await shortcuts.innerText(), /Pencil/i);
    await page.keyboard.press('Delete');
    assert.equal(await page.locator('.object-row').count(), 2);
    await page.keyboard.type('sx5');
    assert.equal(await toolbar.locator('output').count(), 0);
    await page.keyboard.press('Escape');
    await shortcuts.waitFor({ state: 'hidden' });
    assert.equal(await settings.evaluate(el => el === document.activeElement), true);
    assert.equal(await toolbar.getByRole('spinbutton').count(), 3);
    await mode('Paint');
    assert.equal(await toolbar.getByRole('spinbutton').count(), 0);
    assert.equal(await page.locator('.topbar .model-menu, .topbar .object-options').count(), 0);
    const left = await page.locator('.paint-panel').boundingBox();
    const right = await page.locator('.render-panel').boundingBox();
    const list = await page.locator('.paint-panel .object-list').boundingBox();
    const tabs = await page.locator('.paint-panel .editor-tabs').boundingBox();
    assert.ok(list.y + list.height <= tabs.y);
    assert.equal(await page.locator('.render-panel .scene-objects').count(), 0);
    assert.ok(left.x + left.width <= viewport.x && viewport.x + viewport.width <= right.x);
    const renderViewport = page.locator('.viewport');
    const beforeCollapse = await texels.inputValue();
    assert.equal(await renderToggle.getAttribute('aria-expanded'), 'true');
    await renderToggle.click();
    assert.equal(await renderToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await texels.isVisible(), true);
    assert.equal(await page.getByRole('switch', {name: 'Lighting'}).count(), 0);
    assert.equal(await page.locator('.render-panel').isVisible(), false);
    assert.equal((await renderViewport.boundingBox()).width, viewport.width + right.width);
    assert.deepEqual(await page.locator('.paint-panel').boundingBox(), left);
    await renderToggle.press('Space');
    assert.equal(await renderToggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await texels.inputValue(), beforeCollapse);
    assert.equal((await renderViewport.boundingBox()).width, viewport.width);
    const projection = await viewButton('Orthographic view').boundingBox();
    const frame = await viewButton('Frame scene').boundingBox();
    const renderButton = await renderToggle.boundingBox();
    assert.ok(frame.x === projection.x && frame.y > projection.y + projection.height);
    assert.ok(renderButton.x === frame.x && renderButton.y > frame.y + frame.height);
    assert.equal(await toolbar.getByRole('button', { name: 'Frame scene' }).count(), 0);
    // Exercise OrbitControls through the same pointer events as the editor.
    const savedCamera = async () => {
      const download = page.waitForEvent('download');
      await page.keyboard.press('Control+s');
      const file = await (await download).path();
      await page.locator('.busy-overlay').waitFor({ state: 'hidden' });
      return JSON.parse(gunzipSync(await fs.readFile(file)).toString()).camera;
    };
    const distance = camera => Math.hypot(...camera.position.map((n, i) => n - camera.target[i]));
    await page.keyboard.press('Numpad1');
    const initialView = await savedCamera();
    await page.mouse.move(paintX, paintY);
    await page.mouse.wheel(0, -150);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(paintX + 40, paintY + 20, { steps: 4 });
    await page.mouse.up({ button: 'middle' });
    const movedView = await savedCamera();
    assert.equal(movedView.orthographic, true);
    assert.ok(distance(movedView) < distance(initialView));
    assert.notDeepEqual(movedView.target, initialView.target);
    await viewButton('Frame scene').click();
    await page.mouse.move(0, 0);
    const tips = await page.locator('.view-axis').evaluateAll(nodes => nodes.map(node => ({
      far: node.dataset.far === 'true',
      opacity: Number(getComputedStyle(node.querySelector('span')).opacity),
      visible: getComputedStyle(node).visibility === 'visible'
    })));
    assert.equal(tips.length, 6);
    assert.ok(tips.some(tip => tip.far) && tips.every(tip => tip.visible && (tip.far ? tip.opacity > 0 && tip.opacity < 1 : tip.opacity === 1)));
    await viewButton('Hide cube.fbx').click();
    assert.equal(await toolbar.count(), 0);
    assert.equal(await viewButton('Show selected object').count(), 0);
    await viewButton('Frame scene').click();
    await viewButton('Show cube.fbx').click();
    await toolbar.waitFor();
    await viewButton('Export').click();
    const scope = page.getByRole('combobox', { name: 'Objects to export' });
    assert.deepEqual(await scope.locator('option').allTextContents(), ['cube.fbx', 'All objects (2)']);
    await scope.selectOption('all');
    assert.match(await page.locator('.export-panel').innerText(), /Uses each object/);
    await scope.selectOption('active');
    await viewButton('Close export').click();
    const menuItem = name => page.getByRole('menuitem', { name, exact: true });
    const actionsFor = name => viewButton('Actions for ' + name);
    const other = actionsFor('cube.fbx (2)');
    await other.click();
    assert.deepEqual(await page.getByRole('menuitem').allTextContents(), ['Rename', 'Replace', 'Remove']);
    await menuItem('Rename').click();
    const nameField = page.getByRole('textbox', { name: 'Object name' });
    await nameField.fill('Cancel this');
    await nameField.press('Escape');
    assert.equal(await viewButton('cube.fbx (2)').count(), 1);
    await other.press('ArrowDown');
    await page.keyboard.press('Enter');
    await nameField.fill('  Second cube  ');
    await nameField.press('Enter');
    assert.equal(await viewButton('Second cube').getAttribute('aria-pressed'), 'false');
    await page.keyboard.press('Control+z');
    assert.ok(await other.isVisible());

    const replaceDialog = page.getByRole('dialog', { name: 'Replace object', exact: true });
    const chooseReplacement = async (target, name, buffer) => {
      await actionsFor(target).click();
      const fileEvent = page.waitForEvent('filechooser');
      await menuItem('Replace').click();
      const picker = await fileEvent;
      assert.equal(picker.isMultiple(), false);
      assert.equal(await picker.element().getAttribute('accept'), '.obj,.fbx,.pxwork');
      await picker.setFiles({ name, mimeType: 'application/octet-stream', buffer });
      await replaceDialog.waitFor();
      assert.ok(await replaceDialog.getByLabel('Keep current maps').isChecked());
    };
    const confirmReplace = replaceDialog.getByRole('button', { name: 'Replace', exact: true });
    const cubeFile = await fs.readFile(path.join(root, 'tests/fixtures/cube.fbx'));
    await chooseReplacement('cube.fbx (2)', 'new.fbx', cubeFile);
    await page.keyboard.press('Escape');
    await replaceDialog.waitFor({ state: 'hidden' });
    assert.ok(await other.isVisible());
    const pair = Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\no A\nf 1/1 2/2 3/3\no B\nf 1/1 2/2 3/3\n');
    await chooseReplacement('cube.fbx (2)', 'pair.obj', pair);
    await replaceDialog.getByRole('combobox', { name: 'New object' }).selectOption('1');
    await confirmReplace.click();
    await actionsFor('B').waitFor();
    assert.equal(await viewButton('cube.fbx').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.object-row').count(), 2);
    await viewButton('B').click();
    assert.equal(await previewWidth(), 8);
    await viewButton('cube.fbx').click();
    await page.keyboard.press('Control+z');
    assert.ok(await other.isVisible());
    await chooseReplacement('cube.fbx', 'new.fbx', cubeFile);
    await replaceDialog.getByLabel('Start with blank maps').check();
    await confirmReplace.click();
    await actionsFor('new.fbx').waitFor();
    assert.equal(await editTexture.isDisabled(), true);
    await page.keyboard.press('Control+z');
    assert.equal(await previewWidth(), 64);
    await chooseReplacement('cube.fbx', 'saved.pxwork', await fs.readFile(projectPath));
    await replaceDialog.getByLabel('Use maps from project').check();
    await confirmReplace.click();
    await page.waitForFunction(() => document.querySelector('.texture-preview canvas')?.width === 16);
    await page.keyboard.press('Control+z');
    assert.equal(await previewWidth(), 64);
    const requestRemoval = async name => {
      await actionsFor(name).click();
      await menuItem('Remove').click();
    };
    const confirmation = page.getByRole('dialog', { name: 'Remove object?' });
    const confirmRemove = confirmation.getByRole('button', { name: 'Remove', exact: true });
    await requestRemoval('cube.fbx (2)');
    await confirmation.waitFor();
    assert.ok((await confirmation.innerText()).includes('cube.fbx (2)'));
    assert.equal(await confirmation.getByRole('button', { name: 'Cancel' }).evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('Escape');
    await confirmation.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.object-row').count(), 2);
    assert.ok(await other.evaluate(el => el === document.activeElement));
    await requestRemoval('cube.fbx (2)');
    await confirmRemove.click();
    assert.equal(await page.locator('.object-row').count(), 1);
    assert.equal(await viewButton('cube.fbx').getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Control+z');
    assert.equal(await page.locator('.object-row').count(), 2);
    assert.equal(await viewButton('cube.fbx').getAttribute('aria-pressed'), 'true');
    await page.keyboard.down('Delete');
    await page.keyboard.down('Delete');
    await page.keyboard.up('Delete');
    assert.equal(await page.locator('.object-row').count(), 1);
    assert.equal(await viewButton('cube.fbx (2)').getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Delete');
    assert.equal(await page.locator('.object-row').count(), 0);
    assert.equal(await emptyHeader.locator('button').innerText(), 'Add');
    await viewButton('Edit').click();
    await page.getByRole('menuitem', { name: /^Undo removal/ }).click();
    await page.keyboard.press('Control+z');
    assert.equal(await page.locator('.object-row').count(), 2);
    assert.equal(await viewButton('cube.fbx').getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Control+Shift+z');
    assert.equal(await page.locator('.object-row').count(), 1);
    await page.keyboard.press('Control+z');
    await viewButton('cube.fbx (2)').click();
    await page.keyboard.press('Delete');
    // The same picker accepts geometry and projects in one batch and keeps the current object.
    const add = page.waitForEvent('filechooser');
    await viewButton('Add model').click();
    const files = await add;
    assert.equal(await files.element().getAttribute('accept'), '.obj,.fbx,.pxwork');
    await files.setFiles([
      { name: 'extra.fbx', mimeType: 'application/octet-stream', buffer: await fs.readFile(path.join(root, 'tests/fixtures/cube.fbx')) },
      { name: 'extra.pxwork', mimeType: 'application/octet-stream', buffer: await fs.readFile(projectPath) }
    ]);
    await page.waitForFunction(() => !document.querySelector('.busy-overlay') && document.querySelectorAll('.object-row').length === 3);
    assert.deepEqual(await page.locator('.object-select').allInnerTexts(), ['cube.fbx', 'extra.fbx', 'cube.fbx (2)']);
    await viewButton('cube.fbx (2)').click();
    assert.equal(await previewWidth(), 16);
    await page.keyboard.press('Delete');
    await viewButton('extra.fbx').click();
    await page.keyboard.press('Delete');
    assert.equal(await previewWidth(), 64);
    await requestRemoval('cube.fbx');
    await confirmRemove.click();
    await viewButton('Add model').waitFor();
    assert.equal(await page.locator('.object-row, .view-axes, .scene-tools').count(), 0);
    assert.equal(await editTexture.isDisabled(), true);
    assert.equal(await page.locator('.view-button').count(), 1);
    await renderToggle.click();
    assert.equal(await renderToggle.getAttribute('aria-expanded'), 'false');
    await renderToggle.press('Enter');
    assert.equal(await renderToggle.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(errors, [], 'Production browser errors');
    reports.push({
      suite: 'production',
      tests: [{
        name: 'Import, controls, undo/redo, save, export, new and reopen',
        pass: true
      }]
    });
    console.log('production: end-to-end workflow passed');
  } finally {
    await context.close();
  }
}
try {
  // Playwright always launches a separate signed-out browser with a temporary profile.
  // An explicit executable may point to an automation-owned Chromium installation.
  browser = await chromium.launch({
    executablePath: process.env.TEST_CHROMIUM_EXECUTABLE || undefined,
    headless: true,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  });
  server = await createServer({
    root,
    server: {
      host: '127.0.0.1',
      port: 0,
      strictPort: true,
      open: false
    }
  });
  await server.listen();
  const baseURL = server.resolvedUrls.local[0];
  for (const name of ['runtime', 'projects', 'live-processing', 'seams', 'texture-processing', 'specular', 'paint-performance', 'gpu-paint', 'uv-paint']) await suite(name, baseURL);
  production = await preview({
    root,
    preview: {
      host: '127.0.0.1',
      port: 0,
      strictPort: true,
      open: false
    }
  });
  await productionSmoke(production.resolvedUrls.local[0]);
  console.log(`All ${reports.reduce((count, report) => count + report.tests.length, 0)} browser checks passed.`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server?.close();
  if (production) await new Promise(resolve => production.httpServer.close(resolve));
  await fs.mkdir(path.join(root, '.cache'), {
    recursive: true
  });
  await fs.writeFile(path.join(root, '.cache/browser-results.json'), JSON.stringify(reports, null, 2));
}
