<!-- IMPORT admin/partials/minecraft-integration/widgets/partials/server-select.tpl -->

<label class="form-label">Map Plugin</label>
<select class="form-select" name="mapplugin">
	<option value="dynmap" selected="selected">Dynmap</option>
	<option value="overviewer">Overviewer</option>
</select>

<br>

<div class="form-check mb-3">
	<input class="form-check-input" type="checkbox" name="showlargemap" checked>
	<label class="form-check-label">Show link to a full-screen map.</label>
</div>

<div class="mb-3">
    <label class="form-label">Map Address</label>
    <input type="text" class="form-control" name="mapuri" placeholder="http://localhost:8123/">
    <p class="form-text">Leave empty to use port 8123 on the server's host. A forum on HTTPS can only embed a map served over HTTPS.</p>
</div>

<div class="mb-3">
    <label class="form-label">World Name</label>
    <input class="form-control" type="text" name="mapworld" placeholder="world">
</div>

<div class="mb-3">
    <label class="form-label">Map Name</label>
    <input class="form-control" type="text" name="maptype" placeholder="surface">
</div>

<div class="mb-3">
    <label class="form-label">Zoom Level</label>
    <input class="form-control" type="text" name="mapzoom" placeholder="-2">
</div>

<div class="mb-3">
    <label class="form-label">X Coordinate</label>
    <input class="form-control" type="text" name="mapx" placeholder="0">
</div>

<div class="mb-3">
    <label class="form-label">Z Coordinate</label>
    <input class="form-control" type="text" name="mapz" placeholder="0">
</div>

<!-- IMPORT admin/partials/minecraft-integration/widgets/partials/style-colors-check.tpl -->

<!-- IMPORT admin/partials/minecraft-integration/widgets/partials/style-color-title.tpl -->
