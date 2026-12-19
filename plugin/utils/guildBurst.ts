/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// A bot gets READY with every server unavailable, then one GUILD_CREATE per server. Each dispatch makes
// every mounted sidebar item re-run its store selectors, so N servers cost about N² work and freeze login.
// Holding Flux change notifications until the burst is dispatched turns that into one update.

import { findByPropsLazy } from "@webpack";
import { FluxDispatcher } from "@webpack/common";

const FluxEmitter: { pause(timeoutMs?: number | null): void; resume(): void; getIsPaused(): boolean; } =
    findByPropsLazy("markChanged", "batched", "getChangeSentinel");

// Resume when no server arrived for this long (a server that stays unavailable never arrives)
const IDLE_MS = 1_000;
// ...and at least this often across tasks, so a slow burst still shows servers as they come
const MAX_PAUSE_MS = 4_000;

const pending = new Set<string>();
let pausedAt = 0;

function release() {
    if (pausedAt && FluxEmitter.getIsPaused()) FluxEmitter.resume();
    pausedAt = 0;
}

/** Servers listed as unavailable in a READY (the client's own or another shard's) that GUILD_CREATE will fill in. */
export function expectGuilds(guilds: { id: string; unavailable?: boolean; }[] | undefined) {
    for (const guild of guilds ?? []) if (guild.unavailable) pending.add(guild.id);
}

export function resetGuildBurst() {
    pending.clear();
    release();
}

function onGuildCreate({ guild }: { guild?: { id?: string; }; }) {
    if (!guild?.id || !pending.delete(guild.id)) return;
    if (!pending.size) return release();
    const now = Date.now();
    // Not paused (first server, or the idle timer resumed): a new window starts
    if (!pausedAt || !FluxEmitter.getIsPaused()) pausedAt = now;
    else if (now - pausedAt > MAX_PAUSE_MS) {
        // resume() queues one emit; inside the same task it is skipped and waits for the next release
        release();
        pausedAt = now;
    }
    FluxEmitter.pause(IDLE_MS);
}

let hooked = false;
/** At dispatch time, not socket receipt: the dispatcher works through its queue well after messages arrive. */
export function hookGuildBurst() {
    if (hooked) return;
    hooked = true;
    FluxDispatcher.subscribe("GUILD_CREATE", onGuildCreate);
    FluxDispatcher.subscribe("LOGOUT", resetGuildBurst);
}
