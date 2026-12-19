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

export interface NameEntry {
    /** Lowercase text the query is matched against */
    key: string;
    kind: "guild" | "channel";
    id: string;
    guildId: string;
    label: string;
    detail: string;
}

/** Entries containing every word of the query, names starting with the query first. */
export function matchNames(entries: NameEntry[], query: string, limit: number) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const first: NameEntry[] = [];
    const rest: NameEntry[] = [];
    for (const entry of entries) {
        if (!words.every(word => entry.key.includes(word))) continue;
        (entry.key.startsWith(words[0]) ? first : rest).push(entry);
        if (first.length >= limit) break;
    }
    return [...first, ...rest].slice(0, limit);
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
