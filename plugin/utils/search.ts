/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export const HAS_OPTIONS = ["link", "embed", "file", "image", "video", "sound", "sticker", "poll"] as const;

export interface MessageFilters {
    content: string;
    authorId: string;
    mentions: string;
    has: string[];
    /** YYYY-MM-DD from a date input, inclusive */
    after: string;
    before: string;
    pinned: boolean;
}

export type SearchQuery = Record<string, string | string[]>;

const DISCORD_EPOCH = 1420070400000;
const DAY_MS = 86_400_000;
const SNOWFLAKE = /^\d{17,20}$/;

/** The smallest snowflake at or after this time. */
export const snowflakeAt = (ms: number) => (BigInt(Math.max(0, Math.floor(ms) - DISCORD_EPOCH)) << 22n).toString();

/** Snowflakes compared as numbers; both are decimal strings. */
export const compareSnowflakes = (a: string, b: string) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

/** Query for GET /guilds/{id}/messages/search, or a message saying what is wrong with the filters. */
export function buildSearchQuery(filters: MessageFilters): { query: SearchQuery; } | { error: string; } {
    const query: SearchQuery = { sort_by: "timestamp", sort_order: "desc", include_nsfw: "true" };
    const content = filters.content.trim();
    if (content) query.content = content;
    for (const [key, value] of [["author_id", filters.authorId], ["mentions", filters.mentions]] as const) {
        const id = value.trim();
        if (!id) continue;
        if (!SNOWFLAKE.test(id)) return { error: `${key === "author_id" ? "From" : "Mentions"} must be a user ID` };
        query[key] = id;
    }
    const has = filters.has.filter(h => (HAS_OPTIONS as readonly string[]).includes(h));
    if (has.length) query.has = has;
    const after = filters.after ? Date.parse(filters.after) : NaN;
    const before = filters.before ? Date.parse(filters.before) : NaN;
    if (filters.after && Number.isNaN(after)) return { error: "After is not a date" };
    if (filters.before && Number.isNaN(before)) return { error: "Before is not a date" };
    if (!Number.isNaN(after)) query.min_id = snowflakeAt(after);
    if (!Number.isNaN(before)) query.max_id = snowflakeAt(before + DAY_MS);
    if (!Number.isNaN(after) && !Number.isNaN(before) && after > before) return { error: "After is later than Before" };
    if (filters.pinned) query.pinned = "true";
    if (Object.keys(query).length === 3) return { error: "Add some text or a filter" };
    return { query };
}

export type NameKind = "guild" | "channel" | "user";

export interface NameEntry {
    /** Folded text the query must contain: the name plus context such as the server name */
    key: string;
    /** Folded name alone, for ranking */
    name: string;
    kind: NameKind;
    id: string;
    guildId: string;
    label: string;
    detail: string;
}

// Letters Unicode has no compatibility mapping for, but which fancy-font names use a lot
const SMALL_CAPS: Record<string, string> = {
    ᴀ: "a", ʙ: "b", ᴄ: "c", ᴅ: "d", ᴇ: "e", ꜰ: "f", ɢ: "g", ʜ: "h", ɪ: "i", ᴊ: "j", ᴋ: "k", ʟ: "l", ᴍ: "m",
    ɴ: "n", ᴏ: "o", ᴘ: "p", ǫ: "q", ʀ: "r", ꜱ: "s", ᴛ: "t", ᴜ: "u", ᴠ: "v", ᴡ: "w", ʏ: "y", ᴢ: "z",
};
const SMALL_CAPS_RE = new RegExp(`[${Object.keys(SMALL_CAPS).join("")}]`, "gu");

/** Plain lowercase words: "𝙿𝚞𝚛𝚙𝚕𝚎 ᴄʜᴀᴏꜱ", "Ｃａｆé" and "cafe" all fold to plain letters, punctuation becomes spaces. */
export function foldText(text: string) {
    return text
        .normalize("NFKD")
        .replace(/\p{M}+/gu, "")
        .replace(SMALL_CAPS_RE, c => SMALL_CAPS[c])
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim();
}

const KIND_ORDER: Record<NameKind, number> = { guild: 0, channel: 1, user: 2 };

/** 0 exact, 1 starts with the query, 2 every word starts a word, 3 contains it; servers before channels before people. */
function rank(entry: NameEntry, query: string, words: string[]) {
    const { name } = entry;
    const fit = name === query ? 0 : name.startsWith(query) ? 1 : words.every(word => ` ${name}`.includes(` ${word}`)) ? 2 : 3;
    return fit * 3 + KIND_ORDER[entry.kind];
}

/** Entries containing every word of the query, best match first, shortest name first within a rank. */
export function matchNames(entries: readonly NameEntry[], query: string, limit: number) {
    const folded = foldText(query);
    const words = folded.split(" ").filter(Boolean);
    if (!words.length) return [];
    const hits: [number, NameEntry][] = [];
    for (const entry of entries) {
        if (words.every(word => entry.key.includes(word))) hits.push([rank(entry, folded, words), entry]);
    }
    return hits
        .sort((a, b) => a[0] - b[0] || a[1].name.length - b[1].name.length)
        .slice(0, limit)
        .map(([, entry]) => entry);
}

