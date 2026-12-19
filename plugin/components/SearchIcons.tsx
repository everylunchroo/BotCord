/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { Guild } from "@vencord/discord-types";
import { IconUtils } from "@webpack/common";

// 24px stroke icons
const PATHS = {
    text: "M10 3 8 21M16 3l-2 18M4 8h17M3 16h17",
    voice: "M11 5 6 9H3v6h3l5 4V5zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13",
    announcement: "M3 10v4l13 5V5L3 10zM7 15v4h3M19 9.5a3 3 0 0 1 0 5",
    stage: "M12 13a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM8.5 8a5 5 0 0 0 0 7M15.5 8a5 5 0 0 1 0 7M5.6 5a9 9 0 0 0 0 13M18.4 5a9 9 0 0 1 0 13",
    forum: "M4 5h11v8H8l-4 3V5zM15 9h5v10l-3-2h-6v-4",
    thread: "M5 4v9a3 3 0 0 0 3 3h11M15 12l4 4-4 4",
    video: "M7 4.5 19 12 7 19.5v-15z",
    file: "M6 3h8l5 5v13H6V3zM14 3v5h5",
    addFriend: "M15 19a6 6 0 0 0-12 0M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8v6M16 11h6",
    folder: "M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6z",
    close: "M6 6l12 12M18 6 6 18",
    retry: "M4 12a8 8 0 0 1 14-5.3M20 4v5h-5M20 12a8 8 0 0 1-14 5.3M4 20v-5h5",
    download: "M12 4v11M7 10l5 5 5-5M5 20h14",
} as const;

export type GlyphName = keyof typeof PATHS;

const CHANNEL_GLYPHS: Record<number, GlyphName> = { 0: "text", 2: "voice", 5: "announcement", 10: "thread", 11: "thread", 12: "thread", 13: "stage", 15: "forum", 16: "forum" };
export const channelGlyph = (type: number): GlyphName => CHANNEL_GLYPHS[type] ?? "text";

export function Glyph({ name, size = 16 }: { name: GlyphName; size?: number; }) {
    return (
        <svg className="dbc-glyph" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={PATHS[name]} />
        </svg>
    );
}

/** First letter of each word, as Discord shows a server without an icon */
export const acronym = (name: string) => name.split(/\s+/).map(word => Array.from(word)[0] ?? "").join("").slice(0, 5);

export function GuildIcon({ guild, size }: { guild: Pick<Guild, "id" | "icon" | "name">; size: number; }) {
    const src = IconUtils.getGuildIconURL({ id: guild.id, icon: guild.icon ?? undefined, size: size * 2, canAnimate: false });
    return src
        ? <img className="dbc-icon dbc-icon-guild" src={src} alt="" width={size} height={size} loading="lazy" />
        : <span className="dbc-icon dbc-icon-guild dbc-icon-acronym" style={{ width: size, height: size }} aria-hidden="true">{acronym(guild.name)}</span>;
}

/** Works with a User record or a raw API user object ({ id, avatar, discriminator }). */
export function Avatar({ user, size }: { user: { id: string; avatar?: string | null; discriminator?: string; }; size: number; }) {
    const src = IconUtils.getUserAvatarURL(user as any, false, size * 2);
    return <img className="dbc-icon dbc-icon-user" src={src} alt="" width={size} height={size} loading="lazy" />;
}
