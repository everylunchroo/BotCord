/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./SearchModal.css";

import { getCurrentGuild, openUserProfile } from "@utils/discord";
import type { Channel, RenderModalProps, User } from "@vencord/discord-types";
import {
    ChannelStore,
    GuildStore,
    Modal,
    NavigationRouter,
    openModal,
    PermissionsBits,
    PermissionStore,
    RestAPI,
    useEffect,
    useMemo,
    useRef,
    UserStore,
    useState,
} from "@webpack/common";

import { getMarks } from "../utils/guildMarks";
import { addFriendOnMainAccount } from "../utils/mainAccount";
import { getBotIntents } from "../utils/patches";
import {
    buildSearchQuery,
    compareSnowflakes,
    foldText,
    HAS_OPTIONS,
    matchNames,
    type MessageFilters,
    messagePreview,
    type NameEntry,
    type NameKind,
    type PreviewMedia,
    searchGuilds,
    type SearchResponse,
} from "../utils/search";
import { Avatar, channelGlyph, Glyph, GuildIcon } from "./SearchIcons";

type Go = (navigate: () => void) => void;
type Scope = "current" | "match" | "all";
interface Hit {
    guildId: string;
    message: any;
}

const NAME_RESULTS = 60;
const MAX_HITS_SHOWN = 300;
const RENDER_INTERVAL_MS = 300;
const MESSAGE_CONTENT_INTENT = 1 << 15;
const CATEGORY = 4;
// Channels the bot can't see arrive with this name since Discord's 2025 channel obfuscation
const HIDDEN_CHANNEL_NAME = "___hidden___";
const THUMBS_PER_HIT = 4;
const SNOWFLAKE = /^\d{17,20}$/;
const EMPTY_FILTERS: MessageFilters = { content: "", authorId: "", mentions: "", has: [], after: "", before: "", pinned: false };
const KIND_LABELS: Record<NameKind | "all", string> = { all: "All", guild: "Servers", channel: "Channels", user: "People" };

const guildChannels = (guildId: string) => Object.values(ChannelStore.getMutableGuildChannelsForGuild(guildId)) as Channel[];

function buildNameIndex() {
    const entries: NameEntry[] = [];
    for (const guild of GuildStore.getGuildsArray()) {
        const guildName = foldText(guild.name);
        entries.push({ key: guildName, name: guildName, kind: "guild", id: guild.id, guildId: guild.id, label: guild.name, detail: "Server" });
        for (const channel of guildChannels(guild.id)) {
            if (channel.type === CATEGORY || channel.name === HIDDEN_CHANNEL_NAME) continue;
            const name = foldText(channel.name);
            entries.push({ key: `${name} ${guildName}`, name, kind: "channel", id: channel.id, guildId: guild.id, label: channel.name, detail: guild.name });
        }
    }
    for (const user of Object.values(UserStore.getUsers()) as User[]) {
        const name = foldText(user.username);
        const display = (user as any).globalName as string | null;
        entries.push({ key: display ? `${name} ${foldText(display)}` : name, name, kind: "user", id: user.id, guildId: "", label: display ?? user.username, detail: `@${user.username}${user.bot ? " · bot" : ""}` });
    }
    return entries;
}

/** With an empty query: pinned servers, then tagged ones. */
function suggestions(): NameEntry[] {
    const { pins, tags } = getMarks();
    const ids = [...new Set([...pins, ...Object.keys(tags)])];
    return ids.flatMap(id => {
        const guild = GuildStore.getGuild(id);
        return guild ? [{ key: "", name: "", kind: "guild" as const, id, guildId: id, label: guild.name, detail: pins.includes(id) ? "Pinned" : "Tagged" }] : [];
    });
}

/** Newest message in any channel the client knows about; searching active servers first finds recent hits sooner. */
function lastActivity(guildId: string) {
    let latest = "0";
    for (const channel of guildChannels(guildId)) {
        const id: string | undefined = (channel as any).lastMessageId;
        if (id && compareSnowflakes(id, latest) > 0) latest = id;
    }
    return latest;
}

const canReadHistory = (guild: Parameters<typeof PermissionStore.can>[1]) =>
    PermissionStore.can(PermissionsBits.VIEW_CHANNEL, guild) && PermissionStore.can(PermissionsBits.READ_MESSAGE_HISTORY, guild);

