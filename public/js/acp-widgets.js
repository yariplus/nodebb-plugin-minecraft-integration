/* globals config, socket, $ */

(() => {
  // The widgets this plugin registers, see lib/widgets.js. Each has a title
  // preview and a Preview button in the widget editor.
  const WIDGETS = [
    'mi-chat',
    'mi-map',
    'mi-ping-graph',
    'mi-players-graph',
    'mi-players-grid',
    'mi-status',
    'mi-top-graph',
    'mi-top-list',
    'mi-scoreboard-list',
    'mi-tps-graph',
    'mi-vote-list',
  ]

  const isOurs = widget => WIDGETS.indexOf(widget) !== -1

  // The text of some HTML, without running anything in it.
  const toText = html => new DOMParser().parseFromString(String(html || ''), 'text/html').body.textContent || ''

  // Minecraft format codes, such as "§a". A capital after an & is text, as in
  // "R&D".
  const stripFormatCodes = text => String(text || '')
    .replace(/(\\u00A7|§)x((\\u00A7|§)[0-9a-f]){6}|&x(&[0-9a-f]){6}|[&§]#[0-9a-f]{6}/gi, '')
    .replace(/(\\u00A7|§)[0-9a-fk-orA-FK-OR]|&[0-9a-fk-or]/g, '')

  $(window).on('action:ajaxify.end', function (event, data) {
    const url = data.url.split('?')[0].split('#')[0]

    if (url !== 'admin/extend/widgets') return

    // ID for tracking widgets.
    let wid = 0

    // Do widget pre-init for existing widgets.
    // TEMP:
    // Since the loading is asynchronous, I poll for 5 seconds.
    let tries = 0
    const preinit = function () {
      $('.widget-area >:not([data-mi-wid])').each(load)
      if (++tries < 50) setTimeout(preinit, 100)
    }
    preinit()

    // Assign an id to each widget, and call init if it's a Minecraft Integration widget.
    function load (i, el) {
      const $el = $(el)

      if (isOurs($el.data('widget'))) {
        $el.attr('data-mi-wid', ++wid)
        initPanel($el)
      } else {
        $el.attr('data-mi-wid', 0)
      }
    }

    // The name and MOTD of the chosen server, as text, for the title.
    function loadServer ($panel) {
      const sid = $panel.find('>.card-body [name="sid"]').val() || '0'

      if ($panel.data('mi-sid') === sid) return formatTitle($panel)

      $panel.data('mi-sid', sid)
      $panel.data('motd', '')
      $panel.data('name', '')

      $.get(config.relative_path + '/api/minecraft-integration/sid/' + encodeURIComponent(sid) + '?v=' + config['cache-buster'], function (server) {
        // Another server was chosen meanwhile.
        if ($panel.data('mi-sid') !== sid) return

        $panel.data('name', server ? toText(server.serverName) : '')
        $panel.data('motd', server ? toText(server.motd) : '')
      }).always(function () {
        formatTitle($panel)
      })
    }

    // Shows the widget's title, with {{motd}} and {{name}} filled in as the
    // forum does, after the widget's name.
    function formatTitle ($panel) {
      const $title = $panel.find('>.card-header strong')
      const widgetName = $title.text().split(' - ')[0]
      let title = $panel.find('>.card-body [name="title"]').val()

      if (!title) return $title.text(widgetName)

      // The name and MOTD have no format codes any more.
      title = stripFormatCodes(title).replace(/\{\{(motd|name)\}\}/g, (match, field) => $panel.data(field) || '')

      $title.text(widgetName + ' - ' + title)
    }

    function initPanel ($panel) {
      const $body = $panel.find('>.card-header').next()
      const $server = $body.find('[name="sid"]')

      if (!$server.val()) $server.val('0')

      loadServer($panel)
      addPreview($body)
    }

    // How many times each widget's preview was asked for.
    const previews = new WeakMap()

    // A Preview button under the widget's settings. It shows the widget as
    // it would look with the settings in the form, saved or not.
    function addPreview ($body) {
      if ($body.find('.mi-widget-preview').length) return

      const $preview = $('<div class="mi-widget-preview mt-3 pt-3 border-top">' +
        '<button type="button" class="btn btn-sm btn-outline-primary mi-widget-preview-btn"><i class="fa fa-eye"></i> <span></span></button>' +
        '<div class="mi-widget-preview-pane card mt-2 d-none"><div class="card-header d-none"></div><div class="card-body p-0"></div></div>' +
        '<p class="mi-widget-preview-empty form-text d-none"></p></div>')

      require(['translator'], function (translator) {
        translator.translate('[[mi:preview]]', function (text) { $preview.find('.mi-widget-preview-btn span').text(text) })
        translator.translate('[[mi:preview_empty]]', function (text) { $preview.find('.mi-widget-preview-empty').text(text) })
      })

      $body.append($preview)
    }

    function showPreview ($panel) {
      const $preview = $panel.find('.mi-widget-preview')
      const data = {}

      // The same fields NodeBB saves for the widget. Scoped to this
      // widget's own fields, not the preview's.
      $panel.find('>.card-body').find('input[name], select[name], textarea[name]').each(function () {
        const $field = $(this)

        if ($field.closest('.mi-widget-preview').length) return
        if ($field.is(':checkbox, :radio') && !$field.prop('checked')) return

        data[$field.attr('name')] = String($field.val() === null ? '' : $field.val())
      })

      const asked = (previews.get($preview[0]) || 0) + 1
      previews.set($preview[0], asked)

      socket.emit('admin.MinecraftIntegration.previewWidget', { widget: $panel.data('widget'), data: data }, function (err, result) {
        // Asked for again meanwhile, maybe with other settings.
        if (previews.get($preview[0]) !== asked) return

        const $pane = $preview.find('.mi-widget-preview-pane')
        const $empty = $preview.find('.mi-widget-preview-empty')

        if (err) {
          $pane.addClass('d-none')
          return $empty.removeClass('d-none').text(err.message)
        }

        const html = (result && result.html) || ''

        $pane.toggleClass('d-none', !html)
        $empty.toggleClass('d-none', !!html)
        $pane.find('.card-header').toggleClass('d-none', !(result && result.title)).text((result && result.title) || '')
        $pane.find('.card-body').html(html)
        $pane.find('.mi-container').each(function () { window.miSetAvatarBorders($(this)) })
      })
    }

    // Bound once, here, rather than on each panel: NodeBB's "Clone widgets
    // from" copies a panel with its handlers, which would then change the
    // panel they were made for.
    const onPanel = handle => function () {
      const $panel = $(this).closest('[data-widget]')
      if (isOurs($panel.data('widget'))) handle($panel)
    }

    $('.widget-area')
      .on('input', '[name="title"]', onPanel(formatTitle))
      .on('change', '[name="sid"]', onPanel(loadServer))
      .on('click', '.mi-widget-preview-btn', onPanel(showPreview))

    // Init widget panels on drop.
    $('.widget-area').on('mouseup', '> .card > .card-header', function (e) {
      const $heading = $(this)
      const $panel = $heading.parent()

      // Don't init the widget if delete was pressed.
      if ($panel.is('.ui-sortable-helper') || $(e.target).closest('.delete-widget').length) return

      // Only init Minecraft Integration widgets.
      if (isOurs($panel.data('widget'))) initPanel($panel)
    })
  })
})()
