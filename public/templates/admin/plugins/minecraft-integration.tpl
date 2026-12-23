<div id="minecraft-integration-admin" role="tabpanel">

	<ul class="nav nav-tabs mb-3" role="tablist">
		<li class="nav-item" role="presentation"><a class="nav-link active" href="#mi-tab-servers" aria-controls="mi-tab-servers" role="tab" data-bs-toggle="tab">[[mi:servers]]</a></li>
		<li class="nav-item" role="presentation"><a class="nav-link" href="#mi-tab-settings"    aria-controls="mi-tab-settings"    role="tab" data-bs-toggle="tab">[[mi:settings]]</a></li>
		<li class="nav-item" role="presentation"><a class="nav-link" href="#mi-tab-users"       aria-controls="mi-tab-users"       role="tab" data-bs-toggle="tab">[[mi:registered-users]]</a></li>
		<li class="nav-item" role="presentation"><a class="nav-link" href="#mi-tab-avatars"     aria-controls="mi-tab-avatars"     role="tab" data-bs-toggle="tab">[[mi:avatars]]</a></li>
		<li class="nav-item" role="presentation"><a class="nav-link" href="#mi-tab-players"     aria-controls="mi-tab-players"     role="tab" data-bs-toggle="tab">[[mi:players]]</a></li>
		<li class="nav-item" role="presentation"><a class="nav-link" href="#mi-tab-maintenance" aria-controls="mi-tab-maintenance" role="tab" data-bs-toggle="tab">[[mi:maintenance]]</a></li>
	</ul>

	<div class="tab-content">

		<div role="tabpanel" class="tab-pane show active" id="mi-tab-servers">
			<div class="card">
				<div class="card-body">
					<div class="form-check form-switch mb-3">
						<input id="mi-live-status" class="form-check-input" type="checkbox" checked>
						<label class="form-check-label" for="mi-live-status">[[mi:acp_live_status]]</label>
					</div>
					<div id="server-list"></div>
					<button id="mia-add-server" type="button" class="btn btn-success"><i class="fa fa-plus fa-fw"></i> [[mi:add_server]]</button>
				</div>
			</div>
		</div>

		<div role="tabpanel" class="tab-pane" id="mi-tab-settings">
			<div class="card">
				<div class="card-body">

					<form id="minecraft-integration" autocomplete="off" data-socket-get="admin.MinecraftIntegration.getSettings" data-socket-set="admin.MinecraftIntegration.saveSettings">

						<!-- IMPORT admin/partials/minecraft-integration/avatarSelectCDN.tpl -->

            <div id="avatarVariables">
						<!-- IMPORT admin/partials/minecraft-integration/avatarVariables.tpl -->
            </div>

						<div class="row input-row mb-3">
							<div class="col-12 col-sm-7 input-field">
								<label for="defaultAvatarFile" class="form-label">[[mi:default_avatar]]</label>
								<div class="d-flex align-items-center gap-3">
									<img id="defaultAvatarPreview" data-steve="{steve}" class="mi-avatar not-responsive border rounded" width="64" height="64" alt="" style="image-rendering: pixelated;">
									<div class="flex-grow-1">
										<input id="defaultAvatarFile" class="form-control mb-2" type="file" accept="image/*">
										<button id="defaultAvatarReset" type="button" class="btn btn-sm btn-outline-secondary">[[mi:default_avatar_reset]]</button>
									</div>
								</div>
								<input name="defaultAvatar" type="hidden">
							</div>
							<div class="col-sm-5 help-text" data-help="[[mi:help_default_avatar]]"></div>
						</div>

						<div class="mb-3">
							<div class="form-check">
								<input id="showPrefixes" name="showPrefixes" class="form-check-input" type="checkbox">
								<label for="showPrefixes" class="form-check-label">Show Prefixes</label>
							</div>
							<p class="form-text">Shows the prefix of a user's primary player on their posts.</p>
						</div>

						<div class="mb-3">
							<div class="form-check">
								<input id="showDisplayNames" name="showDisplayNames" class="form-check-input" type="checkbox">
								<label for="showDisplayNames" class="form-check-label">Show Display Names</label>
							</div>
							<p class="form-text">Shows the Minecraft name of a user's primary player on their posts.</p>
						</div>

						<div class="mb-3">
							<div class="form-check">
								<input id="requireLink" name="requireLink" class="form-check-input" type="checkbox">
								<label for="requireLink" class="form-check-label">Require a Linked Player to Post</label>
							</div>
							<p class="form-text">Users without a linked Minecraft player can't create topics or replies. Administrators and global moderators are exempt.</p>
						</div>

						<div class="mb-3">
							<div class="form-check">
								<input id="gameNotifications" name="gameNotifications" class="form-check-input" type="checkbox">
								<label for="gameNotifications" class="form-check-label">[[mi:game_notifications]]</label>
							</div>
							<p class="form-text">[[mi:help_game_notifications]]</p>
						</div>

						<div class="mb-3">
							<label for="maxPlayersPerUser" class="form-label">[[mi:max_players_per_user]]</label>
							<input id="maxPlayersPerUser" name="maxPlayersPerUser" class="form-control" type="number" min="0" max="1000" step="1">
							<p class="form-text">[[mi:help_max_players_per_user]]</p>
						</div>

						<div class="mb-3">
							<div class="form-check">
								<input id="allowSharedPlayers" name="allowSharedPlayers" class="form-check-input" type="checkbox">
								<label for="allowSharedPlayers" class="form-check-label">[[mi:allow_shared_players]]</label>
							</div>
							<p class="form-text">[[mi:help_allow_shared_players]]</p>
						</div>

						<div class="mb-3">
							<label for="linkableGroups" class="form-label">[[mi:linkable_groups]]</label>
							<textarea id="linkableGroups" name="linkableGroups" class="form-control" rows="3" spellcheck="false" autocomplete="off"></textarea>
							<p class="form-text">[[mi:help_linkable_groups]]</p>
							<p class="form-text mi-refused-groups hidden">[[mi:refused_groups]] <span class="mi-refused-groups-list fw-semibold"></span></p>
						</div>

						<div class="mb-3">
							<div class="form-check">
								<input id="useDefaultColors" name="useDefaultColors" class="form-check-input" type="checkbox">
								<label for="useDefaultColors" class="form-check-label">[[mi:use_default_colors]]</label>
							</div>
							<p class="form-text">[[mi:help_default_colors]]</p>
							<div class="d-flex gap-3">
								<div>
									<label for="defaultColorMOTD" class="form-label">[[mi:color_MOTD]]</label>
									<input id="defaultColorMOTD" name="defaultColorMOTD" class="form-control form-control-color" type="color">
								</div>
								<div>
									<label for="defaultColorLabels" class="form-label">[[mi:color_labels]]</label>
									<input id="defaultColorLabels" name="defaultColorLabels" class="form-control form-control-color" type="color">
								</div>
								<div>
									<label for="defaultColorText" class="form-label">[[mi:color_text]]</label>
									<input id="defaultColorText" name="defaultColorText" class="form-control form-control-color" type="color">
								</div>
							</div>
						</div>

						<div class="row input-row mb-3">
							<div class="col-12 col-sm-7 input-field">
								<label for="webChatDelay" class="form-label">[[mi:web_chat_delay]]</label>
								<input id="webChatDelay" name="webChatDelay" class="form-control" type="number" min="0" max="3600" step="any">
							</div>
							<div class="col-sm-5 help-text" data-help="[[mi:help_web_chat_delay]]"></div>
						</div>

						<div class="row input-row mb-3">
              <div class="col-12 col-sm-7 input-field">
                <label for="logLevel" class="form-label">[[mi:log_level]]</label>
                <select id="logLevel" name="logLevel" class="form-select">
                  <option value="none">None</option>
                  <option value="error">Error</option>
                  <option value="warn">Warn</option>
                  <option value="info" selected="selected">Info</option>
                  <option value="verbose">Verbose</option>
                  <option value="debug">Debug</option>
                </select>
              </div>
              <div class="col-sm-5 help-text" data-help="[[mi:help_log_level]]"></div>
            </div>

						<div>
							<button type="button" class="save btn btn-success">Save Settings</button>
						</div>

					</form>

				</div>
			</div>
		</div>

		<div role="tabpanel" class="tab-pane" id="mi-tab-users">
			<div class="card">
				<table class="table table-striped table-bordered">
					<thead>
						<tr>
							<th>User</th>
							<th>Players</th>
							<th></th>
						</tr>
					</thead>
					<tbody id="miTableUsers"></tbody>
				</table>
				<p class="form-text px-2">[[mi:help_table_users]]</p>
			</div>
		</div>

		<div role="tabpanel" class="tab-pane" id="mi-tab-avatars">
			<div class="card">
				<table class="table table-striped">
					<thead>
						<tr>
							<th>#</th>
							<th>Player Name</th>
							<th>Source</th>
							<th>Actions</th>
							<th></th>
						</tr>
					</thead>
					<tbody id="miTableAvatars"></tbody>
				</table>
			</div>
		</div>

		<div role="tabpanel" class="tab-pane" id="mi-tab-players">
			<div class="card">
				<table class="table table-striped">
					<thead>
						<tr>
							<th>UUID</th>
							<th>Player Name</th>
							<th>Prefix</th>
							<th>Play Time</th>
							<th>Last Online</th>
							<th>Actions</th>
							<th></th>
						</tr>
					</thead>
					<tbody id="miTablePlayers"></tbody>
				</table>
				<p class="form-text px-2">[[mi:help_table_players]]</p>
			</div>
		</div>

		<div role="tabpanel" class="tab-pane" id="mi-tab-maintenance">
			<div class="card">
				<table class="table table-striped">
					<tbody>
						<tr>
							<td>
								<button id="mi-btn-reset-avatars" type="button" class="btn btn-primary">Clear Avatar Cache</button>
							</td>
						</tr>
					</tbody>
				</table>
			</div>
		</div>

	</div>

