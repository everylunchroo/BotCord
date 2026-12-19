import assert from "node:assert/strict";
import { test } from "node:test";

import { mediaAttachments } from "../../plugin/utils/mediaDownload";

test("picks videos by content type, falls back to the extension, includes forwards", () => {
    const message = {
        attachments: [
            { id: "1", filename: "clip.mp4", url: "u1", size: 10, content_type: "video/mp4" },
            { id: "2", filename: "photo.png", url: "u2", content_type: "image/png" },
            { id: "3", filename: "old.MOV", url: "u3" },
            { id: "4", filename: "fake.mp4", url: "u4", content_type: "image/gif" },
        ],
        message_snapshots: [
            { message: { attachments: [{ id: "5", filename: "fwd.webm", url: "u5", content_type: "video/webm" }] } },
        ],
    };
    assert.deepEqual(mediaAttachments(message, "videos"), [
        { id: "1", url: "u1", name: "1-clip.mp4", size: 10 },
        { id: "3", url: "u3", name: "3-old.MOV", size: 0 },
        { id: "5", url: "u5", name: "5-fwd.webm", size: 0 },
    ]);
    assert.deepEqual(mediaAttachments(message, "images").map(f => f.name), ["2-photo.png", "4-fake.mp4"]);
    assert.equal(mediaAttachments(message, "files").length, 5);
    assert.deepEqual(mediaAttachments({}, "videos"), []);
});
