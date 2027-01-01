# Read API

Other apps can read what the plugin has collected. Every route is a `GET`, needs no login and answers with JSON unless noted.

The routes go through the same checks as the forum's own: a banned IP is turned away, and while the forum is in maintenance mode only admins (and the groups exempt from it) get an answer. A request with a NodeBB API token in an `Authorization: Bearer` header is made as that token's user.

All routes start with `/api/minecraft-integration`. The shorter prefixes `/api/m`, `/api/mc` and `/api/minecraft` work the same way. If your forum is installed in a sub-folder, put that folder first.

Routes that answer with a page's data wrap the result in an object, next to the fields NodeBB adds to every page. The result is in its `data` field:

```json
{ "data": { "sid": 0, "isServerOnline": true }, "loggedIn": false, "url": "/minecraft-integration/sid/0" }
```

The tables below say "in `data`" for those routes.

## Servers

A server is named by its id (`sid/0`) or by its slug (`server/survival`). Every server route works with both.

| Route | Answer |
| --- | --- |
| `/servers` | In `data`: the ids of all servers, such as `["0", "1"]`. |
| `/sid/:sid` or `/sid/:sid/status` | In `data`: the server's current status, see below. Without `/api` in front, this address is the server's page. An unknown server gives a 404. |
| `/sid/:sid/pings` | In `data`: the last 30 stored pings, newest first. |
| `/sid/:sid/pings/:last` | In `data`: the last `:last` stored pings, at most 1440. Only the newest 30 list their players, see below. |
| `/sid/:sid/plugins` | In `data`: the server's plugin list, with those of the servers behind it if it is a proxy, unless the server is set to hide it. |
| `/sid/:sid/chat` | The data of the server's chat page, not wrapped in `data`: `{sid, chats, title, height, showAvatars, showTimes, showBroadcasts, user}`, with the last 50 messages in `chats`. Without `/api` in front, this address is the chat page. An unknown server gives a 404. |
| `/sid/:sid/chat/:chats` | In `data`: `{sid, chats}`, the last `:chats` stored messages, at most 200. The newest 200 messages are kept. |
| `/sid/:sid/ranks` | In `data`: the server's permission groups with their members: `[{name, members: [{id, name}], memberCount}]`. Empty until the server has sent them with `/nodebb syncgroups`. Without `/api` in front, this address is a page that lists them. |

One ping is stored per minute, and kept for a day.

### Status

```json
{
  "sid": 0,
  "isServerOnline": true,
  "address": "play.example.com:25565",
  "version": "1.21.4",
  "onlinePlayers": 2,
  "maxPlayers": 20,
  "players": [{ "id": "069a79f444e94726a5befca90e38aaf5", "name": "Notch" }],
  "hasPlugins": true,
  "hasMods": false,
  "timestamp": 1797115920000
}
```

For a proxy, `isProxy` is true and `servers` lists the servers behind it as `[{name, players}]`, `players` being how many are on it. Each player in `players` then has the `server` it is on. A proxy's status can list its servers in `servers`, by name, so that those with nobody on them are shown too; otherwise they are taken from the players' `server`.

The proxies of one network can share a server's API key. Each then sends an `instance` id with its status and joins, and the status shows the players and servers of every instance that sent a status in the last two minutes, each player once. `maxPlayers` is the sum of theirs and the plugins and mods are those of all of them. The MOTD, icon, version, TPS, game type and map are those of one instance, the first by id, so that they don't change with whichever reported last. An instance that shuts down sends the write event `stop` with its `instance`, and stops counting at once; when it was the last one, the server is offline at once. Without an `instance`, a status replaces the one before.

A server that shuts down can name the players who were online in its `stop`, as `players`, a list of up to 1000 player ids (with or without dashes) or `{id, name}`, instead of sending a `quit` for each: they are taken off the server's players at once, and the forum's pages are told they quit. A standalone server can send `stop` with `players` and no `instance`.

