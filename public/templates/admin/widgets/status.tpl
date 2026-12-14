<!-- IMPORT admin/widgets/partials/server-select.tpl -->

<div class="mi-accordion">
    <div class="card mb-2">
        <div class="card-header pointer" data-bs-target=".mi-display-options" data-bs-toggle="collapse">
            <i class="fa fa-fw fa-chevron-circle-down"></i>
			<span>[[mi:display_options]]</span>
        </div>
        <div class="card-body collapse mi-display-options">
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
            <div class="form-check mb-3">
	<input class="form-check-input" type="checkbox" name="showIP" checked>
	<label class="form-check-label">Show IP after Host? &nbsp; (&nbsp;e.g. "someserver.com (1.2.3.4)"&nbsp;)</label>
</div>
            <div class="mb-3">
	<label class="form-label">[[mi:extra_rows]]</label>
	<textarea class="form-control font-monospace" name="extraRows" rows="3" placeholder="Economy | %vault_eco_balance_formatted%"></textarea>
	<p class="form-text">[[mi:help_extra_rows]]</p>
</div>
        </div>
    </div>

    <div class="card mb-2">
        <div class="card-header pointer" data-bs-target=".mi-style-options" data-bs-toggle="collapse">
			<i class="fa fa-fw fa-chevron-circle-down"></i>
            <span>[[mi:style_options]]</span>
        </div>
        <div class="card-body collapse mi-style-options">

			<!-- IMPORT admin/widgets/partials/style-colors-check.tpl -->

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

			<!-- IMPORT admin/widgets/partials/style-avatar-borders.tpl -->

        </div>
    </div>

    <div class="card mb-2">
        <div class="card-header pointer" data-bs-target=".mi-map-options" data-bs-toggle="collapse">
			<i class="fa fa-fw fa-chevron-circle-down"></i>
            <span>[[mi:map_options]]</span>
        </div>

        <div class="card-body collapse mi-map-options">
            <div class="form-check mb-3">
	<input class="form-check-input" type="checkbox" name="mapshow">
	<label class="form-check-label">Attach mini map.</label>
</div>

            <div class="form-check mb-3">
	<input class="form-check-input" type="checkbox" name="mapshowlarge">
	<label class="form-check-label">Show link to large map.</label>
</div>

			<div class="mb-3">
				<label class="form-label">Map Plugin</label>
				<select class="form-select">
					<option value="dynmap">Dynmap</option>
					<option value="overviewer">Overviewer</option>
				</select>
				<input type="hidden" class="ajaxSelectSibling" name="mapplugin">
			</div>

            <div class="mb-3">
                <label class="form-label">Map Address</label>
                <input type="text" class="form-control" name="mapuri" placeholder="http://localhost:8123/">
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
    </div>

</div>
