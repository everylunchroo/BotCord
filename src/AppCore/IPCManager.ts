/* Copyright Elysia © 2025. All rights reserved */

import { randomUUID } from "crypto";
import { APIApplication, ApplicationFlags, GatewayIntentBits } from "discord-api-types/v10";
import { app, BrowserWindow, dialog, IpcMainEvent, IpcMainInvokeEvent, shell, WebContents } from "electron";
import fs from "fs";
import { ApplicationFlagsBitField, IntentsBitField } from "src/AppUtils/DiscordBitField";
import { ApexExperiment, GuildExperiment, UserExperiment } from "src/AppUtils/Experiments";
import { openInMainClient } from "src/AppUtils/MainClient";
import { fileInFolder, isAllowedMediaURL, safeFileName, streamToFile } from "src/AppUtils/MediaFiles";
import type { ReadableStream as WebReadableStream } from "stream/web";

import type { DiscordBotClient } from ".";
import Constants from "./Constants";
import { IPCEvent } from "./IPCEvents";

// Only what the user's own client opens from a discord:// link: an invite, the DM home or a profile
const MAX_TRANSFER_ID = 100;
const MAIN_CLIENT_PATH = /^\/(?:invite\/[A-Za-z0-9-]{1,64}|channels\/@me|users\/\d{17,20})$/;

export function isTrustedAppFrame (event: IpcMainEvent | IpcMainInvokeEvent, contents: WebContents | undefined): boolean {
    if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame) return false;
    try {
        return new URL(event.senderFrame.url).origin === `https://${Constants.CustomDiscordDomain}`;
    } catch {
        return false;
    }
}

export function isAllowedPopoutURL (url: string, port: number): boolean {
    if (url === "about:blank") return true;
    try {
        const parsed = new URL(url);
        return parsed.pathname === "/popout" && [
            "https://discord.com",
            "https://ptb.discord.com",
            "https://canary.discord.com",
            `https://localhost:${port}`,
        ].includes(parsed.origin);
    } catch {
        return false;
    }
}

interface GatewayInfo {
    url: string;
    shards: number;
    maxConcurrency: number;
    remaining: number;
}

/** GET /gateway/bot: the shard count Discord recommends and how many shards may identify at once. */
function fetchGatewayInfo (mainApp: DiscordBotClient, token: string): Promise<GatewayInfo | null> {
    return mainApp.discordSession
        .fetch("https://discord.com/api/v10/gateway/bot", {
            headers: { Authorization: `Bot ${token}`, "User-Agent": Constants.UserAgentDiscordBot },
        })
        .then(res => (res.ok ? res.json() : null))
        .then(body => {
            const url = typeof body?.url === "string" && /^wss:\/\/[\w.-]+\.discord\.gg$/.test(body.url) ? body.url : null;
            const shards = Number(body?.shards);
            if (!url || !Number.isInteger(shards) || shards < 1 || shards > 10_000) return null;
            const limit = body.session_start_limit ?? {};
            return {
                url,
                shards,
                maxConcurrency: Math.max(1, Number(limit.max_concurrency) || 1),
                remaining: Math.max(0, Number(limit.remaining) || 0),
            };
        })
        .catch(() => null);
}

