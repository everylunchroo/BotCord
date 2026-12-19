/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Vencord 1.15.20 replaced Toasts.show / showToast(message, type, options) with showToast({ text, variant }).
// This keeps the old call shape the plugin uses everywhere.
import type { ToastVariant } from "@vencord/discord-types";
import { showToast as show } from "@webpack/common";

const Type = { MESSAGE: "default", SUCCESS: "success", FAILURE: "critical" } as const satisfies Record<string, ToastVariant>;
type ToastType = (typeof Type)[keyof typeof Type];

const Position = { TOP: "top", BOTTOM: "bottom" } as const;

interface ToastOptions {
    duration?: number;
    position?: (typeof Position)[keyof typeof Position];
}

export function showToast(message: string, type: ToastType = Type.MESSAGE, options?: ToastOptions) {
    show({ text: message, variant: type, duration: options?.duration, position: options?.position });
}

export const Toasts = {
    Type,
    Position,
    genId: () => "",
    show: ({ message, type, options }: { message: string; id?: string; type?: ToastType; options?: ToastOptions; }) =>
        showToast(message, type, options),
};
