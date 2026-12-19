import assert from "node:assert/strict";
import { test } from "node:test";

import { buildSearchQuery, compareSnowflakes, foldText, matchNames, messagePreview, type MessageFilters, type NameEntry, searchGuilds, snowflakeAt } from "../../plugin/utils/search";

const NONE: MessageFilters = { content: "", authorId: "", mentions: "", has: [], after: "", before: "", pinned: false };

test("search query: text, author, has, pinned, dates as snowflakes", () => {
    const built = buildSearchQuery({ ...NONE, content: " clip ", authorId: "123456789012345678", has: ["video", "bogus"], pinned: true, after: "2026-01-01", before: "2026-01-31" });
    assert.ok("query" in built);
    const { query } = built;
    assert.equal(query.content, "clip");
    assert.equal(query.author_id, "123456789012345678");
    assert.deepEqual(query.has, ["video"]);
    assert.equal(query.pinned, "true");
    assert.equal(query.min_id, snowflakeAt(Date.parse("2026-01-01")));
    // Before is inclusive: the whole day counts
    assert.equal(query.max_id, snowflakeAt(Date.parse("2026-02-01")));
});

test("search query: rejects empty searches, bad IDs and reversed dates", () => {
    assert.deepEqual(buildSearchQuery(NONE), { error: "Add some text or a filter" });
    assert.ok("error" in buildSearchQuery({ ...NONE, authorId: "bob" }));
    assert.ok("error" in buildSearchQuery({ ...NONE, after: "2026-02-01", before: "2026-01-01" }));
});

test("snowflakes compare as numbers", () => {
    assert.ok(compareSnowflakes("99", "100") < 0);
    assert.ok(compareSnowflakes("200", "100") > 0);
    assert.equal(compareSnowflakes("5", "5"), 0);
    assert.equal(snowflakeAt(1420070400000), "0");
});

test("name match: every word, prefix matches first, limited", () => {
    const entry = (key: string): NameEntry => ({ key, name: key, kind: "guild", id: key, guildId: key, label: key, detail: "" });
    const entries = ["the gaming hub", "gaming lounge", "art club", "gaming", "endgaming"].map(entry);
    // exact, then prefix, then word start, then anywhere
    assert.deepEqual(matchNames(entries, "gaming", 10).map(e => e.key), ["gaming", "gaming lounge", "the gaming hub", "endgaming"]);
    assert.deepEqual(matchNames(entries, "Gaming HUB", 10).map(e => e.key), ["the gaming hub"]);
    assert.equal(matchNames(entries, "gaming", 1).length, 1);
    assert.deepEqual(matchNames(entries, "  ", 10), []);
});

test("name search folds fancy fonts, small caps and accents to plain letters", () => {
    // ୨ is an Oriya digit, so it stays
    assert.equal(foldText(". ݁₊ ⊹ . 𝙿𝚞𝚛𝚙𝚕𝚎 𝙲𝚑𝚊𝚘𝚜 ―୨୧⋆"), "purple chaos ୨୧");
    assert.equal(foldText("୨generalꜱ"), "୨generals");
    assert.equal(foldText("ᴄʜᴀᴛ-2 Ｃａｆé"), "chat 2 cafe");
    const fancy: NameEntry = { key: foldText("𝙿𝚞𝚛𝚙𝚕𝚎 𝙲𝚑𝚊𝚘𝚜"), name: foldText("𝙿𝚞𝚛𝚙𝚕𝚎 𝙲𝚑𝚊𝚘𝚜"), kind: "guild", id: "1", guildId: "1", label: "𝙿𝚞𝚛𝚙𝚕𝚎 𝙲𝚑𝚊𝚘𝚜", detail: "" };
    assert.deepEqual(matchNames([fancy], "purple", 5), [fancy]);
});