/** Servers in scope where the bot may read history. Skipping the others avoids a 403 per server. */
function searchableGuildIds(scope: Scope, serverFilter: string, currentGuildId?: string) {
    const words = foldText(serverFilter).split(" ").filter(Boolean);
    return GuildStore.getGuildsArray()
        .filter(guild => (scope === "current" ? guild.id === currentGuildId : scope === "match" ? words.every(w => foldText(guild.name).includes(w)) : true))
        .filter(canReadHistory)
        .map(guild => [guild.id, lastActivity(guild.id)] as const)
        .sort((a, b) => compareSnowflakes(b[1], a[1]))
        .map(([id]) => id);
}

/** A user ID, or a cached user's @username or display name. */
function resolveUser(input: string): { id: string; } | { error: string; } | null {
    const value = input.trim().replace(/^@/, "");
    if (!value) return null;
    if (SNOWFLAKE.test(value)) return { id: value };
    const wanted = value.toLowerCase();
    const users = Object.values(UserStore.getUsers()) as User[];
    const user = users.find(u => u.username.toLowerCase() === wanted) ?? users.find(u => (u as any).globalName?.toLowerCase() === wanted);
    return user ? { id: user.id } : { error: `No user named “${value}” is loaded. Use their ID instead.` };
}

function openEntry(entry: NameEntry, go: Go) {
    if (entry.kind === "guild") go(() => NavigationRouter.transitionToGuild(entry.guildId));
    else if (entry.kind === "channel") go(() => NavigationRouter.transitionTo(`/channels/${entry.guildId}/${entry.id}`));
    else go(() => void openUserProfile(entry.id));
}

function EntryLead({ entry }: { entry: NameEntry; }) {
    if (entry.kind === "user") {
        const user = UserStore.getUser(entry.id);
        return user ? <Avatar user={user} size={32} /> : null;
    }
    const guild = GuildStore.getGuild(entry.guildId);
    if (entry.kind === "guild") return guild ? <GuildIcon guild={guild} size={32} /> : null;
    const channel = ChannelStore.getChannel(entry.id);
    return (
        <span className="dbc-search-channel-lead">
            <Glyph name={channelGlyph(channel?.type ?? 0)} size={20} />
            {guild && <span className="dbc-search-badge"><GuildIcon guild={guild} size={16} /></span>}
        </span>
    );
}

function NameRow({ entry, index, active, setActive, go }: { entry: NameEntry; index: number; active: boolean; setActive(i: number): void; go: Go; }) {
    const tag = entry.kind === "guild" ? getMarks().tags[entry.id] : undefined;
    const user = entry.kind === "user" ? UserStore.getUser(entry.id) : undefined;
    return (
        <li
            id={`dbc-search-option-${index}`}
            role="option"
            aria-selected={active}
            className="dbc-search-row"
            onMouseMove={() => !active && setActive(index)}
            onClick={() => openEntry(entry, go)}
        >
            <span className="dbc-search-lead">
                <EntryLead entry={entry} />
            </span>
            <span className="dbc-search-body">
                <span className="dbc-search-label">{entry.label}</span>
                <span className="dbc-search-detail">{entry.detail}</span>
            </span>
            {tag && <i className="dbc-search-tag" style={{ background: tag }} title="Tagged" />}
            {user && !user.bot && (
                <button
                    className="dbc-search-side"
                    tabIndex={-1}
                    title="Add friend on main account (Shift+Enter)"
                    aria-label={`Add ${entry.label} as a friend on your main account`}
                    onClick={event => {
                        event.stopPropagation();
                        void addFriendOnMainAccount(user);
                    }}
                >
                    <Glyph name="addFriend" size={18} />
                </button>
            )}
        </li>
    );
}

