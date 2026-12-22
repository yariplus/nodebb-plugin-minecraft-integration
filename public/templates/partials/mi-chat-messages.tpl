{{{ each chats }}}
<div class="mi-chat-message d-flex align-items-start gap-2 mb-1{{{ if ./isBroadcast }}} mi-chat-broadcast{{{ end }}}{{{ if ./isWeb }}} mi-chat-web{{{ end }}}" data-type="{./type}" data-cid="{./cid}">
  {{{ if showAvatars }}}
  <span class="mi-chat-avatar flex-shrink-0">
    {{{ if ./isPlayer }}}<img src="{config.relative_path}/api/minecraft-integration/sid/{sid}/avatar/{./name}/24" alt="" class="mi-avatar not-responsive" width="24" height="24" data-uuid="{./id}">{{{ end }}}
    {{{ if ./isWeb }}}{{{ if ./user }}}<a href="{config.relative_path}/user/{./user.userslug}">{{buildAvatar(./user, "24px", true)}}</a>{{{ end }}}{{{ end }}}
    {{{ if ./isBroadcast }}}<i class="fa fa-bullhorn text-secondary" style="width:24px;text-align:center"></i>{{{ end }}}
  </span>
  {{{ end }}}
  <div class="mi-chat-body flex-grow-1 text-break">
    {{{ if ./name }}}<strong class="mi-chat-name">{{{ if ./isWeb }}}{{{ if ./user }}}<a href="{config.relative_path}/user/{./user.userslug}">{./name}</a>{{{ else }}}{./name}{{{ end }}}{{{ else }}}{./name}{{{ end }}}</strong>{{{ if ./isWeb }}} <i class="fa fa-globe text-secondary" title="{{tx("mi:chat_from_web")}}"></i>{{{ end }}}{{{ end }}}
    {{{ if showTimes }}}{{{ if ./time }}}<span class="mi-chat-time text-secondary small timeago" title="{./time}"></span>{{{ end }}}{{{ end }}}
    <div class="mi-chat-text"><bdi>{{./html}}</bdi></div>
  </div>
</div>
{{{ end }}}
