const { db, User, translator, nconf } = require('./nodebb')
const Languages = require.main.require('./src/languages')
const { getServerConfig, getServerStatus, getServersConfig } = require('./servers')
const Logger = require('./logger')
const { renderTemplate } = require('./templates')

const Config = require('./config')
const { parseFormatCodes, stripFormatCodes, escapeHTML, decodeEntities, chosenColor } = require('./utils')
const async = require.main.require('async')

const { render: processChat } = require('./widgets/chat')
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
    (data, next) => getLanguage(widget, lang => {
      data.uid = widget.uid
      data.lang = lang
      next(null, data)
    }),
    async.apply(processWidget),
  ], (err, data) => {
    if (err) {
      // No data for this widget, for example a server that has never sent
      // its status. The widget is left out unless it is set to show anyway,
      // which it is not for a server that was deleted or turned off.
      if (!widget.data || widget.data.showNoData !== 'on' || err.noServer) return callback()

      return getLanguage(widget, lang => translator.translate('<div class="mi-container mi-no-data opacity-75 p-3">[[mi:no_data]]</div>', lang, html => {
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

      renderTemplate(app, `minecraft-integration/widgets/${type}`, { ...data, ...(table ? { table } : {}), _i18n: strings }, (err, html) => {
        if (err) return callback(err)

        widget.html = html
        callback(null, widget)
      })
    })
  })
}

const BORDER_STYLES = ['double', 'ridge', 'groove', 'inset', 'outset', 'solid', 'dashed', 'dotted']

// The colours of a widget, set on it or else the forum-wide default ones. A
// text colour that was chosen shows also without "Use Custom Colors", on a
// widget saved by a version that ignored the box.
function setColors (data) {
  const defaults = Config.getDefaultColors()
  const custom = data.useColors === 'on'

  ;['colorMOTD', 'colorLabels', 'colorText'].forEach(field => {
    data[field] = chosenColor(data[field]) || defaults[field] || 'unset'
  })

  // '' where neither is set, for the templates that leave the theme's then.
  data.textColor = data.colorText === 'unset' ? '' : data.colorText

  // These have no default, and no version before used them.
  const only = value => (custom ? chosenColor(value) : '')
  ;['colorTitle', 'colorBar', 'colorTally', 'chartColor'].forEach(field => { data[field] = only(data[field]) })

  // Two colours with those between a mix. With one chosen, all have it.
  const start = only(data.colorStart)
  const end = only(data.colorEnd)
  data.colorStart = start || end
  data.colorEnd = end || start

  // The borders of the players' avatars: the first has the first colour, the
  // last the last, and those between a mix. Drawn in client.js, as players
  // come and go.
  data.borderStyle = BORDER_STYLES.includes(data.border) ? data.border : ''
  data.borderFrom = data.colorStart
  data.borderTo = data.colorEnd
}

