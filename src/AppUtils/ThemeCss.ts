/* Copyright Elysia © 2025. All rights reserved */

import path from "path";

export interface ThemeIO {
    readFile: (file: string) => Promise<string>;
    fetchText: (url: string) => Promise<string>;
    /** A failed import is skipped, so the rest of the theme still applies. */
    onError: (target: string, error: unknown) => void;
}

const IMPORT = /@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?[^;]*;/g;
const RELATIVE_URL = /url\(\s*(["']?)(?!data:|https?:|\/\/|#)([^"')]+)\1\s*\)/g;
const REMOTE = /^https?:\/\//i;

/**
 * Inlines every @import of a theme, in cascade order, so the result works as one <style> element:
 * the page cannot read local files, and a remote @import may be blocked by its CSP.
 * Local imports must be .css files; remote sheets get their relative url()s made absolute.
 */
export async function resolveThemeCss (entry: string, io: ThemeIO, seen = new Set<string>()): Promise<string> {
    if (seen.has(entry)) return "";
    seen.add(entry);
    const remote = REMOTE.test(entry);
    let css = (remote ? await io.fetchText(entry) : await io.readFile(entry)).replace(/\/\*[\s\S]*?\*\//g, "");
    if (remote) css = css.replace(RELATIVE_URL, (_m, _q, ref: string) => `url("${new URL(ref, entry).href}")`);
    const imported: string[] = [];
    for (const [, , spec] of css.matchAll(IMPORT)) {
        const target =
            REMOTE.test(spec) || remote ? new URL(spec, entry).href : path.resolve(path.dirname(entry), spec);
        if (!REMOTE.test(target) && path.extname(target).toLowerCase() !== ".css") continue;
        imported.push(
            await resolveThemeCss(target, io, seen).catch(error => {
                io.onError(target, error);
                return "";
            }),
        );
    }
    return [...imported, css.replace(IMPORT, "")].join("\n");
}
