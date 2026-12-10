# Outfit Designer

Outfit Designer is a desktop workspace for organizing wardrobe photos, arranging outfits, and planning purchases. This is an initial development build.

## Run the app

1. Install Node.js 24 LTS if your computer is using an older version.
2. Open a terminal in this repository, the folder containing `package.json`.
3. Run `npm ci` to install the project's tools. The first launch may download the Electron executable.
4. Run `npm start` to build and open Outfit Designer.
5. In the app, choose the folder in which to create `Wardrobes` and `Outfits`. You can choose a folder inside Google Drive.

Run `npm test` for automated tests or `npm run build` to type-check and build the desktop window's interface.

## Try the first workflow

Import a photo of gloves and set the item to Wishlist. Create two outfits using that same wardrobe item, save both, and open the purchase planner. The gloves should appear once with a count of two. Set the wardrobe item to Purchased to remove it from the missing list.

Use **Export backup** to write a portable `.outfit-backup` file. **Restore backup** creates a new library inside the folder you select. Wait for Google Drive to finish syncing before opening the same library on another computer. Use **Refresh from disk** after Drive has finished downloading changes.

## Use the AI image editor

1. In the [OpenAI API dashboard](https://platform.openai.com/api-keys), create an API key for a project with API billing and image-model access.
2. Open Outfit Designer and click **OpenAI setup**. Paste the key into the password field and click **Use key for this session**. The app keeps it in memory until you close it. You can also launch with an existing `OPENAI_API_KEY` environment variable.
3. Select the photo you want to edit. Open **Main color** or **Trim color** to choose a color or save it as a reusable swatch. Enter Markdown instructions and optionally open **Draw pen notes** to mark different regions in different colors.
4. Click **Isolate and apply edits**. One image request removes the wearer and background and applies all the edits. Leave the editing controls blank to isolate only. Check the AI result against the source, especially where part of the garment was hidden.
5. Select the resulting version in the wardrobe or in an outfit layer's **Image** menu. **Save item** saves your Markdown notes, pen marks, and color settings without making an API request.

OpenAI bills image requests separately. An explicit AI action sends the source photo and relevant instructions to OpenAI. Image versions and edit notes stay with your wardrobe and are included in portable backups. The key is held outside wardrobe files and backups.

## Organize outfits and purchases

- Click **Paste photo** or use Ctrl+V on Windows and Linux, or Command+V on macOS, to import a copied image in Wardrobe. Use **Add category** and the category checkboxes to file an item under several names. Enter color names in **Colors** so they are searchable.
- Use **Add an Item Variant** to create a separate purchasable entry from the selected image version. Expand the base item in the category list to see its variants and their purchase statuses.
- Wardrobe keeps each item's draft while you switch between items. Click **Save item** to keep its changes after closing the app.
- Search by name, category, status, store, or color in Wardrobe and Outfits. Drag a row in **Layers** to change its stacking order, or drop it on the canvas to position it. You can also drag the garment directly. Drag its corner square to resize or the nearby handle to rotate. **Export canvas as PNG** uses the same layout and includes your optional silhouette.
- Layer scale changes are visible as you resize. **Save changes** preserves each scale and the outfit's canvas proportions. Resizing the app window changes the display size of the whole canvas.
- Use **File → Exit** to close the app. If a draft or operation is still open, choose **Keep editing** to return to it or **Exit without saving** to close.
- Use **Open product** in Purchase planner to open the item's saved link in your browser. **Mark as purchased** updates the shopping list. Saved Owned and Ordered items appear as Purchased.
- In **Measurements**, add or delete groups, or type your measurements and click **Save measurements**.
- **Delete item** and **Delete outfit** move the saved records into `Deleted` within the data folder. Remove an item's outfit references and delete any child variants before deleting the base item. Photos stay in the library so archived records and any shared images remain recoverable.

## Virtual fitting room

1. Save an outfit that has visible garments, then select **Open in fitting room**.
2. Choose the mannequin, the goth model, or **Your own photo**. For an uploaded model, a clear full-body photo gives the image model a more complete reference.
3. Choose one of the five included backgrounds, use **Studio / prompt**, or upload a background photo.
4. Describe the pose, lighting, or scene in **Pose and scene direction**. Click **Generate fitting preview** to make one portrait.
5. Use **Saved previews** to revisit a result or **Export fitting as PNG** to save a shareable copy.

The fitting room sends the model photo, garment collage, and optional scene photo to OpenAI only when you generate. Generation uses your API credits. The preview, prompt, and any custom reference photos used for that generation are saved with the outfit and included in portable backups. Bundled references were created with the image generation tool. They depict fictional models and five empty portrait-format locations.

## Architecture

- `src/` is the React and TypeScript interface. It renders the wardrobe, editor, and purchase planner. Canvas compositing runs locally.
- `desktop/main.mjs` handles Electron windows, file dialogs, and serialized disk operations. A sandboxed preload exposes a narrow interface to the renderer.
- `desktop/image-edits.mjs` sends a multipart request to the OpenAI Images Edits API. Electron verifies the decoded output before saving a transparent image version. Each layer keeps a specific version ID, so a new edit leaves existing outfits as arranged.
- `src/FittingRoom.tsx` uses the canvas exporter to create a garment-only reference from visible outfit layers. Fitting requests use the same image-edit client with separate model, garment, and scene references and an opaque portrait result.
- `desktop/store.mjs` stores one JSON file per item or outfit. Image files live under `Wardrobes/Images`. Outfit layers store item IDs, placement, visibility, and the image choice.
- `Outfit Designer.json` in the chosen folder stores custom categories, shared color swatches, measurement groups, and shopping-list selections. It is included in backups. Colors previously saved in paired palettes are available as individual swatches.
- Saves use a temporary file and rename. Each record has a revision derived from its saved bytes. If the on-disk revision differs before a write, the app writes a copy to `Conflicts` and preserves the on-disk record. Google Drive and simultaneous edits on different computers can still race, so edit from one computer at a time.
- A backup bundles the JSON records and referenced images. Restore checks the structure and linked item IDs before making a new library.