function NameSearch({ go }: { go: Go; }) {
    const index = useMemo(buildNameIndex, []);
    const [query, setQuery] = useState("");
    const [debounced, setDebounced] = useState("");
    const [kind, setKind] = useState<NameKind | "all">("all");
    const [active, setActive] = useState(0);
    useEffect(() => {
        const timer = setTimeout(() => setDebounced(query), 100);
        return () => clearTimeout(timer);
    }, [query]);
    const results = useMemo(() => {
        if (!debounced.trim()) return kind === "all" || kind === "guild" ? suggestions() : [];
        const pool = kind === "all" ? index : index.filter(e => e.kind === kind);
        return matchNames(pool, debounced, NAME_RESULTS);
    }, [index, debounced, kind]);
    useEffect(() => setActive(0), [results]);
    useEffect(() => {
        // Block body: Chromium's scrollIntoView now returns a promise, which React would call as the cleanup
        document.getElementById(`dbc-search-option-${active}`)?.scrollIntoView({ block: "nearest" });
    }, [active]);

    const onKeyDown = (event: React.KeyboardEvent) => {
        if (!results.length) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            setActive(i => (i + step + results.length) % results.length);
        } else if (event.key === "Enter") {
            event.preventDefault();
            const entry = results[active];
            const user = entry?.kind === "user" ? UserStore.getUser(entry.id) : undefined;
            if (event.shiftKey && user && !user.bot) void addFriendOnMainAccount(user);
            else if (entry) openEntry(entry, go);
        }
    };

    const counts = `${GuildStore.getGuildCount().toLocaleString()} servers, ${index.length.toLocaleString()} names`;
    return (
        <section className="dbc-search-pane" aria-label="Jump to">
            <input
                className="dbc-search-input dbc-search-input-main"
                autoFocus
                value={query}
                onChange={e => setQuery(e.currentTarget.value)}
                onKeyDown={onKeyDown}
                placeholder="Server, channel or person"
                aria-label="Server, channel or person"
                role="combobox"
                aria-expanded={results.length > 0}
                aria-controls="dbc-search-listbox"
                aria-activedescendant={results.length ? `dbc-search-option-${active}` : undefined}
            />
            <div className="dbc-search-chips" role="radiogroup" aria-label="Show">
                {(Object.keys(KIND_LABELS) as (NameKind | "all")[]).map(k => (
                    <button key={k} type="button" role="radio" className="dbc-search-chip" aria-checked={kind === k} aria-pressed={kind === k} onClick={() => setKind(k)}>
                        {KIND_LABELS[k]}
                    </button>
                ))}
                <span className="dbc-search-note dbc-search-count">{counts}</span>
            </div>
            <ul id="dbc-search-listbox" className="dbc-search-results" role="listbox" aria-label="Results">
                {results.map((entry, i) => <NameRow key={entry.kind + entry.id} entry={entry} index={i} active={i === active} setActive={setActive} go={go} />)}
            </ul>
            {debounced.trim() && !results.length && <p className="dbc-search-note">Nothing matches “{debounced}”.</p>}
            {!debounced.trim() && !results.length && <p className="dbc-search-note">Type to search. Pinned and tagged servers show here.</p>}
            <p className="dbc-search-note dbc-search-keys">↑ ↓ to move · Enter to open · Shift+Enter on a person to add them on your main account</p>
        </section>
    );
}

// The media proxy resizes images, and returns a video's first frame when asked for webp
const sized = (media: PreviewMedia) => media.kind === "file"
    ? undefined
    : `${media.url}${media.url.includes("?") ? "&" : "?"}${media.kind === "video" ? "format=webp&" : ""}width=160&height=120`;

function ThumbTile({ thumb }: { thumb: PreviewMedia; }) {
    const [broken, setBroken] = useState(false);
    const src = sized(thumb);
    if (src && !broken) {
        return (
            <span className="dbc-thumb" title={thumb.name}>
                <img src={src} alt={thumb.name} width={80} height={60} loading="lazy" onError={() => setBroken(true)} />
                {thumb.kind === "video" && <span className="dbc-thumb-play"><Glyph name="video" size={14} /></span>}
            </span>
        );
    }
    return (
        <span className="dbc-thumb dbc-thumb-file" title={thumb.name}>
            <Glyph name={thumb.kind === "video" ? "video" : "file"} size={18} />
            <span>{thumb.name}</span>
        </span>
    );
}

function HitRow({ hit, go }: { hit: Hit; go: Go; }) {
    const { message: m, guildId } = hit;
    const channel = ChannelStore.getChannel(m.channel_id);
    const guild = GuildStore.getGuild(guildId);
    const preview = messagePreview(m);
    const thumbs = preview.media.slice(0, THUMBS_PER_HIT);
    const { text } = preview;
    return (
        <li>
            <button className="dbc-search-hit" onClick={() => go(() => NavigationRouter.transitionTo(`/channels/${guildId}/${m.channel_id}/${m.id}`))}>
                {m.author ? <Avatar user={m.author} size={36} /> : <span />}
                <span className="dbc-search-hit-body">
                    <span className="dbc-search-meta">
                        <strong>{m.author?.global_name ?? m.author?.username}</strong>
                        <span className="dbc-search-where">
                            {guild && <GuildIcon guild={guild} size={16} />}
                            {guild?.name ?? guildId}
                            <Glyph name={channelGlyph(channel?.type ?? 0)} size={12} />
                            {channel?.name ?? m.channel_id}
                        </span>
                        <time dateTime={m.timestamp}>{new Date(m.timestamp).toLocaleString()}</time>
                    </span>
                    {text && <span className="dbc-search-text">{text.length > 300 ? `${text.slice(0, 300)}…` : text}</span>}
                    {thumbs.length > 0 && <span className="dbc-thumbs">{thumbs.map(t => <ThumbTile key={t.key} thumb={t} />)}</span>}
                </span>
            </button>
        </li>
    );
}

