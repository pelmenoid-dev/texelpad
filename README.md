# Texelpad

Paint pixel art textures on 3D models and see each stroke on the flat UV layout. Texelpad runs locally in your browser. Your models and textures stay on your computer.

[**Open Texelpad**](https://pelmenoid-dev.github.io/texelpad/) · [Run locally](#run-locally) · [User guide](docs/guide.md) · [Keyboard shortcuts](docs/guide.md#shortcuts)

![Texelpad with an astronaut and a mug in one scene. The astronaut is selected and its 32 × 32 texture appears beside the viewport.](docs/screenshot.png)

- **Build a scene** from OBJ, FBX and `.pxwork` files. Move, rotate, scale or hide individual objects.
- **Paint with separate maps and undo history** for each object. Switch from Color only to Full material to add Specular and Glow.
- **Adjust pixel size, dithering and color** for each object without changing the original brushwork.
- **Export PNG maps** for the selected object or the whole scene in one ZIP.

## Quick start

[Open Texelpad in a browser with WebGL2 support](https://pelmenoid-dev.github.io/texelpad/). No installation or account is required.

1. Click **+ Add** and choose an OBJ or FBX with UVs. Select the part you want to paint.
2. Paint a stroke on the model or load a PNG or JPEG. This enables **Edit texture** beside the preview.
3. Click **Edit texture** to paint in either view. Turn on **UV** to see the mesh edges on the texture.

![Split view with the astronaut’s texture and UV edges on the left and the painted 3D model on the right. The mug is hidden.](docs/texture-editor.png)

Use **Project → Save project** to keep the editable scene in a `.pxwork` file. Choose **Export → Pixel grid** for PNGs that match the texture previews.

See the [user guide](docs/guide.md) for [scene controls](docs/guide.md#scene-controls), [pixelisation](docs/guide.md#pixelisation-and-color) and [export settings](docs/guide.md#exporting-textures).

## Run locally

To run your own copy, install Node.js 22.12 or later. Start the local server from the repository folder.

```sh
npm ci
npm run dev
```

Open [localhost:5179](http://127.0.0.1:5179/) and keep the terminal open. On Windows, you can use `start.cmd` after the initial `npm ci`.

## Development

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

The build goes into `dist/`. Run `npm run preview` to view it locally. Browser tests run in an isolated Chromium instance.

GitHub Pages serves the root of the `gh-pages` branch. To prepare a release, run `npm run build -- --base=./`. Publish the contents of `dist/` alongside `LICENSE` and an empty `.nojekyll` file on that branch.

## License

[MIT](LICENSE). Silkscreen is included under the [SIL Open Font License](public/fonts/silkscreen/OFL.txt).
