# Outfit Designer

Outfit Designer is a desktop workspace for organizing wardrobe photos, arranging outfits, and planning purchases.

## Install Outfit Designer

Sign in to GitHub with an account that can access this repository. Open the [latest release](https://github.com/sollovus/Outfit-Designer/releases/latest) and choose a file under **Assets**.

- **Windows x64** — Close Outfit Designer, run the Setup `.exe`, and open it from the Start menu.
- **Mac** — Check **Apple menu → About This Mac**. Choose the `arm64` disk image for Apple silicon or `x64` for Intel. Open the `.dmg` and drag Outfit Designer into Applications. These builds use an ad hoc signature and lack Apple notarization. macOS may block the first launch.
- **Linux x64** — Open the `.deb` in the software installer on Debian or Ubuntu. For the portable `.AppImage`, open file properties, allow execution as a program, then double-click the file.

Choose your data folder on first launch. To move between computers, export a backup and restore it on the other computer.

## Run the app

1. Install Node.js 24 LTS if your computer is using an older version.
2. Open a terminal in this repository, the folder containing `package.json`.
3. Run `npm ci` to install the project's tools. The first launch may download the Electron executable.
4. Run `npm start` to build and open Outfit Designer.
5. In the app, choose the folder in which to create `Wardrobes` and `Outfits`. You can choose a folder inside Google Drive.

Run `npm test` for automated tests or `npm run build` to type-check and build the desktop window's interface.

## Release builds

The release workflow runs on version tags such as `v1.4.0`. Each platform runs the tests and builds the app, then packages it with the tools pinned in `packaging/`. A final job checks the five downloads and their SHA-256 hashes before publishing the GitHub release.

## Try the first workflow

Import a photo of gloves and set the item to Wishlist. Create two outfits using that same wardrobe item, save both, and open the purchase planner. The gloves should appear once with a count of two. Set the wardrobe item to Purchased to remove it from the missing list.

Use **Export backup** to write a portable `.outfit-backup` file. **Restore backup** creates a new library inside the folder you select. Wait for Google Drive to finish syncing before opening the same library on another computer. Use **Refresh from disk** after Drive has finished downloading changes.

## Use the AI image editor

For a local recolor, select an **Image version** and open **Hue / Saturation**. Adjust the sliders with a live preview, then choose **Save recolor as version**. **Colorize** tints the whole image. Raise Lightness slightly to tint pure black. This tool works locally and preserves transparency.

1. In the [OpenAI API dashboard](https://platform.openai.com/api-keys), create an API key for a project with API billing and image-model access.
2. Open Outfit Designer and click **OpenAI setup**. Paste the key into the password field and click **Use key for this session**. The app keeps it in memory until you close it. You can also launch with an existing `OPENAI_API_KEY` environment variable.
3. Select the photo you want to edit. Open **Main color** or **Trim color** to choose a color or save it as a reusable swatch. Enter Markdown instructions and optionally open **Draw pen notes** to mark different regions in different colors.
4. Click **Isolate and apply edits**. One image request removes the wearer and background and applies all the edits. Leave the editing controls blank to isolate only. Check the AI result against the source, especially where part of the garment was hidden.
5. Select the resulting version in the wardrobe or in an outfit layer's **Image** menu. **Save item** saves your Markdown notes, pen marks, and color settings without making an API request.

OpenAI bills image requests separately. An explicit AI action sends the source photo and relevant instructions to OpenAI. Image versions and edit notes stay with your wardrobe and are included in portable backups. The key is held outside wardrobe files and backups.

When an image request fails, the app shows the available reason and includes the OpenAI request ID when provided.

Select an alternate image in **Image version** and click **Delete version** to remove it. The original and versions used by saved outfits are protected.

## Organize outfits and purchases

Enter **Price (USD)** in the wardrobe and save the item. A new variant starts with the source price and can be priced independently. The Purchase Planner counts each shopping list entry once. The subtotal includes all priced entries, including purchased items still on the list. A dash means the price is missing.

Use **File → Save** or **Ctrl+S** (**Command+S** on macOS) to save pending wardrobe drafts, the open outfit, and measurement changes together.

Click a category heading in the Wardrobe sidebar to collapse or expand its items.

- Click **Paste photo** or use Ctrl+V on Windows and Linux, or Command+V on macOS, to import a copied image in Wardrobe. Use **Add category** and the category checkboxes to file an item under several names. Enter color names in **Colors** so they are searchable.
- Use **Add an Item Variant** to create a separate purchasable entry from the selected image version. Expand the base item in the category list to see its variants and their purchase statuses.
- Wardrobe keeps each item's draft while you switch between items. Click **Save item** to keep its changes after closing the app.
- Search by name, category, status, store, or color in Wardrobe and Outfits. Drag a row in **Layers** to change its stacking order, or drop it on the canvas to position it. You can also drag the garment directly. Drag its corner square to resize or the nearby handle to rotate. **Export canvas as PNG** uses the same layout and includes your optional silhouette.
- Layer scale changes are visible as you resize. **Save changes** preserves each scale and the outfit's canvas proportions. Resizing the app window changes the display size of the whole canvas.
- Use the lock beside a layer to keep it visible while making it unselectable. Shift-click unlocked layers to move, scale or rotate them together. **Mirror horizontally** flips the selected images. The zoom controls change the view, and **Outfit notes** are saved with the outfit. Use **Ctrl+Z** or **Command+Z** to undo an editor change.
- Drag from empty canvas space to box-select the unlocked, visible layers the box touches. Hold **Shift** to add to your selection, or click empty space to clear it.
- Drag a layer's corner to stretch or squash it freely. Hold **Shift** to resize proportionally. This also works with multiple selected layers.
- Drag across the lock icons to apply the first icon's new lock state to every icon you pass. One **Ctrl+Z** or **Command+Z** undoes the pass.
- In **Wardrobe**, use **Eraser brush** to remove part of an image. Adjust **Brush size**, then **Save erased copy** to keep the original and create a transparent image version. **Add store** saves names in the library's Store dropdown. New product variants inherit their product link.
- To set up hair, categorize one wardrobe item as **Hair**. With a source photo selected, open **Split hair with AI**, mark the front hair in red and the back hair in blue, then click **Generate front and back**. One OpenAI image edit returns a transparent sheet that the app saves as two aligned layers. You can also assign or upload separate images under **Hair layers**. **Add hair layers** places them separately on the outfit, with the back behind the silhouette by default. Both layers count as one purchase.
- Use **File → Exit** to close the app. If a draft or operation is still open, choose **Keep editing** to return to it or **Exit without saving** to close.
- New hair variants inherit both assigned hair images. Changing a hair assignment on a variant affects that variant.
- Drag **Silhouette** in the outfit's **Layers** list to change which items appear in front of it. The saved outfit and PNG export use the same order.
- Select **Silhouette** in **Layers** to move it on the canvas or resize it with the corner handle. Use its lock button to prevent changes.
- In Purchase Planner, **Colors** shows the saved wardrobe colors for each item or variant. Use **Open product** to open the item's saved link in your browser. **Mark as purchased** updates the shopping list. Saved Owned and Ordered items appear as Purchased.
- In **Measurements**, add or delete groups, or type your measurements and click **Save measurements**.
- **Delete item** and **Delete outfit** move the saved records into `Deleted` within the data folder. Remove an item's outfit references and delete any child variants before deleting the base item. Photos stay in the library so archived records and any shared images remain recoverable.

## Virtual fitting room

Use **Background prompt** and **Generate background** to save a custom scene alongside the preset backgrounds. Select a saved scene and describe changes in the same prompt to **Edit selected background**, or choose **Delete background** to remove it from the choices. Generation and editing each use one paid OpenAI request. Saved scenes are included in portable backups.

Under **Model prompt**, describe a model and choose **Generate new model**, or choose **Edit selected model** to start from the selected preset, upload, or AI model. The result becomes the active custom model. Export the AI model as a PNG to reuse it later, or generate a fitting to save it with that preview.

1. Save an outfit that has visible garments, then select **Open in fitting room**.
2. Choose the mannequin, the goth model, or **Your own photo**. For an uploaded model, a clear full-body photo gives the image model a more complete reference.
3. Choose one of the five included backgrounds, use **Studio / prompt**, or upload a background photo.
4. Describe the pose, lighting, or scene in **Pose and scene direction**. Click **Generate fitting preview** to make one portrait.
5. To refine a result, use **Draw pen notes** to mark areas in any of seven colors, then describe what to change in **Changes to this preview** and click **Apply changes to preview**. Each edit sends the preview, prompt, and any marks in one paid request and saves a separate version.
6. Use **Saved previews** to revisit a result or **Export fitting as PNG** to save a shareable copy in **Renders** inside your selected data folder.

The initial generation sends the model photo, outfit layout, isolated images of the visible outfit layers, and optional scene photo to OpenAI. The isolated images show details that overlap in the outfit layout. Generation and follow-up edits use your API credits. Previews, prompts, and any custom reference photos are saved with the outfit and included in portable backups. Bundled references were created with the image generation tool. They depict fictional models and five empty portrait-format locations.

## Architecture

- `src/` is the React and TypeScript interface. It renders the wardrobe, editor, and purchase planner. Canvas compositing runs locally.
- `desktop/main.mjs` handles Electron windows, file dialogs, and serialized disk operations. A sandboxed preload exposes a narrow interface to the renderer.
- `desktop/image-edits.mjs` sends a multipart request to the OpenAI Images Edits API. Electron verifies the decoded output before saving a transparent image version. Each layer keeps a specific version ID, so a new edit leaves existing outfits as arranged.
- `src/FittingRoom.tsx` uses the canvas exporter to create a garment-only reference from visible outfit layers. Fitting requests use the same image-edit client with separate model, garment, and scene references and an opaque portrait result.
- `desktop/store.mjs` stores one JSON file per item or outfit. Image files live under `Wardrobes/Images`. Outfit layers store item IDs, placement, visibility, and the image choice.
- `Outfit Designer.json` in the chosen folder stores custom categories, shared color swatches, measurement groups, and shopping-list selections. It is included in backups. Colors previously saved in paired palettes are available as individual swatches.
- Saves use a temporary file and rename. Each record has a revision derived from its saved bytes. If the on-disk revision differs before a write, the app writes a copy to `Conflicts` and preserves the on-disk record. Google Drive and simultaneous edits on different computers can still race, so edit from one computer at a time.
- A backup bundles the JSON records and referenced images. Restore checks the structure and linked item IDs before making a new library.
