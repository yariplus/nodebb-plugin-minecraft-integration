// Runs the tasks of one key one after another, in the order they were asked
// for. A server's requests can come several at a time, and most of what they
// change is read, changed and stored again: at the same time, one would undo
// what another has just stored.

// A task that hasn't ended by now no longer holds up the others.
const MAX_WAIT = 30 * 1000

const queues = new Map()

// task is given a callback, and next what it is called back with.
function inOrder (key, task, next) {
  const queue = queues.get(key)
  if (queue) return queue.push({ task, next })

  queues.set(key, [{ task, next }])
  start(key)
}

function start (key) {
  const queue = queues.get(key)
  const { task, next } = queue[0]
  let left = false
  let ended = false

  const leave = () => {
    if (left) return
    left = true
    clearTimeout(timer)
    queue.shift()
    if (queue.length) setImmediate(start, key)
    else queues.delete(key)
  }
  const timer = setTimeout(leave, MAX_WAIT)
  timer.unref()

  const end = (...results) => {
    if (ended) return
    ended = true
    leave()
    next(...results)
  }

  try {
    task(end)
  } catch (err) {
    // Thrown by the callback, not by the task.
    if (ended) throw err
    end(err)
  }
}

// The same for a task that is an async function.
const inOrderAsync = (key, task) => new Promise((resolve, reject) => {
  inOrder(key, next => { task().then(value => next(null, value), next) }, (err, value) => (err ? reject(err) : resolve(value)))
})

module.exports = { inOrder, inOrderAsync }
