# NodeBB Minecraft Integration

[![license](https://img.shields.io/github/license/yariplus/nodebb-plugin-minecraft-integration.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/nodebb-plugin-minecraft-integration.svg)](https://www.npmjs.com/package/nodebb-plugin-minecraft-integration)
[![npm](https://img.shields.io/npm/dm/nodebb-plugin-minecraft-integration.svg)](https://www.npmjs.com/package/nodebb-plugin-minecraft-integration)

Connect your NodeBB forum to your Minecraft server. Show the server's status, players, chat and stats in widgets, link forum accounts to Minecraft players, and keep forum groups in step with your permission groups.

For support, visit the [project's topic on the NodeBB forums](https://community.nodebb.org/topic/3559).

![A server page with the status, players grid and vote widgets](screenshots/server-page.png)

## Requirements

- NodeBB 4.14.0 or later. The pages and widgets use a template helper that older versions don't have.
- The [NodeBB Integration](https://github.com/yariplus/minecraft-nodebb-integration/releases) plugin or mod on your Minecraft server. It runs on Bukkit, Spigot and Paper, Sponge, Velocity and BungeeCord proxies, NeoForge, Fabric and Quilt. See its README for the versions it supports.

Without the plugin, the forum can still show whether a server is up, using the same Server List Ping as the game's multiplayer screen. See [Without the plugin](#without-the-plugin).

## Installation

Install **nodebb-plugin-minecraft-integration** from **Extend > Plugins** in the NodeBB admin panel, activate it, and rebuild and restart the forum.

## Setup

1. In the admin panel, open **Plugins > Minecraft Integration**, add a server, fill in its name and address, and save.
2. Copy the server's API key.
3. On the Minecraft server console, run:
   ```
   /nodebb url https://forum.example.com
   /nodebb key <API key>
   ```

The server connects to the forum, and sends its status every minute and events such as joins, quits and chat as they happen. The **Servers** tab shows each server as connected, answering pings or not connected, and updates live. Only administrators can open the plugin's page, not other staff with the **Settings** admin privilege, because it shows the servers' API keys.

### Server settings

| Setting | |
| --- | --- |
| Server Name | The name shown on widgets and pages. |
| Server Address | The address players use to connect. Also used for the Server List Ping. |
| Server Slug | The server's page is at `/mc/server/<slug>`. Changing it frees the old one; leaving it empty gives the server none. |
| API Key | Connects the Minecraft server to the forum. **Regenerate** makes a new one. A new key has at least 16 characters; a shorter one from before keeps working. |
| Avatar Source | Where this server's player avatars come from. Defaults to the forum's setting. |
| Ping the Server | Turns the Server List Ping on or off. On by default. |
| Hide Plugins | Keeps the server's plugin list off widgets and the API. |
| Trusted | On by default. Turn it off for a server run by someone you don't fully trust, see below. |
| Disable Server | Keeps the server's data, but the forum stops taking its updates (its API key is refused), stops pinging it, and its widgets show nothing. |

### Servers run by others

Whoever has a server's API key can report any player as online or joined on it. With **Trusted** off, that server:

- isn't sent the forum notifications of its players, or how many are unread. Players who are on a trusted server still get theirs there.
- doesn't set the prefix, display name, group and play time the forum keeps for a player. Prefixes and names it set while it was trusted are no longer shown on posts and profiles, until the player joins a trusted server.
- can't link players. `/link` there tells the player to use it on another server, and links it gave out before that weren't confirmed no longer work. Players who are linked already stay linked.
- can't use linked groups. The groups of its players no longer count on the forum, and it isn't told of changes made there. When you turn **Trusted** off, users leave the groups that only this server gave them, if a trusted server links the group too. A group no trusted server links keeps its members; check those yourself.

Its own page, widgets and chat work as before. When you turn **Trusted** on again, the server links its groups the next time it connects, or when `/nodebb syncgroups` is run there. Its players' groups count again once it has sent them: when a player joins, when their groups change, or with `/nodebb syncgroups`.

For the trusted servers, **Forum Groups Servers Can Link** in the settings limits the groups.

### Without the plugin

While the NodeBB Integration plugin isn't connected, the forum pings the server's address every minute. The widgets then show whether the server is up, its MOTD, version, player count and up to 12 players, with a note that the status came from a ping.

While the plugin is connected, the forum still pings the server once a minute to record its latency for the Latency Graph widget.

### Proxies

A BungeeCord or Velocity proxy reports its players and the servers behind it. The status widget lists those servers. Servers behind the proxy that share its API key add their TPS, world, plugins and placeholders to the proxy's status.

Several proxies can share one API key. The forum shows the players of all of them and adds up their player limits.

## Linking players to forum accounts

A player runs `/link` in game and gets a link. Opening it while signed in to the forum asks the user to confirm, then links the player to their account. Someone who isn't signed in is sent back to the link after they log in or register.

Linked players are listed on the user's profile under **Minecraft**, where the user can unlink a player or choose their primary player. The primary player's name and prefix can be shown on the user's posts.

Settings for linking, under the **Settings** tab:

- **Players a User Can Link**: how many players one account can link. 0 means no limit.
- **Let More Than One User Link the Same Player**
- **Require a Linked Player to Post**: users without a linked player can't post. Admins and global moderators are exempt.
- **Show Prefixes** and **Show Display Names** on posts.
- **Send Forum Notifications to Players in Game**: linked players who are online are told about new forum notifications, and get a count of unread ones when they join. Only servers with **Trusted** on are sent these.

The NodeBB Integration plugin can also require players to link an account before they can play. See its README.

## Linked groups

Forum groups can follow the server's permission groups. List the groups under **Linked Groups** in the NodeBB Integration plugin's settings.yml. When the server connects, the forum creates a group for each one. A group already made on the forum is only linked if you list it under **Forum Groups Servers Can Link** in the plugin's settings; the settings also show the groups servers asked for that aren't listed. An existing group that has privileges (moderates a category, has an admin privilege, ...) is never linked, and a linked group given privileges later is unlinked the next time the server connects, so that the server can't decide who has forum powers. When a linked player joins, or their groups change, their forum account is put in the same groups.

By default, groups only go from the server to the forum. A group set to `direction: both` or `to-server` also takes changes made on the forum: when a forum admin adds a linked user to the group, the server adds the player. Only changes made by forum admins (anyone with the `admin:groups` privilege) are sent to the server. When the server connects, it also picks up users who joined the forum group while it was offline.

**Server Groups** (`/mc/server/<slug>/ranks`) lists each permission group and its members once the server has sent them with `/nodebb syncgroups`.

See [Linked groups](docs/API.md#linked-groups) for the events involved.

## Pages

| Page | Address |
| --- | --- |
| Server page, with header, sidebar and footer widget areas | `/mc/server/<slug>` |
| Chat | `/mc/server/<slug>/chat` |
| Server groups | `/mc/server/<slug>/ranks` |
| A user's linked players | `/user/<userslug>/minecraft` |

`/mc` can also be written as `/m`, `/minecraft` or `/minecraft-integration`, and `server/<slug>` as `sid/<id>`.

## Placeholders

The NodeBB Integration plugin can send placeholder values with its status, from PlaceholderAPI, MiniPlaceholders, Sponge or its own built-in ones. Use them in the status widget's **Extra Rows**, one row per line:

```
Uptime | %server_uptime%
Richest player | %vault_eco_balance_top_1%
```

They also work in posts: `%mi:name%` shows a value from server 0, and `%mi:1:name%` from server 1. See [Placeholders](docs/API.md#placeholders).

## Widgets

Every widget has a server picker, an option to show the widget even when there's no data yet, and a preview in the widget editor. Text colours can be set per widget, or for every widget at once in the **Settings** tab.

The graphs are drawn on the forum as SVG, so they appear with the page. They animate in when first shown, unless the visitor has turned on reduced motion. Line graphs update every minute, show a reading's time and value on hover or with the arrow keys, and can have buttons to change the time shown (**Let visitors change the time range**).

### Server Status

The server's MOTD with its colours, online status, player count, address with a copy button, version, and avatars of the players online. Players who are away (AFK) are marked. Proxies list the servers behind them. Extra rows can hold text of your own, with placeholder values in it.

![Server Status widget](screenshots/widget-status.png)

### Online Players Grid

Avatars of the players online.

![Online Players Grid widget](screenshots/widget-players-grid.png)

### Online Players Graph

Players online over the last 30 minutes to 24 hours.

![Online Players Graph widget](screenshots/widget-players-graph.png)

### TPS Graph

The server's ticks per second.

![TPS Graph widget](screenshots/widget-tps-graph.png)

### Latency Graph

How long the server took to answer the forum's ping each minute, in milliseconds, for up to a day. This measures the connection between the forum and the server, not the players' connection. Needs **Ping the Server** turned on.

![Latency Graph widget](screenshots/widget-latency-graph.png)

### Top Players Graph

A bar chart of the players with the most time played. The bars can fade from one colour to another.

![Top Players Graph widget](screenshots/widget-top-graph.png)

### Top Players List

The players with the most time played, with their avatars.

![Top Players List widget](screenshots/widget-top-list.png)

### Scoreboard List

The top players for a scoreboard objective the server sends.

### Chat

The in-game chat, with server broadcasts. Users with a linked player and the **Send Minecraft web chat** privilege can send messages to the game from the forum. The privilege is in the ACP under **Manage > Privileges**, with the other global privileges. When the plugin first starts it is given to verified users (users with a confirmed email) and global moderators; administrators always have it. Banned and muted users can't send web chat. **Web Chat Delay** in the **Settings** tab limits how often they can send. The forum keeps the newest 200 messages of each server.

![Chat widget](screenshots/widget-chat.png)

### Vote List

Buttons that open the server's page on vote sites. Set a link for each site you use. Clicks are counted per site and day, and signed-in users see which sites they've voted on today. Admins can read the counts with the `getVoteClicks` socket call (see [Vote clicks](docs/API.md#vote-clicks)).

![Vote List widget](screenshots/widget-vote-list.png)

### Mini Map

A Dynmap or Overviewer map, with a start world, map type and position. The map is covered while the server is offline and reloads when it comes back.

## Avatars

Player avatars are fetched from the source chosen in **Settings** (Mojang, Brony ModPack, Cravatar.eu or Minotar) and stored by the forum. Bedrock players' faces are taken from the skins the server sends. **Default Avatar** sets the picture shown when an avatar can't be fetched.

## API

Other apps can read the data the plugin collects, and Minecraft servers write to it. See [docs/API.md](docs/API.md).

## Planned

- Character profiles
- Gallery widget for player screenshots
- Directory widget for featured players

## Development

`npm test` runs the tests in `test/` with Node's built-in test runner. They replace NodeBB with stubs over an in-memory database (`test/helpers/harness.js`) and test the Server List Ping against a fake Minecraft server (`test/helpers/fake-minecraft.js`), so they need neither a forum nor a Minecraft server.

`npm run lint` checks the code with ESLint.

## License

Minecraft Integration is released under [CC0 1.0 Universal](LICENSE). It bundles no third-party files; its npm dependencies keep their own licenses (see [licenses](licenses/README.md)).
