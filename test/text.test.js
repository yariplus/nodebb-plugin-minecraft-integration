// Text from the Minecraft server: its format codes, what the databases can
// store, and what the log and the forum's pages show of it.
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const h = require('./helpers/harness')()

const { db, logs, settings, stubs } = h
stubs['./src/user'] = { getUsersFields: async uids => uids.map(uid => ({ uid })) }
const { parseFormatCodes, stripFormatCodes, findFormatCodes, clip, decodeEntities, playerLabel } = h.load('lib/utils')
const Logger = h.load('lib/logger')
const Hooks = h.load('lib/hooks')
const Players = h.load('lib/players')
const { getChats, createChat } = h.load('lib/chat')
const Placeholders = h.load('lib/placeholders')

test('an & and a capital after a letter are text, other codes are codes', () => {
  for (const [text, stripped] of [
    ['R&D and Q&A', 'R&D and Q&A'],
    ['§aGreen §LBold', 'Green Bold'],
    ['&aGreen&lBold&Rrest', 'GreenBoldrest'],
    ['&CRed', 'Red'],
    ['[&6VIP&r]', '[VIP]'],
    ['\\u00A7cRed', 'Red'],
    ['fish & chips', 'fish & chips'],
    ['§x§F§f§8§8§0§0Orange &#ff8800too &x&f&f&8&8&0&0and §#ff8800this', 'Orange too and this'],
    ['&#12 is #1', '&#12 is #1'],
  ]) assert.strictEqual(stripFormatCodes(text), stripped)

  assert.strictEqual(parseFormatCodes('R&D'), 'R&amp;D')
  assert.match(parseFormatCodes('&CRed'), /^<span style="[^"]*color:#FF5555;">Red<\/span>$/)
  assert.deepStrictEqual(findFormatCodes('R&D &l&6x'), ['l', '6'])
  const { badge } = h.load('lib/linked-groups')
  assert.strictEqual(badge('R&D &6Team', 'x').labelColor, '#ffaa00')

  // Any colour, as servers write it since 1.16.
  assert.match(parseFormatCodes('§x§f§f§8§8§0§0§lHi'), /font-weight: bold; color:#ff8800;">Hi/)
  assert.deepStrictEqual(findFormatCodes('&#FF8800x§l'), ['#ff8800', 'l'])
  assert.deepStrictEqual(badge('&#ffee88[VIP]', 'vip'), { userTitle: 'VIP', labelColor: '#ffee88', textColor: '#000000' })
  assert.strictEqual(badge('§x§1§0§1§0§8§0VIP', 'vip').textColor, '#ffffff')
})

test('each piece of text has the format of the codes before it', () => {
  const pieces = text => [...parseFormatCodes(text).matchAll(/<span style="([^"]*)">([^<]*)<\/span>|([^<]+)/g)].map(m => m[3] || [m[2], m[1].replace(/font-(style|weight): normal;/g, '').trim()])

  assert.deepStrictEqual(pieces('Plain §c§lRed §nand §mboth§a green §ror §onot'), [
    'Plain ',
    ['Red ', 'font-weight: bold; color:#FF5555;'],
    ['and ', 'font-weight: bold; text-decoration: underline; color:#FF5555;'],
    ['both', 'font-weight: bold; text-decoration: underline line-through; color:#FF5555;'],
    [' green ', 'color:#55FF55;'],
    ['or ', ''],
    ['not', 'font-style: italic;'],
  ])
  // Not one in another: a name in many colours has a code for each letter.
  assert.doesNotMatch(parseFormatCodes('§aa§bb§c c§ld'), /<span[^>]*>[^<]*<span/)
  assert.strictEqual(parseFormatCodes('§a§b§l'), '')
})

test('an & a player typed in chat stays one', async () => {
  const chat = await new Promise((resolve, reject) => createChat('0', { type: 'player', id: 'x', name: 'Notch', message: 'if a&b or §cred' }, (err, chat) => (err ? reject(err) : resolve(chat))))
  const { chats } = await h.call((d, n) => getChats('0', 5, n))

  assert(chats[0].html.startsWith('if a&amp;b or <span'))
  // The page knows each message by its id.
  assert(chats[0].cid)
  void chat
})

test('text is cut to a length every database can store', () => {
  assert.strictEqual(clip('a\u0000b', 5), 'ab')
  // An emoji is two characters long.
  assert.strictEqual(clip('ab😀', 3), 'ab')
  assert.strictEqual(clip('ab😀', 4), 'ab😀')
  assert.strictEqual(clip('\ud83dx', 4), 'x')
})

test('a log message has the text of a server\'s name, not its HTML', async () => {
  stubs['./src/translator'].translate = async text => `${text.replace(/\[\[mi:\w+, (.*)\]\]/, '$1')}`.replace(/&/g, '&amp;').replace(/'/g, '&#x27;')
  logs.length = 0
  Logger.warn("[[mi:x, Tom & Jerry's]]")
  await h.tick()

  assert(logs[0][1].endsWith("Tom & Jerry's"))
  assert.strictEqual(decodeEntities('&lt;&#x27;&amp;lt;&unknown;'), "<'&lt;&unknown;")
})

test('the name shown on posts has no format codes', async () => {
  db.sortedSetAdd('uid:5:yuuids', 1, 'a'.repeat(32))
  db.setObject(`yuuid:${'a'.repeat(32)}`, { name: 'Notch', displayName: '§6[King] §rNotch' })
  settings.showDisplayNames = 1

  const { profile } = await Hooks.filter.posts.customProfileInfo({ uid: 5, profile: [] })
  assert.match(profile[0].content, /King&rsqb; Notch<\/bdi><\/span>/)
  assert(!profile[0].content.includes('§'))
})

test('a player whose name is not known has the start of the id', () => {
  assert.strictEqual(playerLabel({ name: 'Notch', id: 'x' }), 'Notch')
  assert.strictEqual(playerLabel({ name: '', id: 'pocket:069a79f444e94726a5befca90e38aaf5' }), '069a79f4…')
})

test('the players last seen by name are stored for every database', async () => {
  await new Promise((resolve, reject) => Players.markSeen([{ id: 'b'.repeat(32), name: 'Bob' }, { id: 'c'.repeat(32), name: 'Ca$h' }], err => (err ? reject(err) : resolve())))
  assert.deepStrictEqual(await db.getObject('mi:players:seen:byname'), { bob: 'b'.repeat(32) })
})

test('a chat without broadcasts has as many of the other messages', async () => {
  for (let i = 0; i < 6; i++) {
    db.setObject(`mi:server:1:chat:${i}`, { type: i < 2 ? 'player' : 'broadcast', name: 'x', message: `m${i}`, date: i })
    db.sortedSetAdd('mi:server:1:chat', i, String(i))
  }

  const messages = async options => (await h.call((d, n) => getChats('1', 2, options, n))).chats.map(chat => chat.message)
  assert.deepStrictEqual(await messages({}), ['m4', 'm5'])
  assert.deepStrictEqual(await messages({ broadcasts: false }), ['m0', 'm1'])
})

test('placeholders are filled in before the link previews, and only on this forum\'s pages', async () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(h.dir, 'plugin.json'), 'utf8'))
  // The markdown plugin's priority is 5, the link preview plugin's 10.
  const { priority } = hooks.find(hook => hook.hook === 'filter:parse.post')
  assert(priority > 5 && priority < 10)

  db.setObject('mi:server:0', { placeholders: JSON.stringify({ online: '3' }) })
  db.setObject('mi:server:0:config', { name: 'S', address: 'x' })
  const parse = async type => (await h.call(Placeholders.parsePost, { type, postData: { content: '<p>%mi:online% on</p>' } })).postData.content

  assert.match(await parse('default'), /^<p><span class="mi-placeholder"[^>]*>3<\/span> on<\/p>$/)
  assert.strictEqual(await parse('activitypub.note'), '<p>3 on</p>')
})