export function setupIPCEvents (mainApp: DiscordBotClient) {
    const getWindow = (event: IpcMainEvent, frameName?: string): BrowserWindow | undefined => {
        if (!event.senderFrame || event.senderFrame !== event.sender.mainFrame) return;
        if (isTrustedAppFrame(event, mainApp.discordWebContents)) {
            return frameName ? mainApp.childWindows.get(frameName) : mainApp.appWindow;
        }
        const senderWindow = BrowserWindow.fromWebContents(event.sender);
        if (!senderWindow || ![...mainApp.childWindows.values()].includes(senderWindow)) return;
        if (isAllowedPopoutURL(event.senderFrame.url, mainApp.port)) return senderWindow;
    };
    mainApp.ipcMain
        .on(IPCEvent.Minimize, (event, frameName) => {
            getWindow(event, frameName)?.minimize();
        })
        .on(IPCEvent.Maximize, (event, frameName) => {
            const win = getWindow(event, frameName);
            if (!win) return;
            if (win.isMaximized()) {
                win.restore();
            } else {
                win.maximize();
            }
        })
        .on(IPCEvent.Close, (event, frameName) => {
            const win = getWindow(event, frameName);
            if (!win) return;
            if (win === mainApp.appWindow) win.hide();
            else win.close();
        })
        .on(IPCEvent.Focus, (event, frameName) => {
            const win = getWindow(event, frameName);
            if (!win) return;
            if (win === mainApp.appWindow && !frameName) return mainApp.showApp();
            // this.appWindow.focus();
            win.show();
            win.setSkipTaskbar(false);
        })
        .on(IPCEvent.FlashFrame, (event, flag: boolean) => {
            if (!getWindow(event) || !mainApp.appWindow || mainApp.appWindow.isDestroyed() || (flag && mainApp.appWindow.isFocused()))
            { return; }
            mainApp.appWindow.flashFrame(flag);
        })
        .on(IPCEvent.RequestCloseWindow, event => {
            getWindow(event)?.close();
        });
    mainApp.ipcMain.handle(IPCEvent.GetBotInfo, (event, token) => {
        if (!isTrustedAppFrame(event, mainApp.discordWebContents)) throw new Error("Unauthorized IPC sender.");
        if (typeof token !== "string" || token.length > 512) throw new Error("Invalid bot token.");
        token = token.replace(/Bot /gi, "").trim();
        const gatewayInfo = fetchGatewayInfo(mainApp, token);
        return mainApp.discordSession
            .fetch("https://canary.discord.com/api/v9/applications/@me?with_counts=true", {
                headers: {
                    Authorization: `Bot ${token}`,
                    "User-Agent": Constants.UserAgentDiscordBot,
                },
            })
            .then(res => {
                if (!res.ok) throw new Error(res.statusText);
                return res.json() as Promise<APIApplication>;
            })
            .then(async data => {
                const gateway = await gatewayInfo;
                const applicationFlags = new ApplicationFlagsBitField(data.flags);
                const skipIntents = new Set<GatewayIntentBits>([
                    GatewayIntentBits.GuildPresences,
                    GatewayIntentBits.GuildMembers,
                    GatewayIntentBits.MessageContent,
                ]);
                if (
                    applicationFlags.has(ApplicationFlags.GatewayPresence) ||
                    applicationFlags.has(ApplicationFlags.GatewayPresenceLimited)
                ) {
                    skipIntents.delete(GatewayIntentBits.GuildPresences);
                }
                if (
                    applicationFlags.has(ApplicationFlags.GatewayGuildMembers) ||
                    applicationFlags.has(ApplicationFlags.GatewayGuildMembersLimited)
                ) {
                    skipIntents.delete(GatewayIntentBits.GuildMembers);
                }
                if (
                    applicationFlags.has(ApplicationFlags.GatewayMessageContent) ||
                    applicationFlags.has(ApplicationFlags.GatewayMessageContentLimited)
                ) {
                    skipIntents.delete(GatewayIntentBits.MessageContent);
                }
                if (
                    skipIntents.has(GatewayIntentBits.MessageContent) &&
                    !mainApp.config.config.suppress_intent_warning
                ) {
                    // #286: say where the switch is (the Developer Portal, not DBC) and link straight to it.
                    const portalUrl = /^\d{17,20}$/.test(data.id)
                        ? `https://discord.com/developers/applications/${data.id}/bot`
                        : "https://discord.com/developers/applications";
                    void dialog
                        .showMessageBox(mainApp.appWindow, {
                            type: "error",
                            title: "Message Content intent is off",
                            message: "Turn on the Message Content intent for this bot, then log in again.",
                            detail:
                                "Discord Developer Portal > your application > Bot > Privileged Gateway Intents > Message Content Intent > Save Changes.\n\n" +
                                "Without it, server messages appear empty. Bots in 100 or more servers need Discord's approval for this intent.\n\n" +
                                'To log in anyway, turn on "Skip message content intent check" in BotCord Settings (tray menu).',
                            buttons: ["Open Developer Portal", "Close"],
                            defaultId: 0,
                            cancelId: 1,
                        })
                        .then(({ response }) => {
                            if (response === 0) void shell.openExternal(portalUrl);
                        });
                    throw new Error("MESSAGE_CONTENT is required.");
                }
                return {
                    success: true,
                    data,
                    intents: IntentsBitField.getIntents(...Array.from(skipIntents)),
                    gateway,
                    // Discord places servers on shards by ID, not evenly: its recommended count keeps every shard under the cap
                    allShards: Math.max(
                        gateway?.shards ?? 0,
                        Math.ceil(
                            ((
                                data as APIApplication & {
                                    // New field, it reflects the number of guilds that have actually added this application as a bot profile
                                    // @undocumented
                                    bot_approximate_guild_count?: number;
                                }
                            ).bot_approximate_guild_count ??
                                // Old field, it reflects the number of guilds that have added this application as an intergration
                                data.approximate_guild_count ??
                                0) / mainApp.config.config.servers_per_shard,
                        ) || 1,
                    ),
                };
            })
            .catch(e => {
                return {
                    success: false,
                    message: e.message,
                };
            });
    });
    // The renderer only ever gets an id for a folder the user picked, never a path it can choose.
    const downloadFolders = new Map<string, string>();
    // Downloads in flight, by an ID the renderer picks, so Cancel can stop one mid-file
    const transfers = new Map<string, AbortController>();
    // Files being written, by path, so only one download writes each file
    const writing = new Map<string, Promise<unknown>>();
    let lastDownloadRoot: string | undefined;
    const makeDownloadFolder = async (parent: string, name: string) => {
        const folder = fileInFolder(parent, name);
        if (!folder) throw new Error("Invalid folder name.");
        await fs.promises.mkdir(folder, { recursive: true });
        const id = randomUUID();
        downloadFolders.set(id, folder);
        return { id, path: folder };
    };
    mainApp.ipcMain.handle(IPCEvent.PickDownloadFolder, async (event, name: unknown) => {
        if (!isTrustedAppFrame(event, mainApp.discordWebContents)) throw new Error("Unauthorized IPC sender.");
        const { canceled, filePaths } = await dialog.showOpenDialog(mainApp.appWindow, {
            title: "Choose where to save the downloads",
            defaultPath: lastDownloadRoot,
            properties: ["openDirectory", "createDirectory"],
        });
        if (canceled || !filePaths[0]) return null;
        lastDownloadRoot = filePaths[0];
        return makeDownloadFolder(filePaths[0], safeFileName(name, "BotCord downloads"));
    });
    // A folder per channel inside a folder the user picked, for a category or server download
    mainApp.ipcMain.handle(IPCEvent.CreateDownloadSubfolder, async (event, parentId: unknown, name: unknown) => {
        if (!isTrustedAppFrame(event, mainApp.discordWebContents)) throw new Error("Unauthorized IPC sender.");
        const parent = typeof parentId === "string" ? downloadFolders.get(parentId) : undefined;
        if (!parent) throw new Error("Unknown download folder.");
        return makeDownloadFolder(parent, safeFileName(name, "channel"));
    });
    mainApp.ipcMain.handle(IPCEvent.OpenDownloadFolder, async (event, folderId: unknown) => {
        if (!isTrustedAppFrame(event, mainApp.discordWebContents)) throw new Error("Unauthorized IPC sender.");
        const folder = typeof folderId === "string" ? downloadFolders.get(folderId) : undefined;
        if (!folder) throw new Error("Unknown download folder.");
        return shell.openPath(folder);
    });
    mainApp.ipcMain.handle(IPCEvent.CancelDownload, (event, transferId: unknown) => {
        if (!isTrustedAppFrame(event, mainApp.discordWebContents)) throw new Error("Unauthorized IPC sender.");
        if (typeof transferId === "string") transfers.get(transferId)?.abort();
        return true;
    });
    mainApp.ipcMain.handle(IPCEvent.OpenInMainClient, async (event, path: unknown) => {
        if (!isTrustedAppFrame(event, mainApp.discordWebContents)) throw new Error("Unauthorized IPC sender.");
        if (typeof path !== "string" || !MAIN_CLIENT_PATH.test(path)) throw new Error("Invalid main client path.");
        await openInMainClient(path);
        return true;
    });
    mainApp.ipcMain.handle(IPCEvent.DownloadMedia, async (event, folderId: unknown, url: unknown, name: unknown, transferId: unknown) => {
        if (!isTrustedAppFrame(event, mainApp.discordWebContents)) throw new Error("Unauthorized IPC sender.");
        const folder = typeof folderId === "string" ? downloadFolders.get(folderId) : undefined;
        if (!folder) throw new Error("Unknown download folder.");
        if (!isAllowedMediaURL(url)) throw new Error("Only Discord CDN files can be downloaded.");
        const target = fileInFolder(folder, name);
        if (!target) throw new Error("Invalid file name.");
        if (typeof transferId !== "string" || transferId.length > MAX_TRANSFER_ID || transfers.has(transferId)) {
            throw new Error("Invalid transfer ID.");
        }
        // Two downloads into one folder can want the same file: the second waits for the first, then finds it there.
        while (writing.has(target)) await writing.get(target)!.catch(() => undefined);
        const work = (async () => {
            // Existing files are kept, so running the download again resumes it.
            const existing = await fs.promises.stat(target).catch(() => null);
            if (existing) return { status: "skipped", bytes: existing.size };
            const controller = new AbortController();
            transfers.set(transferId, controller);
            try {
                const res = await mainApp.discordSession.fetch(url, { signal: controller.signal });
                if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
                const bytes = await streamToFile(res.body as WebReadableStream, target, controller.signal, received => {
                    if (!event.sender.isDestroyed()) event.sender.send(IPCEvent.DownloadProgress, transferId, received);
                });
                return { status: "saved", bytes };
            } finally {
                transfers.delete(transferId);
            }
        })();
        writing.set(target, work);
        try {
            return await work;
        } finally {
            if (writing.get(target) === work) writing.delete(target);
        }
    });
    mainApp.ipcMain.handle(IPCEvent.RequestOpenMessageEditorWindow, event => {
        if (!isTrustedAppFrame(event, mainApp.discordWebContents)) throw new Error("Unauthorized IPC sender.");
        return mainApp.openDiscordMessageEditorWindow();
    });
    mainApp.ipcMain
        .on(IPCEvent.GetVersion, event => {
            event.returnValue = isTrustedAppFrame(event, mainApp.discordWebContents) ? app.getVersion() : null;
        })
        .on(IPCEvent.GetName, event => {
            event.returnValue = isTrustedAppFrame(event, mainApp.discordWebContents) ? app.getName() : null;
        })
        .on(IPCEvent.GetExperiment, (event, type, botId, allData) => {
            if (!isTrustedAppFrame(event, mainApp.discordWebContents)) {
                event.returnValue = null;
            } else if (type === "user") {
                event.returnValue = UserExperiment(allData, botId);
            } else if (type === "guild") {
                event.returnValue = GuildExperiment();
            } else if (type === "apex") {
                event.returnValue = ApexExperiment(botId);
            } else {
                event.returnValue = null;
            }
        })
        .on(IPCEvent.GetDefaultUserPatch, event => {
            event.returnValue = isTrustedAppFrame(event, mainApp.discordWebContents) ? Constants.UserDefaultPatch : null;
        });
}
