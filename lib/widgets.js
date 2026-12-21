const { db, User, translator, nconf } = require('./nodebb')
const Languages = require.main.require('./src/languages')
const { getServerStatus, getServersConfig } = require('./servers')
const Logger = require('./logger')

const Config = require('./config')
const { parseFormatCodes, escapeHTML } = require('./utils')

const stripFormatCodes = text => String(text || '').replace(/(?:[§&]|\\u00A7)[0-9a-fk-or]/gi, '')
const async = require.main.require('async')

const { render: processChat } = require('./widgets/chat')
const { render: processDirectory } = require('./widgets/directory')
const { render: processGallery } = require('./widgets/gallery')
const { render: processMap } = require('./widgets/map')
const { render: processPingGraph } = require('./widgets/ping-graph')
const { render: processPlayersGraph } = require('./widgets/players-graph')
const { render: processPlayersGrid } = require('./widgets/players-grid')
const { render: processStatus } = require('./widgets/status')
const { render: processTopGraph } = require('./widgets/top-graph')
const { render: processTopList } = require('./widgets/top-list')
const { render: processScoreboardList } = require('./widgets/scoreboard-list')
const { render: processTPSGraph } = require('./widgets/tps-graph')
const { render: processVoteList } = require('./widgets/vote-list')

const defaultStrings = require('../public/language/en-US/mi.json')

let app

const init = _app => (app = _app)

// The visitor's language, as NodeBB picks it for the page: the widget's
// template data carries the page's config, for pages and the API alike.
function getLanguage (widget, callback) {
  const req = widget.req || {}
  const config = (widget.templateData && widget.templateData.config) || (widget.res && widget.res.locals && widget.res.locals.config) || {}
  const lang = (req.query && typeof req.query.lang === 'string' && req.query.lang) || config.userLang

  if (lang) return callback(lang)

  Promise.resolve().then(() => User.getSettings(widget.uid || 0)).then(settings => callback(settings && settings.userLang), () => callback())
}

// The strings of the visitor's language, as the page has them.
function getStrings (widget, callback) {
  const strings = widget.res && widget.res.locals && widget.res.locals._i18n

  if (strings) return callback(strings)

  getLanguage(widget, lang => {
    try {
      callback(Languages.getFull(lang || 'en-GB'))
    } catch (e) {
      callback({})
    }
  })
}

// The container is compiled by NodeBB as a Benchpress template, so braces
// in what is put into it would be run as template code.
const escapeBraces = text => String(text).replace(/\{/g, '&#123;').replace(/\}/g, '&#125;')

function render (processWidget, type, widget, callback) {
  async.waterfall([
    async.apply(formatWidget, widget.data),
    (data, next) => {
      data.uid = widget.uid
      next(null, data)
    },
    async.apply(processWidget),
  ], (err, data) => {
    if (err) {
      // No data for this widget, for example a server that has never sent
      // its status. The widget is left out unless it is set to show anyway.
      if (!widget.data || widget.data.showNoData !== 'on') return callback()

      return getLanguage(widget, lang => translator.translate('<div class="mi-container mi-no-data text-muted p-3">[[mi:no_data]]</div>', lang, html => {
        widget.html = html
        callback(null, widget)
      }))
    }

    // The templates translate their own strings with tx(), from the
    // visitor's language. The rendered widget is not run through the
    // translator, so [[...]] in server, player or plugin text stays text.
    getStrings(widget, strings => {
      // A graph's table is made in charts.js, with its headers as keys.
      const table = data.table && String(data.table).replace(/\[\[mi:(graph_time|player)\]\]/g, (match, key) => escapeHTML((strings.mi && strings.mi[key]) || defaultStrings[key]))

      app.render(`widgets/${type}`, { ...data, ...(table ? { table } : {}), _i18n: strings }, (err, html) => {
        if (err) return callback(err)

        widget.html = html
        callback(null, widget)
      })
    })
  })
}

