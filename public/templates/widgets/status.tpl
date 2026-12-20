<div class="mi-container"
	data-widget="mi-status"
	data-sid="{sid}"
	data-pocket="{pocket}">

	<table class="table widget-table">

		<tbody>
			<!-- IF showMOTD -->
			<tr>
				<td class="td-label" colspan="2">
					<span style="color:{colorMOTD}">{{motd}}</span>
				</td>
			</tr>
			<!-- ENDIF showMOTD -->

			<tr>
				<td class="td-label">
					<span style="color:{colorLabels}">
						<strong>{{tx("mi:status")}}</strong>
					</span>
				</td>
				<td>
					<span style="color:{colorText}">

						<i class="mc-statusicon fa {{{ if isServerOnline }}}fa-check-circle text-success{{{ else }}}fa-exclamation-circle text-danger{{{ end }}}" aria-hidden="true"></i>

						<strong>
							<span class="mc-statustext

								<!-- IF isServerOnline -->
									text-success
								<!-- ENDIF isServerOnline -->
								<!-- IF !isServerOnline -->
									text-danger
								<!-- ENDIF !isServerOnline -->

							"><!-- IF isServerOnline -->Online<!-- ENDIF isServerOnline --><!-- IF !isServerOnline -->Offline<!-- ENDIF !isServerOnline --></span>
						</strong>

						<!-- IF showPlayerCount -->
						<span class="mc-playercount">
							(<span class="online-players">{onlinePlayers}</span>/<span class="max-players">{maxPlayers}</span>)
						</span>
						<!-- ENDIF showPlayerCount -->

						<i class="fa fa-circle-info text-secondary has-tooltip mi-status-source" data-bs-placement="top" title="{{tx("mi:status_from_ping")}}" aria-label="{{tx("mi:status_from_ping")}}" {{{ if !fromPing }}}hidden{{{ end }}}></i>

					</span>
				</td>
			</tr>

			<!-- BEGIN customafterstatus -->
			<tr>
				<td class="td-label">
					<span style="color:{colorLabels}">
						<strong>{customafterstatus.label}</strong>
					</span>
				</td>
				<td>
					<span style="color:{colorText}">
						{customafterstatus.text}
					</span>
				</td>
			</tr>
			<!-- END customafterstatus -->

			{{{ if isProxy }}}
			<tr>
				<td class="td-label">
					<span style="color:{colorLabels}">
						<strong>{{tx("mi:proxy_servers")}}</strong>
					</span>
				</td>
				<td>
					<ul class="list-unstyled mb-0 mi-proxy-servers" style="color:{colorText}">
						{{{ each servers }}}
						<li class="ps-3" data-server="{./name}"><span class="mi-proxy-server-name">{./name}</span>{{{ if !./uncounted }}} <span class="text-secondary">(<span class="mi-proxy-server-players">{./players}</span>)</span>{{{ end }}}{{{ if ./tps }}} <span class="text-secondary mi-proxy-server-tps" title="{./map}">TPS {./tps}</span>{{{ end }}}</li>
						{{{ end }}}
					</ul>
				</td>
			</tr>
			{{{ end }}}

			<tr>
				<td class="td-label">
					<span style="color:{colorLabels}">
						<strong>Address</strong>
					</span>
				</td>
				<td>
					<span class="mi-serveraddress" style="color:{colorText}">{address}</span>
					<button type="button" class="btn btn-link p-0 align-baseline mi-serveraddresscopy" data-clipboard-text="{address}" title="{{tx("mi:copy_address")}}" aria-label="{{tx("mi:copy_address")}}"><i class="fa fa-copy"></i></button>
				</td>
			</tr>

			<!-- IF showVersion -->
			<tr>
				<td class="td-label">
					<span style="color:{colorLabels}">
						<strong>Version</strong>
					</span>
				</td>
				<td>
					<span style="color:{colorText}">
						{version}
						<!-- IF hasPlugins -->&nbsp;<button type="button" class="btn btn-link p-0 align-baseline text-info mi-plugins-button" data-popover="mi-plugin-popover" data-mi-list="mi-plugin-list" data-bs-title="{{tx("mi:plugin_list")}}" data-bs-placement="bottom" aria-label="{{tx("mi:plugin_list")}}"><i class="fa fa-plug" aria-hidden="true"></i></button><template class="mi-plugin-list"><ul class="list-unstyled mb-0 table-plugin-list">{{{ each pluginList }}}<li>{pluginList.name}</li>{{{ end }}}</ul></template><!-- ENDIF hasPlugins -->
						<!-- IF hasMods -->&nbsp;<button type="button" class="btn btn-link p-0 align-baseline text-danger mi-mods-button" data-popover="mi-mod-popover" data-mi-list="mi-mod-list" data-bs-title="{{tx("mi:mod_list")}}" data-bs-placement="bottom" aria-label="{{tx("mi:mod_list")}}"><i class="fa fa-gavel" aria-hidden="true"></i></button><template class="mi-mod-list"><ul class="list-unstyled mb-0 table-mod-list">{{{ each modList }}}<li>{modList.name}{{{ if modList.version }}} <span class="text-muted">{modList.version}</span>{{{ end }}}</li>{{{ end }}}</ul></template><!-- ENDIF hasMods -->
					</span>
				</td>
			</tr>
			<!-- ENDIF showVersion -->

			<!-- IF showAvatars -->
			<tr>
				<td class="mi-avatars" colspan="2"><!-- IMPORT partials/playerAvatars.tpl --></td>
			</tr>
			<!-- ENDIF showAvatars -->

		</tbody>
	</table>
	<!-- IF mapshow -->
	<iframe class="mi-iframe" src="{uri}" title="{{tx("mi:widget_server_map")}}" data-height-ratio="2"></iframe>
	<!-- ENDIF mapshow -->
	<!-- IF mapshowlarge -->
	<a class="mi-map-open d-inline-block mt-1" href="{fullMapUri}" target="_blank" rel="noopener noreferrer"><i class="fa fa-up-right-from-square"></i> {{tx("mi:map_open")}}</a>
	<!-- ENDIF mapshowlarge -->
</div>