</div>


<br>

<div class="alert alert-warning clearfix beg">
	<p><b>Hello!</b> I'm <a href="https://github.com/yariplus">yariplus</a>, creator of this fine plugin. If you found this plugin useful, consider supporting me by making a financial contribution using one of the services below. And thanks for using my plugins!</p>
	<div>
		<form action="https://www.paypal.com/cgi-bin/webscr" method="post" target="_top" class="pay">
			<input type="hidden" name="cmd" value="_s-xclick">
			<input type="hidden" name="hosted_button_id" value="DQP2MAQGKT7KC">
			<input type="image" src="https://www.paypalobjects.com/webstatic/en_US/btn/btn_donate_pp_142x27.png" border="0" name="submit" alt="PayPal - The safer, easier way to pay online!">
			<img alt="" border="0" src="https://www.paypalobjects.com/en_US/i/scr/pixel.gif" width="1" height="1">
		</form>
		<a href="https://www.patreon.com/yariplus">
			Support me on Patreon
		</a>
	</div>
	<p>Having trouble using this plugin? <a href="https://github.com/yariplus/nodebb-plugin-minecraft-integration/issues/new">Open an issue here.</a></p>
	<p>Interested in having me make a custom Minecraft or NodeBB plugin for you? Email me at tafike@gmail.com</p>
</div>

<br><br>

<style>

#minecraft-widgets .tooltip-inner {
	max-width: 300px;
	color: #757575;
	background: #fff;
	border: 1px #727272 solid;
	border-radius: 10px;
}

.beg .h1 {
	margin-top: 0;
	color: white;
}

.beg p {
	margin-bottom: 15px;
}

.pay {
	display: inline-block;
}

.pay input {
	border-radius: 4px;
}

.ptr {
	border-radius: 4px;
	vertical-align: baseline;
	margin-left: 5px;
	background: white none repeat scroll 0% 0%;
	padding: 5px;
	display: inline-block;
	outline: medium none;
	cursor: pointer;
	text-align: center;
	text-decoration: none;
	-webkit-border-radius: 20px;
	-moz-border-radius: 20px;
	-webkit-box-shadow: inset 1px -4px 2px rgba(0, 0, 0, 0.2)
	-moz-box-shadow: inset 1px -4px 2px rgba(0, 0, 0, 0.2);
	box-shadow: inset 1px -4px 2px rgba(0, 0, 0, 0.2);
}

</style>
