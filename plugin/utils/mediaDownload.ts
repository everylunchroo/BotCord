/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

interface RawAttachment {
    id: string;
    filename: string;
    url: string;
    content_type?: string;
}
interface RawMessage {
    attachments?: RawAttachment[];
    message_snapshots?: { message?: { attachments?: RawAttachment[] } }[];
}

// Old attachments can lack content_type, so the extension decides for them.
const VIDEO_EXTENSION = /\.(mp4|m4v|mov|webm|mkv|avi|wmv|flv|3gp|ogv)$/i;

export const isVideoAttachment = (a: RawAttachment) =>
    a.content_type ? a.content_type.startsWith("video/") : VIDEO_EXTENSION.test(a.filename);

/** Videos attached to a raw API message, including ones inside forwarded messages. */
export function videoAttachments(message: RawMessage) {
    const all = [
        ...(message.attachments ?? []),
        ...(message.message_snapshots ?? []).flatMap(s => s.message?.attachments ?? []),
    ];
    // The attachment id keeps same-named files from overwriting each other.
    return all.filter(isVideoAttachment).map(a => ({ url: a.url, name: `${a.id}-${a.filename}` }));
}
