import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";

import { fileInFolder, isAllowedMediaURL, safeFileName } from "../../src/AppUtils/MediaFiles";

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
