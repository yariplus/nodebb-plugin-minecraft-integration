<!-- IMPORT partials/account/header.tpl -->

<h3 class="fw-semibold fs-5 mb-3">{{tx("mi:account_heading")}}</h3>

{{{ if hasPlayers }}}
<div class="table-responsive">
	<table class="table table-striped align-middle mi-players-table">
		<thead>
			<tr>
				<th class="mi-no-wrap"><span class="visually-hidden">{{tx("mi:primary_player")}}</span></th>
				<th>{{tx("mi:account_player")}}</th>
				{{{ if showPrefix }}}<th>{{tx("mi:account_prefix")}}</th>{{{ end }}}
				{{{ if showPlaytime }}}<th>{{tx("mi:account_playtime")}}</th>{{{ end }}}
				{{{ if showLastOnline }}}<th>{{tx("mi:account_last_online")}}</th>{{{ end }}}
				{{{ if isSelf }}}<th>{{tx("mi:account_actions")}}</th>{{{ end }}}
			</tr>
		</thead>
		<tbody id="miTablePlayers">
			{{{ each players }}}
			<tr data-uuid="{./id}">
				<td class="mi-no-wrap">{{{ if ./isPrimary }}}<i class="fa fa-star mi-text-primary" title="{{tx("mi:primary_player")}}" aria-hidden="true"></i><span class="visually-hidden">{{tx("mi:primary_player")}}</span>{{{ end }}}</td>
				<td class="mi-player-cell">
					<img src="{config.relative_path}/api/minecraft-integration/{{{ if ./name }}}avatar/{./name}/64{{{ else }}}default-avatar{{{ end }}}" alt="" class="mi-avatar not-responsive me-2" width="32" height="32">
					<div>
						<span class="mi-player-name">{./name}</span>
						<span class="mi-player-id d-block small text-muted" role="button" tabindex="0" title="{{tx("mi:copy_id")}}" data-clipboard-text="{./id}">{./id}</span>
					</div>
				</td>
				{{{ if showPrefix }}}<td{{{ if ./prefix }}} data-label="{{tx("mi:account_prefix")}}"{{{ end }}}><span class="mi-prefix">{{./prefix}}</span></td>{{{ end }}}
				{{{ if showPlaytime }}}<td{{{ if ./playtime }}} data-label="{{tx("mi:account_playtime")}}"{{{ end }}}>{./playtime}</td>{{{ end }}}
				{{{ if showLastOnline }}}<td{{{ if ./lastonline }}} data-label="{{tx("mi:account_last_online")}}"{{{ end }}}>{{{ if ./lastonline }}}<span class="timeago" title="{./lastonline}"></span>{{{ end }}}</td>{{{ end }}}
				{{{ if isSelf }}}
				<td class="mi-player-actions">
					<button type="button" class="btn btn-link btn-sm p-0 mi-btn-unlink-player">{{tx("mi:account_unlink")}}</button>
					{{{ if !./isPrimary }}} | <button type="button" class="btn btn-link btn-sm p-0 mi-btn-make-player-primary">{{tx("mi:account_make_primary")}}</button>{{{ end }}}
				</td>
				{{{ end }}}
			</tr>
			{{{ end }}}
		</tbody>
	</table>
</div>
{{{ else }}}
<div class="alert alert-warning">{{tx("mi:account_no_players")}}</div>
{{{ end }}}

{{{ if isSelf }}}
<div class="alert alert-info">
	{{tx("mi:account_link_help")}}
	{{{ if hasManyPlayers }}}{{tx("mi:primary_player_help")}}{{{ end }}}
</div>
{{{ end }}}

<!-- IMPORT partials/account/footer.tpl -->
