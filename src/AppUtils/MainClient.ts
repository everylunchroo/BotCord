/* Copyright Elysia © 2026. All rights reserved */

import { execFile, spawn } from "child_process";
import { shell } from "electron";

// Discord clients that leave discord:// to the official app; a running one takes a link from a second launch
const LINK_BY_LAUNCH_CLIENTS = ["pealzcord"];
const FIND_TIMEOUT_MS = 5000;

/** The executable of a running client from LINK_BY_LAUNCH_CLIENTS (Windows only), or null. */
function findRunningClient (): Promise<string | null> {
    if (process.platform !== "win32") return Promise.resolve(null);
    const command = `(Get-Process -Name ${LINK_BY_LAUNCH_CLIENTS.join(",")} -ErrorAction SilentlyContinue | Select-Object -First 1).Path`;
    return new Promise(resolve => {
        execFile(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-Command", command],
            { timeout: FIND_TIMEOUT_MS, windowsHide: true },
            (error, stdout) => {
                if (error) console.error("[MainClient] Looking for a running client failed:", error);
                resolve(error ? null : stdout.trim() || null);
            },
        );
    });
}

/** Starts a second copy of the client with the link; it hands the link to the running copy and exits. */
function launchWithLink (exe: string, url: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const child = spawn(exe, ["--url", "--", url], { detached: true, stdio: "ignore" });
        child.once("spawn", () => {
            child.unref();
            resolve();
        });
        child.once("error", reject);
    });
}

/** Opens an app path (already checked by the caller) in the user's own Discord: a running pealzcord, else the discord:// handler. */
export async function openInMainClient (path: string): Promise<void> {
    const url = `discord://-${path}`;
    const client = await findRunningClient();
    if (client) {
        try {
            return await launchWithLink(client, url);
        } catch (error) {
            console.error("[MainClient] Launching", client, "failed:", error);
        }
    }
    await shell.openExternal(url);
}
