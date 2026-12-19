/* Copyright Elysia © 2025. All rights reserved */

import crypto from "node:crypto";

import { APIChannel, APIMessage } from "discord-api-types/v10";
import { net } from "electron";
import { Request, Router } from "express";
import Constants from "src/AppCore/Constants";

const app = Router({ mergeParams: true });

const PAGE_SIZE = 25;

const discordGet = (endpoint: string, authorization: string | undefined) =>
    net.fetch(`https://canary.discord.com/api/v10/${endpoint}`, {
        headers: { authorization, "user-agent": Constants.UserAgentDiscordBot } as Record<string, string>,
    });

const searchResult = (messages: APIMessage[], total: number) => ({
    analytics_id: crypto.randomUUID().replace(/-/g, ""),
    doing_deep_historical_index: false,
    total_results: total,
    messages: messages.map(m => [{ ...m, hit: true }]),
});

/** Bots have no DM search, so search the newest page of messages here. */
async function searchPage (channelId: string, query: URLSearchParams, authorization: string | undefined) {
    const page = new URLSearchParams({ limit: "100" });
    if (query.get("max_id")) page.set("before", query.get("max_id")!);
    if (query.get("min_id")) page.set("after", query.get("min_id")!);
    const res = await discordGet(`channels/${channelId}/messages?${page}`, authorization);
    const messages = res.ok ? ((await res.json()) as APIMessage[]) : [];
    const content = query.get("content")?.toLowerCase();
    const authors = query.getAll("author_id");
    const hits = messages.filter(
        m =>
            (!content || m.content.toLowerCase().includes(content)) &&
            (!authors.length || authors.includes(m.author.id)),
    );
    const offset = Number(query.get("offset")) || 0;
    return searchResult(hits.slice(offset, offset + PAGE_SIZE), hits.length);
}

app.get("/", async (req: Request<{ id: string }>, res) => {
    const { authorization } = req.headers;
    const query = new URLSearchParams(req.originalUrl.split("?")[1] ?? "");
    const channelId = query.get("channel_id") || req.params.id;
    try {
        const channelRes = await discordGet(`channels/${channelId}`, authorization);
        const channel = channelRes.ok ? ((await channelRes.json()) as APIChannel) : null;
        if (channel && "guild_id" in channel && channel.guild_id) {
            // Bots may search a server (Message Content intent + Read Message History); use it for its channels.
            query.set("channel_id", channelId);
            const search = await discordGet(`guilds/${channel.guild_id}/messages/search?${query}`, authorization);
            // 202 means Discord is still indexing the server: pass it on so the client retries.
            if (search.ok) return res.status(search.status).send(await search.json());
        }
        return res.status(200).send(await searchPage(channelId, query, authorization));
    } catch (err) {
        console.error("Error in /channels/:id/messages/search:", err);
        if (!res.headersSent) res.status(200).send(searchResult([], 0));
    }
});

export default app;
