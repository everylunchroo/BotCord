/* Copyright Elysia © 2025. All rights reserved */

import { app, Session, WebContents } from "electron";
import type { LogFunctions } from "electron-log";
import fs from "fs/promises";
import path from "path";

import { resolveThemeCss } from "../AppUtils/ThemeCss";

const STYLE_ID = "botcord-custom-theme";

/** A theme file the user drops into BotCord's data folder; it may @import other local .css files or URLs. */
export const customThemePath = () => path.join(app.getPath("userData"), "custom.css");

export async function applyCustomTheme (contents: WebContents, session: Session, logger: LogFunctions) {
    let css: string;
    try {
        css = await resolveThemeCss(customThemePath(), {
            readFile: file => fs.readFile(file, "utf8"),
            fetchText: async url => {
                const res = await session.fetch(url);
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return res.text();
            },
            onError: (target, error) => logger.warn(`Custom theme: skipped import ${target}`, error),
        });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") logger.error("Custom theme could not be loaded", error);
        return;
    }
    if (contents.isDestroyed()) return;
    // Appended to <html> like Vencord's themes, so it stays after every stylesheet Discord adds to <head> later.
    await contents
        .executeJavaScript(
            `(css => {
                const style = document.getElementById(${JSON.stringify(STYLE_ID)}) ?? document.createElement("style");
                style.id = ${JSON.stringify(STYLE_ID)};
                style.textContent = css;
                document.documentElement.appendChild(style);
            })(${JSON.stringify(css)})`,
        )
        .catch(error => logger.error("Custom theme could not be applied", error));
}
