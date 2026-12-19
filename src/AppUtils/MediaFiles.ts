/* Copyright Elysia © 2025. All rights reserved */

import path from "path";

// Attachment URLs come from message data, so downloads only ever go to Discord's CDN.
const MEDIA_HOSTS = new Set(["cdn.discordapp.com", "media.discordapp.net"]);
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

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
