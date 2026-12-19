/* Copyright Elysia © 2025. All rights reserved */

interface SettingBase {
    key: string;
    displayName: string;
    description: string;
    hidden?: boolean;
    disabled?: boolean;
}

export type SettingDefinition = SettingBase &
    (
        | { type: "boolean"; defaultValue: boolean }
        | { type: "number"; defaultValue: number; min?: number; max?: number; integer?: boolean }
        | { type: "string"; defaultValue: string }
        | { type: "select"; defaultValue: string; options: readonly { label: string; value: string }[] }
    );

export const settingsDefinitions = [
    {
        key: "settings_theme",
        displayName: "Theme",
        description: "Only affects this window.",
        type: "select",
        defaultValue: "system",
        options: [
            { label: "System", value: "system" },
            { label: "Dark", value: "dark" },
            { label: "Light", value: "light" },
        ],
    },
    {
        key: "doh_provider",
        displayName: "DNS over HTTPS",
        description: "Prefer encrypted DNS with system DNS fallback. Applies after restarting BotCord.",
        type: "select",
        defaultValue: "off",
        options: [
            { label: "Off (system DNS)", value: "off" },
            { label: "Automatic", value: "automatic" },
            { label: "Cloudflare", value: "cloudflare" },
            { label: "Google", value: "google" },
            { label: "Quad9", value: "quad9" },
        ],
    },
    {
        key: "use_system_proxy",
        displayName: "Use system proxy",
        description: "Follow OS proxy settings for network requests. The proxy must bypass discord.com so BotCord can reach its local page. Applies after restarting BotCord.",
        type: "boolean",
        defaultValue: false,
    },
    {
        key: "guilds_per_shard",
        displayName: "Guilds per shard",
        // Replaced by servers_per_shard: every install stored this old default of 100, which hid most servers of verified bots.
        description: "Reserved for compatibility; currently has no effect.",
        type: "number",
        defaultValue: 100,
        min: 1,
        max: Number.MAX_SAFE_INTEGER,
        integer: true,
        hidden: true,
    },
    {
        key: "servers_per_shard",
        displayName: "Servers per shard",
        description: "Most servers shown at once. Lower values split the server list across shards (/switch shard). Applies at your next login.",
        type: "number",
        defaultValue: 2500,
        min: 1,
        // Discord closes a shard holding more servers (4011 Sharding required).
        max: 2500,
        integer: true,
    },
    {
        key: "suppress_intent_warning",
        displayName: "Skip message content intent check",
        description: "Allow login without the Message Content intent enabled.",
        type: "boolean",
        defaultValue: false,
    },
    {
        key: "generate_fake_profile",
        displayName: "Generate local profiles",
        description: "Add simulated profile details in BotCord. Actual profiles are unchanged.",
        type: "boolean",
        defaultValue: true,
    },
    {
        key: "auto_check_updates",
        displayName: "Check for updates automatically",
        description: "Check for new BotCord versions at startup. Manual checks remain available.",
        type: "boolean",
        defaultValue: true,
    },
    {
        key: "cache_assets",
        displayName: "Cache assets",
        description: "Reserved for compatibility; currently has no effect.",
        type: "boolean",
        defaultValue: false,
        hidden: true,
    },
] as const satisfies readonly SettingDefinition[];

type SettingValue<T extends SettingDefinition> = T extends { type: "boolean" }
    ? boolean
    : T extends { type: "number" }
      ? number
      : T extends { type: "select"; options: readonly { value: infer V }[] }
        ? V
        : string;

export type Settings = { [T in (typeof settingsDefinitions)[number] as T["key"]]: SettingValue<T> };

export const defaultSettings: Readonly<Settings> = Object.freeze(
    Object.fromEntries(settingsDefinitions.map(definition => [definition.key, definition.defaultValue])) as Settings,
);

export interface SettingsSnapshot {
    settings: Settings;
    warning?: string;
    readOnly: boolean;
}

export interface SettingsAPI {
    get(): Promise<SettingsSnapshot>;
    save(value: Settings): Promise<SettingsSnapshot>;
}

/** Shared by the form and IPC validation; never coerces input. */
export function validateSetting (definition: SettingDefinition, value: unknown): string | undefined {
    switch (definition.type) {
        case "boolean":
            return typeof value === "boolean" ? undefined : "Must be a boolean.";
        case "string":
            return typeof value === "string" ? undefined : "Must be text.";
        case "select":
            return typeof value === "string" && definition.options.some(option => option.value === value)
                ? undefined
                : "Choose one of the available options.";
        case "number":
            if (typeof value !== "number" || !Number.isFinite(value)) return "Must be a finite number.";
            if (definition.integer && !Number.isSafeInteger(value)) return "Must be a safe whole number.";
            if (definition.min !== undefined && value < definition.min) return `Must be at least ${definition.min}.`;
            if (definition.max !== undefined && value > definition.max) return `Must be at most ${definition.max}.`;
            return undefined;
    }
}

function isPlainObject (value: unknown): value is Record<string, unknown> {
    return (
        !!value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
    );
}

/** Validate the full IPC payload without coercion or accepting extra properties. */
export function validateSettings (value: unknown): Settings {
    if (!isPlainObject(value)) throw new Error("Settings must be a plain object.");
    const keys = Reflect.ownKeys(value);
    if (
        keys.length !== settingsDefinitions.length ||
        keys.some(key => typeof key !== "string" || !Object.hasOwn(defaultSettings, key))
    ) {
        throw new Error("Settings must contain only the supported settings keys.");
    }
    return Object.fromEntries(
        settingsDefinitions.map(definition => {
            const fieldValue = value[definition.key];
            const error = validateSetting(definition, fieldValue);
            if (error) throw new Error(`${definition.key}: ${error}`);
            return [definition.key, fieldValue];
        }),
    ) as Settings;
}
