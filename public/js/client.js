/* globals app, ajaxify, config, requirejs, socket, $ */

$(() => {
  console.log('Loading Minecraft Integration...')

  const servers = {}
  // app.alertError/app.alertSuccess were removed from NodeBB; use the alerts module.
  const alertError = message => require(['alerts'], alerts => alerts.error(message))
  const alertSuccess = message => require(['alerts'], alerts => alerts.success(message))

  // Copy-to-clipboard for elements carrying data-clipboard-text. The text
  // being copied is selected, so it shows what was copied, and so it can be
  // copied by hand where the browser allows neither way below. The
  // clipboard API needs HTTPS.
  function copyText (el) {
    const text = $(el).attr('data-clipboard-text')
    if (!text) return

    const $shown = $(el).is('.mi-serveraddresscopy') ? $(el).siblings('.mi-serveraddress') : $(el)
    const selection = window.getSelection()
    const range = document.createRange()

    range.selectNodeContents($shown[0])
    selection.removeAllRanges()
    selection.addRange(range)

    const copied = () => alertSuccess('[[mi:copied]]')
    const byHand = () => require(['alerts'], alerts => alerts.alert({ type: 'info', message: '[[mi:copy_by_hand]]', timeout: 3000 }))

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(copied, byHand)
    } else {
      let ok = false
      try { ok = document.execCommand('copy') } catch (e) {}
      ok ? copied() : byHand()
    }
  }

  $(document).on('click', '.mi-player-id, .mi-serveraddresscopy', function () {
    copyText(this)
  })

  // The player id is a span acting as a button; the address one is a button.
  $(document).on('keydown', '.mi-player-id', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    copyText(this)
  })

  let charts = []

  function log (memo, object) {
    if (!(config.MinecraftIntegration && config.MinecraftIntegration.debug)) return

    if (typeof memo === 'object') return console.dir(memo)

    console.log(`[Minecraft Integration] ${memo}`)
    if (object) console.dir(object)
  }

  function prepareChat (widget) {
    const $chatwidget = widget.el
    const $chatbox = $chatwidget.find('.mi-chat-box')
    const $chatinput = $chatwidget.find('input')
    const $chatsend = $chatwidget.find('button')

    const sid = widget.sid

    $chatbox.find('.timeago').timeago()
    $chatbox.scrollTop(100000)

    function sendChat () {
      if (app.user.uid === 0) return

      const message = $chatinput.val()

      if (!message) return

      // The server takes the sender from the session.
      socket.emit('plugins.MinecraftIntegration.eventWebChat', {sid, message}, err => {
        if (err) require(['alerts'], alerts => alerts.error(err))
      })

      $chatinput.val('')
    }

    $chatsend.click(sendChat)
    $chatinput.keyup(e => {
      if (parseInt(e.keyCode, 10) === 13) sendChat()
    })
  }

  function prepareDirectory (widget) {
  }

  function prepareGallery (widget) {
  }

  // Loads the map again. Its address is kept in data-src, so that it is
  // not loaded while the server is offline.
  function reloadMap ($widget) {
    const $frame = $widget.find('.mi-frame')
    $frame.attr('src', 'about:blank').attr('src', $frame.attr('data-src'))
  }

  function prepareMap (widget) {
    widget.el.find('.mi-map-reload').off('click').on('click', () => reloadMap(widget.el))
  }

  // Covers the map while the server is offline. When the server comes back,
  // the map's web server is started with it, so the map is loaded again
  // after giving it time to start.
  function setMapOnline (sid, online) {
    $(`[data-widget="mi-map"][data-sid="${sid}"]`).each((i, el) => {
      const $widget = $(el)
      const wasOnline = $widget.attr('data-online') === '1'

      $widget.attr('data-online', online ? '1' : '0')
      $widget.find('.mi-map-offline').prop('hidden', online)

      if (online && !wasOnline) setTimeout(() => reloadMap($widget), 5000)
    })
  }

  // The players, TPS and latency graphs: the hover layer, and the range
  // buttons when the widget has them.
  function prepareLineGraph (widget) {
    const $wrapper = widget.el

    bindChartHover($wrapper)

    $wrapper.off('click.mi-range').on('click.mi-range', '.mi-chart-ranges [data-range]', function () {
      const range = $(this).attr('data-range')

      $wrapper.attr('data-range', range)
      $wrapper.find('.mi-chart-ranges [data-range]').each((i, button) => {
        const selected = $(button).attr('data-range') === range
        $(button).toggleClass('active', selected).attr('aria-pressed', String(selected))
      })

      refreshLineGraph($wrapper)
    })
  }

  // Draws the graph again from the forum, for the range it shows now. A
  // still redraw, for a new reading, does not move in.
  function refreshLineGraph ($wrapper, still) {
    const range = $wrapper.attr('data-range')

    $wrapper.addClass('mi-chart-loading')

    socket.emit('plugins.MinecraftIntegration.getGraph', {
      sid: $wrapper.attr('data-sid'),
      widget: $wrapper.attr('data-widget'),
      range,
    }, (err, chart) => {
      // Another range was picked while this one was drawn.
      if ($wrapper.attr('data-range') !== range) return

      $wrapper.removeClass('mi-chart-loading')

      if (err) return log('Could not redraw the graph.', err)

      const $body = $wrapper.find('.mi-chart-body')
      $body.children(':not(.mi-chart-tooltip)').remove()

      if (!chart) {
        $wrapper.attr('data-points', '[]')
        require(['translator'], translator => translator.translate('[[mi:no_data]]', text => {
          $body.prepend($('<p class="mi-chart-empty text-muted text-center my-3"></p>').text(text))
        }))
        return
      }

      // Drawn and escaped by lib/charts.js. Set with the new drawing, so the
      // old one does not move again while it is replaced.
      $wrapper.toggleClass('mi-chart-still', !!still)
      $body.prepend(chart.svg + chart.table)
      $wrapper.attr('data-points', JSON.stringify(chart.points))
      bindChartHover($wrapper)
    })
  }

  // A new reading is stored each minute, when the server's status comes.
  // A graph someone is reading is left as it is until the next one.
  function refreshLineGraphs (sid) {
    $(`.mi-chart-wrapper[data-sid="${parseInt(sid, 10)}"][data-points]`).each((i, wrapper) => {
      const $wrapper = $(wrapper)
      if ($wrapper.find('.mi-chart-hover[visibility="visible"]').length) return
      refreshLineGraph($wrapper, true)
    })
  }

  // The hover layer of a chart drawn by lib/charts.js: a line and a dot on
  // the nearest reading, and its time and value beside it. Also moved with
  // the arrow keys when the chart has focus.
  function bindChartHover ($wrapper) {
    const svg = $wrapper.find('svg.mi-chart-svg')[0]
    const $tip = $wrapper.find('.mi-chart-tooltip')
    let points

    try {
      points = JSON.parse($wrapper.attr('data-points'))
    } catch (e) {
      points = []
    }

    if (!svg || !points.length) return

    const unit = $wrapper.attr('data-unit') || ''
    const hover = svg.querySelector('.mi-chart-hover')
    const crosshair = hover.querySelector('.mi-chart-crosshair')
    const dot = hover.querySelector('.mi-chart-dot')
    const width = svg.viewBox.baseVal.width
    let current = -1

    function show (index) {
      const point = points[index]
      const box = svg.getBoundingClientRect()
      const scale = box.width / width

      current = index

      crosshair.setAttribute('x1', point[0])
      crosshair.setAttribute('x2', point[0])
      dot.setAttribute('cx', point[0])
      dot.setAttribute('cy', point[1])
      hover.setAttribute('visibility', 'visible')

      $tip.empty()
        .append($('<span class="mi-chart-tooltip-value"></span>').text(`${point[3]} ${unit}`))
        .append($('<span class="mi-chart-tooltip-time"></span>').text(point[2]))
        .prop('hidden', false)

      // Beside the reading, on the side that has room.
      const x = point[0] * scale
      const tipWidth = $tip.outerWidth()
      const left = x + 12 + tipWidth > box.width ? x - 12 - tipWidth : x + 12

      $tip.css({ left: Math.max(0, left), top: Math.max(0, point[1] * scale - $tip.outerHeight() - 8) })
    }

    function hide () {
      current = -1
      hover.setAttribute('visibility', 'hidden')
      $tip.prop('hidden', true)
    }

    function nearest (clientX) {
      const box = svg.getBoundingClientRect()
      const x = (clientX - box.left) / box.width * width
      let best = 0

      for (let i = 1; i < points.length; i++) {
        if (Math.abs(points[i][0] - x) < Math.abs(points[best][0] - x)) best = i
      }

      return best
    }

    $(svg).attr('tabindex', 0)
      .on('pointermove pointerdown', e => show(nearest(e.clientX)))
      .on('pointerleave blur', hide)
      .on('focus', () => show(points.length - 1))
      .on('keydown', e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return

        e.preventDefault()
        show(Math.max(0, Math.min(points.length - 1, (current === -1 ? points.length - 1 : current) + (e.key === 'ArrowLeft' ? -1 : 1))))
      })
  }

  function preparePlayersGraph (widget) {
    prepareLineGraph(widget)
  }

  function preparePlayersGrid (widget) {
    widget.el.find('.mi-avatar').each((i, $avatar) => {
      $avatar = $($avatar)

      // Wrap avatar in profile link if user is registered.
      wrapAvatar($avatar)
      $avatar.tooltip()
    })
  }

  // The status widget's plugin and mod lists, shown in popovers on its plug
  // and gavel icons. A list, not a table: Bootstrap 5 strips tables from
  // popover content.
  function listHTML (items, className, withVersions) {
    if (!Array.isArray(items)) return ''

    let html = ''
    items.forEach(item => {
      // The servers send {name, version}; `modid` is what very old mods sent.
      const name = item && (item.name || item.modid)
      if (!name) return
      const version = withVersions && item.version ? ` <span class="text-muted">${utils.escapeHTML(String(item.version))}</span>` : ''
      html += `<li>${utils.escapeHTML(String(name))}${version}</li>`
    })

    return html && `<ul class="list-unstyled mb-0 ${className}">${html}</ul>`
  }

  // Binds the popover once and keeps the latest list on the icon, so a status
  // update changes what the next click shows without closing an open popover.
  function setListPopover ($icon, html, customClass) {
    if (!$icon.length || !html) return

    $icon.data('mi-list', html)
    if ($icon.data('mi-list-bound')) return

    $icon.data('mi-list-bound', true)
    $icon.popover({
      container: 'body',
      html: true,
      content () { return $(this).data('mi-list') },
      placement: 'bottom',
      trigger: 'click',
      customClass,
    })
  }

  function prepareStatus (widget) {
    widget.el.find('.mi-avatar').each((i, $avatar) => {
      $avatar = $($avatar)

      // Wrap avatar in profile link if user is registered.
      wrapAvatar($avatar)
      $avatar.tooltip()
    })

    widget.el.find('.has-tooltip').tooltip()

    // The lists the widget was rendered with, until a status update arrives.
    widget.el.find('a[data-popover][data-mi-list]').each((i, icon) => {
      const $icon = $(icon)
      const list = widget.el.find(`template.${$icon.attr('data-mi-list')}`)[0]
      if (list && list.content.querySelector('li')) setListPopover($icon, list.innerHTML.trim(), $icon.attr('data-popover'))
    })
  }

  // Drawn by the forum. Each bar has its name and time in a tooltip.
  function prepareTopGraph (widget) {
  }

  function prepareTopList (widget) {
    let max = 0;
    let tallys = widget.el.find('.tally')
    tallys.each((i, el) => {
      let score = $(el).data('score');
      if (score > max) max = score
    })
    let div = 100/max;
    tallys.each((i, el) => {
      $(el).width($(el).data('score') * div + '%')
    })
    widget.el.find('.mi-avatar').tooltip()
  }

  function prepareTPSGraph (widget) {
    prepareLineGraph(widget)
  }

  // Counts the click, and marks the site as voted on today. The link opens
  // the vote site in a new tab either way.
  function prepareVoteList (widget) {
    widget.el.off('click.mi-vote').on('click.mi-vote', '.mi-btn-vote', function () {
      const $button = $(this)

      socket.emit('plugins.MinecraftIntegration.voteClick', { sid: widget.sid, service: $button.attr('data-service') }, err => {
        if (err || app.user.uid === 0 || $button.hasClass('btn-outline-success')) return

        require(['translator'], translator => translator.translate('[[mi:voted_today]]', text => {
          $button.removeClass('btn-success').addClass('btn-outline-success').empty().append('<i class="fa fa-check"></i> ', document.createTextNode(text))
        }))
      })
    })
  }

  function prepareScoreboardList (widget) {
    let max = 0;
    let tallys = widget.el.find('.tally')
    tallys.each((i, el) => {
      let score = $(el).data('score');
      if (score > max) max = score
    })
    let div = 100/max;
    tallys.each((i, el) => {
      $(el).width($(el).data('score') * div + '%')
    })
    widget.el.find('.mi-avatar').tooltip()
  }

  const prepareWidget = {
    'mi-chat': prepareChat,
    'mi-directory': prepareDirectory,
    'mi-gallery': prepareGallery,
    'mi-map': prepareMap,
    'mi-ping-graph': prepareLineGraph,
    'mi-players-graph': preparePlayersGraph,
    'mi-players-grid': preparePlayersGrid,
    'mi-status': prepareStatus,
    'mi-top-graph': prepareTopGraph,
    'mi-top-list': prepareTopList,
    'mi-tps-graph': prepareTPSGraph,
    'mi-vote-list': prepareVoteList,
    'mi-scoreboard-list': prepareScoreboardList,
  }

  // Placeholders in posts, from lib/placeholders.js: the forum filled in the
  // value when the post was parsed, which may be a while ago.
  function setPlaceholders (sid, values) {
    $(`.mi-placeholder[data-mi-sid="${parseInt(sid, 10)}"]`).each((i, el) => {
      const name = $(el).attr('data-mi-name')
      $(el).text(values && Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : '')
    })
  }

  function loadPlaceholders () {
    const sids = [...new Set($('.mi-placeholder').map((i, el) => $(el).attr('data-mi-sid')).get())]

    if (!sids.length) return

    socket.emit('plugins.MinecraftIntegration.getPlaceholders', { sids }, (err, values) => {
      if (err) return log('Could not load the placeholders.', err)
      Object.keys(values || {}).forEach(sid => setPlaceholders(sid, values[sid]))
    })
  }

  $(window).on('action:posts.loaded action:posts.edited', loadPlaceholders)

  $(window).on('action:ajaxify.end', (event, data) => {
    loadPlaceholders()

    // Minecraft profile page.
    if (data.url.match(/user\/[^\/]*\/minecraft/)) {
      // Delegated from the table, so a second visit to the page does not
      // bind the handlers twice.
      const $table = $('#miTablePlayers')
      const playerId = el => String($(el).closest('tr').attr('data-uuid') || '').trim()

      $table.on('click', '.mi-btn-unlink-player', function (e) {
        e.preventDefault()

        const id = playerId(this)

        bootbox.confirm({
          message: `Are you sure you want to unlink player ${id}?`,
          buttons: {
            confirm: {
              label: 'Yes',
              className: 'btn-success'
            },
            cancel: {
              label: 'No',
              className: 'btn-danger'
            }
          },
          callback (result) {
            if (result) {
              socket.emit('plugins.MinecraftIntegration.unlink', {id}, err => {
                if (err) {
                  alertError(err.message)
                  return log(err.message)
                }

                alertSuccess(`Successfully Unlinked ${id}`)
                ajaxify.refresh()
              })
            }
          },
        })
      })

      $table.on('click', '.mi-btn-make-player-primary', function (e) {
        e.preventDefault()

        socket.emit('plugins.MinecraftIntegration.setPrimary', {id: playerId(this)}, err => {
          if (err) {
            alertError(err.message)
            return log(err.message)
          }

          ajaxify.refresh()
        })
      })
    }

    // Store the widgets on this page. Those of the page before are gone.
    for (const sid in servers) delete servers[sid]

    // Only the widgets this script knows: a widget with no data yet is a
    // bare .mi-container without data-widget or data-sid.
    $('.mi-container[data-widget][data-sid]').each(function () {
      const $this = $(this)
      const wid = $this.attr('data-widget')
      const sid = $this.attr('data-sid')

      if (!Object.prototype.hasOwnProperty.call(prepareWidget, wid)) return

      servers[sid] = servers[sid] || {}
      servers[sid][wid] = {
        el: $this,
        sid
      }
    })

    log('Preparing widgets...')
    charts = []

    for (const sid in servers) {
      for (const wid in servers[sid]) {
        log(`Preparing ${wid} for server ${sid}`)
        // A widget that fails must not stop the others, nor the handlers
        // other plugins and the theme bound after this one.
        try {
          prepareWidget[wid](servers[sid][wid])
        } catch (e) {
          console.error(`[Minecraft Integration] Could not prepare ${wid} for server ${sid}`, e)
        }
      }
    }

    resizeEnd()
  })

  socket.on('mi.PlayerJoin', onPlayerJoin)
  socket.on('mi.PlayerQuit', onPlayerQuit)
  socket.on('mi.status', onStatus)
  socket.on('mi.PlayerChat', onPlayerChat)
  socket.on('mi.PlayerVotes', onPlayerVotes)

  function onPlayerJoin (data) {
    addPlayer(data)
    // updateCharts(data)
  }

  function onPlayerQuit (data) {
    removePlayer(data)
    // updateCharts(data)
  }

  function onStatus (data) {
    log('Received Status Ping', data)

    if (data.placeholders) setPlaceholders(data.sid, data.placeholders)
    setPlayers(data)
    setMapOnline(data.sid, !!data.isServerOnline)
    refreshLineGraphs(data.sid)

    const $widget = $(`[data-sid="${data.sid}"]`)

    $widget.find('.mi-status-source').prop('hidden', data.source !== 'ping')

    // The servers behind a proxy, how many players are on each, and the TPS
    // of those whose backend reports it.
    $widget.find('.mi-proxy-servers').each((i, el) => {
      $(el).empty().append((data.servers || []).map(server => {
        const $item = $('<li class="ps-3"></li>')
          .attr('data-server', server.name)
          .append($('<span class="mi-proxy-server-name"></span>').text(server.name))
        if (!server.uncounted) $item.append(' ', $('<span class="text-secondary"></span>').append('(', $('<span class="mi-proxy-server-players"></span>').text(server.players), ')'))
        if (server.tps) $item.append(' ', $('<span class="text-secondary mi-proxy-server-tps"></span>').attr('title', server.map || '').text(`TPS ${server.tps}`))
        return $item
      }))
    })

    if (data.isServerOnline) {
      $widget.find('.mc-statusicon')
      .addClass('fa-check-circle')
      .addClass('text-success')
      .removeClass('fa-exclamation-circle')
      .removeClass('text-danger')
      $widget.find('.mc-statustext')
      .addClass('text-success')
      .removeClass('text-danger')
      .text('Online')
      $widget.find('.mc-playercount').show()
    } else {
      $widget.find('.mc-statusicon')
      .removeClass('fa-check-circle')
      .removeClass('text-success')
      .addClass('fa-exclamation-circle')
      .addClass('text-danger')
      $widget.find('.mc-statustext')
      .removeClass('text-success')
      .addClass('text-danger')
      .text('Offline')
      $widget.find('.mc-playercount').hide()
    }
  }

  // The message comes formatted by the forum, as the widget shows it.
  function onPlayerChat (data) {
    if (!(data && data.chat)) return

    $(`[data-widget="mi-chat"][data-sid="${data.sid}"]`).each((i, el) => {
      const $widget = $(el)
      const $box = $widget.find('.mi-chat-box')

      if (data.chat.isBroadcast && $widget.attr('data-broadcasts') === '0') return

      // Follow new messages only if the reader is at the bottom already.
      const atBottom = $box[0].scrollHeight - $box.scrollTop() - $box.innerHeight() < 30

      app.parseAndTranslate('partials/mi-chat-messages', {
        chats: [data.chat],
        sid: data.sid,
        showAvatars: $widget.attr('data-avatars') === '1',
        showTimes: $widget.attr('data-times') === '1',
      }, $message => {
        $box.append($message)
        $message.find('.timeago').timeago()
        if (atBottom) $box.scrollTop($box[0].scrollHeight)
      })
    })
  }

  function onPlayerVotes (data) {
    log(data)
  }

  function setPlayers (data) {
    if (!(data && data.sid !== void 0 && Array.isArray(data.players))) {
      log('Received invalid status data.')
      log(data)
      return
    }

    require(['moment'], moment => {
      // Loop widgets with a current players display.
      // TODO: Don't select widgets that have avatars turned off.
      $(`[data-widget="mi-status"][data-sid="${data.sid}"], [data-widget="mi-players-grid"][data-sid="${data.sid}"]`).each((i, $widget) => {
        // Re-wrap
        $widget = $($widget)

        // Loop avatars and remove players no longer on the server.
        $widget.find('.mi-avatar').each((ignored, el) => {
          // Re-wrap
          const $avatar = $(el)

          // If the player's online, return.
          for (var i in data.players) {
            if (data.players[i].id && data.players[i].name) {
              if ($avatar.attr('data-uuid') === data.players[i].id) return $avatar.show()
            }
          }

          $avatar.hide()
        })

        // Track number of players left to add.
        const pendingPlayers = data.players.length

        // Add players now on the server.
        data.players.forEach(player => {
          let found = false

          $widget.find('.mi-avatar').each(function () {
            const $avatar = $(this)

            if ($avatar.attr('data-uuid') === player.id) {
              found = $avatar
              log(`Found ${player.name}`)
            }
          })

          if (!found) {
            app.parseAndTranslate('partials/playerAvatars', {players: [player], pocket: avatarRoute($widget), sid: data.sid}, $avatar => {
              $avatar.hide()
              $avatar.attr('data-uuid', player.id)

              $avatar.appendTo($widget.find('.mi-avatars'))

              // Wrap avatar in profile link if user is registered.
              wrapAvatar($avatar)

              $avatar.on('load', () => {
                $avatar.show()
              })

              $avatar.tooltip()
            })
          } else {
            found.show()
            setAfk(found, player)
            // Set avatar borders if complete.
            // if (!--pendingPlayers) setAvatarBorders($widget)
          }
        })

        // Set player count text.
        $widget.find('.online-players').text(data.players.length)

        if ($widget.attr('data-widget') === 'mi-status') {
          setListPopover($widget.find('a.fa-plug'), listHTML(data.pluginList, 'table-plugin-list', false), 'plugin-list')
          setListPopover($widget.find('a.fa-gavel'), listHTML(data.modList, 'table-mod-list', true), 'mod-list')
        }
      })
    })
  }

  function addPlayer (data) {
    const player = data.player

    // Loop widgets with a current players display.
    // TODO: Don't select widgets that have avatars turned off.
    $(`[data-widget="mi-status"][data-sid="${data.sid}"], [data-widget="mi-players-grid"][data-sid="${data.sid}"]`).each((i, $widget) => {
      $widget = $($widget)

      // Add the player only if they are not already listed.
      const $found = $widget.find(`.mi-avatar[data-uuid="${player.id}"]`)

      $widget.find('.online-players').text(parseInt($widget.find('.online-players').text(), 10) + 1)

      if ($found.length) return $found.css('display', 'inline-block')

      // Each widget gets its own picture, from the route the widget uses.
      app.parseAndTranslate('partials/playerAvatars', {players: [player], pocket: avatarRoute($widget), sid: data.sid}, $avatar => {
        $avatar.appendTo($widget.find('.mi-avatars'))

        // Wrap avatar in profile link if user is registered.
        wrapAvatar($avatar)

        $avatar.tooltip()
      })
    })
  }

  // Dims a player who is away from the keyboard, and says so in the tooltip.
  // The server sends whether each player is away with its status.
  function setAfk ($avatar, player) {
    const afk = player.afk === true
    if ($avatar.hasClass('mi-afk') === afk) return

    $avatar.toggleClass('mi-afk', afk)
    require(['translator'], translator => translator.translate('[[mi:afk]]', text => {
      const title = afk ? `${player.name} (${text})` : player.name
      // Bootstrap keeps the first title as the avatar's aria-label, so it is set too.
      $avatar.tooltip('dispose')
      $avatar.attr({ title, 'aria-label': title }).tooltip()
    }))
  }

  // 'pocket' for a widget that shows the avatars pocket servers send, as
  // the playerAvatars partial takes it.
  function avatarRoute ($widget) {
    return $widget.attr('data-pocket') ? 'pocket' : ''
  }

  // Remove a single player from widgets.
  function removePlayer (data) {
    // TODO: Better selectors.
    $(`[data-sid="${data.sid}"]`).each((i, el) => {
      const $widget = $(el)

      switch ($widget.attr('data-widget')) {
        case 'mi-status':
        case 'mi-players-grid':
          // Remove the player who is no longer on the server.
          const $avatar = $widget.find(`.mi-avatar[data-uuid="${data.player.id}"]`)

          if ($avatar.length && $avatar.css('display') === 'inline-block') {
            $avatar.css('display', 'none')
            $widget.find('.online-players').text(parseInt($widget.find('.online-players').text(), 10) - 1)
          }

          // Don't leave tooltips behind.
          // TODO: Only remove MI tooltips.
          $('.tooltip').remove()
          break
      }
    })
  }

  // When avatars change, render new effects.
  function setAvatarBorders ($widget) {
    const $avatars = $widget.find('.mi-avatar'), $scores = $widget.find('.score')

    if ($avatars.length === 0) return
    if ($widget.is(':not([data-colors="on"])')) return

    // TODO: Gradient effects.
    return

    const rainbow = getRainbow($widget, $avatars.length > 1 ? $avatars.length - 1 : $avatars.length)

    if (!rainbow) return

    $avatars.each((i, el) => {
      $(el).css('border-style', $widget.attr('data-border') || 'none')
      $(el).css('border-color', `#${rainbow.colourAt(i)}`)
    })

    $scores.each((i, el) => {
      $(el).css('color', `#${rainbow.colourAt(i)}`)
    })
  }

  // Wrap avatar in profile link if user is registered.
  function wrapAvatar ($avatar) {
    if (!$avatar.parent().is('a')) {
      socket.emit('plugins.MinecraftIntegration.getUser', {id: $avatar.attr('data-uuid')}, (err, userData) => {
        if (!err && userData && userData.userslug) {
          $avatar.wrap(`<a href="/user/${userData.userslug}"></a>`)
        } else {
          $avatar.wrap('<a></a>')
        }
        $avatar.parent().click(() => {
          $('.tooltip').remove()
        })
      })
    }
  }

  // Delay window resize response based on delta delay.
  ((() => {
    const delta = 10
    let rtime = new Date()
    let timeout = false
    $(window).resize(() => {
      rtime = new Date()
      if (timeout === false) {
        timeout = true
        setTimeout(resizeend, delta)
      }
    })
    function resizeend () {
      if (new Date() - rtime < delta) {
        setTimeout(resizeend, delta)
      } else {
        timeout = false
        // Do thing.
        resizeEnd()
      }
    }
  })())

  function resizeEnd () {
  }

  $(document).on('mouseenter mouseleave focusin focusout', '.mi-serveraddresscopy', function (e) {
    const on = e.type === 'mouseenter' || e.type === 'focusin'
    $(this).toggleClass('mi-highlight', on)
    $(this).siblings('.mi-serveraddress').toggleClass('mi-highlight', on)
  })

  function getRainbow ($widget, range, cb) {
    require(['rainbowvis'], Rainbow => {
      const rainbow = new Rainbow()
      let colorStart = $widget.attr('data-color-start') || 'white', colorEnd = $widget.attr('data-color-end') || 'white'

      colorStart = colorStart.slice(0, 1) === '#' ? colorStart.slice(1) : colorStart
      colorEnd = colorEnd.slice(0, 1) === '#' ? colorEnd.slice(1) : colorStart

      rainbow.setNumberRange(0, range)
      rainbow.setSpectrum(colorStart, colorEnd)

      cb(rainbow)
    })
  }
})