function MessageSearch({ go }: { go: Go; }) {
    const currentGuildId = getCurrentGuild()?.id;
    const [filters, setFilters] = useState(EMPTY_FILTERS);
    const [scope, setScope] = useState<Scope>(currentGuildId ? "current" : "all");
    const [serverFilter, setServerFilter] = useState("");
    const [running, setRunning] = useState(false);
    const [error, setError] = useState("");
    const [, render] = useState(0);
    const progress = useRef({ hits: [] as Hit[], done: 0, failed: 0, total: 0, servers: 0, started: false });
    const abort = useRef<AbortController | null>(null);
    // Closing the panel stops the search
    useEffect(() => () => abort.current?.abort(), []);

    const set = <K extends keyof MessageFilters>(key: K) => (value: MessageFilters[K]) => setFilters(f => ({ ...f, [key]: value }));
    const toggleHas = (has: string) => set("has")(filters.has.includes(has) ? filters.has.filter(h => h !== has) : [...filters.has, has]);

    const start = () => {
        const author = resolveUser(filters.authorId);
        const mention = resolveUser(filters.mentions);
        const unresolved = [author, mention].find(r => r && "error" in r) as { error: string; } | undefined;
        if (unresolved) return setError(unresolved.error);
        const built = buildSearchQuery({
            ...filters,
            authorId: author && "id" in author ? author.id : "",
            mentions: mention && "id" in mention ? mention.id : "",
        });
        if ("error" in built) return setError(built.error);
        const guildIds = searchableGuildIds(scope, serverFilter, currentGuildId);
        if (!guildIds.length) return setError("No server in this scope where the bot can read message history.");
        setError("");
        abort.current?.abort();
        const controller = new AbortController();
        abort.current = controller;
        progress.current = { hits: [], done: 0, failed: 0, total: 0, servers: guildIds.length, started: true };
        setRunning(true);
        // Hits arrive per server; render them in batches so thousands of servers don't re-render thousands of times
        const timer = setInterval(() => render(n => n + 1), RENDER_INTERVAL_MS);
        void searchGuilds({
            guildIds,
            query: built.query,
            signal: controller.signal,
            get: (url, query) => RestAPI.get({ url, query, retries: 0 }) as Promise<SearchResponse>,
            onHits(guildId, messages, total) {
                const p = progress.current;
                p.total += total;
                p.hits = [...p.hits, ...messages.map(message => ({ guildId, message }))]
                    .sort((a, b) => compareSnowflakes(b.message.id, a.message.id))
                    .slice(0, MAX_HITS_SHOWN);
            },
            onProgress(done, failed) {
                progress.current.done = done;
                progress.current.failed = failed;
            },
        }).finally(() => {
            clearInterval(timer);
            if (abort.current !== controller) return;
            abort.current = null;
            setRunning(false);
            render(n => n + 1);
        });
    };
    const stop = () => {
        abort.current?.abort();
        abort.current = null;
        setRunning(false);
    };

    const p = progress.current;
    const searchable = useMemo(() => (scope === "all" ? GuildStore.getGuildsArray().filter(canReadHistory).length : 0), [scope]);
    return (
        <section className="dbc-search-pane" aria-label="Messages">
            {!(getBotIntents() & MESSAGE_CONTENT_INTENT) && (
                <p className="dbc-search-note dbc-search-warn">The Message Content intent is off, so Discord only matches messages that mention the bot.</p>
            )}
            <form
                className="dbc-search-form"
                onSubmit={e => {
                    e.preventDefault();
                    running ? stop() : start();
                }}
            >
                <input className="dbc-search-input dbc-search-input-main" autoFocus value={filters.content} onChange={e => set("content")(e.currentTarget.value)} placeholder="Words in the message" aria-label="Message text" />
                <div className="dbc-search-grid">
                    <label>From<input className="dbc-search-input" value={filters.authorId} onChange={e => set("authorId")(e.currentTarget.value)} placeholder="@username or ID" /></label>
                    <label>Mentions<input className="dbc-search-input" value={filters.mentions} onChange={e => set("mentions")(e.currentTarget.value)} placeholder="@username or ID" /></label>
                    <label>After<input className="dbc-search-input" type="date" value={filters.after} onChange={e => set("after")(e.currentTarget.value)} /></label>
                    <label>Before<input className="dbc-search-input" type="date" value={filters.before} onChange={e => set("before")(e.currentTarget.value)} /></label>
                </div>
                <fieldset className="dbc-search-chips">
                    <legend>Has</legend>
                    {HAS_OPTIONS.map(has => (
                        <button type="button" key={has} className="dbc-search-chip" aria-pressed={filters.has.includes(has)} onClick={() => toggleHas(has)}>{has}</button>
                    ))}
                    <label className="dbc-search-check"><input type="checkbox" checked={filters.pinned} onChange={e => set("pinned")(e.currentTarget.checked)} />Pinned only</label>
                </fieldset>
                <fieldset className="dbc-search-chips">
                    <legend>Servers</legend>
                    {currentGuildId && <button type="button" className="dbc-search-chip" aria-pressed={scope === "current"} onClick={() => setScope("current")}>This server</button>}
                    <button type="button" className="dbc-search-chip" aria-pressed={scope === "match"} onClick={() => setScope("match")}>Named…</button>
                    <button type="button" className="dbc-search-chip" aria-pressed={scope === "all"} onClick={() => setScope("all")}>All servers</button>
                    {scope === "match" && <input className="dbc-search-input dbc-search-inline" value={serverFilter} onChange={e => setServerFilter(e.currentTarget.value)} placeholder="Server name contains" aria-label="Server name contains" />}
                </fieldset>
                {scope === "all" && <p className="dbc-search-note">{searchable.toLocaleString()} servers, about 3 at a time: most active first, results appear as they arrive.</p>}
                <div className="dbc-search-actions">
                    <button type="submit" className={running ? "dbc-search-go dbc-search-stop" : "dbc-search-go"}>{running ? "Stop" : "Search"}</button>
                    {p.started && (
                        <span className="dbc-search-status" role="status">
                            {running ? "Searching" : "Searched"} {p.done.toLocaleString()} of {p.servers.toLocaleString()} servers · {p.total.toLocaleString()} results
                            {p.failed ? ` · ${p.failed} skipped` : ""}
                        </span>
                    )}
                </div>
                {error && <p className="dbc-search-note dbc-search-warn" role="alert">{error}</p>}
            </form>
            <ul className="dbc-search-results dbc-search-hits">{p.hits.map(hit => <HitRow key={hit.message.id} hit={hit} go={go} />)}</ul>
            {p.total > p.hits.length && <p className="dbc-search-note">Showing the newest {p.hits.length} of {p.total.toLocaleString()}. Narrow the search to see older ones.</p>}
        </section>
    );
}

