/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Pure rules for pins and tags, kept apart from Discord's modules so tests can load them.

export interface GuildMarks {
    readonly pins: readonly string[];
    readonly tags: Readonly<Record<string, string>>;
}

export const TAG_COLORS = [
    ["Red", "#f23f43"],
    ["Orange", "#f0883e"],
    ["Yellow", "#f0c541"],
    ["Green", "#23a55a"],
    ["Teal", "#1abc9c"],
    ["Blue", "#5865f2"],
    ["Purple", "#a463f2"],
    ["Pink", "#eb459e"],
] as const;

const SNOWFLAKE = /^\d{17,20}$/;
const HEX = /^#[0-9a-f]{6}$/i;

/** Keeps only well-formed IDs and colours: the value comes back from disk and goes into a style sheet. */
export function sanitizeMarks(value: any): GuildMarks {
    const pins = Array.isArray(value?.pins) ? value.pins.filter((id: unknown) => typeof id === "string" && SNOWFLAKE.test(id)) : [];
    const tags: Record<string, string> = {};
    for (const [id, color] of Object.entries(value?.tags ?? {})) {
        if (SNOWFLAKE.test(id) && typeof color === "string" && HEX.test(color)) tags[id] = color.toLowerCase();
    }
    return { pins: [...new Set<string>(pins)], tags };
}

/** One rule per tagged server: a ring drawn over the server icon, inside Discord's icon mask. */
export function tagCss(tags: GuildMarks["tags"]) {
    return Object.entries(tags)
        .map(([id, color]) => {
            const sel = `[data-list-item-id="guildsnav___${id}"],.dbc-pinned-icon[data-guild-id="${id}"]`;
            return `:is(${sel}){position:relative}:is(${sel})::after{content:"";position:absolute;inset:0;border-radius:50%;box-shadow:inset 0 0 0 3px ${color};pointer-events:none}`;
        })
        .join("\n");
}