A `quit`, or a player named in a `stop`, counts only for a player who is in the server's `players`, from a join or a status. For any other player, such as a staff member the server hides and so leaves out of its joins and statuses, a `quit` is answered as a success, but the forum's pages are not told and nothing is stored: not when the player was seen, nor the play time or prefix sent with it.

What a status sends is stored and sent to every visitor, so the forum keeps only what it uses, at the lengths the game's own data has. A player needs a name of at most 64 characters, without `:`, `[`, `]`, `<`, `>`, quotes, `&`, `/`, `\`, `?`, `#`, `%` or control characters, and an id of letters, digits, `-`, `_` and `.`; at most 5000 players are kept. Players keep only `id`, `name`, `displayName`, `prefix`, `suffix` (256 characters each), `primaryGroup`, `groups` (50 of 64 characters), `server`, `afk` and `playtime`. A player's name, prefix, suffix, group and play time on their forum profile follow the server they joined last, of those with **Trusted** on in their settings. Up to 500 plugins and 500 mods are kept, and 100 servers. `motd` is cut to 4096 characters, `version` to 256. `icon` must be a still PNG of at most 64 by 64 pixels and 64 KB, the only size the game takes; any other icon is dropped. The same limits apply to a Server List Ping's answer. A server can add 5000 players the forum doesn't know at once, and then 5000 an hour; the others are listed as online, but their play time, ranks and when they were seen are not stored until there is room. Of players never linked to a forum user, the forum keeps the 100,000 seen last and the 1000 with the most play time on each server, and removes the oldest of the others once a day. Linked players are never removed. One API key can report at most 50 proxies (`instance`) and 200 backends at once, and 20,000 players across them. The forum's pages get a server's status at most once every 2 seconds, the newest one; the icon has its own address and is not sent with it.

Of each scoreboard objective in `objectives`, only the entries last sent are kept. An objective's `name` may be up to 64 characters without colons; others are ignored. An objective not sent for a year is forgotten.

A server behind a proxy that shares the proxy's API key sends, each minute, the write event `backendStatus` (or `POST /api/minecraft-integration/sid/backend-status`) with what the proxy can't know:

```json
{
  "key": "<API key>",
  "timestamp": 1797115920000,
  "instance": "paper-1",
  "server": "lobby",
  "name": "Lobby",
  "tps": "20.00",
  "gametype": "minecraft:flat",
  "map": "world",
  "plugins": [{ "name": "LuckPerms", "version": "5.4.0" }],
  "mods": [],
  "objectives": [{ "name": "kills", "displayname": "Kills", "criteria": "playerKillCount", "displayslot": "SIDEBAR", "entries": [{ "id": "<player UUID>", "name": "Steve", "score": 3 }] }],
  "placeholders": { "server_name": "Lobby" }
}
```

`instance` is required. `server` is its name on the proxy, or empty. It never changes the players, their counts and limit, the server list, MOTD, icon or version. The status then has `backends`, `[{instance, server, name, tps, gametype, map}]`, for those heard from in the last two minutes. A backend's `tps`, `gametype` and `map` are added to the entry of `servers` with its `server` name, or, if the proxy lists none, to an entry of its own named by `server`, `name` or `instance`, with `uncounted` true, as the proxy says nothing of who is on it. The status's `tps`, if the proxy sends none, is the lowest of the backends'. Their placeholders are added where the proxy sent none of the name, their plugins and mods to the proxy's, and their scoreboards are the server's, by name. A backend that shuts down sends `stop` with its `instance`, and its details go at once while the proxy's players stay. An offline server shows no backends.

`isServerOnline` is true when the server sent a ping or status in the last five seconds, or, while its plugin is not connected, when it answered the forum's Server List Ping in the last two and a half minutes. `source` says which: `plugin`, `ping`, or empty when the server is offline. A status from a ping has the version, MOTD, player count and maximum, and in `players` only the sample of up to 12 players the server chose to list. Times are the forum's: a status's `timestamp`, and the minute its ping is stored under for the graphs, are when the forum received it, whatever time the Minecraft server sent.

### Ping

