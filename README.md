# NodeBB Minecraft Integration

[![license](https://img.shields.io/github/license/yariplus/nodebb-plugin-minecraft-integration.svg)](https://opensource.org/licenses/MIT)
[![npm](https://img.shields.io/npm/v/nodebb-plugin-minecraft-integration.svg)](https://www.npmjs.com/package/nodebb-plugin-minecraft-integration)
[![npm](https://img.shields.io/npm/dm/nodebb-plugin-minecraft-integration.svg)](https://www.npmjs.com/package/nodebb-plugin-minecraft-integration)

**For support, visit the project's topic on the NodeBB Forums.**

**[https://community.nodebb.org/topic/3559](https://community.nodebb.org/topic/3559 "NodeBB Forums - Minecraft Integration")**

The Minecraft Integration project aims to reproduce and enhance widgets and features found on sites such as Enjin for use on a NodeBB forum.

## Requirements

 - A NodeBB forum v4.0.0 or greater.
 - A Minecraft server with the [NodeBB Integration plugin](https://github.com/yariplus/bukkit-plugin-nodebb-integration/releases/ "Download page for nodebb-integration") installed.

## Installation

Install the plugin by using the Install Plugins page on the NodeBB Admin Control Panel.

## Setup

1. After installing the plugin and reloading your NodeBB, go to the **Plugins->Minecraft Integration** page in the Admin control panel and add a new server, fill out the required info, and save.
2. Copy the server's API key.
3. On your Minecraft server console, enter the command `/nodebb key {APIkey}`

The server will now connect to your forum and send it information every minute or when an event occurs.

### When the plugin is not connected

While a server's NodeBB Integration plugin is not connected, the forum asks the server for its status every minute the way the game's server list does (a Server List Ping), at the server's address. The widgets then still show whether it is up, its MOTD, version, player count and up to 12 of its players, with a note that the status came from a ping. Turn this off with **Ping the Server When It Is Not Connected** in the server's settings.

### Server Configuration

#### Server Name
This name is used by the plugin to identify the server.

#### Server Address
This is the address users use in game to connect to the server.

#### API Key

This key is used to connect your Minecraft server to the forum.

## Widgets

The Server Status, Mini Map, Online Players Grid, Top Players List, Scoreboard List, Chat, Vote List, Online Players Graph, TPS Graph and Top Players Graph widgets are available. The graphs are drawn by the forum, so they show as soon as the page does.

### Server Status Widget

Shows MOTD, min/max players, version, online player avatars, and other information about the Minecraft server. Displays everything in a pretty table. Custom rows can be added for things such as Mod Pack downloads, donation links, or any other html you wish to add.

![Server Status Widget Sample Image](http://relm.radiofreederp.com/images/widgetServerStatus.png "Server Status Widget Sample Image")

### Mini Map Widget

Displays a Dynmap or Overviewer mini-map with configurable start location. (World/MapType/Coordinate).

![Dynmap Mini Map Sample Image](http://relm.radiofreederp.com/images/widgetDynmapMiniMap.png "Dynmap Mini Map Sample Image")

### Online Players Graph Widget

A graph of the number of players on the server over a chosen time range.

![Online Players Graph Sample Image](http://relm.radiofreederp.com/images/widgetOnlinePlayersGraph.png "Online Players Graph Sample Image")

### Online Players Grid Widget

A grid of avatars of players currently on the server.

![Online Players Grid Sample Image](http://relm.radiofreederp.com/images/widgetOnlinePlayersGrid.png "Online Players Grid Sample Image")

### Top Players List Widget

Displays user avatars in a list representing the top players' approximate play time.

![Top Players List Sample Image](http://relm.radiofreederp.com/images/widgetTopPlayersList.png "Top Players List Sample Image")

### Scoreboard List Widget

Lists the top players for a scoreboard objective sent by the Minecraft server.

### Top Players Graph Widget

A bar chart of the players who have played longest on the server, with how long each has played. The bars can be coloured from one colour to another.

![Top Players Graph Sample Image](http://relm.radiofreederp.com/images/widgetTopPlayersGraph.png "Top Players Graph Sample Image")

### TPS Graph Widget

A graph showing the servers' recent Ticks per Second.

### Vote List Widget

Buttons that open the server's page on the vote sites whose links are set in the widget's settings. Clicks are counted per site and day, and a signed-in user sees which sites they voted on today. Admins can read the counts with the `getVoteClicks` admin socket call (see [Vote clicks](docs/API.md#vote-clicks)).

### Chat Widget

Show the in-game chat in a shoutbox-like widget. Send messages if your forum user is registered.

## Plugin API

Other apps can read data the plugin has collected through its [API](docs/API.md).

## Features in Development

* Character Profiles - A mini profile for your character.
* Gallery Widget - A selection of user-uploaded screen-shots.
* Server Page - A page just for server data.
* Directory Widget - Display notable character profiles.
* Ping Graph Widget - Display recent server pings.
