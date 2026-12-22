<div data-widget-area="header">
	{{{ each widgets.header }}}
	{{widgets.header.html}}
	{{{ end }}}
</div>

<div class="row flex-fill py-2 mi-server-page" data-sid="{sid}">
	<div class="{{{ if widgets.sidebar.length }}}col-lg-9 col-sm-12{{{ else }}}col-lg-12{{{ end }}}">
		<div class="card mb-3">
			<div class="card-header">
				<h1 class="fs-4 fw-semibold mb-0">{{serverName}}</h1>
			</div>
			<div class="card-body">
				{{{ if !hasStatus }}}
				<p class="text-muted mb-0">{{tx("mi:no_server_data")}}</p>
				{{{ else }}}
				{{{ if motd }}}<p class="mi-server-motd">{{motd}}</p>{{{ end }}}

				<table class="table mb-3">
					<tbody>
						<tr>
							<td class="fw-semibold">{{tx("mi:status")}}</td>
							<td>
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
						{{{ if version }}}
						<tr>
							<td class="fw-semibold">{{tx("mi:version")}}</td>
							<td>{{version}}</td>
						</tr>
						{{{ end }}}
					</tbody>
				</table>

				{{{ if players.length }}}
				<h2 class="fs-5 fw-semibold">{{tx("mi:players")}}</h2>
				<div class="mi-server-players d-flex flex-wrap gap-2 mb-3">
					{{{ each players }}}
					<span class="d-inline-flex align-items-center gap-1{{{ if players.afk }}} mi-afk{{{ end }}}">
						<img src="{config.relative_path}/api/minecraft-integration/sid/{sid}/avatar/{players.name}/64" alt="" class="mi-avatar not-responsive" width="24" height="24">
						<bdi>{{players.name}}</bdi>{{{ if players.afk }}} <span class="text-secondary">({{tx("mi:afk")}})</span>{{{ end }}}
					</span>
					{{{ end }}}
				</div>
				{{{ end }}}

				{{{ if pluginList.length }}}
				<h2 class="fs-5 fw-semibold">{{tx("mi:plugin_list")}}</h2>
				<ul class="mi-server-plugins list-unstyled mb-0">
					{{{ each pluginList }}}
					<li>{{pluginList.name}} <span class="text-muted">{{pluginList.version}}</span></li>
					{{{ end }}}
				</ul>
				{{{ end }}}
				{{{ end }}}
			</div>
		</div>
	</div>

	<div data-widget-area="sidebar" class="col-lg-3 col-sm-12 {{{ if !widgets.sidebar.length }}}hidden{{{ end }}}">
		{{{ each widgets.sidebar }}}
		{{widgets.sidebar.html}}
		{{{ end }}}
	</div>
</div>

<div data-widget-area="footer">
	{{{ each widgets.footer }}}
	{{widgets.footer.html}}
	{{{ end }}}
</div>
