<div class="mi-link-page mx-auto py-4">
	<h1 class="h3 mb-4">Link a Minecraft player</h1>

	{{{ if expired }}}
	<div class="alert alert-warning">
		This link has expired or has already been used. Run <b>/link</b> on the Minecraft server again to get a new one.
	</div>
	<a class="btn btn-primary" href="{config.relative_path}/">Back to the forum</a>
	{{{ else }}}
	<div class="card mb-3">
		<div class="card-body d-flex align-items-center gap-3">
			<img src="{config.relative_path}/api/minecraft-integration/avatar/{player.name}/64" alt="" class="mi-link-avatar" width="48" height="48" />
			<div class="flex-grow-1 text-truncate">
				<div class="text-muted small">Minecraft player</div>
				<div class="fw-bold mi-link-player">{player.name}</div>
				<div class="text-muted small text-truncate">{player.id}</div>
			</div>
		</div>
	</div>

	{{{ if guest }}}
	<p class="mi-link-guest">{{tx("mi:link_sign_in")}}</p>
	<div class="d-flex gap-2">
		<a class="btn btn-primary mi-link-login" href="{config.relative_path}/login">{{tx("global:login")}}</a>
		<a class="btn btn-outline-primary mi-link-register" href="{config.relative_path}/register">{{tx("global:register")}}</a>
	</div>
	{{{ else }}}
	<div class="text-center mb-3"><i class="fa fa-link fa-lg text-muted" aria-hidden="true"></i></div>

	<div class="card mb-4">
		<div class="card-body d-flex align-items-center gap-3">
			{{buildAvatar(user, "48px", true)}}
			<div class="flex-grow-1 text-truncate">
				<div class="text-muted small">Forum account</div>
				<div class="fw-bold mi-link-user">{user.username}</div>
			</div>
		</div>
	</div>

	{{{ if blocked }}}
	<div class="alert alert-warning mi-link-blocked">
		{{{ if tooManyPlayers }}}{{tx("mi:link_too_many_players", maxPlayers)}}{{{ end }}}
		{{{ if playerTaken }}}{{tx("mi:link_player_taken")}}{{{ end }}}
	</div>
	<div class="d-flex gap-2">
		{{{ if tooManyPlayers }}}<a class="btn btn-primary" href="{config.relative_path}/user/{user.userslug}/minecraft">{{tx("mi:link_manage_players")}}</a>{{{ end }}}
		<a class="btn btn-outline-secondary mi-link-cancel" href="{config.relative_path}/">Back to the forum</a>
	</div>
	{{{ else }}}
	{{{ if alreadyLinked }}}
	<p class="mi-link-note">{{tx("mi:link_already_linked")}}</p>
	<div class="d-flex gap-2">
		<a class="btn btn-primary" href="{config.relative_path}/user/{user.userslug}/minecraft">{{tx("mi:link_manage_players")}}</a>
		<a class="btn btn-outline-secondary mi-link-cancel" href="{config.relative_path}/">Back to the forum</a>
	</div>
	{{{ else }}}
	<p>Link this Minecraft player to the forum account <b>{user.username}</b>? If this is not your account, cancel and log in to the right one first.</p>
	<div class="alert alert-warning mi-link-warning">{{tx("mi:link_confirm_warning")}}</div>

	{{{ if hasOtherPlayers }}}<p class="text-muted mi-link-note">{{tx("mi:link_has_other_players", linkedCount)}}</p>{{{ end }}}

	<form method="post" action="{config.relative_path}/m/link/{key}" class="d-flex gap-2">
		<input type="hidden" name="_csrf" value="{config.csrf_token}" />
		<button type="submit" class="btn btn-primary mi-link-confirm">Confirm</button>
		<a class="btn btn-outline-secondary mi-link-cancel" href="{config.relative_path}/">Cancel</a>
	</form>
	{{{ end }}}
	{{{ end }}}
	{{{ end }}}
	{{{ end }}}
</div>
