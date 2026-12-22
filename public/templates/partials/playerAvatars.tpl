<!-- BEGIN players -->
<img src="{config.relative_path}/api/minecraft-integration/{{{ if pocket }}}pocketavatar{{{ else }}}sid/{sid}/avatar{{{ end }}}/{players.name}/64" title="{players.name}{{{ if players.afk }}} ({{tx("mi:afk")}}){{{ end }}}" alt="{players.name}" data-bs-placement="top" data-bs-toggle="tooltip" rel="tooltip" loading="lazy" class="mi-avatar not-responsive{{{ if players.afk }}} mi-afk{{{ end }}}" data-uuid="{players.id}">
<!-- END players -->
