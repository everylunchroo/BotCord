/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

interface RawAttachment {
    id: string;
    filename: string;
    url: string;
    size?: number;
    content_type?: string;
}
interface RawMessage {
    attachments?: RawAttachment[];
    message_snapshots?: { message?: { attachments?: RawAttachment[] } }[];
}

export type MediaKind = "videos" | "images" | "files";

// Old attachments can lack content_type, so the extension decides for them.
const VIDEO_EXTENSION = /\.(mp4|m4v|mov|webm|mkv|avi|wmv|flv|3gp|ogv)$/i;
const IMAGE_EXTENSION = /\.(png|jpe?g|gif|webp|avif|bmp|tiff?|heic)$/i;

const ofType = (type: string, extension: RegExp) => (a: RawAttachment) =>
    a.content_type ? a.content_type.startsWith(type) : extension.test(a.filename);

const KEEP: Record<MediaKind, (a: RawAttachment) => boolean> = {
    videos: ofType("video/", VIDEO_EXTENSION),
    images: ofType("image/", IMAGE_EXTENSION),
    files: () => true,
};

/** Attachments of one kind on a raw API message, including ones inside forwarded messages. */
export function mediaAttachments(message: RawMessage, kind: MediaKind) {
    const all = [
        ...(message.attachments ?? []),
        ...(message.message_snapshots ?? []).flatMap(s => s.message?.attachments ?? []),
    ];
    // The attachment id keeps same-named files from overwriting each other.
    return all.filter(KEEP[kind]).map(a => ({ id: a.id, url: a.url, name: `${a.id}-${a.filename}`, size: a.size ?? 0 }));
}
