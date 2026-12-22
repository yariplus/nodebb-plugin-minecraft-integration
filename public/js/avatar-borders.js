/* globals $ */

// The borders of a widget's avatars: for the forum's pages, where players
// come and go, and for the preview in the widget editor.
(() => {
  const mixChannel = (from, to, at, t) => Math.round(parseInt(from.substr(at, 2), 16) * (1 - t) + parseInt(to.substr(at, 2), 16) * t)

  // From the first colour to the last, over the avatars shown. The text's
  // colour where the widget has none of its own.
  window.miSetAvatarBorders = $widget => {
    const style = $widget.attr('data-border')
    if (!style) return

    const from = $widget.attr('data-border-from')
    const to = $widget.attr('data-border-to')
    const $avatars = $widget.find('.mi-avatar').filter((i, el) => el.style.display !== 'none')

    $avatars.each((i, el) => {
      const t = $avatars.length > 1 ? i / ($avatars.length - 1) : 0
      el.style.borderStyle = style
      el.style.borderColor = from && to ? `rgb(${[1, 3, 5].map(at => mixChannel(from, to, at, t)).join(', ')})` : 'currentColor'
    })
  }
})()