function SearchModal(props: RenderModalProps) {
    const [tab, setTab] = useState<"names" | "messages">("names");
    const go: Go = navigate => {
        props.onClose();
        navigate();
    };
    return (
        <Modal {...props} size="lg" title="Search" subtitle={`${GuildStore.getGuildCount().toLocaleString()} servers loaded`}>
            <div className="dbc-search">
                <div className="dbc-search-tabs" role="tablist">
                    {(["names", "messages"] as const).map(t => (
                        <button key={t} role="tab" aria-selected={tab === t} className="dbc-search-tab" onClick={() => setTab(t)}>
                            {t === "names" ? "Jump to" : "Messages"}
                        </button>
                    ))}
                </div>
                {tab === "names" ? <NameSearch go={go} /> : <MessageSearch go={go} />}
            </div>
        </Modal>
    );
}

export const openSearchModal = () => openModal(props => <SearchModal {...props} />);

export function SearchServerListButton() {
    return (
        <button className="dbc-search-server-button" onClick={openSearchModal} aria-label="Search servers, channels, people and messages (Ctrl+Shift+F)" title="Search (Ctrl+Shift+F)">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <path fill="currentColor" d="M10 2a8 8 0 0 1 6.32 12.9l5.39 5.4-1.42 1.4-5.39-5.38A8 8 0 1 1 10 2Zm0 2a6 6 0 1 0 0 12 6 6 0 0 0 0-12Z" />
            </svg>
        </button>
    );
}
