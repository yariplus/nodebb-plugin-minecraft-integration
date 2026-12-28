/* globals app, config, socket, bootbox, $ */

define('admin/plugins/minecraft-integration', ['settings', 'translator', 'alerts'], function (settings, translator, alerts) {
  var miACP = {}
  var $form
  var $tabServers
  var $tabSettings
  var $tabUsers
  var $tabAvatars
  var $tabPlayers
  var $tabMaintenance
  var $serverList
  var $serverTemplate

  let $avatarCDN
  let $avatarVariables

  function log (memo, object) {
    if (typeof memo === 'object') {
      console.dir(memo)
    } else {
      console.log('[Minecraft Integration] ' + memo)
      if (object) console.dir(object)
    }
  }

  // Calls back once: with what start is called back with, or with an error
  // that has disconnected set if the connection is lost before that. The
  // forum answers only over the connection it was asked on.
  function untilDisconnect (start, next) {
    let ended = false

    const end = (err, result) => {
      if (ended) return
      ended = true
      socket.off('disconnect', lost)
      next(err, result)
    }
    const lost = () => end(Object.assign(new Error(`[[global:reconnecting-message, ${config.siteTitle}]]`), { disconnected: true }))

    socket.on('disconnect', lost)
    start(end, lost)
  }

  // For what the admin does: not sent without a connection, since it would
  // be sent, unseen, when there is one again.
  const whileConnected = (start, next) => untilDisconnect((end, lost) => (socket.connected ? start(end) : lost()), next)
  const ask = (event, data, next) => whileConnected(end => socket.emit('admin.MinecraftIntegration.' + event, data, end), next)

  // For what the page shows: asked for again once there is a connection.
  function load (start, next) {
    untilDisconnect(start, (err, result) => {
      if (err && err.disconnected) return $(window).one('action:reconnected.mi', () => load(start, next))
      next(err, result)
    })
  }

  const read = (event, data, next) => load(end => socket.emit('admin.MinecraftIntegration.' + event, data, end), next)

  // NodeBB only translates admin/* namespaces when rendering ACP pages on the
  // server, so the [[mi:...]] keys in the page are translated here first.
  miACP.init = function () {
    const $root = $('#minecraft-integration-admin')

    translator.translate($root.html(), html => {
      $root.html(html)
      init()
    })
  }

  // The default avatar is kept in a hidden field as the base64 of a PNG.
  // Empty means the built-in Steve.
  function setDefaultAvatar (base) {
    var $preview = $('#defaultAvatarPreview')

    $('[name="defaultAvatar"]').val(base)
    $preview.attr('src', 'data:image/png;base64,' + (base || $preview.attr('data-steve')))
    $('#defaultAvatarReset').prop('disabled', !base)
  }

  // Any picture the browser can show is drawn onto a 64x64 square, cropped
  // to its middle, and kept as a PNG.
  function readDefaultAvatar (file) {
    if (!file) return

    var url = URL.createObjectURL(file)
    var image = new Image()

    image.onload = function () {
      var size = 64
      var side = Math.min(image.naturalWidth, image.naturalHeight)
      var canvas = document.createElement('canvas')
      var context = canvas.getContext('2d')

      canvas.width = canvas.height = size
      // Small pixel art is enlarged without blurring.
      context.imageSmoothingEnabled = side > size
      context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, size, size)

      URL.revokeObjectURL(url)
      setDefaultAvatar(canvas.toDataURL('image/png').split(',')[1])
    }

    image.onerror = function () {
      URL.revokeObjectURL(url)
      $('#defaultAvatarFile').val('')
      translator.translate('[[mi:error_default_avatar]]', function (message) { alerts.error(message) })
    }

    image.src = url
  }

  function init () {
    log('Loading admin data...')

    $avatarCDN = $('[name="avatarCDN"]')
    $avatarVariables = $('#avatarVariables')

    $form = $('#minecraft-integration')
    $tabServers = $('#mi-tab-servers')
    $tabSettings = $('#mi-tab-settings')
    $tabUsers = $('#mi-tab-users')
    $tabAvatars = $('#mi-tab-avatars')
    $tabPlayers = $('#mi-tab-players')
    $tabMaintenance = $('#mi-tab-maintenance')
    $serverList = $('#server-list')

    // Tables
    var $elTableUsers = $('#miTableUsers'),
      $elTableAvatars = $('#miTableAvatars'),
      $elTablePlayers = $('#miTablePlayers')

    // Lists, under the setting that allows them, the forum groups servers
    // asked to link that it doesn't list.
    function showRefusedGroups () {
      read('getRefusedGroups', {}, function (err, names) {
        const $refused = $('.mi-refused-groups')
        if (err || !Array.isArray(names) || !names.length) return $refused.addClass('hidden')

        $refused.find('.mi-refused-groups-list').text(names.join(', '))
        $refused.removeClass('hidden')
      })
    }

    // The source's default, for a style stored for another source.
    function fixAvatarStyle () {
      const $style = $avatarVariables.find('select')
      if ($style.length && $style.val() === null) $style.val(getDefaultStyle())
    }

    // The style the forum uses when none is set, or one the source shown
    // does not have.
    function getDefaultStyle () {
      const $options = $avatarVariables.find('select option')
      return $options.filter('[selected]').val() || $options.first().val()
    }

    // The source whose fields are shown.
    let shownSource = $avatarCDN.val()

    // Shows the fields of the chosen avatar source, with these values.
    function showAvatarVariables (values) {
      const chosen = $avatarCDN.val()

      ask('getAvatarCDN', {cdn: chosen}, (err, cdn) => {
        // Another source was chosen meanwhile.
        if ($avatarCDN.val() !== chosen) return
        if (err) {
          alerts.error(err)
          return $avatarCDN.val(shownSource)
        }

        app.parseAndTranslate('admin/partials/minecraft-integration/avatarVariables', {avatar: cdn || {}}, html => {
          if ($avatarCDN.val() !== chosen) return
          shownSource = chosen
          $avatarVariables.empty().append(html)
          if (values.avatarSize) $avatarVariables.find('[name="avatarSize"]').val(values.avatarSize)
          if (values.avatarStyle) $avatarVariables.find('[name="avatarStyle"]').val(values.avatarStyle)
          fixAvatarStyle()
        })
      })
    }

    // Rules for the fields that can be wrong. Each returns the language key
    // of its error message, or nothing when the value is fine.
    function isAddress (value) {
      var match = /^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?)(:(\d{1,5}))?$/.exec(value)

      if (!match) return false

      return !match[4] || (parseInt(match[4], 10) >= 1 && parseInt(match[4], 10) <= 65535)
    }

    var rules = {
      name: function (value) {
        if (value.trim().length < 6) return '[[mi:error_server_name]]'
      },
      address: function (value) {
        if (!value.trim()) return '[[mi:error_server_address]]'
        if (!isAddress(value.trim())) return '[[mi:error_server_address_invalid]]'
      },
      slug: function (value) {
        if (value && !/^[A-Za-z0-9-]{4,}$/.test(value)) return '[[mi:error_server_slug]]'
      },
      webChatDelay: function (value) {
        if (!(parseFloat(value) >= 0 && parseFloat(value) <= 3600)) return '[[mi:error_web_chat_delay]]'
      },
    }

    // Checks one field and shows its error next to it. Returns true if it is fine.
    function validate ($el) {
      var rule = rules[$el.attr('name')]
      if (!rule) return true

      var parent = $el.closest('.input-row'),
        help = parent.children('.help-text'),
        value = $el.val() || '',
        // A server saved by an older version, which had no such rules, can
        // keep its name and slug.
        error = value && value === $el.data('saved') ? null : rule(value)

      if (!error) {
        parent.removeClass('error')
        return true
      }

      parent.addClass('error').removeClass('active')
      translator.translate(error).then(function (text) {
        // The field may have been fixed or focused while this was translated.
        if (parent.hasClass('error')) help.text(text)
      })

      return false
    }

    // Checks every field inside the element, opening a server panel that has an error.
    function validateFields ($container) {
      var valid = true

      $container.find('input[name]').each(function (i, el) {
        if (!validate($(el))) valid = false
      })

      if (!valid) $container.find('.panel-body').collapse('show')

      return valid
    }

    function collapse (e) {
      $(e.delegateTarget).find('.panel-body').collapse('toggle')
    }

    // The settings the form was filled with, sent with it when it is saved:
    // only what was changed here is stored, see lib/form-changes.js.
    var loadedSettings = null
    var saves = 0
    var $loaded = $('<input type="hidden" name="loaded">').appendTo($form)

    // A server's text fields, by their name in its config.
    var SERVER_FIELDS = { name: 'name', address: 'address', slug: 'slug', APIKey: 'api-key', avatarCDN: 'server-avatar-cdn' }

    // And its checkboxes.
    var SERVER_FLAGS = { hidePlugins: 'hide-plugins', listPing: 'list-ping', disable: 'disable', trusted: 'trusted' }

    // A server's config as its editor shows it.
    function readServer ($server) {
      var shown = {}
      Object.keys(SERVER_FIELDS).forEach(function (key) { shown[key] = $server.find('[name="' + SERVER_FIELDS[key] + '"]').val() || '' })
      Object.keys(SERVER_FLAGS).forEach(function (key) { shown[key] = $server.find('[name="' + SERVER_FLAGS[key] + '"]').is(':checked') ? 1 : 0 })
      return shown
    }

    // What is stored for a server: for validate, and to save only what is
    // changed here. Another admin may change the rest meanwhile.
    function rememberSaved ($server, config) {
      config = config || readServer($server)
      $server.data('loaded', config)
      Object.keys(SERVER_FIELDS).forEach(function (key) {
        $server.find('[name="' + SERVER_FIELDS[key] + '"]').data('saved', String(config[key] || ''))
      })
    }

    function isOn (value) { return ['on', '1', 'true'].indexOf(String(value)) !== -1 }

    // Shows what the forum stored where it differs from what was sent, such
    // as a number over the limit, a new API key, or what another admin
    // changed since the page was opened. Not in a field that was
    // changed again before the forum answered.
    function showSaved ($container, fields, sent, saved) {
      Object.keys(fields).forEach(function (key) {
        var $field = $container.find('[name="' + fields[key] + '"]')
        if (!$field.length || saved[key] === undefined || saved[key] === null) return
        if ($field.is(':checkbox')) {
          if ($field.is(':checked') === isOn(sent[key])) $field.prop('checked', isOn(saved[key]))
          return
        }
        if ($field.val() === String(sent[key] || '') && $field.val() !== String(saved[key])) $field.val(String(saved[key]))
      })
    }

    // Add a server config to the list.
    function addServer (server) {
      log('Adding ' + (server ? 'existing' : 'new ') + 'server config.', server ? server : null)

      const $server = $serverTemplate.clone()

      // A new server gets its id from the forum when it is first saved.
      if (server) $server.attr('data-sid', server.sid)
      $server.on('click', '[data-toggle="collapse"]', collapse)

      // Select the API key when clicked.
      $server.on('click', '[name="api-key"]', function (e) {
        if (!$(this).val()) {
          regenKey($(this))
        } else {
          this.select()
        }
      })

      $server.find('a').text(server ? server.name : 'A Minecraft Server')

      $server.find('[name="name"]').val(server ? server.name : 'A Minecraft Server')
      $server.find('[name="address"]').val(server ? server.address : 'mc.example.com')
      if (server) $server.find('[name="api-key"]').val(server.APIKey)
      else regenKey($server.find('[name="api-key"]'), true)
      $server.find('[name="slug"]').val(server ? server.slug : '')
      $server.find('[name="server-avatar-cdn"]').val(server && server.avatarCDN ? server.avatarCDN : '')
      // A source this version does not know shows as the forum default.
      if ($server.find('[name="server-avatar-cdn"]').val() === null) $server.find('[name="server-avatar-cdn"]').val('')

      $server.find('[name="hide-plugins"]').prop('checked', server ? parseInt(server.hidePlugins, 10) : false)
      // On unless turned off, also for servers saved before it existed.
      $server.find('[name="list-ping"]').prop('checked', !server || String(server.listPing) !== '0')
      $server.find('[name="disable"]').prop('checked', !!server && String(server.disable) === '1')
      // On unless turned off, also for servers saved before it existed.
      $server.find('[name="trusted"]').prop('checked', !server || String(server.trusted) !== '0')

      if (server) rememberSaved($server)

      if (!server) {
        $server.find('.panel-body').collapse('toggle')
        setTimeout(function () { $server.find('[name="name"]').select() }, 400)
      }

      $server.appendTo($serverList)
    }

    function regenKey ($input, noSelect) {
      whileConnected(end => socket.emit('plugins.MinecraftIntegration.getKey', { }, end), function (err, data) {
        if (err || !data || !data.key) return alerts.error(err || 'Could not make a new key.')
        $input.val(data.key)
        if (noSelect) return
        $input.select()
      })
    }

    function makeButtons () {
      log('Adding buttons')

      // Servers
      $tabServers.on('click', '#mia-add-server', function (e) {
        // Not loaded yet.
        if ($serverTemplate) addServer()
      }).on('click', '.save', function (e) {
        var $server = $(this).closest('.panel')

        if (!validateFields($server)) return

        var config = readServer($server)

        // A second click must not add a new server twice.
        var $button = $(this).prop('disabled', true)

        ask('setServerConfig', {sid: $server.attr('data-sid'), config: config, loaded: $server.data('loaded')}, function (err, result) {
          $button.prop('disabled', false)
          if (err) return alerts.error(err)

          if (result && result.sid !== undefined) $server.attr('data-sid', result.sid)
          if (result && result.config) {
            showSaved($server, $.extend({}, SERVER_FIELDS, SERVER_FLAGS), config, result.config)
            $server.find('a').first().text($server.find('[name="name"]').val())
          }
          rememberSaved($server, result && result.config)
          alerts.success('Saved settings for ' + config.name)
          log('Save settings', config)
          loadServerStates()
        })
      }).on('focus', '.form-control', function () {
        var parent = $(this).closest('.input-row')

        $('.input-row.active').removeClass('active')
        parent.addClass('active').removeClass('error')

        var help = parent.find('.help-text')
        help.html(help.attr('data-help'))
      }).on('blur', 'input[name]', function () {
        validate($(this))
      }).on('input', '[name="name"]', function () {
        var $server = $(this).closest('.panel')
        $server.find('a').first().text($(this).val() || 'A Minecraft Server')
      }).on('click', '.regen-key', function (e) {
        regenKey($(this).closest('.input-row').find('input'))
      }).on('click', '.fa-times', function (e) {
        var $server = $(this).closest('.panel'), sid = $server.attr('data-sid'), name = $server.find('[name="name"]').val()

        // Never saved, so there is nothing to delete on the forum.
        if (sid === undefined) return $server.remove()

        var $message = $('<div><p>Are you sure?</p><p class="strong"></p><p class="text-danger strong">This cannot be undone.</p></div>')
        $message.find('.strong').first().text('This will delete all data from ' + name + ' (SID:' + sid + ').')

        confirmOnce($message.html(), function (result) {
          if (result) {
            ask('deleteServer', {sid: sid}, function (err) {
              if (err) return alerts.error(err)
              $server.remove()
            })
          }
        })
      })

      // Settings
      $tabSettings.on('click', '.save', function (e) {
        e.preventDefault()
        if (!validateFields($tabSettings)) return
        // Such as a number over the limit. NodeBB's settings module checks
        // this too, but doesn't call back then.
        if (!$form[0].reportValidity()) return

        var $button = $(this).prop('disabled', true)
        var fields = {}
        var sent = {}

        $form.find('[name]').each(function (i, el) {
          if (el === $loaded[0]) return
          fields[el.name] = el.name
          sent[el.name] = $(el).is(':checkbox') ? ($(el).is(':checked') ? 'on' : 'off') : $(el).val()
        })
        // A style that is not set is shown as the default one, which is no change.
        const loaded = $.extend({}, loadedSettings)
        const hasStyle = $avatarVariables.find('select option').get().some(option => option.value === loaded.avatarStyle)
        if (!hasStyle && loaded.avatarCDN === shownSource) loaded.avatarStyle = getDefaultStyle()
        $loaded.val(JSON.stringify(loaded))

        whileConnected(end => settings.save('minecraft-integration', $form, end), function (err) {
          $button.prop('disabled', false)
          if (err) return alerts.error(err)
          showRefusedGroups()
          alerts.success('Settings saved.')

          loadedSettings = $.extend({}, loadedSettings, sent)
          const save = ++saves

          read('getSettings', {}, function (err, saved) {
            // Saved again meanwhile.
            if (err || !saved || save !== saves) return
            showSaved($form, fields, sent, saved)
            fixAvatarStyle()
            loadedSettings = saved
            setDefaultAvatar($form.find('[name="defaultAvatar"]').val())
            if ($avatarCDN.val() !== shownSource) showAvatarVariables(saved)
          })
        })
      }).on('focus', '.form-control', function () {
        var parent = $(this).closest('.input-row')

        $('.input-row.active').removeClass('active')
        parent.addClass('active').removeClass('error')

        var help = parent.find('.help-text')
        help.html(help.attr('data-help'))
      }).on('blur', 'input[name]', function () {
        validate($(this))
      }).on('change', '#defaultAvatarFile', function () {
        readDefaultAvatar(this.files && this.files[0])
      }).on('click', '#defaultAvatarReset', function () {
        $('#defaultAvatarFile').val('')
        setDefaultAvatar('')
      })

      // Without a submit button in it, a form with one text field is sent by
      // the Enter key, which loads the page again.
      $form.on('submit', function (e) { e.preventDefault() })

      // Avatars
      $tabAvatars.on('click', '.mi-btn-delete-avatar', function (e) {
        var $this = $(this).closest('tr')

        ask('deleteAvatar', {name: $this.attr('data-player')}, function (err) {
          if (err) return alerts.error(err)
          $this.fadeOut(600, () => $this.remove())
        })
      }).on('click', '.mi-btn-refresh-avatar', function (e) {
        var $this = $(this),
          $avatar = $this.closest('tr').find('.mi-avatar')

        $avatar.fadeOut(600, function () {
          ask('refreshAvatar', {name: $this.closest('tr').attr('data-player')}, function (err, data) {
            if (err) alerts.error(err)
            else $avatar.attr('src', 'data:image/png;base64,' + data.base64)
            $avatar.fadeIn(600)
          })
        })
      })

      // Another source has its own styles. The size is kept.
      $avatarCDN.on('change', () => showAvatarVariables({ avatarSize: $avatarVariables.find('[name="avatarSize"]').val() }))

      // Players
      $tabPlayers.on('click', '.mi-btn-delete-player', function (e) {
        var $this = $(this).closest('tr')

        ask('deletePlayer', {id: $this.attr('data-uuid')}, function (err) {
          if (err) return alerts.error(err)
          $this.fadeOut(600, () => $this.remove())
        })
      }).on('click', '.mi-btn-refresh-player', function (e) {
        var $this = $(this).closest('tr'),
          $name = $this.find('.name').first()

        ask('refreshPlayer', {id: $this.attr('data-uuid')}, function (err, profile) {
          if (err) return alerts.error(err)
          $name.fadeOut(600, function () {
            $name.text(profile.name)
            $name.fadeIn(600)
          })
        })
      })

      // Users
      $tabUsers.on('click', '.mi-btn-delete-user', function (e) {
        var $this = $(this).closest('tr')

        confirmOnce('Unlink all of this user\'s players? Their forum account won\'t be deleted.', function (result) {
          if (!result) return

          ask('deleteUser', {uid: $this.attr('data-uid')}, function (err) {
            if (err) return alerts.error(err)
            $this.fadeOut(600, () => $this.remove())
          })
        })
      })

      // Maintenance
      $tabMaintenance.on('click', '#mi-btn-reset-avatars', function (e) {
        confirmOnce('Are you sure?<br/><br/>This will remove all avatars from the database.', function (result) {
          if (result) {
            ask('resetAvatars', { }, function (err) {
              if (err) return alerts.error(err)
              $elTableAvatars.find('tr[data-player]').remove()
              alerts.alert({
                type: 'info',
                alert_id: 'mi-alert-avatars',
                title: 'Avatars Cleared'
              })
            })
          }
        })
      })
    }

    // A double click asks once.
    let confirming = false

    function confirmOnce (message, callback) {
      if (confirming) return
      confirming = true

      bootbox.confirm(message, result => {
        confirming = false
        callback(result)
      })
    }

    // The tab named in the address, such as #mi-tab-settings, is shown, and
    // the address follows the tab that is shown.
    function showTabFromHash () {
      const $tab = location.hash ? $('#minecraft-integration-admin .nav-tabs a').filter((i, a) => $(a).attr('href') === location.hash) : $()

      require(['bootstrap'], bootstrap => {
        bootstrap.Tab.getOrCreateInstance(($tab.length ? $tab : $('#minecraft-integration-admin .nav-tabs a').first()).get(0)).show()
      })
    }

    function setupTabs () {
      $('#minecraft-integration-admin .nav-tabs').on('shown.bs.tab', 'a', function () {
        const hash = $(this).attr('href')
        if (location.hash !== hash) history.replaceState(history.state, '', location.pathname + location.search + hash)
      })

      $(window).off('hashchange.mi').on('hashchange.mi', showTabFromHash)
      // Not on the other ACP pages, where a dialog of this one would still
      // delete what it asks about.
      $(window).one('action:ajaxify.start', () => {
        $(window).off('hashchange.mi action:reconnected.mi')
        if (confirming) bootbox.hideAll()
      })

      if (location.hash) showTabFromHash()
    }

    makeButtons()
    setupTabs()

    // Nothing can be saved before the stored settings are shown.
    const $saveSettings = $tabSettings.find('.save').prop('disabled', true)

    load(end => settings.load('minecraft-integration', $form, end), function (err, values) {
      if (err) return alerts.error(err)

      log('Got settings.')
      loadedSettings = values
      setDefaultAvatar(values.defaultAvatar || '')
      fixAvatarStyle()
      shownSource = $avatarCDN.val()
      $saveSettings.prop('disabled', false)
    })

    showRefusedGroups()

    // Nor a server added before the others are listed.
    const $addServer = $('#mia-add-server').prop('disabled', true)

    read('getServersConfig', [], function (err, servers) {
      if (err) return alerts.error(err)

      log('Got server configurations.')
      log(servers)

      // Make this parse the template properly.
      // app.parseAndTranslate leaves non-admin namespaces untranslated in the ACP.
      require(['benchpress'], benchpress => {
        benchpress.render('admin/partials/minecraft-integration/server', {}).then(template => {
          translator.translate(template, translatedTemplate => {
            $serverTemplate = $($.parseHTML(translatedTemplate))
            $addServer.prop('disabled', false)
            servers.forEach(addServer)
            startServerStates()
          })
        })
      })
    })

    // Each server's connection, beside its name. Updated from the status
    // the forum sends to online users, and asked for again every 30
    // seconds, since a server that stops sending sends nothing to say so.
    // Like the dashboard, this can be paused; the choice is remembered.
    var stateTimer = null
    var liveKey = 'mi:acp:liveStatus'

    function showServerState (state) {
      var $server = $serverList.find('.panel[data-sid="' + state.sid + '"]')
      if (!$server.length) return

      // The texts are translated one after the other. Of two states shown at
      // once, only the newer one's are.
      var shown = ($server.data('mi-shown') || 0) + 1
      $server.data('mi-shown', shown)
      function isNewest () { return $server.data('mi-shown') === shown }

      var kind = state.disabled ? 'disabled' : !state.isServerOnline ? 'offline' : state.source === 'ping' ? 'ping' : 'connected'
      var classes = { connected: 'text-bg-success', ping: 'text-bg-warning', offline: 'text-bg-danger', disabled: 'text-bg-secondary' }
      var $badge = $server.find('.mi-server-state')
      var $detail = $server.find('.mi-server-state-detail')
      var parts = []

      if (state.isServerOnline && !state.disabled) parts.push('[[mi:acp_state_players, ' + state.onlinePlayers + ', ' + state.maxPlayers + ']]')

      // translator.translate answers an empty string at once, not as a promise.
      function translate (text) {
        return Promise.resolve(text ? translator.translate(text) : '')
      }

      translate('[[mi:acp_state_' + kind + ']]').then(function (text) {
        if (!isNewest()) return
        $badge.removeClass('text-bg-success text-bg-warning text-bg-danger text-bg-secondary').addClass(classes[kind]).text(text).prop('hidden', false)
      })

      translate(kind === 'connected' ? '' : '[[mi:acp_state_' + kind + '_help]]').then(function (help) {
        $badge.attr('title', help)
      })

      translate(parts.join('')).then(function (text) {
        if (!isNewest()) return
        $detail.text(text)
        if (state.timestamp) {
          var $time = $('<span class="timeago"></span>').attr('title', new Date(state.timestamp).toISOString())
          // A % would be escaped.
          translator.translate('[[mi:acp_state_last_status, @time@]]').then(function (label) {
            if (!isNewest()) return
            var pieces = label.split('@time@')
            $detail.append(text ? ' · ' : '', document.createTextNode(pieces[0]), $time, document.createTextNode(pieces[1] || ''))
            $time.timeago()
          })
        }
      })
    }

    function loadServerStates () {
      socket.emit('admin.MinecraftIntegration.getServersState', {}, function (err, states) {
        if (err || !Array.isArray(states)) return log('Could not get the servers\' state.')
        states.forEach(showServerState)
      })
    }

    function onLiveStatus (status) {
      if (status && status.sid !== undefined) {
        showServerState({
          sid: status.sid,
          disabled: !!status.disabled,
          isServerOnline: !!status.isServerOnline,
          source: status.source || (status.isServerOnline ? 'plugin' : ''),
          onlinePlayers: status.onlinePlayers || 0,
          maxPlayers: status.maxPlayers || 0,
          timestamp: parseInt(status.timestamp, 10) || 0,
        })
      }
    }

    function stopLive () {
      clearInterval(stateTimer)
      socket.off('mi.status', onLiveStatus)
    }

    function setLive (live) {
      stopLive()

      if (live) {
        socket.on('mi.status', onLiveStatus)
        stateTimer = setInterval(loadServerStates, 30000)
      }
    }

    function startServerStates () {
      var live = true
      try { live = localStorage.getItem(liveKey) !== '0' } catch (e) {}

      $('#mi-live-status').prop('checked', live).off('change').on('change', function () {
        setLive(this.checked)
        try { localStorage.setItem(liveKey, this.checked ? '1' : '0') } catch (e) {}
        if (this.checked) loadServerStates()
      })

      loadServerStates()
      setLive(live)

      // Stop when leaving the page.
      $(window).one('action:ajaxify.start', stopLive)
    }

    // Helpers
    function formatUuid (yuuid) {
      if (!yuuid) return null
      return yuuid.slice(0, 8) + '-' + yuuid.slice(8, 12) + '-' + yuuid.slice(12, 16) + '-' + yuuid.slice(16, 20) + '-' + yuuid.slice(20, 32)
    }

    // A user's picture, or the letter on a colour that the forum shows for
    // those without one.
    function userPicture (user) {
      if (user.picture) return $('<img class="userpic" width="40" height="40" alt="">').attr('src', user.picture)

      return $('<span class="userpic d-inline-flex align-items-center justify-content-center text-white" aria-hidden="true"></span>')
        .css({ width: 40, height: 40, backgroundColor: user['icon:bgColor'] || '#aaa' })
        .text(user['icon:text'] || '?')
    }

    // Populate tables.
    // Names, prefixes and pictures come from players and users, so they are
    // set as text and attributes, never as HTML.
    read('getUsers', { }, function (err, users) {
      if (err) return log(err)

      users.forEach(user => {
        const $row = $('<tr><td class="compact no-break"><a target="_blank"><span class="mi-user-picture"></span>&nbsp;&nbsp;<span class="mi-user-name"></span></a></td><td></td><td class="compact"><button type="button" class="btn btn-danger mi-btn-delete-user">Unlink</button></td></tr>')

        $row.attr('data-uid', user.uid)
        $row.find('a').attr('href', config.relative_path + '/user/' + encodeURIComponent(user.userslug))
        $row.find('.mi-user-picture').append(userPicture(user))
        $row.find('.mi-user-name').text(user.username)

        if (Array.isArray(user.players) && user.players.length) {
          const $players = $('<table class="table table-striped table-bordered" style="margin:0"><tr><th></th><th>Name</th><th>UUID</th></tr></table>')

          user.players.forEach(player => {
            const $player = $('<tr><td class="compact"></td><td></td><td></td></tr>')

            if (player.isPrimary) $player.children().eq(0).append('<i class="fa fa-star"></i>')
            $player.children().eq(1).text(player.name)
            $player.children().eq(2).text(formatUuid(player.id))
            $players.append($player)
          })

          $row.children().eq(1).append($players)
        }

        $elTableUsers.append($row)
      })
    })

    read('getAvatars', { }, function (err, avatars) {
      if (err) return log(err)

      avatars.forEach(avatar => {
        // data-player is the stored "source:name", so that refresh and delete
        // act on this source's copy.
        const $row = $('<tr><td class="compact"><img class="mi-avatar" width="40px" height="40px"></td><td class="compact" style="vertical-align: middle"></td><td class="no-break" style="vertical-align: middle"></td><td class="compact squish"><button type="button" class="btn btn-info mi-btn-refresh-avatar">Refresh</button></td><td class="compact"><button type="button" class="btn btn-danger mi-btn-delete-avatar">Delete</button></td></tr>')

        $row.attr('data-player', avatar.member)
        $row.find('.mi-avatar').attr('src', 'data:image/png;base64,' + avatar.base64)
        $row.children().eq(1).text(avatar.name)
        $row.children().eq(2).text(avatar.source || '')

        $elTableAvatars.append($row)
      })
    })

    read('getPlayers', { }, function (err, players) {
      if (err) return log(err)

      players.forEach(function (player) {
        const $row = $('<tr><td class="compact no-break"></td><td><span class="name"></span></td><td><span class="prefix"></span></td><td></td><td></td><td class="compact squish"><button type="button" class="btn btn-info mi-btn-refresh-player">Refresh</button></td><td class="compact"><button type="button" class="btn btn-danger mi-btn-delete-player">Delete</button></td></tr>')
        const $cells = $row.children()

        $row.attr('data-uuid', player.id)
        $cells.eq(0).text(formatUuid(player.id))
        $row.find('.name').text(player.name)
        $row.find('.prefix').text(player.prefix || 'No Prefix')
        $cells.eq(3).text(player.playtime || '')
        $cells.eq(4).text(player.lastonline ? new Date(parseInt(player.lastonline, 10)).toLocaleString() : '')

        $elTablePlayers.append($row)
      })
    })
  }

  return miACP
})