test("guild search: waits out 202 and 429, skips 403, reports progress", async () => {
    const calls: string[] = [];
    const waits: number[] = [];
    const replies: Record<string, any[]> = {
        a: [{ status: 202, body: { retry_after: 1 } }, { status: 200, body: { total_results: 7, messages: [[{ id: "3", hit: true }]] } }],
        b: [{ status: 429, body: { retry_after: 0.1 } }, { status: 200, body: { total_results: 1, messages: [[{ id: "2" }]] } }],
        c: [{ status: 403, body: {} }],
    };
    const hits: [string, string[], number][] = [];
    let progress: [number, number] = [0, 0];
    await searchGuilds({
        guildIds: ["a", "b", "c"],
        query: { content: "x" },
        signal: new AbortController().signal,
        concurrency: 2,
        sleep: async ms => void waits.push(ms),
        get: async url => {
            const id = url.split("/")[2];
            calls.push(id);
            const reply = replies[id].shift();
            if (reply.status >= 400) throw reply;
            return reply;
        },
        onHits: (id, messages, total) => void hits.push([id, messages.map(m => m.id), total]),
        onProgress: (done, failed) => void (progress = [done, failed]),
    });
    assert.deepEqual(calls.sort(), ["a", "a", "b", "b", "c"]);
    assert.deepEqual(waits.sort((x, y) => x - y), [500, 1000]);
    assert.deepEqual(hits.sort(), [["a", ["3"], 7], ["b", ["2"], 1]]);
    assert.deepEqual(progress, [3, 1]);
});

test("guild search: stops when aborted", async () => {
    const controller = new AbortController();
    let calls = 0;
    await searchGuilds({
        guildIds: ["a", "b", "c", "d"],
        query: { content: "x" },
        signal: controller.signal,
        concurrency: 1,
        get: async () => {
            calls++;
            controller.abort();
            return { status: 200, body: { messages: [] } };
        },
        onHits: () => assert.fail("no hits after abort"),
        onProgress: () => assert.fail("no progress after abort"),
    });
    assert.equal(calls, 1);
});

test("shards: guild IDs go to the shard Discord puts them on", async () => {
    // common.ts reads window.sessionStorage when it loads
    Object.assign(globalThis, { window: { sessionStorage: {} } });
    const { groupByShard, shardForGuild } = await import("../../plugin/utils/common");
    const id = ((5n << 22n) | 1n).toString();
    assert.equal(shardForGuild(id, 4), 1);
    const owner = (g: string) => (shardForGuild(g, 2) === 0 ? undefined : "other");
    const ids = [(0n << 22n).toString(), (1n << 22n).toString(), (2n << 22n).toString()];
    assert.deepEqual([...groupByShard(ids, owner)], [[undefined, [ids[0], ids[2]]], ["other", [ids[1]]]]);
});

test("message preview reads Components V2 layouts and forwards, not just content", () => {
    const v2 = {
        content: "", attachments: [], embeds: [], components: [{
            type: 17, components: [
                { type: 9, components: [{ type: 10, content: "<:shield:123456789012345678> Raid blocked" }], accessory: { type: 11, media: { url: "https://cdn/a.png", proxy_url: "https://media/a.png" } } },
                { type: 14 },
                { type: 12, items: [{ media: { proxy_url: "https://media/b.mp4", content_type: "video/mp4" } }] },
            ],
        }],
    };
    assert.deepEqual(messagePreview(v2), {
        text: ":shield: Raid blocked",
        media: [
            { key: "c0", url: "https://media/a.png", kind: "image", name: "a.png" },
            { key: "c1", url: "https://media/b.mp4", kind: "video", name: "b.mp4" },
        ],
    });
    const forward = { content: "", message_snapshots: [{ message: { content: "hi", attachments: [{ id: "9", proxy_url: "https://media/c.txt", content_type: "text/plain", filename: "c.txt" }] } }] };
    assert.deepEqual(messagePreview(forward), { text: "hi", media: [{ key: "9", url: "https://media/c.txt", kind: "file", name: "c.txt" }] });
    assert.equal(messagePreview({ content: "", embeds: [{ title: "Title", description: "Body" }] }).text, "Title\nBody");
});
