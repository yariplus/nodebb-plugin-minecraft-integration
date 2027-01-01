/* globals app, ajaxify, config, requirejs, socket, $ */

$(() => {
  // The widgets on this page: [{el, sid, type}].
  let widgets = []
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

  const lostConnection = () => new Error(`[[global:reconnecting-message, ${config.siteTitle}]]`)

  // Asks the forum for something the user did. Without a connection the
  // browser would send it once there is one, however much later, and one
  // lost before the answer would leave it without any.
  function ask (event, data, next) {
    if (!socket.connected) return next(lostConnection())

    let answered = false
    const answer = (err, result) => {
      if (answered) return
      answered = true
      socket.off('disconnect', lost)
      next(err, result)
    }
    const lost = () => answer(lostConnection())

    socket.on('disconnect', lost)
    socket.emit(`plugins.MinecraftIntegration.${event}`, data, answer)
  }

  // The class is for the names in it, see the stylesheet.
  const addTooltip = $elements => $elements.tooltip({ customClass: 'mi-tooltip' })

  let charts = []

  // Whether the unlink dialog is open, or opening.
  let confirming = false

  function log (memo, object) {
    if (!(config.MinecraftIntegration && config.MinecraftIntegration.debug)) return

    if (typeof memo === 'object') return console.dir(memo)

    console.log(`[Minecraft Integration] ${memo}`)
    if (object) console.dir(object)
  }

  // Shows a chat box's newest message, unless the reader scrolled up.
  function followChat ($box) {
    if (!$box.is(':visible')) return
    if ($box.data('mi-following')) $box.scrollTop($box[0].scrollHeight)
    $box.data('mi-size', sizeOfChat($box[0]))
  }

  const sizeOfChat = ({ clientWidth, clientHeight, scrollHeight }) => [clientWidth, clientHeight, scrollHeight].join()

  // The browser scrolls the box as well, to keep its place when the text wraps
  // at another width.
  function onChatScroll ($box) {
    if (!$box.is(':visible')) return
    const size = sizeOfChat($box[0])
    if ($box.data('mi-size') === size) $box.data('mi-following', $box[0].scrollHeight - $box.scrollTop() - $box.innerHeight() < 30)
    $box.data('mi-size', size)
  }

  function prepareChat (widget) {
    const $chatwidget = widget.el
    const $chatbox = $chatwidget.find('.mi-chat-box')
    const $chatinput = $chatwidget.find('input')
    const $chatsend = $chatwidget.find('button')

    const sid = widget.sid

    // One in the theme's sidebar or footer stays when the visitor goes to
    // another page.
    if ($chatwidget.data('mi-prepared')) return
    $chatwidget.data('mi-prepared', true)

    $chatbox.find('.timeago').timeago()
    $chatbox.data('mi-following', true)
    $chatbox.on('scroll', () => onChatScroll($chatbox))
    followChat($chatbox)
    // One in a sidebar that is closed can't be scrolled until it is opened,
    // which gives it a size.
    new window.ResizeObserver(() => followChat($chatbox)).observe($chatbox[0])

    // Until the forum answers, or for ten seconds, a message is not sent
    // again: a second Enter would send it twice.
    let sending = 0

    function sendChat () {
      if (app.user.uid === 0 || Date.now() - sending < 10000) return

      const message = $chatinput.val()

      if (!message.trim()) return

      sending = Date.now()

      // The server takes the sender from the session.
      ask('eventWebChat', {sid, message}, err => {
        sending = 0

        // The message stays in the box, to be sent again.
        if (err) return alertError(err)

        // Unless the next one is being written already.
        if ($chatinput.val() === message) $chatinput.val('')
      })
    }

    $chatsend.on('click', sendChat)
    $chatinput.on('keydown', e => {
      // Enter also picks a suggestion of an input method, such as for Japanese.
      if (e.key !== 'Enter' || e.originalEvent.isComposing || e.keyCode === 229) return
      e.preventDefault()
      sendChat()
    })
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

  // Covers the map while the server is offline, or hides the one under a
  // status. When the server comes back, the map's web server is started with
  // it, so the map is loaded again after giving it time to start.
  function setMapOnline (sid, online) {
    serverWidgets(sid).filter((i, el) => el.querySelector('.mi-frame')).each((i, el) => {
      const $widget = $(el)
      const wasOnline = $widget.attr('data-online') === '1'

      $widget.attr('data-online', online ? '1' : '0')
      $widget.find('.mi-map-offline').prop('hidden', online)
      if ($widget.attr('data-widget') === 'mi-status') $widget.find('.mi-frame').prop('hidden', !online)

      if (online && !wasOnline) setTimeout(() => reloadMap($widget), 5000)
    })
  }

  // A time of a graph in the reader's time zone. The forum draws the graphs
  // with the times of its own.
  function graphTime (time) {
    const options = { hour: 'numeric', minute: '2-digit' }

    try {
      return new Date(time).toLocaleTimeString(config.userLang, options)
    } catch (e) {
      return new Date(time).toLocaleTimeString([], options)
    }
  }

  function setGraphTimes ($wrapper) {
    $wrapper.find('[data-time]').each((i, el) => {
      const time = parseInt($(el).attr('data-time'), 10)
      if (time) $(el).text(graphTime(time))
    })
  }

  // The players, TPS and latency graphs: the hover layer, and the range
  // buttons when the widget has them.
  function prepareLineGraph (widget) {
    const $wrapper = widget.el

    setGraphTimes($wrapper)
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
      $body.children('.mi-chart-tooltip').prop('hidden', true)

      if (!chart) {
        $wrapper.attr('data-points', '[]')
        require(['translator'], translator => translator.translate('[[mi:no_data]]', text => {
          $body.prepend($('<p class="mi-chart-empty opacity-75 text-center my-3"></p>').text(text))
        }))
        return
      }

      // Drawn and escaped by lib/charts.js. Set with the new drawing, so the
      // old one does not move again while it is replaced.
      $wrapper.toggleClass('mi-chart-still', !!still)
      $body.prepend(chart.svg + chart.table)
      $wrapper.attr('data-points', JSON.stringify(chart.points))
      setGraphTimes($wrapper)
      bindChartHover($wrapper)
    })
  }

  // A new reading is stored each minute, when the server's status comes.
  // Don't redraw a graph while someone is hovering it; wait for the next update.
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
    let hiding

    function show (index) {
      clearTimeout(hiding)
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
        .append($('<span class="mi-chart-tooltip-time"></span>').text(point[4] ? graphTime(point[4]) : point[2]))
        .prop('hidden', false)

      // Beside the reading, on the side that has room.
      const x = point[0] * scale
      const tipWidth = $tip.outerWidth()
      const left = x + 12 + tipWidth > box.width ? x - 12 - tipWidth : x + 12

      $tip.css({ left: Math.max(0, left), top: Math.max(0, point[1] * scale - $tip.outerHeight() - 8) })
    }

    function hide () {
      clearTimeout(hiding)
      // The graph has been drawn again, and the reading shown is the new one's.
      if (!svg.isConnected) return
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
      .off('.mi-hover')
      .on('pointermove.mi-hover pointerdown.mi-hover', e => show(nearest(e.clientX)))
      .on('pointerleave.mi-hover', e => {
        // A finger that is lifted leaves as well, before the reading is read.
        if (e.originalEvent.pointerType === 'mouse') return hide()
        clearTimeout(hiding)
        hiding = setTimeout(hide, 5000)
      })
      .on('blur.mi-hover', hide)
      // With the keyboard. A click or tap has shown the reading under it.
      .on('focus.mi-hover', () => { if (svg.matches(':focus-visible')) show(points.length - 1) })
      .on('keydown.mi-hover', e => {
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
      addTooltip($avatar)
    })
    setBorders(widget.el)
  }

  // From avatar-borders.js.
  const setBorders = window.miSetAvatarBorders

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
    // The icon of a server that lists nothing is hidden.
    $icon.prop('hidden', !html).data('mi-latest-list', html)
    if (!html) hideLists($icon)
    if (!$icon.length || !html) return

    if ($icon.data('mi-list-bound')) return

    $icon.data('mi-list-bound', true)
    $icon.popover({
      container: 'body',
      html: true,
      content () { return $(this).data('mi-latest-list') },
      placement: 'bottom',
      trigger: 'click',
      customClass,
    })
  }

  // The icons whose lists have been shown or could be.
  const LIST_ICONS = '.mi-plugins-button, .mi-mods-button'
  const hideLists = ($icons = $(LIST_ICONS)) => $icons.filter((i, icon) => $(icon).data('mi-list-bound')).popover('hide')

  // An open list closes with a click beside it or the Escape key. It is a
  // child of the page's body, so it would stay on the next page.
  $(document)
    .on('click', e => {
      if (!$(e.target).closest('.popover').length) hideLists($(LIST_ICONS).not($(e.target).closest(LIST_ICONS)))
    })
    .on('keydown', e => { if (e.key === 'Escape') hideLists() })

  $(window).on('action:ajaxify.start', () => {
    $(LIST_ICONS).filter((i, icon) => $(icon).data('mi-list-bound')).popover('dispose').removeData('mi-list-bound')
    $('.mi-container .mi-avatar, .mi-container .has-tooltip').tooltip('dispose')
  })

  function prepareStatus (widget) {
    widget.el.find('.mi-avatar').each((i, $avatar) => {
      $avatar = $($avatar)

      // Wrap avatar in profile link if user is registered.
      wrapAvatar($avatar)
      addTooltip($avatar)
    })

    addTooltip(widget.el.find('.has-tooltip'))

    // The lists the widget was rendered with, until a status update arrives.
    // One in the theme's sidebar has had some when the page changes.
    widget.el.find('[data-popover][data-mi-list]').each((i, icon) => {
      const $icon = $(icon)
      const latest = $icon.data('mi-latest-list')
      if (latest !== undefined) return setListPopover($icon, latest, $icon.attr('data-popover'))

      const list = widget.el.find(`template.${$icon.attr('data-mi-list')}`)[0]
      if (list && list.content.querySelector('li')) setListPopover($icon, list.innerHTML.trim(), $icon.attr('data-popover'))
    })

    setBorders(widget.el)
  }

  // Drawn by the forum. Each bar has its name and time in a tooltip.
  function prepareTopGraph (widget) {
  }

  function prepareScores (widget) {
    addTooltip(widget.el.find('.mi-avatar'))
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

  const prepareWidget = {
    'mi-chat': prepareChat,
    'mi-map': prepareMap,
    'mi-ping-graph': prepareLineGraph,
    'mi-players-graph': preparePlayersGraph,
    'mi-players-grid': preparePlayersGrid,
    'mi-status': prepareStatus,
    'mi-top-graph': prepareTopGraph,
    'mi-top-list': prepareScores,
    'mi-tps-graph': prepareTPSGraph,
    'mi-vote-list': prepareVoteList,
    'mi-scoreboard-list': prepareScores,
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

        // A double click asks once.
        if (confirming) return
        confirming = true

        require(['modals'], modals => modals.confirm(`[[mi:account_unlink_confirm, ${id}]]`, result => {
          confirming = false
          if (!result) return

          ask('unlink', {id}, err => {
            if (err) {
              alertError(err.message)
              return log(err.message)
            }

            alertSuccess(`[[mi:account_unlinked, ${id}]]`)
            ajaxify.refresh()
          })
        }))
      })

      $table.on('click', '.mi-btn-make-player-primary', function (e) {
        e.preventDefault()

        ask('setPrimary', {id: playerId(this)}, err => {
          if (err) {
            alertError(err.message)
            return log(err.message)
          }

          ajaxify.refresh()
        })
      })
    }

    log('Preparing widgets...')
    charts = []
    userLookups = {}

    // The widgets on this page. Those of the page before are gone. Only those
    // this script knows: a widget with no data yet is a bare .mi-container
    // without data-widget or data-sid. A page can have several of one kind
    // for a server, such as a graph of the hour and one of the day.
    widgets = $('.mi-container[data-widget][data-sid]').get()
      .map(el => ({ el: $(el), type: $(el).attr('data-widget'), sid: $(el).attr('data-sid') }))
      .filter(widget => Object.prototype.hasOwnProperty.call(prepareWidget, widget.type))

    widgets.forEach(widget => {
      log(`Preparing ${widget.type} for server ${widget.sid}`)
      // A widget that fails must not stop the others, nor the handlers
      // other plugins and the theme bound after this one.
      try {
        prepareWidget[widget.type](widget)
      } catch (e) {
        console.error(`[Minecraft Integration] Could not prepare ${widget.type} for server ${widget.sid}`, e)
      }
    })

    // A server's own page, as the forum made it.
    serverPage = $('.mi-server-page').length && ajaxify.data.hasStatus ? { ...ajaxify.data } : null

    // What came while the forum made this page may not be on it yet.
    const events = missedEvents || []
    missedEvents = null
    events.forEach(({ handle, data }) => handle(data))
  })

  // The events since the visitor left for another page: [{handle, data}].
  // Null once it is shown.
  let missedEvents = null
  const MAX_MISSED_EVENTS = 500

  $(window).on('action:ajaxify.start', () => {
    missedEvents = []
    serverPage = null
  })

  const onEvent = (name, handle) => socket.on(name, data => {
    if (missedEvents && missedEvents.length < MAX_MISSED_EVENTS) missedEvents.push({ handle, data })
    handle(data)
  })

  onEvent('mi.PlayerJoin', onPlayerJoin)
  onEvent('mi.PlayerQuit', onPlayerQuit)
  onEvent('mi.status', onStatus)
  onEvent('mi.PlayerChat', onPlayerChat)
  onEvent('mi.PlayerVotes', onPlayerVotes)

  // The widgets of a server, of one type or of all. Not every element with
  // its id: the server's page has it too, and can hold widgets of others.
  const serverWidgets = (sid, type) => $('.mi-container[data-widget][data-sid]')
    .filter((i, el) => el.getAttribute('data-sid') === String(sid) && (!type || el.getAttribute('data-widget') === type))

  // Nothing is sent to a page without a connection, so it asks for what it
  // shows once it has one again.
  function catchUp () {
    const sidsOf = $widgets => [...new Set($widgets.get().map(el => el.getAttribute('data-sid')))]
    const sids = sidsOf($('.mi-container[data-widget][data-sid], .mi-server-page[data-sid]'))

    loadPlaceholders()
    if (!sids.length) return

    socket.emit('plugins.MinecraftIntegration.getUpdates', { sids, chats: sidsOf($('.mi-container[data-widget="mi-chat"]')) }, (err, updates) => {
      if (err) return log('Could not load what was missed.', err)

      updates.statuses.forEach(onStatus)
      // From the oldest message a widget shows: it may be set to show few.
      updates.chats.forEach(({ sid, chats }) => serverWidgets(sid, 'mi-chat').each((i, el) => {
        const shown = new Set($(el).find('.mi-chat-message').get().map(message => message.getAttribute('data-cid')))
        const oldest = chats.findIndex(chat => shown.has(String(chat.cid)))
        showChats($(el), sid, chats.slice(Math.max(0, oldest)))
      }))
    })
  }

  $(window).on('action:reconnected', catchUp)
  // A page is shown before its first connection, which can take a while.
  $(window).on('action:connected', () => { if (window.performance.now() > 5000) catchUp() })

  function onPlayerJoin (data) {
    addPlayer(data)
    addPagePlayer(data)
    // updateCharts(data)
  }

  function onPlayerQuit (data) {
    removePlayer(data)
    removePagePlayer(data)
    // updateCharts(data)
  }

  function onStatus (data) {
    log('Received Status Ping', data)

    if (data.placeholders) setPlaceholders(data.sid, data.placeholders)
    setPlayers(data)
    setPageStatus(data)
    setMapOnline(data.sid, !!data.isServerOnline)
    refreshLineGraphs(data.sid)

    const $widget = serverWidgets(data.sid)

    $widget.find('.mi-status-source').prop('hidden', data.source !== 'ping')

    // The servers behind a proxy, how many players are on each, and the TPS
    // of those whose backend reports it.
    $widget.find('.mi-proxy-servers').each((i, el) => {
      $(el).closest('tr').prop('hidden', !(data.servers && data.servers.length))
      $(el).empty().append((data.servers || []).map(server => {
        const $item = $('<li class="ps-3"></li>')
          .attr('data-server', server.name)
          .append($('<span class="mi-proxy-server-name"></span>').text(server.name))
        if (!server.uncounted) $item.append(' ', $('<span class="opacity-75"></span>').append('(', $('<span class="mi-proxy-server-players"></span>').text(server.players), ')'))
        if (server.tps) $item.append(' ', $('<span class="opacity-75 mi-proxy-server-tps"></span>').attr('title', server.map || '').text(`TPS ${server.tps}`))
        return $item
      }))
    })

    // Changed in the ACP.
    if (data.address) {
      $widget.find('.mi-serveraddress').text(data.address)
      $widget.find('.mi-serveraddresscopy').attr('data-clipboard-text', data.address)
    }

    // The widget's extra rows, with the newest values of their placeholders.
    if (data.placeholders) {
      $widget.find('[data-mi-text]').each((i, el) => {
        $(el).text(el.getAttribute('data-mi-text').replace(/%([a-z0-9_.:-]{1,64})%/gi, (match, name) => (
          Object.prototype.hasOwnProperty.call(data.placeholders, name) ? data.placeholders[name] : ''
        )))
      })
    }

    if (data.isServerOnline) {
      setDetails($widget, data)

      $widget.find('.mc-statusicon')
      .addClass('fa-check-circle')
      .addClass('text-success')
      .removeClass('fa-exclamation-circle')
      .removeClass('text-danger')
      $widget.find('.mc-statustext')
      .addClass('text-success')
      .removeClass('text-danger')
      .text(function (i, text) { return $(this).attr('data-online') || text })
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
      .text(function (i, text) { return $(this).attr('data-offline') || text })
      $widget.find('.mc-playercount').hide()
    }
  }

  // What a server's own page shows, in the fields of buildServerPage in
  // lib/controllers/controllers-servers.js. Null on other pages.
  let serverPage = null
  const isServerPage = sid => !!serverPage && String(serverPage.sid) === String(sid)

  // The template prints these as they are, and older forums translate what it
  // makes, so square brackets are escaped as well.
  const escapeText = text => utils.escapeHTML(String(text || '')).replace(/\[/g, '&lsqb;').replace(/\]/g, '&rsqb;')

  const pagePlayer = player => ({
    id: escapeText(player.id),
    name: escapeText(player.name),
    afk: player.afk === true,
    pocket: String(player.id).startsWith('pocket:'),
  })

  // A quit has the id in lower case, whatever the status had.
  const isSameId = (a, b) => a.toLowerCase() === b.toLowerCase()

  // What the status doesn't have stays as it was, as in the widgets.
  function setPageStatus (data) {
    if (!isServerPage(data.sid)) return

    Object.assign(serverPage, {
      isServerOnline: !!data.isServerOnline,
      onlinePlayers: data.onlinePlayers || 0,
      maxPlayers: data.maxPlayers || 0,
      players: (data.players || []).filter(player => player && player.name).map(pagePlayer),
    })
    if (data.motd && typeof data.motdHTML === 'string') serverPage.motd = data.motdHTML
    if (data.version && data.version !== 'unknown') serverPage.version = escapeText(data.version)
    if (Array.isArray(data.pluginList)) {
      serverPage.pluginList = data.pluginList.filter(plugin => plugin && plugin.name)
        .map(plugin => ({ name: escapeText(plugin.name), version: escapeText(plugin.version) }))
    }
    if (data.address) {
      const $page = $('.mi-server-page')
      $page.find('.card-body .mi-serveraddress').first().text(data.address)
      $page.find('.card-body .mi-serveraddresscopy').first().attr('data-clipboard-text', data.address)
    }

    showServer()
  }

  function addPagePlayer ({ sid, player, onlinePlayers }) {
    if (!isServerPage(sid)) return

    const added = pagePlayer(player)
    const listed = serverPage.players.some(({ id }) => isSameId(id, added.id))
    // In the forum's order, by name and id.
    const key = ({ name, id }) => `${name}:${id}`
    if (!listed) serverPage.players = [...serverPage.players, added].sort((a, b) => (key(a) < key(b) ? -1 : 1))

    setPageCount(onlinePlayers, listed ? 0 : 1)
  }

  function removePagePlayer ({ sid, player, onlinePlayers }) {
    if (!isServerPage(sid)) return

    const gone = escapeText(player.id)
    const before = serverPage.players.length
    serverPage.players = serverPage.players.filter(({ id }) => !isSameId(id, gone))

    setPageCount(onlinePlayers, serverPage.players.length - before)
  }

  function setPageCount (onlinePlayers, change) {
    serverPage.onlinePlayers = onlinePlayers !== undefined ? onlinePlayers : Math.max(0, (parseInt(serverPage.onlinePlayers, 10) || 0) + change)
    showServer()
  }

  // Draws the server's card again, and puts in the parts that changed. Once
  // for what comes close together, such as many players joining.
  let showingServer = null
  let drawings = 0

  function showServer () {
    if (!showingServer) showingServer = setTimeout(drawServer, 200)
  }

  function drawServer () {
    showingServer = null

    const shown = serverPage
    if (!shown) return
    const drawing = ++drawings
    const $parts = $('.mi-server-page [data-mi-part]')
    // A forum that was updated without a build has the old page.
    if (!$parts.length) return

    app.parseAndTranslate('partials/mi-server-card', { ...shown }, $card => {
      // Another page by now, or a newer drawing.
      if (serverPage !== shown || drawing !== drawings) return

      const $new = $('<div></div>').append($card)

      $parts.each((i, part) => {
        const fresh = $new.find(`[data-mi-part="${part.getAttribute('data-mi-part')}"]`)[0]
        if (!fresh || fresh.innerHTML === part.innerHTML) return

        // The players who stay keep their elements, so that their pictures
        // don't load again.
        const kept = new Map($(part).find('.mi-server-player').get().map(el => [el.outerHTML, el]))
        $(fresh).find('.mi-server-player').each((i, el) => {
          const same = kept.get(el.outerHTML)
          if (same) el.replaceWith(same)
        })

        part.replaceChildren(...fresh.childNodes)
        if (part.getAttribute('data-mi-part') === 'version') $(part).closest('tr').prop('hidden', !shown.version)
      })
    })
  }

  // What a page opened while the server was offline doesn't have yet, and what
  // a restart can change. Kept as it was when the server goes offline.
  function setDetails ($widget, data) {
    $widget.find('.max-players').text(data.maxPlayers || 0)

    if (typeof data.motdHTML === 'string' && data.motd) {
      $widget.find('.mi-motd').each((i, el) => {
        // Escaped by the forum, see lib/sockets.js.
        $(el).html($(el).attr('data-format-codes') === '1' ? data.motdHTML : data.motdPlainHTML)
        $(el).closest('tr').prop('hidden', false)
      })
    }

    if (data.version && data.version !== 'unknown') {
      $widget.find('.mi-version').text(data.version).closest('tr').prop('hidden', false)
    }
  }

  // The message comes formatted by the forum, as the widget shows it.
  function onPlayerChat (data) {
    if (!(data && data.chat)) return

    serverWidgets(data.sid, 'mi-chat').each((i, el) => showChats($(el), data.sid, [data.chat]))
  }

  // The most messages kept in a chat box, on a page left open for days.
  const MAX_CHATS = 200

  // Adds messages to a chat widget, the oldest first. Those it has already
  // are put in order with them, or left if there is nothing new.
  function showChats ($widget, sid, chats) {
    const $box = $widget.find('.mi-chat-box')
    const shown = () => new Map($box.children('.mi-chat-message').get().map(el => [el.getAttribute('data-cid'), el]))
    const isNew = chat => !chat.cid || !shown().has(String(chat.cid))

    chats = chats.filter(chat => !(chat.isBroadcast && $widget.attr('data-broadcasts') === '0'))
    if (!chats.some(isNew)) return

    app.parseAndTranslate('partials/mi-chat-messages', {
      chats,
      sid,
      showAvatars: $widget.attr('data-avatars') === '1',
      showTimes: $widget.attr('data-times') === '1',
    }, $messages => {
      const before = shown()
      $messages.filter('.mi-chat-message').each((i, el) => {
        const cid = el.getAttribute('data-cid')
        if (cid && before.has(cid)) before.get(cid).remove()
      })

      $box.append($messages)
      $messages.find('.timeago').timeago()
      $box.children('.mi-chat-message').slice(0, -MAX_CHATS).remove()
      followChat($box)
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

    playerWidgets(data.sid).each((i, el) => {
      const $widget = $(el)

      // Set to show no avatars, there is only the count.
      if ($widget.find('.mi-avatars').length) setAvatars($widget, data)

      // A Server List Ping lists only some of the players, and counts them all.
      $widget.find('.online-players').text(data.source === 'ping' ? data.onlinePlayers : data.players.length)

      if ($widget.attr('data-widget') === 'mi-status') {
        setListPopover($widget.find('.mi-plugins-button'), listHTML(data.pluginList, 'table-plugin-list', false), 'mi-plugin-popover')
        setListPopover($widget.find('.mi-mods-button'), listHTML(data.modList, 'table-mod-list', true), 'mi-mod-popover')
      }
    })
  }

  // The widgets that show who is on a server.
  const playerWidgets = sid => serverWidgets(sid).filter('[data-widget="mi-status"], [data-widget="mi-players-grid"]')

  // The avatars being added to each widget: Map of player id to the time it
  // was asked for. A player can leave before theirs is drawn.
  const addedAvatars = new WeakMap()

  function avatarsBeingAdded ($widget) {
    if (!addedAvatars.has($widget[0])) addedAvatars.set($widget[0], new Map())
    return addedAvatars.get($widget[0])
  }

  const findAvatar = ($widget, id) => $widget.find('.mi-avatar').filter((i, el) => el.getAttribute('data-uuid') === id)

  // The avatars of a widget by player id. Looking each one up on its own took
  // seconds with some thousands of players.
  const avatarsById = $widget => new Map($widget.find('.mi-avatar').get().map(el => [el.getAttribute('data-uuid'), el]))

  function setAvatars ($widget, data) {
    const players = data.players.filter(player => player.id && player.name)
    const online = new Set(players.map(player => player.id))
    const shown = avatarsById($widget)

    // Hide the players no longer on the server. Those hidden since an earlier
    // status are removed, or a page left open for days would collect them.
    shown.forEach((el, id) => {
      if (online.has(id)) return
      const $avatar = $(el)
      if (el.style.display !== 'none') return $avatar.hide().tooltip('hide')

      shown.delete(id)
      $avatar.tooltip('dispose')
      ;($avatar.parent().is('a') ? $avatar.parent() : $avatar).remove()
    })
    const added = avatarsBeingAdded($widget)
    ;[...added.keys()].forEach(id => { if (!online.has(id)) added.delete(id) })

    // Add players now on the server.
    addAvatars($widget, data.sid, players.filter(player => !shown.has(player.id)))

    players.forEach(player => {
      const el = shown.get(player.id)
      if (!el) return
      $(el).show()
      setAfk($(el), player)
    })

    setBorders($widget)
  }

  // Adds the avatars of players. Each widget gets its own pictures, from the
  // route the widget uses.
  function addAvatars ($widget, sid, players) {
    const added = avatarsBeingAdded($widget)
    // A join and the status after it come close together.
    players = players.filter(player => !added.has(player.id))
    if (!players.length) return
    const asked = {}
    players.forEach(player => added.set(player.id, asked))

    app.parseAndTranslate('partials/playerAvatars', {players, pocket: avatarRoute($widget), sid}, $avatars => {
      const shown = avatarsById($widget)

      const $new = $avatars.filter('.mi-avatar').filter((i, el) => {
        const id = el.getAttribute('data-uuid')
        // Left meanwhile, or left and came back.
        if (added.get(id) !== asked) return false
        added.delete(id)
        return !shown.has(id)
      })
      $new.appendTo($widget.find('.mi-avatars'))

      $new.each((i, el) => {
        // Wrap avatar in profile link if user is registered.
        wrapAvatar($(el))
        addTooltip($(el))
      })
      setBorders($widget)
    })
  }

  function addPlayer (data) {
    const player = data.player

    playerWidgets(data.sid).each((i, el) => {
      const $widget = $(el)
      const $online = $widget.find('.online-players')
      const online = parseInt($online.text(), 10) || 0

      if (data.onlinePlayers !== undefined) $online.text(data.onlinePlayers)

      // Add the player only if they are not already listed.
      const $found = findAvatar($widget, player.id)

      // Already listed: the status came before the join, and counted them.
      if (($found.length && $found.css('display') !== 'none') || avatarsBeingAdded($widget).has(player.id)) return

      if (data.onlinePlayers === undefined) $online.text(online + 1)

      if ($found.length) {
        $found.css('display', 'inline-block')
        return setBorders($widget)
      }
      // Set to show no avatars.
      if ($widget.find('.mi-avatars').length) addAvatars($widget, data.sid, [player])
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
      addTooltip($avatar.attr({ title, 'aria-label': title }))
    }))
  }

  // 'pocket' for a widget that shows the avatars pocket servers send, as
  // the playerAvatars partial takes it.
  function avatarRoute ($widget) {
    return $widget.attr('data-pocket') ? 'pocket' : ''
  }

  // Remove a single player from widgets.
  function removePlayer (data) {
    playerWidgets(data.sid).each((i, el) => {
      const $widget = $(el)
      const $avatar = findAvatar($widget, data.player.id)
      const wasAdded = avatarsBeingAdded($widget).delete(data.player.id)
      const $online = $widget.find('.online-players')
      const online = parseInt($online.text(), 10) || 0

      if (data.onlinePlayers !== undefined) $online.text(data.onlinePlayers)

      // Without avatars there is only the count.
      if (wasAdded || !$widget.find('.mi-avatars').length || ($avatar.length && $avatar.css('display') !== 'none')) {
        // Don't leave its tooltip behind.
        $avatar.css('display', 'none').tooltip('hide')
        if (data.onlinePlayers === undefined) $online.text(Math.max(0, online - 1))
        setBorders($widget)
      }
    })
  }

  // The forum users of the players shown, by player id: {username, userslug},
  // or null for a player who is not linked. Asked for once on each page.
  let userLookups = {}
  // [{id, $avatar}] to ask about. All at once: the forum disconnects a
  // visitor who sends a hundred requests in ten seconds, and a busy server
  // has more players than that.
  let waitingAvatars = []
  const LOOKUP_SIZE = 500

  function linkAvatar ($avatar, user) {
    if (!user || !$avatar.length || $avatar.parent().is('a')) return

    $avatar.wrap($('<a></a>').attr({ href: `${config.relative_path}/user/${encodeURIComponent(user.userslug)}` }))
    $avatar.parent().on('click', () => { $('.tooltip').remove() })
  }

  function lookUpUsers () {
    const waiting = waitingAvatars
    const lookups = userLookups
    waitingAvatars = []

    const ids = [...new Set(waiting.map(item => item.id))].filter(id => lookups[id] === undefined)
    const link = () => waiting.forEach(item => linkAvatar(item.$avatar, lookups[item.id]))

    for (let i = 0; i < ids.length; i += LOOKUP_SIZE) {
      const asked = ids.slice(i, i + LOOKUP_SIZE)

      socket.emit('plugins.MinecraftIntegration.getPlayerUsers', { ids: asked }, (err, users) => {
        if (err) return log('Could not look up the players\' users.', err)
        asked.forEach(id => { lookups[id] = (users && users[id]) || null })
        link()
      })
    }

    if (!ids.length) link()
  }

  // Wrap avatar in profile link if user is registered.
  function wrapAvatar ($avatar) {
    const id = $avatar.attr('data-uuid')
    if (!id) return

    if (!waitingAvatars.length) setTimeout(lookUpUsers, 50)
    waitingAvatars.push({ id, $avatar })
  }

  $(document).on('mouseenter mouseleave focusin focusout', '.mi-serveraddresscopy', function (e) {
    const on = e.type === 'mouseenter' || e.type === 'focusin'
    $(this).toggleClass('mi-highlight', on)
    $(this).siblings('.mi-serveraddress').toggleClass('mi-highlight', on)
  })
})
