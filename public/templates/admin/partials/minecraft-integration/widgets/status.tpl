<!-- IMPORT admin/partials/minecraft-integration/widgets/partials/server-select.tpl -->

<div class="mi-accordion">
    <details class="card mb-2">
        <summary class="card-header">[[mi:display_options]]</summary>
        <div class="card-body">
            <div class="form-check mb-3">
	<input class="form-check-input" type="checkbox" name="showMOTD" checked>
	<label class="form-check-label">Show a row with the MOTD?</label>
</div>
            <div class="form-check mb-3">
	<input class="form-check-input" type="checkbox" name="parseFormatCodes" checked>
	<label class="form-check-label">Parse format codes in Server Name and MOTD?</label>
</div>
            <div class="form-check mb-3">
	<input class="form-check-input" type="checkbox" name="showPlayerCount" checked>
	<label class="form-check-label">Show Player count after server status?</label>
</div>
            <div class="form-check mb-3">
	<input class="form-check-input" type="checkbox" name="showAvatars" checked>
	<label class="form-check-label">Show Player Avatars?</label>
</div>
            <div class="mb-3">
	<label class="form-label">[[mi:extra_rows]]</label>
	<textarea class="form-control font-monospace" name="extraRows" rows="3" placeholder="Economy | %vault_eco_balance_formatted%"></textarea>
	<p class="form-text">[[mi:help_extra_rows]]</p>
</div>
        </div>
    </details>

    <details class="card mb-2">
        <summary class="card-header">[[mi:style_options]]</summary>
        <div class="card-body">

			<!-- IMPORT admin/partials/minecraft-integration/widgets/partials/style-colors-check.tpl -->

            <div class="mb-3">
                <label class="form-label">Title&nbsp;Color</label>
                <input type="color" class="form-control form-control-color ajaxInputColorPicker" name="colorTitle" preview=".panel-heading">
            </div>
            <div class="mb-3">
                <label class="form-label">MOTD Color</label>
                <input type="color" class="form-control form-control-color ajaxInputColorPicker" name="colorMOTD" preview=".mcWidgetMOTD">
            </div>
            <div class="mb-3">
                <label class="form-label">Labels&nbsp;Color</label>
                <input type="color" class="form-control form-control-color ajaxInputColorPicker" name="colorLabels" preview=".mcWidgetLabel">
            </div>
            <div class="mb-3">
                <label class="form-label">Text&nbsp;Color</label>
                <input type="color" class="form-control form-control-color ajaxInputColorPicker" name="colorText" preview=".mcWidgetText">
            </div>

			<!-- IMPORT admin/partials/minecraft-integration/widgets/partials/style-avatar-borders.tpl -->

        </div>
    </details>

    <details class="card mb-2">
        <summary class="card-header">[[mi:map_options]]</summary>

        <div class="card-body">
            <div class="form-check mb-3">
	<input class="form-check-input" type="checkbox" name="mapshow">
	<label class="form-check-label">Attach mini map.</label>
</div>

            <div class="form-check mb-3">
	<input class="form-check-input" type="checkbox" name="mapshowlarge">
	<label class="form-check-label">Show a link to the full map.</label>
</div>

			<div class="mb-3">
				<label class="form-label">Map Plugin</label>
				<select class="form-select" name="mapplugin">
					<option value="dynmap">Dynmap</option>
					<option value="overviewer">Overviewer</option>
				</select>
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
                <label class="form-label">Map Type</label>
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
        </div>
    </details>

</div>
