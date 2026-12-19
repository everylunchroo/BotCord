import assert from "node:assert/strict";
import { test } from "node:test";

import { sanitizeMarks, tagCss } from "../../plugin/utils/guildMarkRules";

const ID = "1447779361892597822";

test("stored pins and tags: keeps valid ones, drops duplicates and anything that could break the style sheet", () => {
    const marks = sanitizeMarks({
        pins: [ID, ID, "12", 5, "1447779361892597823\"]{}"],
        tags: { [ID]: "#A463F2", "1583408153993809942": "red;}body{display:none", bad: "#ffffff" },
    });
    assert.deepEqual(marks, { pins: [ID], tags: { [ID]: "#a463f2" } });
    assert.deepEqual(sanitizeMarks(null), { pins: [], tags: {} });
    assert.deepEqual(sanitizeMarks({ pins: "nope", tags: [] }), { pins: [], tags: {} });
});

test("tag css targets the server icon and the pinned copy", () => {
    const css = tagCss({ [ID]: "#a463f2" });
    assert.match(css, new RegExp(`\\[data-list-item-id="guildsnav___${ID}"\\]`));
    assert.match(css, new RegExp(`\\.dbc-pinned-icon\\[data-guild-id="${ID}"\\]`));
    assert.match(css, /inset 0 0 0 3px #a463f2/);
    assert.equal(tagCss({}), "");
});
