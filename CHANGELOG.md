# Changelog

## Unreleased

## 1.4.0

- Added Windows x64 setup, macOS disk images for Apple silicon and Intel, and Linux x64 DEB and AppImage downloads.

- Added optional item and variant prices to the wardrobe and Purchase Planner, with a shopping list subtotal and a count of missing prices.

## 1.3.0

- Added a local Hue / Saturation editor with live preview, Colorize, and saving as a new image version.

- Fixed garment isolation with no colors or edit notes, including when an image already has saved pen marks.

## 1.2.0

- Added seven-color pen notes to fitting preview edits.

- Sent fitting previews individual garment details alongside the outfit layout and moved resize and rotate handles above the canvas artwork.

- Enlarged the Main and Trim color swatches in the wardrobe image editor.

- Saved AI-generated backgrounds alongside the presets and added controls to edit or delete them.

- Added an AI background prompt for generating a custom Fitting Room scene.

- Added clearer reasons and request IDs for failed OpenAI image requests.

- Added canvas movement, resizing, and locking to the silhouette layer.

- Added a reorderable silhouette row to the outfit layer stack, with matching canvas and PNG export stacking.

- New hair variants inherit the source item's front and back hair images.

- Added wardrobe item colors to Missing pieces and the Shopping list in the Purchase Planner.

- Fitting PNG exports now save directly to the Renders folder in the selected data folder.

- Added independent expand and collapse controls to wardrobe categories.

- Added File → Save and Ctrl+S (Command+S on macOS) to save pending wardrobe edits, the open outfit, and measurement changes together.

- Added deletion for alternate wardrobe image versions, with protection for versions used in saved outfits.

## 1.1.0

- Added a prompt to generate new Fitting Room models, edit the selected model, and export the result as PNG.

- Made fitting previews explicitly include face coverings from the outfit, with separate detail references for recognized masks and similar pieces.
- Updated the goth model's hair to cover both ears.

- Updated the goth fitting model with pointed black winged eyeliner and a softly curved nose.

- Added a follow-up prompt to edit a selected fitting preview and save the result as a separate version.

- Enlarged the drop area for reordering outfit layers and added a line showing where a layer will land.

- Added AI separation of front and back hair from a single photo with red and blue pen marks.

- Added front and back hair images on a single wardrobe item, independent canvas layers, and placement on either side of the outfit silhouette.

- Added freeform corner resizing and Shift-constrained scaling, with width and height saved separately and reflected in PNG exports.

- Added drag-to-lock and drag-to-unlock across multiple layer icons in one undoable gesture.

- Added drag-box selection on the outfit canvas, with Shift to add layers to the current selection.

- Added layer locks, horizontal mirroring, multi-layer transforms, canvas zoom, outfit notes, and keyboard undo.
- Added a resizable image eraser, reusable store names, and inherited product links for new variants.

- Preserved saved canvas proportions across app window sizes so saved layer scales no longer appear to reset. Fixed File → Exit and added an unsaved-work prompt.

- Added virtual fitting previews with mannequin, goth, and uploaded model options, five portrait backgrounds, custom background upload, and pose and scene instructions.
- Saved fitting results and custom references with outfits and included them in portable backups.

- Kept per-item drafts while switching selections and made requested main and trim hex colors explicit in image-edit prompts and status messages.
- Added layer-list dragging and corrected PNG export to use the same garment sizing as the canvas.
- Added product links to the purchase planner and reduced item status options to Wishlist, Purchased, and To Make.

- Organized the wardrobe by category, grouped variants under their base item, and added search by category, status, store, and color in both item browsers.
- Fixed clipboard image import on current Electron and made wardrobe previews fit the full photo.
- Replaced paired palettes with shared swatches inside each color picker, added seven annotation pens and saved pen marks, and tuned the AI prompt for smooth latex and symmetrical garment alignment.
- Renamed Owned to Purchased and added deletion for wardrobe items, outfits, and measurement groups.

- Combined garment isolation, color changes, Markdown notes, and optional red-pen markup into one image request.
- Added clipboard photos, custom multi-category tags, color palettes, and separately purchasable product variants.
- Added outfit search and category filtering, corner transforms, tintable A-pose silhouettes, and transparent PNG export.
- Added a searchable shopping list with bulk purchase status updates and a grouped Measurements workspace.

- Added a development build with a shared wardrobe, outfit editor, and purchase planner.
- Added OpenAI garment isolation and prompt-based image editing with main and trim color controls and Markdown notes.
- Added reusable image versions, wardrobe-to-outfit links, owned-only selection, and layer duplication.
- Added direct local-folder storage, stale-write conflict copies, and portable backup export and restore.
