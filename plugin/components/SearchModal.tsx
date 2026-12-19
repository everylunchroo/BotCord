/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./SearchModal.css";

import { getCurrentGuild } from "@utils/discord";
import type { Channel, RenderModalProps } from "@vencord/discord-types";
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
    useState,
} from "@webpack/common";

import { getBotIntents } from "../utils/patches";
import {
    buildSearchQuery,
    compareSnowflakes,
    HAS_OPTIONS,
    matchNames,
    type MessageFilters,
    type NameEntry,
    searchGuilds,
    type SearchResponse,
} from "../utils/search";

type Go = (navigate: () => void) => void;
type Scope = "current" | "match" | "all";
interface Hit {
    guildId: string;
    message: any;
}

const NAME_RESULTS = 50;
const MAX_HITS_SHOWN = 300;
const RENDER_INTERVAL_MS = 300;
const MESSAGE_CONTENT_INTENT = 1 << 15;
const CATEGORY = 4;
const EMPTY_FILTERS: MessageFilters = { content: "", authorId: "", mentions: "", has: [], after: "", before: "", pinned: false };

const guildChannels = (guildId: string) => Object.values(ChannelStore.getMutableGuildChannelsForGuild(guildId)) as Channel[];

function buildNameIndex() {
    const entries: NameEntry[] = [];
    for (const guild of GuildStore.getGuildsArray()) {
        entries.push({ key: guild.name.toLowerCase(), kind: "guild", id: guild.id, guildId: guild.id, label: guild.name, detail: "Server" });
        for (const channel of guildChannels(guild.id)) {
            if (channel.type === CATEGORY) continue;
            const key = `${channel.name} ${guild.name}`.toLowerCase();
            entries.push({ key, kind: "channel", id: channel.id, guildId: guild.id, label: channel.name, detail: guild.name });
        }
    }
    return entries;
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
    const words = serverFilter.toLowerCase().split(/\s+/).filter(Boolean);
    return GuildStore.getGuildsArray()
        .filter(guild =>
            scope === "current" ? guild.id === currentGuildId : scope === "match" ? words.every(w => guild.name.toLowerCase().includes(w)) : true,
        )
        .filter(canReadHistory)
        .map(guild => [guild.id, lastActivity(guild.id)] as const)
        .sort((a, b) => compareSnowflakes(b[1], a[1]))
        .map(([id]) => id);
}

function NameSearch({ go }: { go: Go; }) {
    const index = useMemo(buildNameIndex, []);
    const [query, setQuery] = useState("");
    const [debounced, setDebounced] = useState("");
    useEffect(() => {
        const timer = setTimeout(() => setDebounced(query), 120);
        return () => clearTimeout(timer);
    }, [query]);
    const results = useMemo(() => matchNames(index, debounced, NAME_RESULTS), [index, debounced]);
    return (
        <section className="dbc-search-pane" aria-label="Servers and channels">
            <input
                className="dbc-search-input dbc-search-input-main"
                autoFocus
                value={query}
                onChange={e => setQuery(e.currentTarget.value)}
                placeholder={`Search ${GuildStore.getGuildCount().toLocaleString()} servers and their channels`}
                aria-label="Server or channel name"
            />
            <ul className="dbc-search-results">
                {results.map(r => (
                    <li key={r.kind + r.id}>
                        <button
                            className="dbc-search-row"
                            onClick={() => go(() => (r.kind === "guild" ? NavigationRouter.transitionToGuild(r.guildId) : NavigationRouter.transitionTo(`/channels/${r.guildId}/${r.id}`)))}
                        >
                            <span className="dbc-search-label">{r.kind === "guild" ? r.label : `#${r.label}`}</span>
                            <span className="dbc-search-detail">{r.detail}</span>
                        </button>
                    </li>
                ))}
            </ul>
            {debounced && !results.length && <p className="dbc-search-note">No server or channel matches “{debounced}”.</p>}
        </section>
    );
}

function HitRow({ hit, go }: { hit: Hit; go: Go; }) {
    const { message: m, guildId } = hit;
    const channel = ChannelStore.getChannel(m.channel_id);
    const files = m.attachments?.map((a: any) => a.filename).join(", ");
    const text: string = m.content || (files ? `📎 ${files}` : m.embeds?.length ? "Embed" : "");
    return (
        <li>
            <button className="dbc-search-row dbc-search-hit" onClick={() => go(() => NavigationRouter.transitionTo(`/channels/${guildId}/${m.channel_id}/${m.id}`))}>
                <span className="dbc-search-meta">
                    <strong>{m.author?.global_name ?? m.author?.username}</strong>
                    <span>{GuildStore.getGuild(guildId)?.name ?? guildId} › #{channel?.name ?? m.channel_id}</span>
                    <time dateTime={m.timestamp}>{new Date(m.timestamp).toLocaleString()}</time>
                </span>
                <span className="dbc-search-text">{text.length > 300 ? `${text.slice(0, 300)}…` : text}</span>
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
        const built = buildSearchQuery(filters);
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
                    <label>From user ID<input className="dbc-search-input" inputMode="numeric" value={filters.authorId} onChange={e => set("authorId")(e.currentTarget.value)} /></label>
                    <label>Mentions user ID<input className="dbc-search-input" inputMode="numeric" value={filters.mentions} onChange={e => set("mentions")(e.currentTarget.value)} /></label>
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
            <ul className="dbc-search-results">{p.hits.map(hit => <HitRow key={hit.message.id} hit={hit} go={go} />)}</ul>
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
                            {t === "names" ? "Servers & channels" : "Messages"}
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
        <button className="dbc-search-server-button" onClick={openSearchModal} aria-label="Search servers, channels and messages (Ctrl+Shift+F)" title="Search (Ctrl+Shift+F)">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <path fill="currentColor" d="M10 2a8 8 0 0 1 6.32 12.9l5.39 5.4-1.42 1.4-5.39-5.38A8 8 0 1 1 10 2Zm0 2a6 6 0 1 0 0 12 6 6 0 0 0 0-12Z" />
            </svg>
        </button>
    );
}
