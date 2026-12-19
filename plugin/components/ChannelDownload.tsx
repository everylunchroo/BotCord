/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { Logger } from "@utils/Logger";
import type { Channel, Guild } from "@vencord/discord-types";
import { ChannelStore, GuildStore, Menu, PermissionsBits, PermissionStore } from "@webpack/common";

import { activeDownloadFor, addDownload } from "../utils/downloadQueue";
import type { MediaKind } from "../utils/mediaDownload";
import { showToast, Toasts } from "../utils/toast";

const logger = new Logger("BotClient/Download");
const KIND_LABELS: Record<MediaKind, string> = { videos: "Videos", images: "Images", files: "Every file" };
const CATEGORY = 4;
// Text, voice, announcement and stage channels have messages; categories, forums and media channels don't
const HAS_MESSAGES = new Set([0, 2, 5, 13]);
const THREADS = new Set([10, 11, 12]);
// PermissionsBits is a lazy webpack lookup, so it is only read once the client is up
const canRead = (channel: Channel) =>
    !channel.guild_id || PermissionStore.can(PermissionsBits.VIEW_CHANNEL | PermissionsBits.READ_MESSAGE_HISTORY, channel);
const guildName = (channel: Channel) => (channel.guild_id ? GuildStore.getGuild(channel.guild_id)?.name : undefined);

/** Saves one channel's attachments of a kind to a folder the user picks; progress shows in the Downloads panel. */
export async function downloadChannelMedia(channel: Channel, kind: MediaKind) {
    if (activeDownloadFor(channel.id, kind)) return showToast(`Already downloading ${KIND_LABELS[kind].toLowerCase()} from #${channel.name}.`);
    if (!canRead(channel)) return showToast(`The bot can't read the message history of #${channel.name}.`, Toasts.Type.FAILURE);
    try {
        const server = guildName(channel);
        const folder = await window.BotClientNative.pickDownloadFolder(server ? `${server} - ${channel.name}` : channel.name || channel.id);
        if (!folder) return;
        addDownload({ channelId: channel.id, title: channel.name ? `#${channel.name}` : "Direct messages", subtitle: server ?? "Direct messages", kind, folder });
    } catch (error) {
        logger.error("Couldn't start the download", error);
        showToast(`Couldn't start the download: ${String((error as Error)?.message ?? error)}`, Toasts.Type.FAILURE);
    }
}

/** Downloads several channels at once into one folder, a subfolder per channel. */
async function downloadChannels(channels: Channel[], kind: MediaKind, groupName: string, server: string) {
    const readable = channels.filter(channel => HAS_MESSAGES.has(channel.type) && canRead(channel));
    if (!readable.length) return showToast(`The bot can't read any channel in ${groupName}.`, Toasts.Type.FAILURE);
    try {
        const parent = await window.BotClientNative.pickDownloadFolder(groupName === server ? server : `${server} - ${groupName}`);
        if (!parent) return;
        const used = new Set<string>();
        let queued = 0;
        for (const channel of readable.sort((a, b) => a.position - b.position)) {
            if (activeDownloadFor(channel.id, kind)) continue;
            // Two channels can share a name; the second gets its ID so their files stay apart
            const name = used.has(channel.name) ? `${channel.name} (${channel.id})` : channel.name;
            used.add(channel.name);
            const folder = await window.BotClientNative.createDownloadSubfolder(parent.id, name);
            addDownload({ channelId: channel.id, title: `#${channel.name}`, subtitle: server, kind, folder });
            queued++;
        }
        const skipped = channels.length - readable.length;
        showToast(`Queued ${queued} channel(s)${skipped ? `; skipped ${skipped} the bot can't read or that have no messages` : ""}.`);
    } catch (error) {
        logger.error("Couldn't start the downloads", error);
        showToast(`Couldn't start the downloads: ${String((error as Error)?.message ?? error)}`, Toasts.Type.FAILURE);
    }
}

const guildChannels = (guildId: string) => Object.values(ChannelStore.getMutableGuildChannelsForGuild(guildId)) as Channel[];

// A plain function, not a component: Discord's menu only accepts its own items as children
function kindMenu(id: string, label: string, onPick: (kind: MediaKind) => void) {
    return (
        <Menu.MenuItem id={id} label={label}>
            {(Object.keys(KIND_LABELS) as MediaKind[]).map(kind => (
                <Menu.MenuItem key={kind} id={`${id}-${kind}`} label={KIND_LABELS[kind]} action={() => onPick(kind)} />
            ))}
        </Menu.MenuItem>
    );
}

export const channelContextPatch: NavContextMenuPatchCallback = (children, { channel }: { channel?: Channel; }) => {
    if (!channel) return;
    if (channel.type === CATEGORY) {
        const server = guildName(channel) ?? "Server";
        const inCategory = () => guildChannels(channel.guild_id).filter(c => c.parent_id === channel.id);
        children.push(
            <Menu.MenuGroup>
                {kindMenu("dbc-download-category", "Download media from category", kind => void downloadChannels(inCategory(), kind, channel.name, server))}
            </Menu.MenuGroup>,
        );
        return;
    }
    if (!HAS_MESSAGES.has(channel.type) && !THREADS.has(channel.type) && !channel.isPrivate()) return;
    children.push(
        <Menu.MenuGroup>
            {kindMenu("dbc-download", "Download media", kind => void downloadChannelMedia(channel, kind))}
        </Menu.MenuGroup>,
    );
};

export const guildDownloadPatch: NavContextMenuPatchCallback = (children, { guild }: { guild?: Guild; }) => {
    if (!guild) return;
    children.push(
        <Menu.MenuGroup>
            {kindMenu("dbc-download-server", "Download media from server", kind => void downloadChannels(guildChannels(guild.id), kind, guild.name, guild.name))}
        </Menu.MenuGroup>,
    );
};
