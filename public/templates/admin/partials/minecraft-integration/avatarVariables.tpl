<!-- BEGIN avatar.variables -->

<!-- IF avatar.variables.select -->

<div class="row input-row mb-3">
  <div class="col-12 col-sm-7 input-field">
    <label for="{avatar.variables.field}" class="form-label">{avatar.variables.name}</label>
    <select id="{avatar.variables.field}" name="{avatar.variables.field}" class="form-select">
    <!-- BEGIN avatar.variables.values -->
      <option value="{@key}"<!-- IF avatar.variables.values.default --> selected="selected"<!-- ENDIF avatar.variables.values.default -->>{avatar.variables.values.name}</option>
    <!-- END avatar.variables.values -->
    </select>
  </div>
  <div class="col-sm-5 help-text" data-help=""></div>
</div>

<!-- ELSE -->

<div class="row input-row mb-3">
  <div class="col-12 col-sm-7 input-field">
    <label for="{avatar.variables.field}" class="form-label">{avatar.variables.name}</label>
    <input id="{avatar.variables.field}" name="{avatar.variables.field}" <!-- IF avatar.variables.number --> type="number" min="1" max="512" step="1"<!-- ENDIF avatar.variables.number --> class="form-control" value="{avatar.variables.default}" />
  </div>
  <div class="col-sm-5 help-text" data-help=""></div>
</div>

<!-- ENDIF avatar.variables.select -->

<!-- END avatar.variables -->
