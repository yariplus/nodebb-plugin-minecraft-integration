/* globals app, config, socket, bootbox, $ */

define('admin/plugins/minecraft-integration', ['translator', 'alerts'], function (translator, alerts) {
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
      socket.emit('admin.MinecraftIntegration.getRefusedGroups', {}, function (err, names) {
        const $refused = $('.mi-refused-groups')
        if (err || !Array.isArray(names) || !names.length) return $refused.addClass('hidden')

        $refused.find('.mi-refused-groups-list').text(names.join(', '))
        $refused.removeClass('hidden')
      })
    }

    // Fills the Settings tab. The values are the plugin's settings as the
    // server holds them, see admin.MinecraftIntegration.getSettings.
    function populateFields (values) {
      values = values || {}

      const flag = (name, on) => $(`[name="${name}"]`).prop('checked', on ? parseInt(values[name], 10) !== 0 : parseInt(values[name], 10) === 1)

      $('[name="avatarCDN"]').val(values.avatarCDN || 'mojang')
      flag('showDisplayNames')
      flag('showPrefixes')
      flag('requireLink')
      flag('gameNotifications', true)
      flag('allowSharedPlayers', true)
      flag('useDefaultColors')
      $('[name="maxPlayersPerUser"]').val(parseInt(values.maxPlayersPerUser, 10) > 0 ? parseInt(values.maxPlayersPerUser, 10) : 0)
      $('[name="linkableGroups"]').val(typeof values.linkableGroups === 'string' ? values.linkableGroups : '')
      $('[name="log-level"]').val(values.logLevel || 'info')
      ;['defaultColorMOTD', 'defaultColorLabels', 'defaultColorText'].forEach(name => $(`[name="${name}"]`).val(values[name] || '#000000'))
      $('[name="webChatDelay"]').val(parseFloat(values.webChatDelay) >= 0 ? values.webChatDelay : 3)
      setDefaultAvatar(values.defaultAvatar || '')
      setAvatarVariables(values.avatarVariables)
    }

    function setAvatarVariables (vars) {
      if (!vars || typeof vars !== 'object') return

      for (const key in vars) {
        const $el = $avatarVariables.find(`[name="${key}"]`)
        const val = $el.attr('type') === 'number' ? parseInt(vars[key], 10) || '' : vars[key]
        // A style the source does not have keeps the source's default.
        if ($el.is('select') && !$el.find('option').filter((i, option) => option.value === val).length) continue
        $el.val(val)
      }
    }

    function readAvatarVariables () {
      const vars = {}

      $avatarVariables.find('[name]').each((i, el) => {
        const $el = $(el)
        vars[$el.attr('name')] = $el.attr('type') === 'number' ? parseInt($el.val(), 10) || '' : $el.val()
      })

      return vars
    }

    // The Settings tab's values, as admin.MinecraftIntegration.saveSettings takes them.
    function readFields () {
      const checked = name => $(`[name="${name}"]`).prop('checked') ? 1 : 0
      const values = {
        avatarCDN: $('[name="avatarCDN"]').val() || 'mojang',
        showDisplayNames: checked('showDisplayNames'),
        showPrefixes: checked('showPrefixes'),
        requireLink: checked('requireLink'),
        gameNotifications: checked('gameNotifications'),
        maxPlayersPerUser: parseInt($('[name="maxPlayersPerUser"]').val(), 10) > 0 ? parseInt($('[name="maxPlayersPerUser"]').val(), 10) : 0,
        allowSharedPlayers: checked('allowSharedPlayers'),
        linkableGroups: String($('[name="linkableGroups"]').val() || ''),
        logLevel: $('[name="log-level"]').val() || 'info',
        useDefaultColors: checked('useDefaultColors'),
        webChatDelay: parseFloat($('[name="webChatDelay"]').val()) >= 0 ? parseFloat($('[name="webChatDelay"]').val()) : 3,
        defaultAvatar: $('[name="defaultAvatar"]').val() || '',
        avatarVariables: readAvatarVariables(),
      }

      ;['defaultColorMOTD', 'defaultColorLabels', 'defaultColorText'].forEach(name => { values[name] = $(`[name="${name}"]`).val() || '#000000' })

      return values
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

    // What is stored for a server's fields, see validate.
    function rememberSaved ($server) {
      $server.find('input[name]').each(function (i, el) { $(el).data('saved', $(el).val()) })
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

      if (server) rememberSaved($server)

      if (!server) {
        $server.find('.panel-body').collapse('toggle')
        setTimeout(function () { $server.find('[name="name"]').select() }, 400)
      }

      $server.appendTo($serverList)
    }

    function regenKey ($input, noSelect) {
      socket.emit('plugins.MinecraftIntegration.getKey', { }, function (err, data) {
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
        addServer()
      }).on('click', '.save', function (e) {
        var $server = $(this).closest('.panel')

        if (!validateFields($server)) return

        var config = {
          name: $server.find('[name=name]').val(),
          address: $server.find('[name=address]').val(),
          slug: $server.find('[name=slug]').val(),
          APIKey: $server.find('[name=api-key]').val(),
          avatarCDN: $server.find('[name=server-avatar-cdn]').val() || '',
          hidePlugins: $server.find('[name=hide-plugins]').is(':checked') ? 1 : 0,
          listPing: $server.find('[name=list-ping]').is(':checked') ? 1 : 0,
          disable: $server.find('[name=disable]').is(':checked') ? 1 : 0,
        }

        socket.emit('admin.MinecraftIntegration.setServerConfig', {sid: $server.attr('data-sid'), config: config}, function (err, result) {
          if (err) return alerts.error(err)

          if (result && result.sid !== undefined) $server.attr('data-sid', result.sid)
          rememberSaved($server)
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

        bootbox.confirm($message.html(), function (result) {
          if (result) {
            socket.emit('admin.MinecraftIntegration.deleteServer', {sid: sid}, function (err) {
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

        const $button = $(this).prop('disabled', true)

        socket.emit('admin.MinecraftIntegration.saveSettings', readFields(), function (err, values) {
          $button.prop('disabled', false)
          if (err) return alerts.error(err)
          if (values) populateFields(values)
          showRefusedGroups()
          alerts.success('Settings saved.')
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
      }).on('click', '#mia-delete', function (e) {
        bootbox.confirm('Are you sure?<p class="text-danger strong">This will delete all data from all Minecraft servers.</p>', function (result) {
          if (result) {
            socket.emit('admin.settings.resetMinecraftIntegration')
          }
        })
      })

      // Avatars
      $tabAvatars.on('click', '.mi-btn-delete-avatar', function (e) {
        var $this = $(this).closest('tr')

        socket.emit('admin.MinecraftIntegration.deleteAvatar', {name: $this.attr('data-player')}, function (err) {
          if (err) return log(err)
          $this.fadeOut(600, () => $this.remove())
        })
      }).on('click', '.mi-btn-refresh-avatar', function (e) {
        var $this = $(this),
          $avatar = $this.closest('tr').find('.mi-avatar')

        $avatar.fadeOut(600, function () {
          socket.emit('admin.MinecraftIntegration.refreshAvatar', {name: $this.closest('tr').attr('data-player')}, function (err, data) {
            if (err) log(err)
            else $avatar.attr('src', 'data:image/png;base64,' + data.base64)
            $avatar.fadeIn(600)
          })
        })
      })

      // Another source has its own styles. The size is kept.
      $avatarCDN.on('change', () => {
        const vars = readAvatarVariables()

        socket.emit('admin.MinecraftIntegration.getAvatarCDN', {cdn: $avatarCDN.val()}, (err, cdn) => {
          if (err || !cdn) return $avatarVariables.empty()

          app.parseAndTranslate('admin/plugins/avatarVariables', {avatar: cdn}, html => {
            $avatarVariables.empty().append(html)
            setAvatarVariables({ size: vars.size })
          })
        })
      })

      // Players
      $tabPlayers.on('click', '.mi-btn-delete-player', function (e) {
        var $this = $(this).closest('tr')

        socket.emit('admin.MinecraftIntegration.deletePlayer', {id: $this.attr('data-uuid')}, function (err) {
          if (err) return log(err)
          $this.fadeOut(600, () => $this.remove())
        })
      }).on('click', '.mi-btn-refresh-player', function (e) {
        var $this = $(this).closest('tr'),
          $name = $this.find('.name').first()

        socket.emit('admin.MinecraftIntegration.refreshPlayer', {id: $this.attr('data-uuid')}, function (err, profile) {
          if (err) return log(err)
          $name.fadeOut(600, function () {
            $name.text(profile.name)
            $name.fadeIn(600)
          })
        })
      })

      // Users
      $tabUsers.on('click', '.mi-btn-delete-user', function (e) {
        var $this = $(this).closest('tr')

        bootbox.confirm('Unlink all of this user\'s players? Their forum account won\'t be deleted.', function (result) {
          if (!result) return

          socket.emit('admin.MinecraftIntegration.deleteUser', {uid: $this.attr('data-uid')}, function (err) {
            if (err) return log(err)
            $this.fadeOut(600, () => $this.remove())
          })
        })
      })

      // Maintenance
      $tabMaintenance.on('click', '#mi-btn-reset-avatars', function (e) {
        bootbox.confirm('Are you sure?<br/><br/>This will remove all avatars from the database.', function (result) {
          if (result) {
            socket.emit('admin.MinecraftIntegration.resetAvatars', { }, function () {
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
      // Not on the other ACP pages.
      $(window).one('action:ajaxify.start', () => $(window).off('hashchange.mi'))

      if (location.hash) showTabFromHash()
    }

    makeButtons()
    setupTabs()

    // The page shows the fields of the forum's avatar source, so the stored
    // values fit them.
    socket.emit('admin.MinecraftIntegration.getSettings', {}, function (err, values) {
      if (err) return alerts.error(err)

      log('Got settings.')
      populateFields(values)
    })

    showRefusedGroups()

    socket.emit('admin.MinecraftIntegration.getServersConfig', [], function (err, servers) {
      if (err) return console.log('Error getting servers:')

      log('Got server configurations.')
      log(servers)

      // Make this parse the template properly.
      // app.parseAndTranslate leaves non-admin namespaces untranslated in the ACP.
      require(['benchpress'], benchpress => {
        benchpress.render('admin/plugins/server', {}).then(template => {
          translator.translate(template, translatedTemplate => {
            $serverTemplate = $($.parseHTML(translatedTemplate))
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
        $badge.removeClass('text-bg-success text-bg-warning text-bg-danger text-bg-secondary').addClass(classes[kind]).text(text).prop('hidden', false)
      })

      translate(kind === 'connected' ? '' : '[[mi:acp_state_' + kind + '_help]]').then(function (help) {
        $badge.attr('title', help)
      })

      translate(parts.join('')).then(function (text) {
        $detail.text(text)
        if (state.timestamp) {
          var $time = $('<span class="timeago"></span>').attr('title', new Date(state.timestamp).toISOString())
          translator.translate('[[mi:acp_state_last_status, %1]]').then(function (label) {
            var pieces = label.split('%1')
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

    // Populate tables.
    // Names, prefixes and pictures come from players and users, so they are
    // set as text and attributes, never as HTML.
    socket.emit('admin.MinecraftIntegration.getUsers', { }, function (err, users) {
      if (err) return log(err)

      users.forEach(user => {
        const $row = $('<tr><td class="compact no-break"><a target="_blank"><img class="userpic" width="40px" height="40px">&nbsp;&nbsp;<span></span></a></td><td></td><td class="compact"><button type="button" class="btn btn-danger mi-btn-delete-user">Unlink</button></td></tr>')

        $row.attr('data-uid', user.uid)
        $row.find('a').attr('href', config.relative_path + '/user/' + encodeURIComponent(user.userslug))
        $row.find('img').attr('src', user.picture || '')
        $row.find('span').text(user.username)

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

    socket.emit('admin.MinecraftIntegration.getAvatars', { }, function (err, avatars) {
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

    socket.emit('admin.MinecraftIntegration.getPlayers', { }, function (err, players) {
      if (err) return log(err)

      players.forEach(function (player) {
        const $row = $('<tr><td class="compact no-break"></td><td><span class="name"></span></td><td><span class="prefix"></span></td><td></td><td></td><td class="compact squish"><button type="button" class="btn btn-info mi-btn-refresh-player">Refresh</button></td><td class="compact"><button type="button" class="btn btn-danger mi-btn-delete-player">Delete</button></td></tr>')
        const $cells = $row.children()

        $row.attr('data-uuid', player.id)
        $cells.eq(0).text(formatUuid(player.id))
        $row.find('.name').text(player.name)
        // Without the Minecraft format codes.
        $row.find('.prefix').text(String(player.prefix || '').replace(/[\u00a7&][0-9a-fk-or]/gi, '') || 'No Prefix')
        $cells.eq(3).text(player.playtime || '')
        $cells.eq(4).text(player.lastonline ? new Date(parseInt(player.lastonline, 10)).toLocaleString() : '')

        $elTablePlayers.append($row)
      })
    })
  }

  return miACP
})
