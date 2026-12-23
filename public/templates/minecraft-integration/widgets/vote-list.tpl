<div class="mi-container"
	data-sid="{sid}"
	data-widget="mi-vote-list">

	<table class="table widget-table">
		<tbody>
			<!-- BEGIN services -->
			<tr>
				<td style="vertical-align:middle;overflow-wrap:anywhere">
					<span>{services.name}</span>
				</td>
				<td style="vertical-align:middle;width:1px;">
					<a href="{services.url}" target="_blank" rel="noopener" class="mi-btn-vote btn btn-sm {{{ if services.voted }}}btn-outline-success{{{ else }}}btn-success{{{ end }}}" data-service="{services.service}">{{{ if services.voted }}}<i class="fa fa-check"></i> {{tx("mi:voted_today")}}{{{ else }}}{{tx("mi:vote")}}{{{ end }}}</a>
				</td>
			</tr>
			<!-- END services -->
		</tbody>
	</table>

</div>