// TODO: Only add required fields.
function formatWidget (data, callback) {
  // API checks for invalid SIDs.
  async.parallel({
    status: async.apply(getServerStatus, data.sid),
    config: async.apply(getServerConfig, data.sid),
  }, (err, results) => {
    if (err) return callback(err)

    const { status, config } = results
    if (!config || status.disabled) return callback(Object.assign(new Error(`Server ${data.sid} is disabled.`), { noServer: true }))

    for (const p in status) data[p] = status[p]

    // The server's name is the one it has in the ACP: what a status sends is
    // the name of the server software, and there is none while it is offline.
    const name = (config && config.name) || status.name

    // Either way the name and the MOTD are HTML from here on, with the text
    // the Minecraft server sent escaped. The templates and the title print
    // them as they are.
    if (data.parseFormatCodes === 'on') {
      data.name = parseFormatCodes(name)
      data.motd = parseFormatCodes(status.motd)
    } else {
      data.name = escapeHTML(stripFormatCodes(name))
      data.motd = escapeHTML(stripFormatCodes(status.motd))
    }

    // A function, so that "$&" and similar sequences in a MOTD are not read as
    // replacement patterns.
    // Once each: the text put in may have {{name}} or {{motd}} in it.
    const fill = (text, escape) => String(text || '').replace(/\{\{(motd|name)\}\}/g, (match, field) => escape(data[field]))
    data.title = fill(data.title, text => text)
    data.container = fill(data.container, escapeBraces)

    setColors(data)
    if (data.title && data.colorTitle) data.title = `<span style="color: ${data.colorTitle}">${data.title}</span>`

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
    { widget: 'mi-chat', name: '[[mi:widget_chat]]', content: 'admin/partials/minecraft-integration/widgets/chat', description: '[[mi:widget_chat_description]]' },
    { widget: 'mi-map', name: '[[mi:widget_map]]', content: 'admin/partials/minecraft-integration/widgets/map', description: '[[mi:widget_map_description]]' },
    { widget: 'mi-ping-graph', name: '[[mi:widget_ping_graph]]', content: 'admin/partials/minecraft-integration/widgets/ping-graph', description: '[[mi:widget_ping_graph_description]]' },
    { widget: 'mi-players-graph', name: '[[mi:widget_players_graph]]', content: 'admin/partials/minecraft-integration/widgets/players-graph', description: '[[mi:widget_players_graph_description]]' },
    { widget: 'mi-players-grid', name: '[[mi:widget_players_grid]]', content: 'admin/partials/minecraft-integration/widgets/players-grid', description: '[[mi:widget_players_grid_description]]' },
    { widget: 'mi-status', name: '[[mi:widget_status]]', content: 'admin/partials/minecraft-integration/widgets/status', description: '[[mi:widget_status_description]]' },
    { widget: 'mi-top-graph', name: '[[mi:widget_top_graph]]', content: 'admin/partials/minecraft-integration/widgets/top-graph', description: '[[mi:widget_top_graph_description]]' },
    { widget: 'mi-top-list', name: '[[mi:widget_top_list]]', content: 'admin/partials/minecraft-integration/widgets/top-list', description: '[[mi:widget_top_list_description]]' },
    { widget: 'mi-scoreboard-list', name: '[[mi:widget_scoreboard_list]]', content: 'admin/partials/minecraft-integration/widgets/scoreboard-list', description: '[[mi:widget_scoreboard_list_description]]' },
    { widget: 'mi-tps-graph', name: '[[mi:widget_tps_graph]]', content: 'admin/partials/minecraft-integration/widgets/tps-graph', description: '[[mi:widget_tps_graph_description]]' },
    { widget: 'mi-vote-list', name: '[[mi:widget_vote_list]]', content: 'admin/partials/minecraft-integration/widgets/vote-list', description: '[[mi:widget_vote_list_description]]' },
  ]

  // Server list for editing widgets.
  getServersConfig((err, servers) => {
    if (err) Logger.error('Could not load the servers for the widget settings:', err)

    async.each(_widgets, (widget, next) => {
      renderTemplate(app, widget.content, {servers}, (err, content) => {
        // Without the widget, or its fields, saving the editor would remove
        // what was set. So the whole page fails, as it does for NodeBB's own.
        if (err) return next(err)

        async.map([content, widget.name, widget.description], (text, next) => {
          translator.translate(text, text => next(null, text))
        }, (err, [content, name, description]) => {
          Object.assign(widget, { content, name, description })
          next()
        })
      })
    }, err => {
      widgets = widgets.concat(_widgets)
      next(err, widgets)
    })
  })
}

const renderChat = (widget, callback) => render(processChat, 'chat', widget, callback)
// Widgets of versions up to 0.7 that no longer exist: left out where they are
// still on a page.
const renderDirectory = (widget, callback) => callback()
const renderGallery = renderDirectory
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
    callback(null, { html: (widget && widget.html) || '', title: widget ? decodeEntities(String(data.title).replace(/<[^>]*>/g, '')) : '' })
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
