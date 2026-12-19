/* Copyright Elysia © 2025. All rights reserved */

import fs from "fs";
import path from "path";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import type { ReadableStream as WebReadableStream } from "stream/web";

const PROGRESS_INTERVAL_MS = 250;
// Antivirus and the search indexer briefly lock a new file on Windows, which fails the rename
const RENAME_LOCKED = new Set(["EPERM", "EACCES", "EBUSY"]);
const RENAME_ATTEMPTS = 5;
const RENAME_DELAY_MS = 200;

async function renameWhenUnlocked (from: string, to: string) {
    for (let attempt = 1; ; attempt++) {
        try {
            return await fs.promises.rename(from, to);
        } catch (error) {
            if (attempt >= RENAME_ATTEMPTS || !RENAME_LOCKED.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
            await new Promise(resolve => setTimeout(resolve, RENAME_DELAY_MS * attempt));
        }
    }
}

// Attachment URLs come from message data, so downloads only ever go to Discord's CDN.
const MEDIA_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/**
 * Streams a download into `target` through `target.part`, reporting the bytes received at most every 250 ms.
 * An abort or error removes the partial file. Returns the size written.
 */
export async function streamToFile (
    body: WebReadableStream,
    target: string,
    signal: AbortSignal,
    onProgress: (received: number) => void,
): Promise<number> {
    const partial = `${target}.part`;
    let received = 0;
    let reportedAt = 0;
    const counter = new Transform({
        transform (chunk: Buffer, _encoding, done) {
            received += chunk.length;
            const now = Date.now();
            if (now - reportedAt >= PROGRESS_INTERVAL_MS) {
                reportedAt = now;
                onProgress(received);
            }
            done(null, chunk);
        },
    });
    try {
        await pipeline(Readable.fromWeb(body), counter, fs.createWriteStream(partial), { signal });
        await renameWhenUnlocked(partial, target);
    } catch (error) {
        await fs.promises.rm(partial, { force: true });
        throw error;
    }
    onProgress(received);
    return received;
}

export function isAllowedMediaURL (url: unknown): url is string {
    if (typeof url !== "string" || url.length > 4096) return false;
    try {
        const parsed = new URL(url);
        return parsed.protocol === "https:" && MEDIA_HOSTS.has(parsed.hostname);
    } catch {
        return false;
    }
}

/** A file or folder name that cannot leave its folder and is valid on Windows, macOS and Linux. */
export function safeFileName (name: unknown, fallback = "file"): string {
    const base = path.posix.basename(String(name ?? "").replace(/\\/g, "/"));
    let clean = base
        // eslint-disable-next-line no-control-regex -- control characters are invalid in file names
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
        .replace(/[. ]+$/, "")
        .slice(0, 180);
    if (!clean || clean === "." || clean === "..") clean = fallback;
    if (WINDOWS_RESERVED.test(clean)) clean = `_${clean}`;
    return clean;
}

/** The full path of `name` inside `folder`, or null if it would land outside it. */
export function fileInFolder (folder: string, name: unknown): string | null {
    const target = path.resolve(folder, safeFileName(name));
    const relative = path.relative(path.resolve(folder), target);
    return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? target : null;
}