```json
{ "timestamp": 1797115920000, "humanTime": "5:52 PM", "tps": 20, "count": 1, "players": [{ "id": "069a79f444e94726a5befca90e38aaf5", "name": "Notch" }] }
```

`tps` of a proxy's ping is the lowest of its backends', and null when none has sent it, as for a Server List Ping, which has no TPS. `count` is how many players were online. For a status from a Server List Ping, `players` is only the sample the server listed. Only the newest 30 pings of a reply have `players`, and only while the reply lists at most 10,000 players in all; the others have the count only.

### Chat message

```json
{ "date": 1796966597294, "id": "069a79f444e94726a5befca90e38aaf5", "name": "Notch", "message": "hello" }
```

A message from a player of a pocket server also has `pocket`. `date` is the time in milliseconds the server sent with the message, or the time the forum received it when the server sent none or one more than a day from the forum's clock.

## Players

Player ids are Minecraft UUIDs without dashes. A Bedrock player who joins through Geyser and Floodgate has the id Floodgate gives them, which starts with sixteen zeros, and a name that usually starts with `.`; the forum takes their joins and quits without looking them up at Mojang.

As the forum user routes below, these need the forum's privilege to view the user list. Without it they answer 403, or 401 to a guest.

| Route | Answer |
| --- | --- |
| `/players/name/:name` | In `data`: the player's Mojang profile. 404 if there is no such player, or the name can't be a player's. A Bedrock player's name, which can have spaces and any letters, is found if a server has reported it. A name Mojang doesn't know isn't asked again for a minute, and at most 10 names and ids that no server has reported are asked for each minute; the answer to more is 429. |
| `/players/uuid/:id` | In `data`: the same, by id, with or without dashes. A player Mojang doesn't have, such as a Bedrock player, has an empty `properties`. |
| `/players/uid/:uid` | In `data`: the players linked to the forum user with that uid. The primary one has `isPrimary: true`. |
| `/players/seen/:time` | In `data`: the players seen on any server at or after `:time`, a time in milliseconds, most recent first, at most 200: `[{id, name, lastSeen}]`. A player is seen when they join, when they quit, and each minute they are online. A quit counts only if the server listed the player as online. `/players/seen/0` gives the 200 seen most recently. Recorded from the version that added this route on. |

```json
{ "id": "069a79f444e94726a5befca90e38aaf5", "name": "Notch", "properties": [{ "name": "textures", "value": "..." }] }
```

## Forum users

These show which forum account belongs to which player, so they need the forum's privilege to view the user list. Without it they answer 403.

| Address | Result |
| --- | --- |
| `/users` | In `data`: the forum users with a linked player, most recently linked first, 50 to a page: `[{uid, username, userslug, picture, players: [{id, name, isPrimary}]}]`. `?page=2` gives the next page. |
| `/users/name/:name` | In `data`: the forum user of the player with that name. The name is the one the player had when they linked, in any case. 404 if the player is not linked. |
| `/users/uuid/:id` | In `data`: the same, by player id, with or without dashes. |

## Avatars

| Route | Answer |
| --- | --- |
| `/avatar/:name` | The player's avatar as a PNG image. The default avatar if the player has none. |
| `/avatar/:name/:size` | The same. The size is set in the plugin's settings, `:size` is ignored. |
| `/default-avatar` | The default avatar as a PNG image, with `Cache-Control: no-store`. For a player whose name the forum does not know. |
| `/sid/:sid/avatar/:name` and `/sid/:sid/avatar/:name/:size` | The same from the avatar source set for that server, or the forum's own if the server has none. 404 for an unknown server. |
| `/helmavatar/:name` | The player's face with the hat layer of the skin, as a PNG image. |
| `/head/:name` | The player's head as a cube, seen from the front right. |
| `/helmhead/:name` | The same with the hat layer. |
| `/helmavatar/:name/:size`, `/head/:name/:size`, `/helmhead/:name/:size` | The same, `:size` pixels wide: 16, 24, 32, 48, 64, 128 or 256. Another size gets the next one of these up, or 256 if larger. Without it, the size set in the plugin's settings. |
| `/avatars` | The stored avatars, by name, 50 to a page: `[{name, source, base64}]`. `source` is the avatar source it was fetched from. `?page=2` gives the next page. |
| `/pocketavatar/:name` | `{base, modified}`: the face drawn from the skin a pocket (Bedrock) server sent for the player, as base64 of a PNG. The default avatar, with `modified` null, if it sent none. Only a PNG skin of at most 96 KB and 1024 pixels a side is stored, and the newest 2000 skins are kept. |
| `/pocketavatar/:name/:size` | The same as a PNG image. `:size` is ignored. The default avatar, with `Cache-Control: no-store`, if the server sent no skin. |

