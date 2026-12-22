// An admin page can be open for a long time. What was changed elsewhere
// meanwhile, by another admin or by the forum itself, must not be undone when
// it is saved. So a page sends what its form was filled with too, and only
// the difference is stored.

// The fields of sent that differ from the ones the form was filled with.
const changedFields = (loaded, sent) => Object.fromEntries(Object.entries(sent).filter(([key, value]) => value !== loaded[key]))

const toLines = text => String(text || '').split('\n').map(line => line.trim()).filter(Boolean)

// For a field with a list, one entry a line, without regard to case: the
// stored list with the lines added and removed in the form.
function mergeLines (stored, loaded, sent) {
  const has = (lines, line) => lines.some(other => other.toLowerCase() === line.toLowerCase())
  const before = toLines(loaded)
  const after = toLines(sent)

  return [
    ...toLines(stored).filter(line => !has(before, line) || has(after, line)),
    ...after.filter(line => !has(before, line)),
  ].join('\n')
}

module.exports = { changedFields, mergeLines }
