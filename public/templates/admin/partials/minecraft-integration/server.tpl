<div class="card mb-3 panel">
  <div class="card-header">
    <span class="fw-semibold">
      <i class="fa fa-chevron-down" data-toggle="collapse" data-parent="#server-list" style="cursor: pointer;"></i>
      <a class="mia-server-label" data-toggle="collapse" data-parent="#server-list">[[mi:server_name]]</a>
    </span>
    <span class="mi-server-state badge ms-2" hidden></span>
    <small class="mi-server-state-detail text-secondary ms-1"></small>
    <div class="float-end pointer"><i class="fa fa-times"></i></div>
  </div>
  <div class="panel-body collapse">
  <div class="card-body">
    <div class="row input-row mb-3">
      <div class="col-12 col-sm-7 input-field">
        <label class="form-label">[[mi:server_name]] <small>([[mi:required]])</small></label>
        <input name="name" class="form-control" type="text" placeholder=""/>
      </div>
      <div class="col-sm-5 help-text" data-help="[[mi:help_server_name]]"></div>
    </div>
    <div class="row input-row mb-3">
      <div class="col-12 col-sm-7 input-field">
        <label class="form-label">[[mi:server_address]] <small>([[mi:required]])</small></label>
        <input name="address" class="form-control" type="text" placeholder=""/>
      </div>
      <div class="col-sm-5 help-text" data-help="[[mi:help_server_address]]"></div>
    </div>
    <div class="row input-row mb-3">
      <div class="col-12 col-sm-7 input-field">
        <label for="api-key" class="form-label">[[mi:api_key]]</label>
        <table class="table">
          <tbody>
            <tr>
              <td>
                <input name="api-key" type="text" class="form-control" readonly/>
              </td>
              <td class="compact">
                <button type="button" class="btn btn-outline-secondary form-control regen-key">[[mi:regenerate]]</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="col-sm-5 help-text" data-help="[[mi:help_api_key]]"></div>
    </div>
    <div class="row input-row mb-3">
      <div class="col-12 col-sm-7 input-field">
        <label class="form-label">[[mi:server_slug]]</label>
        <input name="slug" class="form-control" type="text" placeholder=""/>
      </div>
      <div class="col-sm-5 help-text" data-help="[[mi:help_server_slug]]"></div>
    </div>
    <div class="row input-row mb-3">
      <div class="col-12 col-sm-7 input-field">
        <label class="form-label">[[mi:server_avatar_cdn]]</label>
        <select name="server-avatar-cdn" class="form-select">
          <option value="" selected="selected">[[mi:server_avatar_cdn_default]]</option>
          <option value="mojang">Mojang</option>
          <option value="brony">Brony ModPack</option>
          <option value="cravatar">Cravatar.eu</option>
          <option value="minotar">Minotar</option>
        </select>
      </div>
      <div class="col-sm-5 help-text" data-help="[[mi:help_server_avatar_cdn]]"></div>
    </div>
    <div class="row input-row mb-3">
      <div class="col-12 col-sm-7 input-field">
        <label class="form-label">
          <input name="hide-plugins" class="" type="checkbox" style="width:16px;height:16px;">
          [[mi:hide_plugins]]
        </label>
      </div>
      <div class="col-sm-5 help-text" data-help="[[mi:help_hide_plugins]]"></div>
    </div>
    <div class="row input-row mb-3">
      <div class="col-12 col-sm-7 input-field">
        <label class="form-label">
          <input name="list-ping" class="" type="checkbox" style="width:16px;height:16px;">
          [[mi:list_ping]]
        </label>
      </div>
      <div class="col-sm-5 help-text" data-help="[[mi:help_list_ping]]"></div>
    </div>
    <div class="row input-row mb-3">
      <div class="col-12 col-sm-7 input-field">
        <label class="form-label">
          <input name="trusted" class="" type="checkbox" style="width:16px;height:16px;">
          [[mi:server_trusted]]
        </label>
      </div>
      <div class="col-sm-5 help-text" data-help="[[mi:help_server_trusted]]"></div>
    </div>
    <div class="row input-row mb-3">
      <div class="col-12 col-sm-7 input-field">
        <label class="form-label">
          <input name="disable" class="" type="checkbox" style="width:16px;height:16px;">
          [[mi:server_disable]]
        </label>
      </div>
      <div class="col-sm-5 help-text" data-help="[[mi:help_server_disable]]"></div>
    </div>
    <button type="button" class="save btn btn-success">[[global:save]]</button>
  </div>
  </div>
</div>
