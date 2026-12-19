# Changelog

All notable changes to BotCord (called BotDeck up to 1.0.0) are listed here. Versions follow [Semantic Versioning](https://semver.org).

## [Unreleased]

### Added

- Every server shows at once, however many shards the bot needs: BotCord connects all shards and merges them into one server list. Voice, member lists and presence work in servers on any shard. Turn off **Connect all shards** in the BotClient plugin settings to go back to one shard at a time.
- A search panel (the magnifier above the server list, Ctrl+Shift+F or `/search`).
  - **Jump to** finds servers, channels and people by name as you type, with server icons, channel icons and avatars. Fancy-font names match plain letters too. Arrow keys and Enter pick a result.
  - **Messages** searches this server, servers whose name matches, or all servers. Filters: text, author and mentioned user (username or ID), has (link, embed, file, image, video, sound, sticker, poll), date range and pinned.
  - Message results show the author's avatar, the server and channel, and image and video thumbnails, including messages bots build with Components V2. They arrive newest first while servers are searched three at a time, and Stop ends the search.
- **Download media** in a channel's or thread's right-click menu saves its videos, images or every file to a folder you pick. A category's and a server's right-click menus download all their channels at once, a folder per channel. `/download-videos` still works.
- **Downloads panel**: every download shows a progress bar with files, size, speed and time left, and has Cancel and Open folder. Several channels download at once: three channels are read at a time and up to eight files are saved in parallel, shared fairly between channels. Files start saving while the channel is still being read.
- Downloads retry network errors and Discord CDN hiccups with backoff, and fetch a fresh link when one has expired. A full disk or a folder that can't be written stops that download with the reason, and **Retry failed** tries the failed files again. Cancelling stops the file in progress and removes its partial file.
- Pinned servers: right-click a server and choose **Pin server** to keep it at the top of the server list. Pin as many as you like.
- Tag colours: right-click a server and choose **Tag color** to put a coloured ring on its icon.
- An up button appears once you scroll far down the server list.
- **Join on main account** (right-click a server) makes a one-use invite, or uses the server's vanity link, and opens it in your own Discord app.
- **Add friend on main account** (right-click a person, or Shift+Enter on them in search) opens their profile in your own Discord app, where Add Friend is one click. Their username is copied too, for a Discord app that can't open profile links.
- Both main-account links go to a running pealzcord when there is one (it leaves `discord://` links to the official app), and otherwise to whichever app opens `discord://` links.
- Searching a server's bans and the soundboard's default sounds work for bots. Discord refuses both to bots, so BotCord answers them itself.

### Changed

- The shard count follows Discord's recommendation (`/gateway/bot`), so no shard is over the 2,500-server limit.
- Servers send up to 50 members at login instead of 250, so logging in to thousands of servers moves far less data. The member list still loads members when it opens.
- BotCord runs Discord's current stable client on Vencord 1.15.22, so Discord themes written for today's class names apply again.
- Logging in to hundreds of servers no longer freezes the app for seconds at a time: the client holds back redraws while the servers arrive.
- With several shards, channel-info and soundboard requests go to the shard that holds the server.

### Fixed

- Logging in could fail with close code 4013 ("Invalid intent(s)") when the client's own fast-connect identify raced BotCord's.
- Saving a server profile showed it as saved even when Discord refused the change (bio too long, rate limited). Discord's error now shows.

## [1.3.0] - 2026-12-18

### Added

- `/download-videos` saves every video in a channel (attachments and forwarded videos) to a folder you pick. Run it again to stop; a later run skips files already saved.
- A local theme: put a `custom.css` in BotCord's data folder. It may `@import` other local `.css` files or URLs, and Ctrl+R reloads it.
- Bot activity: Playing, Streaming, Listening to, Watching or Competing in, set in the BotClient plugin settings.
- The member list loads every member of servers up to 10,000 members when the bot has the Server Members intent, instead of only those Discord sent at login.
- Server templates can be used again: bots with Manage Server may list, create, sync and delete them.

### Changed

- Verified bots now show all their servers: one shard holds up to 2,500 servers (Discord's limit) instead of 100. The new **Servers per shard** setting replaces **Guilds per shard**, whose stored value of 100 no longer applies.
- Searching a server channel uses Discord's server message search, which bots may use with the Message Content intent. DM search filters the latest messages by text and author instead of listing them all as results.
- Thread search pages through every archived thread, including private ones when the bot has Manage Threads, filters by name and tag, and lists active threads.

### Fixed

- Saving the bot's About Me did nothing. It is now saved as the application description, which Discord shows as the bot's About Me.
- A search whose text contained a blocked route name, such as "notes" or "science", was refused with a fake 403.
- Close code 4011 (sharding required) now says to lower Servers per shard.
- Update checks, the tray's GitHub link and the issue links pointed at the suspended pealz1 account. They now use everylunchroo/BotCord.

## [1.2.0] - 2026-11-05

A maintenance release: BotCord moves to Electron 45 and Express 5. Nothing changes in how you use it.

### Changed

- The local server now runs on Express 5. Wildcard routes use the new `/{*path}` syntax, and query strings are still parsed the Express 4 way, so the Discord client sees the same responses.
- Electron 45 (Chromium 156, Node.js 24.22).
- `ini` 7 for importing old `config.ini` settings. `undici` is no longer shipped with the app: only the maintenance scripts used it, and they now use Node's built-in `fetch`.
- Smaller updates: `electron-updater` 6.8.11, `discord-protos`, `discord-api-types`, `dexie`, `probe-image-size`, and React 19.3.1 with Fluent UI 9.75 in the Settings window.
- Development tooling: ESLint 10, pnpm 12 (builds Vencord), Vite 8 (builds the Settings window), jsdom 31 and js-beautify 2. The unused `eslint-plugin-import` and legacy `.eslintrc.json` are gone.

### Fixed

- Moving BotDeck's data into BotCord's folder now retries for up to two seconds if Windows briefly locks the folder (antivirus, search indexing), instead of starting with fresh settings.

## [1.1.0] - 2026-11-05

BotDeck is now **BotCord**, with a new logo. It is the same app: the app ID and update channel are unchanged, so BotDeck 1.0.0 updates itself on Windows and Linux.

### Changed

- New name and logo. The repository moved to [everylunchroo/BotCord](https://github.com/everylunchroo/BotCord); old links redirect.
- On first launch, BotCord moves BotDeck's settings and saved logins into its own data folder, so you stay logged in. If BotDeck is still running, BotCord starts with fresh settings instead.
- Startup messages and Settings descriptions say "BotCord" instead of "DBC".

### Security

- Updated `express`, `multer`, `undici` and their dependencies to fix advisories in `proxy-addr` (critical), `body-parser`, `path-to-regexp`, `qs`, `node-forge` and others. `npm audit` reports no vulnerabilities in the app's dependencies.
- The message editor's pinned Discohook build now uses patched `zod`, `postcss` and build tooling (`scripts/discohook-audit-fix.patch`).
- Dependabot now proposes npm dependency updates weekly, and GitHub Actions are on their current major versions.

### Fixed

- Removed dead code and fixed every lint warning in `src/`.

## [1.0.0] - 2026-10-20

First release of BotDeck, a community-maintained continuation of [DiscordBotClient](https://github.com/aiko-chan-ai/DiscordBotClient) 3.9.3 by aiko-chan-ai. BotDeck installs alongside DiscordBotClient and keeps its own settings, so log in again after installing.

### Highlights

- New name, app ID and update channel: BotDeck updates from [pealz1/BotDeck releases](https://github.com/pealz1/BotDeck/releases).
- Includes the DiscordBotClient v3 rework ([#379](https://github.com/aiko-chan-ai/DiscordBotClient/pull/379)): new Settings window, startup window with retry, sandboxed windows and an Electron integration test suite.
- The BotClient Vencord plugin now lives in this repository (`plugin/`), with its full history, so the app and plugin are versioned together.

### Security

- The local API server only listens on `127.0.0.1` and checks bot tokens with Discord before serving account data ([#383](https://github.com/aiko-chan-ai/DiscordBotClient/issues/383), [#366](https://github.com/aiko-chan-ai/DiscordBotClient/pull/366)); successful checks are cached for 60 seconds ([#384](https://github.com/aiko-chan-ai/DiscordBotClient/pull/384)).
- TLS errors are only accepted for the app's own local certificate instead of globally ([#369](https://github.com/aiko-chan-ai/DiscordBotClient/pull/369)).
- The main window cannot be navigated away from Discord; external links open in your browser ([#368](https://github.com/aiko-chan-ai/DiscordBotClient/pull/368)).

### Fixed

- Message edits longer than 2,000 characters were silently thrown away. The editor now enforces the bot limit and keeps your text ([#386](https://github.com/aiko-chan-ai/DiscordBotClient/issues/386)).
- The "Bot Intents" toast appeared on every reconnect, and two overlapping logins could both be sent ([#364](https://github.com/aiko-chan-ai/DiscordBotClient/issues/364)).
- The member list was not sorted: members without a nickname kept join order and the offline group was never sorted ([#363](https://github.com/aiko-chan-ai/DiscordBotClient/issues/363)).
- Remembered DMs came back without names after a restart ([#317](https://github.com/aiko-chan-ai/DiscordBotClient/issues/317)).
- `/switch guild` now checks the bot is in the server, waits for it to load, and works with a single shard ([#343](https://github.com/aiko-chan-ai/DiscordBotClient/issues/343)).
- `Ctrl` + `=` and `Ctrl` + numpad `+` now zoom in ([#380](https://github.com/aiko-chan-ai/DiscordBotClient/issues/380)).
- No more false "offline" errors on some Linux systems ([#357](https://github.com/aiko-chan-ai/DiscordBotClient/issues/357)); DNS-over-HTTPS falls back to system DNS ([#373](https://github.com/aiko-chan-ai/DiscordBotClient/issues/373)).
- macOS asks for microphone permission ([#333](https://github.com/aiko-chan-ai/DiscordBotClient/issues/333)).
- File uploads up to 20 MB ([#385](https://github.com/aiko-chan-ai/DiscordBotClient/issues/385)).
- A token containing "bot" anywhere could be corrupted at login; only a leading "Bot " prefix is removed now.

### Added

- Each bot's last shard is remembered across restarts ([#231](https://github.com/aiko-chan-ai/DiscordBotClient/issues/231)).
- Server notification settings are kept per bot ([#293](https://github.com/aiko-chan-ai/DiscordBotClient/issues/293)).
- Optional classic Embed Builder, selectable in the BotClient plugin settings ([#372](https://github.com/aiko-chan-ai/DiscordBotClient/issues/372)).
- Clear guidance when privileged intents are off, with a button to your bot's Developer Portal page ([#286](https://github.com/aiko-chan-ai/DiscordBotClient/issues/286)).

### Changed

- Installed builds only log failed API requests, which makes startup lighter on slow disks ([#299](https://github.com/aiko-chan-ai/DiscordBotClient/issues/299)).
- Electron 44, updated dependencies and GitHub Actions.

[1.0.0]: https://github.com/pealz1/BotDeck/releases/tag/v1.0.0