// TODO: Only add required fields.
function formatWidget (data, callback) {
  // API checks for invalid SIDs.
  getServerStatus(data.sid, (err, status) => {
    if (err) return callback(err)
    if (status.disabled) return callback(new Error(`Server ${data.sid} is disabled.`))

    for (const p in status) data[p] = status[p]

    data.onlinePlayers = status.players.length

    // Either way the name and the MOTD are HTML from here on, with the text
    // the Minecraft server sent escaped. The templates and the title print
    // them as they are.
    if (data.parseFormatCodes === 'on') {
      data.name = parseFormatCodes(status.name)
      data.motd = parseFormatCodes(status.motd)
    } else {
      data.name = escapeHTML(stripFormatCodes(status.name))
      data.motd = escapeHTML(stripFormatCodes(status.motd))
    }

    // A function, so that "$&" and similar sequences in a MOTD are not read as
    // replacement patterns.
    data.title = String(data.title || '').replace(/\{\{motd\}\}/, () => data.motd)
    data.title = data.title.replace(/\{\{name\}\}/, () => data.name)
    data.container = String(data.container || '').replace(/\{\{motd\}\}/, () => escapeBraces(data.motd))
    data.container = data.container.replace(/\{\{name\}\}/, () => escapeBraces(data.name))

    // A colour set on the widget wins, then the forum-wide default colours.
    const defaults = Config.getDefaultColors()

    data.colorTitle = data.colorTitle || 'unset'
    data.colorMOTD = data.colorMOTD || defaults.colorMOTD || 'unset'
    data.colorLabels = data.colorLabels || defaults.colorLabels || 'unset'
    data.colorText = data.colorText || defaults.colorText || 'unset'

    data.container = data.container ? data.container.replace(/class="(panel-body|card-body)"/, 'class="$1" style="padding:0;"') : null

    data.config = data.config || {}
    data.config.relative_path = nconf.get('relative_path')

    data.pocket = data.pocket ? 'pocket' : ''

    callback(null, data)
  })
}

function getWidgets (widgets, next) {
  // Names and descriptions are translated with the templates below.
  const _widgets = [
    { widget: 'mi-chat', name: '[[mi:widget_chat]]', content: 'admin/widgets/chat.tpl', description: '[[mi:widget_chat_description]]' },
    { widget: 'mi-map', name: '[[mi:widget_map]]', content: 'admin/widgets/map.tpl', description: '[[mi:widget_map_description]]' },
    { widget: 'mi-ping-graph', name: '[[mi:widget_ping_graph]]', content: 'admin/widgets/ping-graph.tpl', description: '[[mi:widget_ping_graph_description]]' },
    { widget: 'mi-players-graph', name: '[[mi:widget_players_graph]]', content: 'admin/widgets/players-graph.tpl', description: '[[mi:widget_players_graph_description]]' },
    { widget: 'mi-players-grid', name: '[[mi:widget_players_grid]]', content: 'admin/widgets/players-grid.tpl', description: '[[mi:widget_players_grid_description]]' },
    { widget: 'mi-status', name: '[[mi:widget_status]]', content: 'admin/widgets/status.tpl', description: '[[mi:widget_status_description]]' },
    { widget: 'mi-top-graph', name: '[[mi:widget_top_graph]]', content: 'admin/widgets/top-graph.tpl', description: '[[mi:widget_top_graph_description]]' },
    { widget: 'mi-top-list', name: '[[mi:widget_top_list]]', content: 'admin/widgets/top-list.tpl', description: '[[mi:widget_top_list_description]]' },
    { widget: 'mi-scoreboard-list', name: '[[mi:widget_scoreboard_list]]', content: 'admin/widgets/scoreboard-list.tpl', description: '[[mi:widget_scoreboard_list_description]]' },
    { widget: 'mi-tps-graph', name: '[[mi:widget_tps_graph]]', content: 'admin/widgets/tps-graph.tpl', description: '[[mi:widget_tps_graph_description]]' },
    { widget: 'mi-vote-list', name: '[[mi:widget_vote_list]]', content: 'admin/widgets/vote-list.tpl', description: '[[mi:widget_vote_list_description]]' },
    // { widget: "mi-directory",     name: "Minecraft Player Directory",  content: 'admin/widgets/directory.tpl',     description: "Find and view information on players." },
    // { widget: "mi-gallery",       name: "Minecraft Gallery",           content: 'admin/widgets/gallery.tpl',       description: "A gallery of player uploaded screenshots." },
  ]

  // Server list for editing widgets.
  getServersConfig((err, servers) => {
    if (err) Logger.error('Could not load the servers for the widget settings:', err)

    async.each(_widgets, (widget, next) => {
      app.render(widget.content, {servers}, (err, content) => {
        async.map([content, widget.name, widget.description], (text, next) => {
          translator.translate(text, text => next(null, text))
        }, (err, [content, name, description]) => {
          Object.assign(widget, { content, name, description })
          next()
        })
      })
    }, err => {
      widgets = widgets.concat(_widgets)
      next(null, widgets)
    })
  })
}

