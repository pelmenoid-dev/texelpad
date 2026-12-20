# Texelpad

Paint textures directly on a 3D model or its UV layout. Texelpad runs locally in your browser and exports PNG maps for use in a game engine. Your models and textures stay on your computer.

![Texelpad showing a selected model, its Diffuse map and painting tools](docs/screenshot.png)

## Getting started

You need Node.js 22.12 or later and a browser with WebGL2 support. Run these commands in the repository folder:

```sh
npm ci
npm run dev
```

Open [localhost:5179](http://127.0.0.1:5179/). On Windows, you can also use `start.cmd` once the dependencies are installed. Keep the server terminal open while you work.

## Working with a scene

Use **+ Add** next to **Objects** to bring OBJ, FBX and `.pxwork` files into the scene, individually or together. Each mesh from an OBJ or FBX gets its own entry, maps and paint history. Parts from the same file keep their relative sizes and positions. You can also drop models onto the viewport.

Importing a project adds all its objects, including hidden ones. They keep their maps, paint history, transforms, relative placement, pixelisation and color adjustments. The current scene keeps its palettes and lighting. Importing the same file again creates independent copies.

Dropping a project onto a populated viewport adds its objects. Dropping one project onto an empty viewport opens it. Use **Project → Open project** to replace the entire scene or open a project that contains textures only.

Select an object by name. The eye controls visibility without changing the selection. The 3D brush only paints visible surfaces of the selected object. Hide anything in front to reach the surface behind it. The preview shows the selected object's active map.

Choose **Move**, **Rotate** or **Scale** in the top-left corner of the viewport. Drag the handles or enter X, Y and Z values in the row below the tools. Rotation is in degrees. In these modes you can also select an object by clicking it in the viewport. Choose **Paint** or press Escape to resume painting. Hover over an object name to see its full name and triangle count. Press **Delete** to remove the selected object immediately. Click the trash icon next to the eye to remove the object in that row after confirmation. **Ctrl+Z** restores the object and its maps in either case.

**Scale** starts with proportions locked. Drag a handle or change any one value and the other two follow by the same factor. Unlock to adjust axes separately. Locking again preserves the current ratios.

**View navigation** sits in the upper right. Drag the colored axes to orbit. Click an axis for a straight orthographic view, then click it again to look from the opposite side. Shift-click selects the opposite direction directly. Orbiting returns to perspective. The cube switches between orthographic and perspective. The round button below it frames all visible objects (F). Farther axis tips are translucent. On desktop, use the wheel to zoom and drag with the middle mouse button to pan. On touchscreens, pinch or move two fingers to zoom or pan.

**Settings → Shortcuts** lists supported sequences. Enter each key in order with an object selected. Press **Enter** or click to apply, **Esc** or right-click to cancel. Each command creates a single undo step.

- `G X 2` adds 2 units to the current world X coordinate. `G Z -1` subtracts one unit from Z.
- `S 0.5` halves the current scale on all axes. `S Y 2` doubles just the local Y scale for this command, leaving the proportions lock unchanged.
- After G or S you can also move the pointer in the viewport. Press X, Y or Z to constrain the change. Typing a value replaces the pointer preview.

To rotate relative to the current view, press **R**, type an angle and press **Enter**. For example, choose the right view and type `R 90 Enter` for a clockwise quarter turn. The preview updates as you type. **Esc** cancels the preview. To use a world axis, type `R Y -22.5 Enter`. Comma decimals work too. Backspace corrects a number.

## Painting

**Settings → Material mode** applies to the whole project. New projects start in **Color only**. Paint directly on Diffuse without a tab row. **Full material** adds the Specular and Glow maps, their tabs and their lighting controls. Projects saved before this setting was introduced open in Full material.

Switching to Color only keeps the other maps and their paint history in the project. They stay out of the preview and ZIP until you switch back. Adding objects from another project keeps the destination mode.

Load a PNG or JPEG texture or start painting on the blank map.

- **Diffuse** holds the surface colour and transparency.
- **Specular** controls highlights and reflections. Black means none and white gives full strength.
- **Glow** controls emission, using the diffuse colour.

Specular and Glow start black. Paint directly on the 3D model. The small preview is read-only.

Load a texture or paint on the model to enable **Edit texture** for the selected map. Switching to an empty map closes the split.

Choose **Edit texture** beside **Load texture** and **UV** to open the paintable texture on the left and the 3D model on the right. On narrow screens the texture sits below the model. Drag the divider to resize the views, or focus it and press the arrow keys. Double-click the divider or press Enter while it has focus to restore equal sizes. The preview collapses to a compact panel with all three buttons and the map dimensions. Both views share the selected object's map, brush and undo history. **UV** overlays mesh edges without changing the exported image.

- Roll the wheel over the texture to zoom around the pointer. Drag with the middle mouse button to pan. With the hand tool (**H**), drag with the left button.
- On a touchscreen, pinch with two fingers to zoom and slide them together to pan. One finger paints.
- With the texture editor focused, **+** and **−** adjust zoom and **Home** fits the whole texture.
- Click **Edit texture** again or press **Esc** in Paint mode to return to the 3D view.

The Lighting panel starts closed. Click the lightbulb under Frame scene to open or hide it. The Lighting switch inside the panel controls the scene lighting. On phones the panel opens directly below the viewport.

Choose **Pixelisation** (the grid icon next to Eraser) to replace the brush settings with the selected object's grid controls. You can continue painting with your last tool. Click the grid again or press B or E to show the painting controls. Each object has its own texels per pixel, dithering and colour levels. Set **Texels per pixel** to **1** to keep each map at its original resolution. Colour reduction remains independent. Older projects with pixelisation switched off show **1** and keep their original maps until you adjust a control. New OBJ and FBX parts start with a copy of the selected object's settings. Older scenes with one shared setting give each object a separate copy when opened or imported. You can keep adjusting these without changing the painted source pixels. Dithering applies before lighting. Reduce **Color levels** below 256 to see it.

Choose **Colors** (the sliders icon beside Pixelisation) to adjust the selected object's **Brightness**, **Contrast** and **Saturation** from −100% to +100%. **Reset** returns all three to zero. These corrections apply to Diffuse before color reduction and dithering. They leave the painted source, alpha, Specular and Glow intact. Each object keeps its own corrections when saved or imported.

Save your work through **Project → Save project**. The `.pxwork` file includes all objects, their transforms, visibility, maps and paint histories, the selection, camera and settings. Open it through **Project → Open project**. Save before closing the page to keep your changes.

Version 1 projects open as one object, including models with a shared texture atlas across several meshes. Empty and single-object projects still save as version 1. Scenes with multiple objects save as version 2 and require the updated editor.

## Exporting

**Export** downloads a ZIP with `material.json` and either `diffuse.png` alone in Color only or all three PNGs in Full material. In a scene with multiple objects, choose the selected object by name or **All objects** to get a separate folder for each object in one ZIP, including hidden objects.

- **Original** keeps the source resolution and brushwork before color corrections and pixelisation.
- **Pixel grid** matches each object's previews. The PNG sizes and `material.json` in each folder reflect that object's settings.

Both modes fill unused pixels around UV islands to reduce seams. Exporting textures does not save your project.

In a game engine, use nearest filtering, clamp wrapping, and no mipmaps for the pixelated look. Diffuse uses sRGB. Specular and Glow use linear data.

## Controls

| Action | Input |
| --- | --- |
| Brush / eraser | `B` / `E` |
| Remove the selected object | `Delete` |
| Eyedropper / orbit tool | `I` / `H` |
| Orbit / pan | Right / middle mouse button |
| Zoom | Mouse wheel |
| Paint / move handles | `Q` / `W` |
| Move by a distance | `G`, axis, distance, `Enter` |
| Scale by a factor | `S`, optional axis, positive factor, `Enter` |
| Rotate about the view or a world axis | `R`, optional `X` / `Y` / `Z`, angle, `Enter` |
| Front / right / top view | Numpad `1` / `3` / `7` (hold Ctrl for the reverse) |
| Toggle orthographic projection | Numpad `5` |
| Frame the visible scene | `F` |
| Smaller / larger brush | `[` / `]` |
| Undo / redo | `Ctrl+Z` / `Ctrl+Shift+Z` |
| Save / open project | `Ctrl+S` / `Ctrl+O` |

Paint and transform history follow the selected object and tool mode. You can undo a removal in any mode, including after deleting the last object. **Ctrl+Shift+Z** repeats the removal. The editor keeps up to 30 removals within a 512 MB map and history budget for the current session. Removed objects stay out of saved projects and exports.

Use `Cmd` instead of `Ctrl` on macOS. You can also paint with one finger on a touchscreen.

## Limits

Each object uses one set of maps and one UV tile. Each imported file can have up to 200,000 triangles. Textures can be up to 4096 × 4096. Overlapping UVs within the same object share paint. Project files allow up to 512 MB of maps and paint history combined, 768 MB unpacked and 256 MB compressed. UDIM, animation, and UV editing are not supported.

## Development

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

Browser tests use an isolated Chromium instance and a simple cube fixture. They cover painting, UV seams, processing, saving, and export.

The build goes into `dist/`. Run `npm run preview` to view it locally.

## License

[MIT](LICENSE). Silkscreen is included under the [SIL Open Font License](public/fonts/silkscreen/OFL.txt).