The three head styles are drawn by the forum from the player's Mojang skin, whichever avatar source is set in the settings. If the skin cannot be fetched, the default avatar is returned.

They and the faces of pocket players are drawn one at a time, with a pause after each, so that the forum has time for its other requests, and the drawn ones are kept. Visitors, told apart by their IP address, take turns. At most 500 pictures wait to be drawn, in each NodeBB process. When more are asked for, the visitor with the most waiting is answered with the default avatar and `Cache-Control: no-store`, or with the head drawn from the player's skin before.

Avatars and skins are stored by the forum, and these routes only read what is stored. The forum's pages and widgets start fetching the avatars of the players they list, from the avatar source they show them from, without waiting for them. An avatar or skin that is not stored yet is answered with the default avatar and `Cache-Control: no-store`, and fetched in the background. Once a stored one is older than the avatar expiry (the `avatarExpiry` setting, in minutes, 60 if unset), it is fetched again in the background, and the stored one is answered until the new one replaces it. A player whose skin cannot be fetched keeps their stored avatar. Avatars and skins that nothing has asked for in 30 days are removed. The forum fetches the avatars and skins of players it doesn't know (ones no server has reported and no one has linked) only a few times a minute, so a name asked for by these routes alone may keep the default avatar for a while.

## Notifications sent to the game

When "Send Forum Notifications to Players in Game" is on (the default), the forum sends the socket event `eventNotification` to every connection of a Minecraft server, such as each proxy sharing its API key, for each linked player on it who should be told about a notification:

```json
{ "id": "069a79f444e94726a5befca90e38aaf5", "name": "Notch", "message": "bob replied to Hello", "url": "https://forum.example.com/post/3", "unread": 3 }
```

It is sent when the player's user gets a notification, and when the player joins and the user has unread notifications; that one says how many, with the address of the notifications page. Each player is told once: a player listed by more than one server, such as a proxy and its backend when each has its own server entry, is sent it on the server that pinged most recently, and the unread count is sent for the first of joins within 15 seconds of each other. `message` is plain text of at most 256 characters, `unread` is how many notifications the user has not read. A server whose plugin does not handle the event ignores it, and one on which the player isn't online does nothing with it. A server with **Trusted** off in its settings is not sent the event, and doesn't count as one listing the player. Web chat (`eventWebChat`) also goes to every connection of the server.

## Linking players

The Minecraft server's `/link` asks for a key with the socket call `plugins.MinecraftIntegration.keygen`, `{key, id, name}`. The forum answers:

```json
{ "key": "4h6zgNJZcFRifQ==", "linked": ["Notch"], "linkAnother": true }
```

The player links on `<forum>/m/link/<key>`. `linked` is the usernames of the forum users the player is linked to already, empty if none. `linkAnother` is false when the player is linked and "Allow shared players" is off, so that another user can't link it. Older forums send only `key`. A key works for 10 minutes.

A server with **Trusted** off in its settings gets no key, but the error `This server can't link players to the forum. Use /link on another server, or ask a forum admin.` The key a trusted server got for the player still works. Keys a server got before it was turned off, or deleted, no longer work.

The answer to a player's join (the write event `join`) names the player's forum user, the same as `/users/uuid/:id` gives, or `null` if the player is not linked:

```json
{ "user": { "uid": 1, "username": "Notch", "userslug": "notch", "picture": "" } }
```