const renderChat = (widget, callback) => render(processChat, 'chat', widget, callback)
const renderDirectory = (widget, callback) => render(processDirectory, 'directory', widget, callback)
const renderGallery = (widget, callback) => render(processGallery, 'gallery', widget, callback)
const renderMap = (widget, callback) => render(processMap, 'map', widget, callback)
const renderPingGraph = (widget, callback) => render(processPingGraph, 'ping-graph', widget, callback)
const renderPlayersGraph = (widget, callback) => render(processPlayersGraph, 'players-graph', widget, callback)
const renderPlayersGrid = (widget, callback) => render(processPlayersGrid, 'players-grid', widget, callback)
const renderStatus = (widget, callback) => render(processStatus, 'status', widget, callback)
const renderTopGraph = (widget, callback) => render(processTopGraph, 'top-graph', widget, callback)
const renderTopList = (widget, callback) => render(processTopList, 'top-list', widget, callback)
const renderScoreboardList = (widget, callback) => render(processScoreboardList, 'scoreboard-list', widget, callback)
const renderTPSGraph = (widget, callback) => render(processTPSGraph, 'tps-graph', widget, callback)
const renderVoteList = (widget, callback) => render(processVoteList, 'vote-list', widget, callback)

// The widget types an admin can preview, by the name used in the widget list.
const previews = {
  'mi-chat': renderChat,
  'mi-map': renderMap,
  'mi-players-grid': renderPlayersGrid,
  'mi-ping-graph': renderPingGraph,
  'mi-players-graph': renderPlayersGraph,
  'mi-status': renderStatus,
  'mi-top-graph': renderTopGraph,
  'mi-top-list': renderTopList,
  'mi-scoreboard-list': renderScoreboardList,
  'mi-tps-graph': renderTPSGraph,
  'mi-vote-list': renderVoteList,
}

// Renders a widget from settings that have not been saved, for the preview
// in the widget editor: {html, title}, html empty if the widget would not show.
function preview (payload, uid, callback) {
  const type = payload && payload.widget
  const data = {}

  if (!Object.prototype.hasOwnProperty.call(previews, type)) return callback(new Error('[[error:invalid-data]]'))

  // The settings are the editor's form fields: strings only.
  Object.keys((payload && payload.data) || {}).slice(0, 100).forEach(name => {
    const value = payload.data[name]

    if (typeof value === 'string' && value.length <= 10000) data[name] = value
  })

  data.title = data.title || ''
  data.container = ''

  previews[type]({ data, uid }, (err, widget) => {
    if (err) return callback(err)

    // The title as plain text, without the spans of parsed format codes.
    callback(null, { html: (widget && widget.html) || '', title: widget ? String(data.title).replace(/<[^>]*>/g, '') : '' })
  })
}

module.exports = {
  preview,
  init,
  getWidgets,
  renderChat,
  renderDirectory,
  renderGallery,
  renderMap,
  renderPingGraph,
  renderPlayersGraph,
  renderPlayersGrid,
  renderStatus,
  renderTopGraph,
  renderTopList,
  renderScoreboardList,
  renderTPSGraph,
  renderVoteList,
}
