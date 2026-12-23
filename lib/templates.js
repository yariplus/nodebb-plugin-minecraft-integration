const fs = require('fs')
const path = require('path')
const Logger = require('./logger')

const DIR = path.join(__dirname, '../public/templates')

// A template of the plugin as NodeBB builds it, with its IMPORTs in place.
async function readTemplate (name) {
  let template = await fs.promises.readFile(path.join(DIR, `${name}.tpl`), 'utf8')

  for (const [tag, partial] of template.matchAll(/<!-- IMPORT (\S+)\.tpl -->/g)) {
    const text = await readTemplate(partial)
    template = template.replace(tag, () => text)
  }

  return template
}

let warned = false

// app.render for the plugin's widgets and their forms. A forum that was only
// restarted after an update doesn't have the new templates built. Widgets
// would be gone until it is, and saving the widget editor without the forms
// would remove what was set in them: then the plugin's own files are used.
function renderTemplate (app, name, data, callback) {
  app.render(name, data, (err, html) => {
    // Express gives the view it couldn't find with the error.
    if (!err || !err.view) return callback(err, html)

    if (!warned) Logger.warn('The plugin was updated without building the forum. Stop NodeBB, run "./nodebb build", and start it again.')
    warned = true

    const benchpress = require.main.require('benchpressjs')
    readTemplate(name).then(template => benchpress.compileRender(template, data)).then(html => callback(null, html), callback)
  })
}

module.exports = { renderTemplate }
