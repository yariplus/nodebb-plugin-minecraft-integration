{{{ each avatar.variables }}}

{{{ if ./select }}}

<div class="row input-row mb-3">
  <div class="col-12 col-sm-7 input-field">
    <label for="{./field}" class="form-label">{./name}</label>
    <select id="{./field}" name="{./field}" class="form-select">
    {{{ each ./values }}}
      <option value="{@key}"{{{ if ./default }}} selected="selected"{{{ end }}}>{./name}</option>
    {{{ end }}}
    </select>
  </div>
  <div class="col-sm-5 help-text" data-help=""></div>
</div>

{{{ else }}}

<div class="row input-row mb-3">
  <div class="col-12 col-sm-7 input-field">
    <label for="{./field}" class="form-label">{./name}</label>
    <input id="{./field}" name="{./field}" {{{ if ./number }}} type="number" min="1" max="512" step="1"{{{ end }}} class="form-control" value="{./default}" />
  </div>
  <div class="col-sm-5 help-text" data-help=""></div>
</div>

{{{ end }}}

{{{ end }}}
