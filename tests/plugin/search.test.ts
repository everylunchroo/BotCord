import assert from "node:assert/strict";
import { test } from "node:test";

import { buildSearchQuery, compareSnowflakes, matchNames, type MessageFilters, type NameEntry, searchGuilds, snowflakeAt } from "../../plugin/utils/search";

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
    const entry = (key: string): NameEntry => ({ key, kind: "guild", id: key, guildId: key, label: key, detail: "" });
    const entries = ["the gaming hub", "gaming lounge", "art club", "gaming"].map(entry);
    assert.deepEqual(matchNames(entries, "gaming", 10).map(e => e.key), ["gaming lounge", "gaming", "the gaming hub"]);
    assert.deepEqual(matchNames(entries, "Gaming HUB", 10).map(e => e.key), ["the gaming hub"]);
    assert.equal(matchNames(entries, "gaming", 1).length, 1);
    assert.deepEqual(matchNames(entries, "  ", 10), []);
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