When a player is linked to a user or unlinked from one, the forum sends the socket event `eventPlayerLink` to every connection of every server, saying whether the player is linked to anyone now:

```json
{ "id": "069a79f444e94726a5befca90e38aaf5", "linked": true }
```

A server that makes players link can let the player play, or stop them, at once. A server on which the player isn't online does nothing with it.

## Linked groups

A Minecraft server can link some of its permission groups (ranks) to forum groups of the same names; the server owner chooses which. For a linked rank, the forum makes a group (private, closed to join requests, with the rank's prefix as its badge), or links the forum group already named so. Groups that give forum powers by name, such as `administrators`, `global-moderators` (`Global Moderators` before NodeBB 4.17) and `registered-users`, and privilege groups are never linked. Neither is an existing forum group that holds privileges itself, as a member of a privilege group (it moderates a category, has an `admin:*` privilege, ...); a linked group that is given privileges later is unlinked the next time the server sends `linkedRanks`. Nor is a group that lets its members skip the post queue, the new user restrictions or maintenance mode. A group made on the forum, and not by a server, is only linked if an admin lists it under **Forum Groups Servers Can Link** in the plugin's settings; a linked one taken off that list is unlinked the next time a server sends `linkedRanks`, and the settings show the groups servers asked to link that are not listed. Servers can make at most 100 groups between them.

Only servers with **Trusted** on in their settings link groups. For one with it off, `linkedRanks` gives the error `This server isn't trusted on the forum, so its groups aren't linked.`, and nothing is linked. `playerRanks` is answered as usual, but nothing is stored. `ranksWithMembers` only updates the server's ranks page. `forumRankMembers` answers `{ "ranks": [] }`. The server is sent no `eventSetRank`, also not to take back a rank the forum gave. When **Trusted** is turned off, the forum forgets the ranks the server linked and those of its players, in the background, and takes users out of the groups only that server gave them, where a trusted server links the rank. A group whose rank no trusted server links is left as it is. After **Trusted** is turned on again, the server has to send `linkedRanks`, as it does when it connects, and its players' ranks, before they count.

A linked user is in a linked group while one of their players is in that rank on a server that links it, as last reported by `playerRanks` or `/nodebb syncgroups`, which also links the ranks that were made on the server after it connected. The ranks of a player that changed less than ten seconds before the list of `/nodebb syncgroups` came, or since, are left as they are: the list may have been made before that. The forum keeps at most 10,000 members of each rank sent by `/nodebb syncgroups`; for a rank with more, it only adds the players listed, and leaves the rest as `playerRanks` last reported them. When a forum admin (anyone with the `admin:groups` privilege) puts a linked user in a linked group, or takes them out, the forum sends the socket event `eventSetRank` to every connection of each server that links the rank, once for each of the user's players:

```json
{ "id": "069a79f444e94726a5befca90e38aaf5", "name": "Notch", "rank": "vip", "member": true }
```

`rank` is in lower case; the server matches it without regard to case, and changes only ranks it links. Users with no linked player are left alone. Changes to a linked group made by anyone else, such as a user joining or leaving it themselves or a group owner adding or removing a member, are not sent to the servers; a linked user's groups are put back to what their players' ranks give. Unlinking a player takes the user out of the groups only that player gave them. It also takes back the ranks the forum gave the player: for each rank the forum asked a server to give it (with `eventSetRank`, `member: true`) that the player did not have already, that server is sent `eventSetRank` with `member: false`, unless a user the player is still linked to is in the rank's group. The same happens when a player is deleted in the ACP. A renamed linked group stays linked; a deleted one is made again the next time the server connects.

When a player is linked to a user who is already in linked groups, the forum sends the same `eventSetRank`, with `member: true`, for each of those groups to the servers that link its rank, and keeps the user in the group until the server answers. Each server decides whether it takes changes from the forum for that rank. A server that doesn't sends the player's ranks back with `playerRanks`, and the user leaves the group unless another player gives it. The server is sent the same when its `/nodebb syncgroups` links a rank, for the linked players of the users who are in its forum group already and don't have the rank.

A server that takes changes from the forum ("back sync") can ask which linked players are in the forum groups of its ranks, with the socket call `plugins.MinecraftIntegration.forumRankMembers`, `{key, id?}`, or `POST /api/minecraft-integration/sid/forum-rank-members`. It answers, for each rank the server links:

```json
{ "ranks": [{ "name": "vip", "members": [{ "id": "069a79f444e94726a5befca90e38aaf5", "name": "Notch" }] }] }
```

A player is listed when any user they are linked to is in the group. With `id`, with or without dashes, only that player is listed.

## A linked user's players

`/api/user/:userslug/minecraft` is the data of the Minecraft tab on a user's profile. As the forum's other profile tabs, it needs the privilege to view users, except for one's own profile.

With the profile's own data, it has `players`: `[{id, name, isPrimary, prefix, playtime, lastonline}]`. `prefix` is HTML made from the player's in-game prefix, its text escaped; `playtime` is the play time last reported by the server the player joined last, with its status each minute or when the player joined or quit, in words in the visitor's language; `lastonline` is when the player was last seen on any server, as an ISO 8601 time. Each is an empty string when the forum has none.

## Vote clicks

The vote list widget counts clicks on its Vote buttons, per server, vote site and day (UTC). Clicks for a server id that doesn't exist are refused. A signed-in user's first click on a site each day is also counted as a unique click, and the button then says "Voted today" for them until the day ends. The counts are kept for 400 days.

They are read by forum admins with the socket call `admin.MinecraftIntegration.getVoteClicks`, `{sid, days}`, which returns the last `days` days that have clicks (30 by default, at most 366), newest first: `[{day: "2026-12-13", services: {"planetminecraft_com": {clicks: 4, unique: 3}}}]`.

## Graphs

The socket call `plugins.MinecraftIntegration.getGraph` with `{sid, widget, range}` draws a line graph the way its widget does. `widget` is `mi-players-graph`, `mi-tps-graph` or `mi-ping-graph`; `range` is the minutes shown, one of 30, 60, 180, 360, 720 or 1440 (60 otherwise). It answers `{svg, table, points, unit, range}`: the drawing, the same data as a table for screen readers, and the readings in the drawing's coordinates as `[x, y, time, value]`. It answers `null` when there are no readings in the range.

The latency graph's readings are how long the server took to answer the forum's Server List Ping, in milliseconds. They are measured once a minute while Server List Ping is on in the server's settings, and kept for a day.

## Write API

The routes the Minecraft server plugin uses to send data are not part of this document. They need the server's API key. They don't take a forum session, a NodeBB API token or a CSRF token, only the key, and are turned away for a banned IP but not in maintenance mode. A missing or wrong key, or the key of a server turned off with **Disable Server**, is answered with status 401, a write that fails with status 400, and a database error while checking the key with status 500, all as `{error}`. A write always goes to the server the key belongs to.

## Placeholders

A server's status may include `placeholders`, values it resolved with a placeholder plugin such as PlaceholderAPI, by name without the percent signs: `{"server_online": "3", "vault_eco_balance_formatted": "$1.2k"}`. Names are letters, digits and `_ . : -`, at most 64 characters; values are strings or numbers, kept to 256 characters; at most 100 are kept. They are returned in the status as `placeholders`.

The status widget's **Extra Rows** setting takes one row a line, as `Label | Text`, and replaces `%name%` in either with the value of that placeholder, or with nothing if the server did not send it. The values are shown as text, never as HTML.

A post can show them too: `%mi:name%` is the value of the placeholder `name` from server 0, and `%mi:1:name%` the one from server 1. The forum fills in the value when it parses the post, and the page puts in the newest value when the post is shown and whenever the server's status comes. Placeholders inside code are left as written. The socket call `plugins.MinecraftIntegration.getPlaceholders` with `{sids}` answers the values each of those servers last sent, as `{sid: {name: value}}`, for up to 10 servers.
