/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Hands things to the user's own Discord client through discord:// links. The user finishes the step
// there: automating a personal account is against Discord's terms and would need that account's token.

import { copyToClipboard } from "@utils/clipboard";
import { Logger } from "@utils/Logger";
import type { Channel, Guild, User } from "@vencord/discord-types";
import { ChannelStore, GuildStore, PermissionsBits, PermissionStore, RestAPI } from "@webpack/common";

import { showToast, Toasts } from "./toast";

const logger = new Logger("BotClient/MainAccount");
// One use, half an hour: the bot should not leave standing invites in servers it doesn't own
const INVITE = { max_age: 1800, max_uses: 1, unique: true };
// Text, voice, announcement, stage, forum, media
const INVITABLE_TYPES = new Set([0, 2, 5, 13, 15, 16]);

const errorText = (error: any) => error?.body?.message ?? error?.message ?? "unknown error";

function inviteChannel(guild: Guild): Channel | undefined {
    const preferred = [guild.systemChannelId, guild.rulesChannelId].map(id => (id ? ChannelStore.getChannel(id) : undefined));
    const all = (Object.values(ChannelStore.getMutableGuildChannelsForGuild(guild.id)) as Channel[]).sort((a, b) => a.position - b.position);
    return [...preferred, ...all].find(
        (channel): channel is Channel => !!channel && INVITABLE_TYPES.has(channel.type) && PermissionStore.can(PermissionsBits.CREATE_INSTANT_INVITE, channel),
    );
}

export async function joinOnMainAccount(guildId: string) {
    const guild = GuildStore.getGuild(guildId);
    if (!guild) return;
    try {
        let code: string | null | undefined = guild.vanityURLCode;
        if (!code) {
            const channel = inviteChannel(guild);
            if (!channel) return showToast(`The bot can't create invites in ${guild.name}`, Toasts.Type.FAILURE);
            const { body } = await RestAPI.post({ url: `/channels/${channel.id}/invites`, body: INVITE });
            code = body?.code;
        }
        if (!code) throw new Error("Discord returned no invite code");
        await window.BotClientNative.openInMainClient(`/invite/${code}`);
        showToast(`Opened the invite to ${guild.name} in your Discord`, Toasts.Type.SUCCESS);
    } catch (error) {
        logger.error("Join on main account failed", guildId, error);
        showToast(`Couldn't open ${guild.name} in your Discord: ${errorText(error)}`, Toasts.Type.FAILURE);
    }
}

export const mainAccountName = (user: User) => (user.discriminator && user.discriminator !== "0" ? `${user.username}#${user.discriminator}` : user.username);

export async function addFriendOnMainAccount(user: User) {
    const name = mainAccountName(user);
    try {
        // Copied too, for a client that can't open profile links: Friends, Add Friend, paste
        await copyToClipboard(name);
        await window.BotClientNative.openInMainClient(`/users/${user.id}`);
        showToast(`Opening ${name}'s profile in your Discord. Their username is copied too.`, Toasts.Type.SUCCESS, { duration: 8000 });
    } catch (error) {
        logger.error("Add friend on main account failed", user.id, error);
        showToast(`Couldn't open your Discord: ${errorText(error)}`, Toasts.Type.FAILURE);
    }
}
