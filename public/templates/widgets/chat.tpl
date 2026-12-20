<div class="mi-container" data-widget="mi-chat" data-sid="{sid}" data-avatars="{{{ if showAvatars }}}1{{{ else }}}0{{{ end }}}" data-times="{{{ if showTimes }}}1{{{ else }}}0{{{ end }}}" data-broadcasts="{{{ if showBroadcasts }}}1{{{ else }}}0{{{ end }}}">
  <div class="mi-chat-box" style="height: {height}px" role="log" aria-live="polite">
    <!-- IMPORT partials/mi-chat-messages.tpl -->
  </div>
  <!-- IF user.hasplayers -->
  <div class="input-group input-group-sm">
    <input type="text" class="form-control" placeholder="{{tx("mi:chat_placeholder")}}" aria-label="{{tx("mi:chat_placeholder")}}" maxlength="256">
    <button class="btn btn-success" type="button">{{tx("mi:send")}}</button>
  </div>
  <!-- ENDIF user.hasplayers -->
</div>
