# Read API

Other apps can read what the plugin has collected. Every route is a `GET`, needs no login and answers with JSON unless noted.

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
| `/sid/:sid/pings/:last` | In `data`: the last `:last` stored pings, at most 1440. |
| `/sid/:sid/plugins` | In `data`: the server's plugin list, unless the server is set to hide it. |
| `/sid/:sid/chat` | In `data`: `{sid, chats}`, the stored in-game chat. |
| `/sid/:sid/chat/:chats` | The same, limited to the last `:chats` messages. |

One ping is stored per minute.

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

`isServerOnline` is true when the server sent a status in the last five seconds.

### Ping

```json
{ "timestamp": 1797115920000, "humanTime": "5:52 PM", "tps": 20, "players": [{ "id": "069a79f444e94726a5befca90e38aaf5", "name": "Notch" }] }
```

### Chat message

```json
{ "date": 1796966597294, "id": "069a79f444e94726a5befca90e38aaf5", "name": "Notch", "message": "hello" }
```

## Players

Player ids are Minecraft UUIDs without dashes.

| Route | Answer |
| --- | --- |
| `/players/name/:name` | In `data`: the player's Mojang profile. 404 if there is no such player. |
| `/players/uuid/:id` | In `data`: the same, by id. |
| `/players/uid/:uid` | In `data`: the players linked to the forum user with that uid. The primary one has `isPrimary: true`. |

```json
{ "id": "069a79f444e94726a5befca90e38aaf5", "name": "Notch", "properties": [{ "name": "textures", "value": "..." }] }
```

## Avatars

| Route | Answer |
| --- | --- |
| `/avatar/:name` | The player's avatar as a PNG image. The default avatar if the player has none. |
| `/avatar/:name/:size` | The same. The size is set in the plugin's settings, `:size` is ignored. |
| `/avatars` | The stored avatars: `[{name, base64}]`. |
| `/pocketavatar/:name` | `{base, modified}`, the avatar as base64. |

## A linked user's players

`/api/user/:userslug/minecraft` is the data of the Minecraft tab on a user's profile.

## Not working yet

These routes exist but answer with an error:

- `/sid/:sid/icon`
- `/ranks`, `/chat`, `/users`, `/users/name/:name`, `/users/uuid/:id`
- `/players/seen/:time`, `/helmavatar/:name`, `/head/:name`, `/helmhead/:name`

## Write API

The routes the Minecraft server plugin uses to send data are not part of this document. They need the server's API key.
