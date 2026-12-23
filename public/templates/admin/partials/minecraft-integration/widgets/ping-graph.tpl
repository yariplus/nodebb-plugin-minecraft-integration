<!-- IMPORT admin/partials/minecraft-integration/widgets/partials/server-select.tpl -->

<div class="mb-3">
	<label class="form-label">[[mi:graph_range]]</label>
	<select class="form-select" name="range">
		<option value="30">[[mi:graph_range_minutes, 30]]</option>
		<option value="60" selected="selected">[[mi:graph_range_hours, 1]]</option>
		<option value="180">[[mi:graph_range_hours, 3]]</option>
		<option value="360">[[mi:graph_range_hours, 6]]</option>
		<option value="720">[[mi:graph_range_hours, 12]]</option>
		<option value="1440">[[mi:graph_range_hours, 24]]</option>
	</select>
</div>

<div class="form-check mb-3">
	<input class="form-check-input" type="checkbox" name="rangeButtons">
	<label class="form-check-label">[[mi:graph_range_buttons]]</label>
</div>

<!-- IMPORT admin/partials/minecraft-integration/widgets/partials/style-colors-check.tpl -->

<label class="form-label">[[mi:graph_color_line]]</label>
<input type="color" class="form-control form-control-color ajaxInputColorPicker" name="chartColor" />
<p class="form-text">[[mi:help_graph_color]]</p>
