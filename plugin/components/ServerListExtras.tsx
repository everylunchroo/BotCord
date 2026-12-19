/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./ServerListExtras.css";

import type { NavContextMenuPatchCallback } from "@api/ContextMenu";
import type { Guild, User } from "@vencord/discord-types";
import {
    ContextMenuApi,
    GuildStore,
    IconUtils,
    Menu,
    NavigationRouter,
    SelectedGuildStore,
    Tooltip,
    UserStore,
    useEffect,
    useRef,
    useState,
    useStateFromStores,
} from "@webpack/common";

import { getTag, isPinned, setTag, TAG_COLORS, togglePin, useGuildMarks } from "../utils/guildMarks";
import { addFriendOnMainAccount, joinOnMainAccount } from "../utils/mainAccount";

// First letter of each word, as Discord shows a server without an icon
const acronym = (name: string) => name.split(/\s+/).map(word => Array.from(word)[0] ?? "").join("").slice(0, 5);

// The up button shows once the list is scrolled further than this
const SHOW_TOP_AFTER_PX = 600;

/** Pin, colour tag and join-on-main-account items, shared by Discord's server menu and the pinned icons' menu. */
function guildItems(guildId: string) {
    const tag = getTag(guildId);
    return [
        <Menu.MenuItem key="pin" id="dbc-guild-pin" label={isPinned(guildId) ? "Unpin server" : "Pin server"} action={() => togglePin(guildId)} />,
        <Menu.MenuItem key="tag" id="dbc-guild-tag" label="Tag color">
            {TAG_COLORS.map(([name, color]) => (
                <Menu.MenuRadioItem
                    key={name}
                    id={`dbc-guild-tag-${name.toLowerCase()}`}
                    group="dbc-guild-tag"
                    label={(<span className="dbc-tag-option"><i style={{ background: color }} />{name}</span>) as any}
                    checked={tag === color}
                    action={() => setTag(guildId, color)}
                />
            ))}
            <Menu.MenuSeparator />
            <Menu.MenuItem id="dbc-guild-tag-none" label="No tag" disabled={!tag} action={() => setTag(guildId, null)} />
        </Menu.MenuItem>,
        <Menu.MenuItem key="join" id="dbc-guild-join-main" label="Join on main account" action={() => joinOnMainAccount(guildId)} />,
    ];
}

export const guildContextPatch: NavContextMenuPatchCallback = (children, { guild }: { guild?: Guild; }) => {
    if (!guild) return;
    children.push(<Menu.MenuGroup>{guildItems(guild.id)}</Menu.MenuGroup>);
};

export const userContextPatch: NavContextMenuPatchCallback = (children, { user }: { user?: User; }) => {
    if (!user || user.bot || user.id === UserStore.getCurrentUser()?.id) return;
    children.push(
        <Menu.MenuGroup>
            <Menu.MenuItem id="dbc-user-add-friend-main" label="Add friend on main account" action={() => addFriendOnMainAccount(user)} />
        </Menu.MenuGroup>,
    );
};

function PinnedIcon({ guild, selected }: { guild: Guild; selected: boolean; }) {
    const icon = IconUtils.getGuildIconURL({ id: guild.id, icon: guild.icon ?? undefined, size: 80, canAnimate: false });
    const openMenu = (event: React.MouseEvent) =>
        ContextMenuApi.openContextMenu(event, () => (
            <Menu.Menu navId="dbc-pinned-guild" onClose={ContextMenuApi.closeContextMenu} aria-label={guild.name}>
                {guildItems(guild.id)}
            </Menu.Menu>
        ));
    return (
        <div className="dbc-pinned-item" data-selected={selected}>
            <Tooltip text={guild.name} position="right">
                {tooltip => (
                    <button
                        {...tooltip}
                        className="dbc-pinned-icon"
                        data-guild-id={guild.id}
                        aria-label={guild.name}
                        aria-current={selected ? "page" : undefined}
                        onClick={() => NavigationRouter.transitionToGuild(guild.id)}
                        onContextMenu={openMenu}
                    >
                        {icon ? <img src={icon} alt="" width={40} height={40} loading="lazy" /> : <span>{acronym(guild.name)}</span>}
                    </button>
                )}
            </Tooltip>
        </div>
    );
}

export function PinnedServers() {
    const { pins } = useGuildMarks();
    // A string, so the store hook compares by value: re-render when a pinned server loads, leaves or changes icon
    useStateFromStores([GuildStore], () => pins.map(id => GuildStore.getGuild(id)?.icon ?? (GuildStore.getGuild(id) ? "" : "-")).join(), [pins]);
    const selected = useStateFromStores([SelectedGuildStore], () => SelectedGuildStore.getGuildId());
    const guilds = pins.map(id => GuildStore.getGuild(id)).filter((guild): guild is Guild => !!guild);
    if (!guilds.length) return null;
    return (
        <div className="dbc-pinned" role="group" aria-label="Pinned servers">
            {guilds.map(guild => <PinnedIcon key={guild.id} guild={guild} selected={guild.id === selected} />)}
            <div className="dbc-pinned-separator" role="separator" />
        </div>
    );
}

export function ScrollTopButton() {
    const anchor = useRef<HTMLDivElement>(null);
    const [visible, setVisible] = useState(false);
    useEffect(() => {
        const scroller = anchor.current?.parentElement;
        if (!scroller) return;
        const onScroll = () => setVisible(scroller.scrollTop > SHOW_TOP_AFTER_PX);
        onScroll();
        scroller.addEventListener("scroll", onScroll, { passive: true });
        return () => scroller.removeEventListener("scroll", onScroll);
    }, []);
    const toTop = () => {
        const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
        anchor.current?.parentElement?.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
    };
    return (
        <div ref={anchor} className="dbc-scroll-top-anchor">
            <button className="dbc-scroll-top" data-visible={visible} tabIndex={visible ? 0 : -1} aria-hidden={!visible} onClick={toTop} aria-label="Back to the top of the server list" title="Back to top">
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
                    <path fill="currentColor" d="M12 4.6 4.3 12.3l1.4 1.4L11 8.4V20h2V8.4l5.3 5.3 1.4-1.4L12 4.6Z" />
                </svg>
            </button>
        </div>
    );
}
