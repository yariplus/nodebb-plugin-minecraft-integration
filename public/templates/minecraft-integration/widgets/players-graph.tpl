<div class="mi-container mi-chart-wrapper" data-widget="mi-players-graph" data-sid="{sid}" data-range="{range}" data-unit="{unit}" data-points="{points}"{{{ if lineColor }}} style="--mi-chart-color: {lineColor};{{{ if textColor }}} --mi-chart-label: {textColor};{{{ end }}}"{{{ end }}}>
	{{{ if ranges.length }}}
	<div class="mi-chart-ranges btn-group btn-group-sm" role="group" aria-label="{{tx("mi:graph_range")}}">
		{{{ each ranges }}}
		<button type="button" class="btn btn-outline-secondary{{{ if ./selected }}} active{{{ end }}}" data-range="{./minutes}" aria-pressed="{{{ if ./selected }}}true{{{ else }}}false{{{ end }}}">{{{ if ./hours }}}{{tx("mi:graph_range_short_hours", ./hours)}}{{{ else }}}{{tx("mi:graph_range_short_minutes", ./minutes)}}{{{ end }}}</button>
		{{{ end }}}
	</div>
	{{{ end }}}
	<div class="mi-chart-body">
		{{svg}}
		{{table}}
		<div class="mi-chart-tooltip" hidden></div>
	</div>
</div>
