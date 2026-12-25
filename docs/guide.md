# Texelpad user guide

[Quick start](../README.md#quick-start) · [Projects](#working-with-projects) · [Scene controls](#scene-controls) · [Painting](#painting) · [Pixelisation and color](#pixelisation-and-color) · [Export](#exporting-textures) · [Shortcuts](#shortcuts) · [Limits](#limits)

## Working with projects

Use **Project → Save project** (`Ctrl+S`) before closing the page. The `.pxwork` file stores the objects, transforms, visibility, maps and paint histories, along with the selection, camera, palettes and settings.

### Add or open a file

| Task | How to do it |
| --- | --- |
| Import models | Click **+ Add** beside **Objects**. Select one or more OBJ or FBX files. |
| Reuse painted objects | Click **+ Add** and select a `.pxwork` file. You can mix projects and models in one selection. |
| Open a scene or a texture-only project | Choose **Project → Open project** (`Ctrl+O`). This replaces the current scene. |

You can also drop files onto the viewport. Dropping a single project into an empty viewport opens it. Dropping it into a scene with objects adds its contents.

Each mesh in an OBJ or FBX gets its own maps and paint history. Parts from one file keep their relative sizes and positions. If you prepared textures before loading a model, the first mesh takes those textures.

Adding a project imports every object, including hidden ones. Each keeps its maps, paint history, transforms, relative placement, pixelisation and color adjustments. The current scene keeps its material mode, palettes and lighting. The camera frames the visible objects. Importing the same project again creates independent copies.

### Older projects

A version 1 model opens as one object, even if several meshes share a texture atlas. Empty and single-object projects still save as version 1. Scenes with multiple objects save as version 2 and require a version of Texelpad with multi-object support.

Projects saved before material modes open in **Full material**. If an older scene used a shared pixel grid, each object gets an independent copy. Disabled grids show **1** and keep their saved settings until you edit a grid control.

## Scene controls

Click a name in **Objects** to select it. Hover over the name for the full filename and triangle count. The eye button toggles visibility without changing the selection. The 3D brush paints only visible surfaces of the selected object. If another part blocks your brush, hide it to paint behind it.

### Move, rotate and scale

Choose **Move**, **Rotate** or **Scale** in the top-left toolbar. In these modes you can also select an object in the viewport. Drag a handle or edit the X, Y and Z values below the toolbar. Rotation values are in degrees.

Scale starts with proportions locked. Changing one axis scales all three proportionally. Unlock it to adjust individual axes. Lock it again to preserve the new proportions.

To enter a transform from the keyboard, select an object and press the keys in order. Press **Enter** or click to apply. Use **Esc** or right-click to cancel.

| Sequence | Result |
| --- | --- |
| `G X 2` | Move 2 units along the world X axis. |
| `G Z -1` | Move 1 unit along negative Z. |
| `S 0.5` | Halve the size on all axes. |
| `S Y 2` | Double only the local Y scale, even with the lock on. |
| `R 90` | Turn clockwise by 90° relative to the current view. |
| `R Y -22.5` | Rotate −22.5° around the world Y axis. |

After **G** or **S**, move the pointer to preview a change. Press **X**, **Y** or **Z** to constrain it. A typed number replaces the pointer preview. Decimal points and commas both work. **Backspace** removes a digit.

Each applied transform creates one undo step. Choose **Paint** or press **Q** to resume painting.

### Navigate the viewport

Drag with the right mouse button or drag the colored axes to orbit. Click an axis for a straight orthographic view. Click again or Shift-click for the opposite direction. Orbiting returns to perspective.

The cube switches projection. The button below it frames all visible objects (**F**). Use the wheel to zoom and the middle mouse button to pan. On a touchscreen, pinch to zoom or move two fingers together to pan.

### Rename, replace or remove an object

Open the three-dot menu beside the eye on the row you want to change. This works even if another object is selected.

- **Rename** lets you edit the name in place. Press **Enter** to save or **Esc** to cancel. The new name appears in saved projects and texture exports.
- **Replace** opens a file picker for one OBJ, FBX or `.pxwork` file. If the file contains several objects, choose one in the dialog. The replacement keeps the row position, visibility, position in the scene, rotation and scale.
- **Remove** asks for confirmation. Pressing **Delete** removes the selected object immediately.

When replacing geometry, **Keep current maps** preserves all three maps, their paint history, pixelisation and color settings. The new mesh uses its own UVs, so check that the texture still lines up. Choose **Start with blank maps** for a fresh OBJ or FBX, or **Use maps from project** to bring in a saved object's maps, history and adjustments.

Use **Ctrl+Z** to undo a rename, replacement or removal in any mode. **Ctrl+Shift+Z** redoes it. These actions share a session history of up to 30 changes with a 512 MB budget for retained maps and paint history. Paint and transform history follow the selected object and editing mode. Saved projects and exports include only the objects currently in the scene.

## Painting

New projects start in **Color only**. Paint on the model or use **Load texture** to start with a PNG or JPEG. For additional maps, choose **Settings → Full material**. The mode applies to the whole scene.

| Map | What it controls |
| --- | --- |
| Diffuse | Surface color and transparency |
| Specular | Highlights and reflections, from black for none to white for full strength |
| Glow | Emission intensity using the Diffuse color |

Specular and Glow start black. Switching back to **Color only** hides them from the preview and export. The project retains both maps and their paint histories.

For a clear view of the painted colors, click the lightbulb below the camera controls and switch **Lighting** off. The lightbulb opens and closes the panel independently of the switch. On phones the panel opens below the viewport.

### Paint on the flat texture

The small preview is read-only. Painting a stroke on the model or loading an image enables **Edit texture** for that map. Click it to open the texture on the left and the 3D view on the right. On narrow screens the texture sits below the model.

Both views share the same map, brush and undo history. **UV** overlays the mesh edges without changing the exported image.

- Drag the divider to resize the views. Double-click to restore equal sizes. With the divider focused, use the arrow keys to resize and **Enter** to reset.
- Scroll over the texture to zoom around the pointer. Drag with the middle mouse button to pan. With the hand tool (**H**), drag with the left button.
- With the texture editor focused, use **+** and **−** to zoom and **Home** to fit the texture.
- On touchscreens, paint with one finger. Pinch to zoom and drag with two fingers to pan.
- Click **Edit texture** again or press **Esc** in Paint mode to close the split. Switching to a blank map also closes it.

## Pixelisation and color

These controls apply to the selected object. They leave the source brushwork editable. Click the active adjustment tool again or press **B** or **E** to return to the painting controls.

### Pixelisation

Click the grid beside Eraser. For a 512 × 512 texture, setting **Texels per pixel** to **16** gives a 32 × 32 preview. Set it to **1** to keep each map at its original resolution. Above 1, all three maps use a common grid based on the size of Diffuse. New OBJ and FBX parts inherit the selected object's grid settings.

**Color levels** controls the number of levels per channel independently of grid size. Lower it below 256 to see **Dithering** blend adjacent levels. Dithering applies before lighting.

### Colors

With Diffuse selected, click the sliders beside Pixelisation. **Brightness**, **Contrast** and **Saturation** range from −100% to +100%. **Reset** returns all three to zero. Corrections apply before color reduction and dithering. They leave alpha, Specular and Glow unchanged.

## Exporting textures

Choose **Export** to download the selected object’s textures in a ZIP. For a scene with several objects, choose **All objects** to get a separate folder for each object in the ZIP, including hidden ones.

- **Original** keeps the source resolution and brushwork before color and grid adjustments.
- **Pixel grid** matches the texture previews, including color adjustments, pixel size and dithering.

Each set includes `material.json` and `diffuse.png`. **Full material** adds `spec.png` and `glow.png`. Both export options extend colors into unused pixels around UV islands to reduce seams. Save a separate `.pxwork` file to keep editing the scene.

For crisp pixels in a game engine, use nearest filtering, clamp wrapping and no mipmaps. Use sRGB for Diffuse and linear data for Specular and Glow.

## Shortcuts

Open **Settings → Shortcuts** for the in-app reference. Use **Cmd** in place of **Ctrl** on macOS.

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

## Limits

- Each object uses one set of maps and one UV tile in the 0–1 range. Overlapping UVs on the same object share paint.
- Each OBJ or FBX has a limit of 200,000 triangles and 100 MB. Each texture can be up to 4096 × 4096 pixels.
- Project limits are 512 MB for maps and paint history combined, 768 MB unpacked and 256 MB compressed.
- Texelpad works with static meshes. It doesn't support UDIM, animation or UV editing.