export interface PreviewMedia {
    key: string;
    /** Media proxy URL, which accepts width and height */
    url: string;
    kind: "image" | "video" | "file";
    name: string;
}

interface RawMedia {
    id?: string;
    url?: string;
    proxy_url?: string;
    content_type?: string;
    filename?: string;
}

interface RawComponent {
    type: number;
    content?: string;
    components?: RawComponent[];
    accessory?: RawComponent;
    items?: { media?: RawMedia; }[];
    media?: RawMedia;
    file?: RawMedia;
}

const TEXT_DISPLAY = 10;
const CUSTOM_EMOJI = /<a?:(\w+):\d+>/g;

const mediaKind = (type = "") => (type.startsWith("image/") ? "image" : type.startsWith("video/") ? "video" : "file");

function mediaOf(media: RawMedia | undefined, key: string, kind?: PreviewMedia["kind"]): PreviewMedia[] {
    const url = media?.proxy_url ?? media?.url;
    return url ? [{ key, url, kind: kind ?? mediaKind(media?.content_type), name: media?.filename ?? url.split("?")[0].split("/").pop() ?? "" }] : [];
}

/** Text displays and media in a Components V2 tree (containers, sections, galleries, files). */
function walkComponents(components: RawComponent[], texts: string[], media: PreviewMedia[]) {
    for (const c of components) {
        if (c.type === TEXT_DISPLAY && c.content) texts.push(c.content);
        if (c.media) media.push(...mediaOf(c.media, `c${media.length}`, "image"));
        if (c.file) media.push(...mediaOf(c.file, `c${media.length}`, "file"));
        for (const item of c.items ?? []) media.push(...mediaOf(item.media, `c${media.length}`));
        walkComponents([...(c.components ?? []), ...(c.accessory ? [c.accessory] : [])], texts, media);
    }
}

/** What a search hit shows: its text and media, from plain content, attachments, embeds, Components V2 or a forward. */
export function messagePreview(message: any): { text: string; media: PreviewMedia[]; } {
    const source = message.content || message.attachments?.length || message.embeds?.length || message.components?.length
        ? message
        : message.message_snapshots?.[0]?.message ?? message;
    const texts: string[] = source.content ? [source.content] : [];
    const media: PreviewMedia[] = (source.attachments ?? []).flatMap((a: RawMedia, i: number) => mediaOf(a, a.id ?? `a${i}`));
    (source.embeds ?? []).forEach((e: any, i: number) => {
        if (!texts.length && (e.title || e.description)) texts.push([e.title, e.description].filter(Boolean).join("\n"));
        media.push(...mediaOf(e.thumbnail ?? e.image, `e${i}`, e.video ? "video" : "image"));
    });
    const componentTexts: string[] = [];
    walkComponents(source.components ?? [], componentTexts, media);
    const text = texts.length ? texts.join("\n") : componentTexts.join("\n");
    return { text: text.replace(CUSTOM_EMOJI, ":$1:"), media };
}

export interface SearchResponse {
    status: number;
    body: any;
}

export interface SearchRun {
    guildIds: string[];
    query: SearchQuery;
    signal: AbortSignal;
    /** GET; resolves for 2xx and rejects with { status, body } otherwise, like Discord's RestAPI */
    get(url: string, query: SearchQuery): Promise<SearchResponse>;
    onHits(guildId: string, messages: any[], total: number): void;
    onProgress(done: number, failed: number): void;
    concurrency?: number;
    sleep?(ms: number): Promise<void>;
}

const MAX_ATTEMPTS = 4;
const retryAfterMs = (body: any) => Math.min(60_000, Math.max(500, (Number(body?.retry_after) || 2) * 1000));

/** One server's first page of hits; null when the bot can't search it. Waits out 202 (indexing) and 429. */
async function searchGuild(run: SearchRun, guildId: string, sleep: (ms: number) => Promise<void>) {
    for (let attempt = 0; attempt < MAX_ATTEMPTS && !run.signal.aborted; attempt++) {
        const res = await run.get(`/guilds/${guildId}/messages/search`, run.query).catch(
            (error: any): SearchResponse => ({ status: error?.status ?? 0, body: error?.body }),
        );
        if (res.status === 200) return res.body;
        if (res.status !== 202 && res.status !== 429) return null;
        await sleep(retryAfterMs(res.body));
    }
    return null;
}

/** Searches servers a few at a time, newest hits first, until done or aborted. */
export async function searchGuilds(run: SearchRun) {
    const sleep = run.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
    let next = 0;
    let done = 0;
    let failed = 0;
    const worker = async () => {
        while (!run.signal.aborted && next < run.guildIds.length) {
            const guildId = run.guildIds[next++];
            const body = await searchGuild(run, guildId, sleep);
            if (run.signal.aborted) return;
            if (body) {
                // Each entry is [message] (older API: the hit plus context messages)
                const messages = (body.messages ?? []).map((group: any[]) => group.find(m => m.hit) ?? group[0]).filter(Boolean);
                if (messages.length) run.onHits(guildId, messages, Number(body.total_results) || messages.length);
            } else failed++;
            run.onProgress(++done, failed);
        }
    };
    await Promise.all(Array.from({ length: Math.min(run.concurrency ?? 3, run.guildIds.length) }, worker));
}
