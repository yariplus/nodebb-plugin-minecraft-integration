<div class="mi-ranks-page" data-sid="{sid}">
	<h1 class="fs-4 fw-semibold mb-3">{{tx("mi:server_groups")}}</h1>

	{{{ if !hasRanks }}}
	<p class="text-muted">{{tx("mi:no_server_groups")}}</p>
	{{{ end }}}

	{{{ each ranks }}}
	<div class="card mb-3">
		<div class="card-header">
			<span class="fw-semibold">{ranks.name}</span>
			<span class="text-muted">({ranks.memberCount})</span>
		</div>
		{{{ if ranks.members.length }}}
		<div class="card-body d-flex flex-wrap gap-3">
			{{{ each ranks.members }}}
			<span class="d-inline-flex align-items-center gap-1">
				<img src="{config.relative_path}/api/minecraft-integration/{{{ if ranks.members.name }}}sid/{sid}/avatar/{ranks.members.name}/64{{{ else }}}default-avatar{{{ end }}}" alt="" class="mi-avatar not-responsive" width="24" height="24" loading="lazy">
				<bdi>{{{ if ranks.members.name }}}{ranks.members.name}{{{ else }}}{ranks.members.id}{{{ end }}}</bdi>
			</span>
			{{{ end }}}
		</div>
		{{{ end }}}
	</div>
	{{{ end }}}
</div>
