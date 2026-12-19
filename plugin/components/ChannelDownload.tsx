/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { sendBotMessage } from "@api/Commands";
import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { Logger } from "@utils/Logger";
import type { Channel } from "@vencord/discord-types";
import { Constants, GuildStore, Menu, RestAPI } from "@webpack/common";

import { buildDiscordAPIErrorMessage } from "../utils/common";
import { mediaAttachments, type MediaKind } from "../utils/mediaDownload";
import { showToast, Toasts } from "../utils/toast";

const logger = new Logger("BotClient/Download");
const PAGE_SIZE = 100;
const KIND_LABELS: Record<MediaKind, string> = { videos: "Videos", images: "Images", files: "Every file" };
// Categories, forums, media channels and directories hold no messages of their own
const NO_MESSAGES = new Set([4, 14, 15, 16]);

// One download at a time; starting another stops it.
let activeDownload: { stop: boolean; } | null = null;

/** Saves the channel's attachments of one kind, newest first, to a folder the user picks; called again, it stops. */
export async function downloadChannelMedia(channel: Channel, kind: MediaKind) {
    if (activeDownload) {
        activeDownload.stop = true;
        return showToast("Stopping the download after the current file.", Toasts.Type.MESSAGE);
    }
    const guild = channel.guild_id ? GuildStore.getGuild(channel.guild_id) : null;
    const folder = await window.BotClientNative.pickDownloadFolder(guild ? `${guild.name} - ${channel.name}` : channel.name || channel.id);
    if (!folder) return;
    const job = (activeDownload = { stop: false });
    const count = { saved: 0, skipped: 0, failed: 0, messages: 0 };
    let error = "";
    showToast(`Downloading ${KIND_LABELS[kind].toLowerCase()}. Right-click the channel again to stop.`, Toasts.Type.MESSAGE);
    try {
        for (let before: string | null = null; !job.stop;) {
            const { body } = await RestAPI.get({
                url: Constants.Endpoints.MESSAGES(channel.id),
                query: before ? { limit: PAGE_SIZE, before } : { limit: PAGE_SIZE },
            });
            if (!Array.isArray(body) || body.length === 0) break;
            count.messages += body.length;
            for (const file of body.flatMap(message => mediaAttachments(message, kind))) {
                if (job.stop) break;
                // Downloaded page by page: attachment URLs are signed and expire.
                await window.BotClientNative.downloadMedia(folder.id, file.url, file.name).then(
                    (result: "saved" | "skipped") => count[result]++,
                    (e: unknown) => {
                        count.failed++;
                        logger.error("Download failed", file.name, e);
                    },
                );
            }
            if (body.length < PAGE_SIZE) break;
            before = body[body.length - 1].id;
        }
    } catch (e: any) {
        error = e?.body ? buildDiscordAPIErrorMessage(e.body) : String(e);
    } finally {
        activeDownload = null;
    }
    report(channel, kind, folder.path, count, job.stop, error);
}

function report(channel: Channel, kind: MediaKind, path: string, count: Record<"saved" | "skipped" | "failed" | "messages", number>, stopped: boolean, error: string) {
    const total = count.saved + count.skipped + count.failed;
    const status = stopped ? "Stopped." : error ? "Stopped by an error." : "Done.";
    const lines = [
        `${stopped ? "⏹️" : error ? "❌" : "✅"} ${status} Saved **${count.saved}** file(s) to \`${path}\` from ${count.messages} message(s).`,
        count.skipped ? `${count.skipped} were already there.` : "",
        count.failed ? `${count.failed} failed (see the console).` : "",
        !total && !error ? `No ${KIND_LABELS[kind].toLowerCase()} found. Without the Message Content intent, Discord hides attachments from bots.` : "",
        error,
    ];
    sendBotMessage(channel.id, { content: lines.filter(Boolean).join("\n") });
    // The channel may not be the one on screen
    showToast(`${status} Saved ${count.saved} file(s) to ${path}.`, error ? Toasts.Type.FAILURE : Toasts.Type.SUCCESS, { duration: 8000 });
}

export const channelContextPatch: NavContextMenuPatchCallback = (children, { channel }: { channel?: Channel; }) => {
    if (!channel || NO_MESSAGES.has(channel.type)) return;
    const item = activeDownload
        ? <Menu.MenuItem id="dbc-download-stop" label="Stop download" color="danger" action={() => void downloadChannelMedia(channel, "files")} />
        : (
            <Menu.MenuItem id="dbc-download-media" label="Download media">
                {(Object.keys(KIND_LABELS) as MediaKind[]).map(kind => (
                    <Menu.MenuItem key={kind} id={`dbc-download-${kind}`} label={KIND_LABELS[kind]} action={() => void downloadChannelMedia(channel, kind)} />
                ))}
            </Menu.MenuItem>
        );
    children.push(<Menu.MenuGroup>{item}</Menu.MenuGroup>);
};
