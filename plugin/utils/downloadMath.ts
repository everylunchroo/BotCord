/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/** Bytes received at a moment, for the recent download speed. */
export interface SpeedSample {
    at: number;
    bytes: number;
}

// Speed and ETA follow the last 10 seconds, so they react when a big file starts or the network slows
export const SPEED_WINDOW_MS = 10_000;
const UNITS = ["B", "KB", "MB", "GB", "TB"];
const MINUTE = 60;
const HOUR = 60 * MINUTE;

/** The samples within the window, plus this one. */
export function addSample(samples: readonly SpeedSample[], bytes: number, at: number): SpeedSample[] {
    return [...samples.filter(s => at - s.at <= SPEED_WINDOW_MS), { at, bytes }];
}

/** Bytes per second over the window, or 0 with nothing received in it. */
export function speedOf(samples: readonly SpeedSample[], now: number): number {
    const recent = samples.filter(s => now - s.at <= SPEED_WINDOW_MS);
    if (!recent.length) return 0;
    const total = recent.reduce((sum, s) => sum + s.bytes, 0);
    // At least one second, so the first chunk doesn't read as a huge speed
    const seconds = Math.max(1, (now - recent[0].at) / 1000);
    return total / seconds;
}

/** Seconds left at this speed, or null when the speed is unknown. */
export function secondsLeft(remainingBytes: number, bytesPerSecond: number): number | null {
    if (remainingBytes <= 0) return 0;
    return bytesPerSecond > 0 ? remainingBytes / bytesPerSecond : null;
}

export function formatBytes(bytes: number): string {
    let value = Math.max(0, bytes);
    let unit = 0;
    while (value >= 1024 && unit < UNITS.length - 1) {
        value /= 1024;
        unit++;
    }
    const digits = unit === 0 || value >= 10 ? 0 : 1;
    return `${value.toFixed(digits)} ${UNITS[unit]}`;
}

export function formatDuration(seconds: number): string {
    if (seconds < MINUTE) return `${Math.max(1, Math.round(seconds))} s`;
    if (seconds < HOUR) return `${Math.round(seconds / MINUTE)} min`;
    const hours = Math.floor(seconds / HOUR);
    const minutes = Math.round((seconds % HOUR) / MINUTE);
    return minutes ? `${hours} h ${minutes} min` : `${hours} h`;
}

/** The next index after `last` (wrapping) whose item has work, or -1: jobs take turns for free download slots. */
export function nextRoundRobin(count: number, last: number, hasWork: (index: number) => boolean): number {
    for (let step = 1; step <= count; step++) {
        const index = (last + step) % count;
        if (hasWork(index)) return index;
    }
    return -1;
}
