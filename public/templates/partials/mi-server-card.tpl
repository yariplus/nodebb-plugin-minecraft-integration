<div data-mi-part="motd">{{{ if motd }}}<p class="mi-server-motd">{{motd}}</p>{{{ end }}}</div>

<table class="table mb-3">
	<tbody>
		<tr>
			<td class="fw-semibold">{{tx("mi:status")}}</td>
			<td data-mi-part="status">
				{{{ if isServerOnline }}}
				<i class="fa fa-check-circle text-success"></i> <strong class="text-success">{{tx("mi:online")}}</strong>
				({onlinePlayers}/{maxPlayers})
				{{{ else }}}
				<i class="fa fa-exclamation-circle text-danger"></i> <strong class="text-danger">{{tx("mi:offline")}}</strong>
				{{{ end }}}
			</td>
		</tr>
		<tr>
			<td class="fw-semibold">{{tx("mi:server_address")}}</td>
			<td>
				<span class="mi-serveraddress">{{address}}</span>
				<button type="button" class="btn btn-link p-0 align-baseline mi-serveraddresscopy" data-clipboard-text="{{address}}" title="{{tx("mi:copy_address")}}" aria-label="{{tx("mi:copy_address")}}"><i class="fa fa-copy"></i></button>
			</td>
		</tr>
		<tr{{{ if !version }}} hidden{{{ end }}}>
			<td class="fw-semibold">{{tx("mi:version")}}</td>
			<td data-mi-part="version">{{version}}</td>
		</tr>
	</tbody>
</table>

<div data-mi-part="players">
{{{ if players.length }}}
<h2 class="fs-5 fw-semibold">{{tx("mi:players")}}</h2>
<div class="mi-server-players d-flex flex-wrap gap-2 mb-3">
	{{{ each players }}}
	<span class="mi-server-player d-inline-flex align-items-center gap-1{{{ if players.afk }}} mi-afk{{{ end }}}">
		<img src="{config.relative_path}/api/minecraft-integration/{{{ if players.pocket }}}pocketavatar{{{ else }}}sid/{sid}/avatar{{{ end }}}/{players.name}/64" alt="" class="mi-avatar not-responsive" width="24" height="24">
		<bdi>{{players.name}}</bdi>{{{ if players.afk }}} <span class="opacity-75">({{tx("mi:afk")}})</span>{{{ end }}}
	</span>
	{{{ end }}}
</div>
{{{ end }}}
</div>

<div data-mi-part="plugins">
{{{ if pluginList.length }}}
<h2 class="fs-5 fw-semibold">{{tx("mi:plugin_list")}}</h2>
<ul class="mi-server-plugins list-unstyled mb-0">
	{{{ each pluginList }}}
	<li>{{pluginList.name}} <span class="text-muted">{{pluginList.version}}</span></li>
	{{{ end }}}
</ul>
{{{ end }}}
</div>
