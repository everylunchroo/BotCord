import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { fileInFolder, isAllowedMediaURL, safeFileName, streamToFile } from "../../src/AppUtils/MediaFiles";

test("only Discord CDN https URLs are allowed", () => {
    assert.ok(isAllowedMediaURL("https://cdn.discordapp.com/attachments/1/2/a.mp4?ex=1"));
    assert.ok(isAllowedMediaURL("https://media.discordapp.net/attachments/1/2/a.mp4"));
    for (const url of [
        "http://cdn.discordapp.com/a.mp4",
        "https://cdn.discordapp.com.evil.com/a.mp4",
        "https://evil.com/?cdn.discordapp.com",
        "file:///C:/Windows/win.ini",
        "not a url",
        42,
    ]) {
        assert.equal(isAllowedMediaURL(url), false, String(url));
    }
});

test("file names cannot leave the folder or use reserved names", () => {
    assert.equal(safeFileName("../../evil.mp4"), "evil.mp4");
    assert.equal(safeFileName("..\\..\\evil.mp4"), "evil.mp4");
    assert.equal(safeFileName('a<b>:"|?*.mp4'), "a_b______.mp4");
    assert.equal(safeFileName("CON.mp4"), "_CON.mp4");
    assert.equal(safeFileName("clip.mp4. "), "clip.mp4");
    assert.equal(safeFileName(".."), "file");
    assert.equal(safeFileName(""), "file");
    const folder = path.resolve("downloads");
    assert.equal(fileInFolder(folder, "../x.mp4"), path.join(folder, "x.mp4"));
});

test("streamToFile reports progress and renames the finished file", async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dbc-stream-"));
    const target = path.join(dir, "clip.mp4");
    const seen: number[] = [];
    const body = new ReadableStream<Uint8Array>({
        start(controller) {
            for (let i = 0; i < 4; i++) controller.enqueue(new Uint8Array(1024));
            controller.close();
        },
    });
    const bytes = await streamToFile(body as any, target, new AbortController().signal, received => seen.push(received));
    assert.equal(bytes, 4096);
    assert.equal(seen.at(-1), 4096);
    assert.equal((await fs.promises.stat(target)).size, 4096);
    assert.ok(!fs.existsSync(`${target}.part`));
    await fs.promises.rm(dir, { recursive: true, force: true });
});

test("cancelling mid-file removes the partial file and keeps no target", async () => {
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dbc-stream-"));
    const target = path.join(dir, "big.mp4");
    const controller = new AbortController();
    // Sends one chunk, then waits forever, like a slow download
    const body = new ReadableStream<Uint8Array>({
        start(stream) {
            stream.enqueue(new Uint8Array(2048));
        },
    });
    const pending = streamToFile(body as any, target, controller.signal, () => controller.abort());
    await assert.rejects(pending, { name: "AbortError" });
    assert.ok(!fs.existsSync(`${target}.part`));
    assert.ok(!fs.existsSync(target));
    await fs.promises.rm(dir, { recursive: true, force: true });
});
