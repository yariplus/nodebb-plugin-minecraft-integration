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
				<!-- IMPORT partials/mi-server-card.tpl -->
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
