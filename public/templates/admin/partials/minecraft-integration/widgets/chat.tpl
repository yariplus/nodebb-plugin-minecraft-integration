<!-- IMPORT admin/partials/minecraft-integration/widgets/partials/server-select.tpl -->

<div class="mb-3">
  <label class="form-label">[[mi:chat_amount]]</label>
  <input type="number" class="form-control" name="amount" min="1" max="200" placeholder="15">
</div>

<div class="mb-3">
  <label class="form-label">[[mi:chat_height]]</label>
  <input type="number" class="form-control" name="height" min="60" max="800" placeholder="200">
</div>

<div class="form-check mb-3">
  <input class="form-check-input" type="checkbox" name="hideAvatars">
  <label class="form-check-label">[[mi:chat_hide_avatars]]</label>
</div>

<div class="form-check mb-3">
  <input class="form-check-input" type="checkbox" name="hideTimes">
  <label class="form-check-label">[[mi:chat_hide_times]]</label>
</div>

<div class="form-check mb-3">
  <input class="form-check-input" type="checkbox" name="hideBroadcasts">
  <label class="form-check-label">[[mi:chat_hide_broadcasts]]</label>
</div>
