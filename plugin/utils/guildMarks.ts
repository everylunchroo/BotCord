/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Pinned servers and colour tags. Stored on this machine, per bot account, so two bots never share them.

import * as DataStore from "@api/DataStore";
import { Logger } from "@utils/Logger";
import { FluxDispatcher, UserStore, useEffect, useState } from "@webpack/common";

import { type GuildMarks, sanitizeMarks, tagCss } from "./guildMarkRules";

export { TAG_COLORS } from "./guildMarkRules";

const logger = new Logger("BotClient/GuildMarks");
const EMPTY: GuildMarks = { pins: [], tags: {} };

let marks: GuildMarks = EMPTY;
let ownerId: string | null = null;
let style: HTMLStyleElement | null = null;
const listeners = new Set<() => void>();

const storeKey = (botId: string) => `BotClient_guildMarks_${botId}`;

function changed() {
    style ??= document.head.appendChild(Object.assign(document.createElement("style"), { id: "dbc-guild-tags" }));
    style.textContent = tagCss(marks.tags);
    listeners.forEach(listener => listener());
}

function update(next: (current: GuildMarks) => GuildMarks) {
    const owner = ownerId;
    if (!owner) return;
    marks = sanitizeMarks(next(marks));
    changed();
    DataStore.set(storeKey(owner), marks).catch(error => logger.error("Saving pins and tags failed", error));
}

export const getMarks = () => marks;
export const isPinned = (guildId: string) => marks.pins.includes(guildId);
export const getTag = (guildId: string): string | undefined => marks.tags[guildId];

export const togglePin = (guildId: string) =>
    update(m => ({ ...m, pins: m.pins.includes(guildId) ? m.pins.filter(id => id !== guildId) : [...m.pins, guildId] }));

export const setTag = (guildId: string, color: string | null) =>
    update(m => {
        const { [guildId]: _old, ...rest } = m.tags;
        return { ...m, tags: color ? { ...rest, [guildId]: color } : rest };
    });

/** Re-renders when pins or tags change. */
export function useGuildMarks() {
    const [, setVersion] = useState(0);
    useEffect(() => {
        const listener = () => setVersion(v => v + 1);
        listeners.add(listener);
        return () => void listeners.delete(listener);
    }, []);
    return marks;
}

async function load() {
    const botId = UserStore.getCurrentUser()?.id ?? null;
    ownerId = botId;
    const stored = botId ? await DataStore.get(storeKey(botId)).catch(error => logger.error("Loading pins and tags failed", error)) : null;
    // Another account logged in while this one was loading
    if (ownerId !== botId) return;
    marks = sanitizeMarks(stored);
    changed();
}

function clear() {
    ownerId = null;
    marks = EMPTY;
    changed();
}

const onConnectionOpen = () => void load();

export function hookGuildMarks() {
    FluxDispatcher.subscribe("CONNECTION_OPEN", onConnectionOpen);
    FluxDispatcher.subscribe("LOGOUT", clear);
    void load();
}

export function unhookGuildMarks() {
    FluxDispatcher.unsubscribe("CONNECTION_OPEN", onConnectionOpen);
    FluxDispatcher.unsubscribe("LOGOUT", clear);
    style?.remove();
    style = null;
}
