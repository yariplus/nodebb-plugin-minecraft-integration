<div class="mi-container mi-frame-wrapper position-relative" data-widget="mi-map" data-sid="{sid}" data-ratio="short" data-online="{{{ if isServerOnline }}}1{{{ else }}}0{{{ end }}}">
	<!-- The map is not loaded while the server is offline: its web server is down with it. -->
	<iframe class="mi-frame" title="{{tx("mi:widget_server_map")}}" data-src="{mapuri}" {{{ if isServerOnline }}}src="{mapuri}"{{{ end }}} data-height-ratio="2"></iframe>
	<div class="mi-map-offline position-absolute top-0 start-0 w-100 h-100 text-center p-3 bg-body-secondary text-secondary" {{{ if isServerOnline }}}hidden{{{ end }}}>
		{{tx("mi:map_offline")}}
	</div>
	<button type="button" class="mi-map-reload btn btn-sm btn-light position-absolute top-0 end-0 m-1" title="{{tx("mi:map_reload")}}" aria-label="{{tx("mi:map_reload")}}"><i class="fa fa-rotate-right"></i></button>
</div>
