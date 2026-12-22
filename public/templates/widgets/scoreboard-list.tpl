<div class="mi-container"
	data-sid="{sid}"
	data-widget="mi-scoreboard-list">

  <!-- BEGIN players -->
  <div class="mi-row">
    <img class="mi-avatar-left mi-avatar not-responsive"
      src="{config.relative_path}/api/minecraft-integration/{{{ if players.name }}}sid/{sid}/avatar/{players.name}/64{{{ else }}}default-avatar{{{ end }}}"
      title="{players.label}"
      alt="{players.label}"
      data-uuid="{players.id}"
      data-bs-toggle="tooltip"
      data-bs-placement="top"
      rel="tooltip"
      style="width:32px;height:32px;">
    <div class="bar" style="{{{ if colorBar }}}background-color:{colorBar};{{{ end }}}">
      <span class="score" style="{{{ if useColors }}}color:{colorText};{{{ end }}}">{players.score}</span>
      <div class="tally" style="{{{ if colorTally }}}background-color:{colorTally};{{{ end }}}" data-score="{players.score}"></div>
    </div>
  </div>
  <!-- END players -->

</div>
