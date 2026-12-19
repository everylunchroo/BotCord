import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";

import { resolveThemeCss } from "../../src/AppUtils/ThemeCss";

const dir = path.resolve("themes");
const files: Record<string, string> = {
    [path.join(dir, "custom.css")]:
        '/* header @import url("ignored.css"); */\n@import url("Main.theme.css");\n.custom{}',
    [path.join(dir, "Main.theme.css")]: '@import url("Base.theme.css");\n@import "secret.txt";\n.main{}',
    [path.join(dir, "Base.theme.css")]: "@import url(https://example.com/css/source.css);\n.base{}",
};
const remote: Record<string, string> = {
    "https://example.com/css/source.css": '@import url("missing.css");\n.src{background:url(img/bg.png)}',
};

test("imports are inlined in cascade order, local non-css and comments skipped", async () => {
    const errors: string[] = [];
    const css = await resolveThemeCss(path.join(dir, "custom.css"), {
        readFile: async file => {
            if (!(file in files)) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
            return files[file];
        },
        fetchText: async url => {
            if (!(url in remote)) throw new Error("HTTP 404");
            return remote[url];
        },
        onError: target => errors.push(target),
    });
    const order = [".src", ".base", ".main", ".custom"].map(rule => css.indexOf(rule));
    assert.deepEqual(
        [...order].sort((a, b) => a - b),
        order,
    );
    assert.ok(!order.includes(-1));
    assert.ok(!css.includes("@import"));
    assert.ok(!css.includes("ignored.css"));
    assert.ok(css.includes('url("https://example.com/css/img/bg.png")'));
    assert.deepEqual(errors, ["https://example.com/css/missing.css"]);
});
