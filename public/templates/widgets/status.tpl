<div class="mi-container"
	data-widget="mi-status"
	data-sid="{sid}"
	data-pocket="{pocket}"
	data-colors="{useColors}"
	data-color-start="{colorStart}"
	data-color-end="{colorEnd}"
	data-border="{border}">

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
						<strong>[[mi:status]]</strong>
					</span>
				</td>
				<td>
					<span style="color:{colorText}">

						<a class="mc-statusicon fa has-tooltip

							<!-- IF isServerOnline -->
								fa-check-circle text-success
							<!-- ENDIF isServerOnline -->
							<!-- IF !isServerOnline -->
								fa-exclamation-circle text-danger
							<!-- ENDIF !isServerOnline -->

						" data-bs-placement="top" title="Last ping received {humanPing}"></a>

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

						<i class="fa fa-circle-info text-secondary has-tooltip mi-status-source" data-bs-placement="top" title="[[mi:status_from_ping]]" aria-label="[[mi:status_from_ping]]" {{{ if !fromPing }}}hidden{{{ end }}}></i>

						<!-- IF isServerRestarting -->
							<a class="fa fa-question-circle text-info has-tooltip" data-bs-placement="top" title="Pinged server at {serverIP}:{serverPort}"></a>&nbsp;<strong><span class="text-info">Restarting</span></strong>
						<!-- ENDIF isServerRestarting -->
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
						<strong>[[mi:proxy_servers]]</strong>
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
					<button type="button" class="btn btn-link p-0 align-baseline mi-serveraddresscopy" data-clipboard-text="{address}" title="[[mi:copy_address]]" aria-label="[[mi:copy_address]]"><i class="fa fa-copy"></i></button>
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
						<!-- IF hasPlugins -->&nbsp;<a class="fa fa-plug text-info" data-popover="plugin-list" data-mi-list="mi-plugin-list" data-bs-title="[[mi:plugin_list]]" data-bs-placement="bottom"></a><template class="mi-plugin-list"><ul class="list-unstyled mb-0 table-plugin-list">{{{ each pluginList }}}<li>{pluginList.name}</li>{{{ end }}}</ul></template><!-- ENDIF hasPlugins -->
						<!-- IF hasMods -->&nbsp;<a class="fa fa-gavel text-danger" data-popover="mod-list" data-mi-list="mi-mod-list" data-bs-title="[[mi:mod_list]]" data-bs-placement="bottom"></a><template class="mi-mod-list"><ul class="list-unstyled mb-0 table-mod-list">{{{ each modList }}}<li>{modList.name}{{{ if modList.version }}} <span class="text-muted">{modList.version}</span>{{{ end }}}</li>{{{ end }}}</ul></template><!-- ENDIF hasMods -->
						<!-- IF hasModPack -->&nbsp;<a class="fa fa-gift" data-popover="mod-list" data-bs-title="[[mi:mod_pack_info]]" data-bs-placement="bottom"></a><!-- ENDIF hasModPack -->
						<!-- IF hasSponge -->&nbsp;<a class="fa fa-life-ring" data-popover="mod-list" data-bs-title="[[mi:sponge_mods]]" data-bs-placement="bottom"></a><!-- ENDIF hasSponge -->
						<!-- IF hasBungeecord -->&nbsp;<a class="fa fa-arrows-alt" data-popover="mod-list" data-bs-title="[[mi:hub_list]]" data-bs-placement="bottom"></a><!-- ENDIF hasBungeecord -->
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
	<iframe class="mi-iframe" src="{uri}" data-height-ratio="2"></iframe>
	<!-- ENDIF mapshow -->
	<!-- IF mapURI -->
	<!-- IMPORT partials/modalMap.tpl -->
	<!-- ENDIF mapURI -->
</div>
