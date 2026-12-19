/* Copyright Elysia © 2025. All rights reserved */

import { APIChannel, APIThreadChannel, APIThreadList, APIThreadMember } from "discord-api-types/v10";
import { net } from "electron";
import { Request, Router } from "express";
import Constants from "src/AppCore/Constants";

const app = Router({ mergeParams: true });

type Kind = "public" | "private";
/** Where each archived list continues; "done" once Discord said it has no more. */
type Cursor = Partial<Record<Kind, string>>;

const CURSOR_MAX = 500;
// Bots can't search threads, so a filtered search reads a few pages per request until something matches.
const MAX_PAGES_PER_REQUEST = 5;
// The client pages by offset, Discord by archive time: remember the cursor for the next offset.
const cursors = new Map<string, Cursor>();

function rememberCursor (key: string, cursor: Cursor) {
    if (cursors.size >= CURSOR_MAX) cursors.delete(cursors.keys().next().value!);
    cursors.set(key, cursor);
}

const discordGet = <T>(endpoint: string, authorization: string | undefined): Promise<T | null> =>
    net
        .fetch(`https://canary.discord.com/api/v10/${endpoint}`, {
            headers: { authorization, "user-agent": Constants.UserAgentDiscordBot } as Record<string, string>,
        })
        .then(r => (r.ok ? (r.json() as Promise<T>) : null));

function matcher (query: URLSearchParams) {
    const name = query.get("name")?.toLowerCase();
    const tags = query.getAll("tag").flatMap(t => t.split(",")).filter(Boolean);
    return (t: APIThreadChannel) =>
        (!name || t.name.toLowerCase().includes(name)) && (!tags.length || tags.some(tag => t.applied_tags?.includes(tag)));
}

const archiveTime = (t: APIThreadChannel) => Date.parse(t.thread_metadata?.archive_timestamp ?? "") || 0;

/** One page of public and (with Manage Threads) private archived threads, newest archived first. */
async function archivedPage (channelId: string, cursor: Cursor, limit: number, authorization: string | undefined) {
    const next: Cursor = {};
    const lists = await Promise.all(
        (["public", "private"] as Kind[]).map(async kind => {
            if (cursor[kind] === "done") {
                next[kind] = "done";
                return null;
            }
            const before = cursor[kind] ? `&before=${encodeURIComponent(cursor[kind]!)}` : "";
            // A missing permission (private threads need Manage Threads) just ends that list.
            const list = await discordGet<APIThreadList & { has_more?: boolean }>(
                `channels/${channelId}/threads/archived/${kind}?limit=${limit}${before}`,
                authorization,
            );
            const last = list?.threads.at(-1) as APIThreadChannel | undefined;
            next[kind] = list?.has_more && last?.thread_metadata ? last.thread_metadata.archive_timestamp : "done";
            return list;
        }),
    );
    return {
        threads: lists.flatMap(l => (l?.threads ?? []) as APIThreadChannel[]).sort((a, b) => archiveTime(b) - archiveTime(a)),
        members: lists.flatMap(l => l?.members ?? []),
        next,
    };
}

async function archivedThreads (channelId: string, query: URLSearchParams, authorization: string | undefined) {
    const limit = Math.min(Math.max(Number(query.get("limit")) || 25, 1), 100);
    const offset = Number(query.get("offset")) || 0;
    const matches = matcher(query);
    let cursor = offset ? cursors.get(`${channelId}:${offset}`) ?? {} : {};
    const hits: APIThreadChannel[] = [];
    const members: APIThreadMember[] = [];
    for (let i = 0; i < MAX_PAGES_PER_REQUEST && hits.length === 0; i++) {
        const page = await archivedPage(channelId, cursor, limit, authorization);
        hits.push(...page.threads.filter(matches));
        members.push(...page.members);
        cursor = page.next;
        if (cursor.public === "done" && cursor.private === "done") break;
    }
    const hasMore = cursor.public !== "done" || cursor.private !== "done";
    if (hasMore) rememberCursor(`${channelId}:${offset + hits.length}`, cursor);
    return { threads: hits, members, hasMore, total: offset + hits.length + (hasMore ? 1 : 0) };
}

async function activeThreads (channelId: string, query: URLSearchParams, authorization: string | undefined) {
    const channel = await discordGet<APIChannel>(`channels/${channelId}`, authorization);
    if (!channel || !("guild_id" in channel) || !channel.guild_id) {
        return { threads: [], members: [], hasMore: false, total: 0 };
    }
    const list = await discordGet<APIThreadList>(`guilds/${channel.guild_id}/threads/active`, authorization);
    const matches = matcher(query);
    const threads = ((list?.threads ?? []) as APIThreadChannel[]).filter(t => t.parent_id === channelId && matches(t));
    return { threads, members: list?.members ?? [], hasMore: false, total: threads.length };
}

app.all("/", async (req: Request<{ id: string }>, res) => {
    const query = new URLSearchParams(req.originalUrl.split("?")[1] ?? "");
    const { authorization } = req.headers;
    try {
        const result =
            query.get("archived") === "true"
                ? await archivedThreads(req.params.id, query, authorization)
                : await activeThreads(req.params.id, query, authorization);
        const ids = new Set(result.threads.map(t => t.id));
        res.send({
            threads: result.threads,
            // The bot's own membership in the returned threads
            members: result.members.filter(m => m.id && ids.has(m.id)),
            has_more: result.hasMore,
            total_results: result.total,
            first_messages: [],
        });
    } catch (err) {
        console.error("Error in /channels/:id/threads/search:", err);
        if (!res.headersSent) res.send({ threads: [], members: [], has_more: false, total_results: 0, first_messages: [] });
    }
});

export default app;
