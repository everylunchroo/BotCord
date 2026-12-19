/* Copyright Elysia © 2026. All rights reserved */

// Custom API: Discord answers "Bots cannot use this endpoint" here, so the ban list is searched instead

import { APIBan } from "discord-api-types/v10";
import { net } from "electron";
import { Request, Router } from "express";
import Constants from "src/AppCore/Constants";

const app = Router({ mergeParams: true });

const API = "https://canary.discord.com/api/v10";
const PAGE_SIZE = 1000;
// shortcut: reads at most 10,000 bans per search; page further on demand if a server ever has more
const MAX_PAGES = 10;
const MAX_RESULTS = 100;
const DEFAULT_RESULTS = 10;
const SNOWFLAKE = /^\d{17,20}$/;

interface Reply {
    status: number;
    body: unknown;
}

async function getJson (path: string, authorization: string | undefined): Promise<Reply> {
    const r = await net.fetch(`${API}${path}`, {
        headers: { authorization, "user-agent": Constants.UserAgentDiscordBot } as Record<string, string>,
    });
    return { status: r.status, body: await r.json() };
}

async function bansByIds (guildId: string, userIds: string[], auth?: string): Promise<APIBan[] | Reply> {
    const replies = await Promise.all(userIds.map(id => getJson(`/guilds/${guildId}/bans/${id}`, auth)));
    // 404 means that user is not banned; any other failure (missing permission, rate limit) is the answer
    const failed = replies.find(r => r.status >= 400 && r.status !== 404);
    return failed ?? replies.filter(r => r.status === 200).map(r => r.body as APIBan);
}

const matches = (ban: APIBan, query: string) =>
    [ban.user.username, ban.user.global_name, ban.user.id].some(value => value?.toLowerCase().includes(query));

async function bansByQuery (guildId: string, query: string, limit: number, auth?: string): Promise<APIBan[] | Reply> {
    const hits: APIBan[] = [];
    let after = "";
    for (let page = 0; page < MAX_PAGES && hits.length < limit; page++) {
        const reply = await getJson(`/guilds/${guildId}/bans?limit=${PAGE_SIZE}${after && `&after=${after}`}`, auth);
        if (reply.status !== 200) return reply;
        const bans = reply.body as APIBan[];
        hits.push(...bans.filter(ban => matches(ban, query)));
        if (bans.length < PAGE_SIZE) break;
        after = bans[bans.length - 1].user.id;
    }
    return hits.slice(0, limit);
}

type SearchRequest = Request<{ id: string }, unknown, unknown, { query?: string; user_ids?: string | string[]; limit?: string }>;

app.get("/", async (req: SearchRequest, res) => {
    const guildId = req.params.id;
    if (!SNOWFLAKE.test(guildId)) return res.status(400).send({ message: "Invalid guild ID", code: 50035 });
    const limit = Math.min(Math.max(Number(req.query.limit) || DEFAULT_RESULTS, 1), MAX_RESULTS);
    const userIds = [req.query.user_ids ?? []].flat().filter(id => SNOWFLAKE.test(id)).slice(0, MAX_RESULTS);
    const query = (req.query.query ?? "").trim().toLowerCase();
    const auth = req.headers.authorization;
    try {
        const result = userIds.length
            ? await bansByIds(guildId, userIds, auth)
            : query
                ? await bansByQuery(guildId, query, limit, auth)
                : await getJson(`/guilds/${guildId}/bans?limit=${limit}`, auth);
        if (Array.isArray(result)) return res.send(result);
        return res.status(result.status).send(result.body);
    } catch (err) {
        console.error("Error in /guilds/:id/bans/search:", err);
        if (!res.headersSent) res.status(500).send({ message: "Internal Server Error", code: 500 });
    }
});

export default app;
