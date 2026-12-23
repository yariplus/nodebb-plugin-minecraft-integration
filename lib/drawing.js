// Draws the pictures visitors ask for one at a time.
//
// A picture is decoded, drawn and encoded on NodeBB's own thread, and
// nothing else is answered meanwhile. So one is drawn at a time, with a pause
// after each, however many are asked for at once.
//
// Whoever asks for many gets no more of the turns than the others: those who
// wait take turns, each with a queue of their own.

// The most pictures that wait, for all visitors together. A page of a hundred
// players asks for a hundred. Once full, the visitor who waits for the most
// loses the one they asked for last.
const MAX_WAITING = 500

// The pictures not drawn yet, by key: {key, draw, askers}. askers has the
// callbacks of each visitor who waits for it, by visitor.
const jobs = new Map()

// The jobs each visitor waits for, by visitor, whose turn is next first. A
// job that several wait for is in the queue of each.
const queues = new Map()

let waiting = 0
let running = false

const busy = () => Object.assign(new Error('Too many pictures are waiting to be drawn, try again later.'), { busy: true })

// The visitor an address stands for. Whoever has an IPv6 address has the
// other addresses of its /64 as well.
const visitorOf = ip => {
  ip = String(ip || '')

  return ip.includes('.') ? ip : ip.split('::')[0].split(':').slice(0, 4).join(':')
}

// Takes a job out of a visitor's queue.
function leave (visitor, job) {
  const queue = queues.get(visitor)

  queue.splice(queue.indexOf(job), 1)
  if (!queue.length) queues.delete(visitor)
  waiting--
}

// Makes room for a visitor's job. False if nobody waits for more than they do.
function makeRoom (visitor) {
  if (waiting < MAX_WAITING) return true

  let longest = visitor
  const lengthOf = visitor => (queues.get(visitor) || []).length
  for (const other of queues.keys()) if (lengthOf(other) > lengthOf(longest)) longest = other

  if (longest === visitor) return false

  const job = queues.get(longest).at(-1)
  const refused = job.askers.get(longest)

  leave(longest, job)
  job.askers.delete(longest)
  if (!job.askers.size) jobs.delete(job.key)
  refused.forEach(next => process.nextTick(next, busy()))

  return true
}

// Calls back with what draw(callback) does, once it is its turn, or with an
// error that has `busy` set if too many wait.
// key: names the picture. Those who ask for the same one share a drawing.
// ip: the address of the visitor who asks.
function drawInTurn (key, ip, draw, next) {
  const visitor = visitorOf(ip)
  const job = jobs.get(key) || { key, draw, askers: new Map(), started: false }

  // Already being drawn, or waited for by the same visitor.
  if (job.askers.has(visitor)) return job.askers.get(visitor).push(next)
  if (job.started) return job.askers.set(visitor, [next])

  if (!makeRoom(visitor)) return process.nextTick(next, busy())

  // Making room may have dropped the job.
  jobs.set(key, job)
  job.askers.set(visitor, [next])
  if (!queues.has(visitor)) queues.set(visitor, [])
  queues.get(visitor).push(job)
  waiting++

  if (running) return
  running = true
  setImmediate(drawNext)
}

function drawNext () {
  if (!queues.size) {
    running = false
    return
  }

  const [visitor, queue] = queues.entries().next().value
  const job = queue[0]

  job.started = true
  for (const asker of job.askers.keys()) leave(asker, job)

  // To the end of the line.
  if (queue.length) {
    queues.delete(visitor)
    queues.set(visitor, queue)
  }

  const start = Date.now()

  // Called once, whatever the drawing does: the next one waits for it.
  let done = false
  const finish = (...results) => {
    if (done) return
    done = true

    jobs.delete(job.key)

    // A pause as long as the drawing took leaves half of the time to
    // everything else, also to what needs several steps to be answered.
    setTimeout(drawNext, Date.now() - start)

    job.askers.forEach(nexts => nexts.forEach(next => process.nextTick(next, ...results)))
  }

  try {
    job.draw(finish)
  } catch (err) {
    finish(err)
  }
}

module.exports = { MAX_WAITING, drawInTurn }
