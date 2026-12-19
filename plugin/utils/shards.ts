/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Connects every shard but the client's own one as a plain gateway WebSocket and feeds its events into the
// client's dispatcher, so all servers of a sharded bot show at once.

import { findStoreLazy } from "@webpack";
import { FluxDispatcher, UserStore } from "@webpack/common";

import { groupByShard, shardForGuild } from "./common";
import { expectGuilds } from "./guildBurst";
import { Toasts } from "./toast";

interface ClientSocket {
    sessionId: string | null;
    send(op: number, d: any, ...rest: unknown[]): void;
    _handleDispatch(d: any, t: string, compression: null): void;
}

const GatewayConnectionStore: { getSocket(): ClientSocket | null; } = findStoreLazy("GatewayConnectionStore");
const RTCConnectionStore: { getRTCConnection(): { guildId: string | null; sessionId: string | null; } | null; } = findStoreLazy("RTCConnectionStore");

export interface ShardLogin {
    token: string;
    intents: number;
    total: number;
    gatewayUrl: string;
    maxConcurrency: number;
    presence(): Record<string, unknown>;
}

// Discord allows one identify per rate-limit bucket every 5 seconds
const IDENTIFY_SPACING_MS = 5_500;
// Close codes that a reconnect cannot fix
const FATAL_CLOSE_CODES = new Set([4004, 4010, 4011, 4012, 4013, 4014]);

export const identifyBucket = (shardId: number, maxConcurrency: number) => shardId % Math.max(1, maxConcurrency);

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
let identifyQueues = new Map<number, Promise<void>>();
// When each bucket may send its next identify. Connect and HELLO take varying time, so op 2 itself is spaced.
let nextIdentifyAt = new Map<number, number>();

/** Milliseconds this shard waits before sending op 2; reserves the bucket's next slot. */
function reserveIdentify(shardId: number, maxConcurrency: number) {
    const bucket = identifyBucket(shardId, maxConcurrency);
    const at = Math.max(Date.now(), nextIdentifyAt.get(bucket) ?? 0);
    nextIdentifyAt.set(bucket, at + IDENTIFY_SPACING_MS);
    return at - Date.now();
}

/** The gateway URL with the API version the client itself uses, so events reach its stores in the shape they expect. */
function gatewayUrl(base: string) {
    const url = new URL(base);
    url.searchParams.set("v", String((window as any).GLOBAL_ENV?.API_VERSION ?? 9));
    url.searchParams.set("encoding", "json");
    return url.toString();
}

/** Resolves when this shard may identify; identifies in one bucket wait IDENTIFY_SPACING_MS for each other. */
function identifySlot(shardId: number, maxConcurrency: number) {
    const bucket = identifyBucket(shardId, maxConcurrency);
    const turn = identifyQueues.get(bucket) ?? Promise.resolve();
    identifyQueues.set(bucket, turn.then(() => sleep(IDENTIFY_SPACING_MS)));
    return turn;
}

async function decode(data: string | ArrayBuffer) {
    if (typeof data === "string") return JSON.parse(data);
    // identify `compress: true`: large payloads arrive as one complete zlib stream each
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate"));
    return JSON.parse(await new Response(stream).text());
}

class ShardSocket {
    sessionId: string | null = null;
    ready = false;
    private ws: WebSocket | null = null;
    private seq: number | null = null;
    private resumeUrl: string | null = null;
    private heartbeat: ReturnType<typeof setInterval> | undefined;
    private acked = true;
    private stopped = false;
    private retries = 0;
    // Messages decode asynchronously; this keeps them in gateway order
    private queue: Promise<void> = Promise.resolve();

    constructor(readonly id: number, private readonly login: ShardLogin, private readonly onReady: () => void) {}

    send(op: number, d: unknown) {
        if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ op, d }));
    }

    stop() {
        this.stopped = true;
        this.close(1000);
    }

    async connect(resume: boolean) {
        if (!resume) {
            this.sessionId = this.resumeUrl = this.seq = null;
            await identifySlot(this.id, this.login.maxConcurrency);
        }
        if (this.stopped) return;
        const ws = new WebSocket(gatewayUrl((resume && this.resumeUrl) || this.login.gatewayUrl));
        this.ws = ws;
        ws.binaryType = "arraybuffer";
        ws.onmessage = event => {
            this.queue = this.queue
                .then(() => decode(event.data))
                .then(payload => {
                    if (this.ws === ws) this.handle(payload);
                })
                .catch(error => console.error(`[BotClient] Shard ${this.id} message failed`, error));
        };
        ws.onclose = event => this.ws === ws && this.onClose(event.code);
    }

    private handle({ op, d, s, t }: { op: number; d: any; s: number | null; t: string | null; }) {
        if (s != null) this.seq = s;
        switch (op) {
            case 0: return this.dispatch(t!, d);
            case 1: return this.send(1, this.seq);
            case 7: return this.reconnect(true);
            case 9: return void setTimeout(() => this.reconnect(Boolean(d)), 1000 + Math.random() * 4000);
            case 10: return this.hello(d.heartbeat_interval);
            case 11: this.acked = true;
        }
    }

    private hello(interval: number) {
        clearInterval(this.heartbeat);
        this.acked = true;
        this.heartbeat = setInterval(() => {
            // No ACK since the last beat: the connection is dead
            if (!this.acked) return this.reconnect(true);
            this.acked = false;
            this.send(1, this.seq);
        }, interval);
        if (this.sessionId) return this.send(6, { token: this.login.token, session_id: this.sessionId, seq: this.seq });
        const { ws } = this;
        setTimeout(() => {
            if (this.ws === ws) this.identify();
        }, reserveIdentify(this.id, this.login.maxConcurrency));
    }

    private identify() {
        this.send(2, {
            token: this.login.token,
            intents: this.login.intents,
            shard: [this.id, this.login.total],
            compress: true,
            large_threshold: 50,
            presence: this.login.presence(),
            properties: { os: "windows", browser: "BotCord", device: "BotCord" },
        });
    }

    private dispatch(t: string, d: any) {
        if (t === "READY") {
            this.sessionId = d.session_id;
            this.resumeUrl = d.resume_gateway_url;
            this.retries = 0;
            this.ready = true;
            expectGuilds(d.guilds);
            return this.onReady();
        }
        if (t === "RESUMED") {
            this.retries = 0;
            return;
        }
        const socket = GatewayConnectionStore.getSocket();
        if (!socket) return;
        // RTCConnectionStore only accepts the bot's voice state from the client's own session
        if (t === "VOICE_STATE_UPDATE" && d?.user_id === UserStore.getCurrentUser()?.id) d.session_id = socket.sessionId;
        // The client's own path: BotClient's dispatch patch, then the batching dispatcher
        socket._handleDispatch(d, t, null);
    }

    private reconnect(resume: boolean) {
        this.close(4000);
        void this.connect(resume && this.sessionId != null);
    }

    private onClose(code: number) {
        clearInterval(this.heartbeat);
        this.ws = null;
        if (this.stopped) return;
        if (FATAL_CLOSE_CODES.has(code)) {
            this.stopped = true;
            Toasts.show({ message: `Shard ${this.id} closed (${code}); its servers stop updating`, id: Toasts.genId(), type: Toasts.Type.FAILURE });
            return;
        }
        // 4007 bad sequence and 4009 session timeout can't resume
        const resume = code !== 4007 && code !== 4009;
        const delay = Math.min(30_000, 1000 * 2 ** this.retries++);
        setTimeout(() => void this.connect(resume && this.sessionId != null), delay);
    }

    private close(code: number) {
        clearInterval(this.heartbeat);
        const { ws } = this;
        this.ws = null;
        if (ws) {
            ws.onclose = ws.onmessage = null;
            ws.close(code);
        }
    }
}

const shards = new Map<number, ShardSocket>();
let total = 1;
let announced = false;

export const isAllShardsMode = () => shards.size > 0;

export function stopExtraShards() {
    for (const shard of shards.values()) shard.stop();
    shards.clear();
}

/** Starts every shard but `primary`, the one the client is logged in with. Restarting is safe. */
export function startExtraShards(login: ShardLogin, primary: number) {
    stopExtraShards();
    total = login.total;
    announced = false;
    // The client's own shard identified just before READY
    const primaryBucket = identifyBucket(primary, login.maxConcurrency);
    identifyQueues = new Map([[primaryBucket, sleep(IDENTIFY_SPACING_MS)]]);
    nextIdentifyAt = new Map([[primaryBucket, Date.now() + IDENTIFY_SPACING_MS]]);
    routeClientSocket();
    const onReady = () => {
        if (announced || [...shards.values()].some(shard => !shard.ready)) return;
        announced = true;
        Toasts.show({ message: `All ${total} shards connected`, id: Toasts.genId(), type: Toasts.Type.SUCCESS });
    };
    for (let id = 0; id < total; id++) {
        if (id === primary) continue;
        const shard = new ShardSocket(id, login, onReady);
        shards.set(id, shard);
        void shard.connect(false);
    }
}

const shardOf = (guildId: string) => shards.get(shardForGuild(guildId, total));

const routedSockets = new WeakSet<object>();

/** Sends presence to every shard and guild-scoped ops (voice, members, channel info, soundboard) to the shard that owns the guild. */
function routeClientSocket() {
    const socket = GatewayConnectionStore.getSocket();
    if (!socket || routedSockets.has(socket)) return;
    routedSockets.add(socket);
    const { send } = socket;
    socket.send = function (op: number, d: any, ...rest: unknown[]) {
        if (!shards.size) return send.call(this, op, d, ...rest);
        if (op === 3) for (const shard of shards.values()) shard.send(3, d);
        if ((op === 4 || op === 8 || op === 43) && typeof d?.guild_id === "string") {
            const owner = shardOf(d.guild_id);
            if (owner) return owner.send(op, d);
        }
        // Member requests and soundboard requests can list servers from several shards
        const listKey = op === 8 ? "guild_id" : op === 31 ? "guild_ids" : null;
        if (listKey && Array.isArray(d?.[listKey])) {
            for (const [owner, guildIds] of groupByShard(d[listKey], shardOf)) {
                const part = { ...d, [listKey]: guildIds };
                if (owner) owner.send(op, part);
                else send.call(this, op, part, ...rest);
            }
            return;
        }
        return send.call(this, op, d, ...rest);
    };
}

let hooked = false;
/** Once per page: stop shards on logout, and give voice connections in another shard's server that shard's session. */
export function hookShardEvents() {
    if (hooked) return;
    hooked = true;
    FluxDispatcher.subscribe("LOGOUT", stopExtraShards);
    FluxDispatcher.subscribe("VOICE_SERVER_UPDATE", ({ guildId }: { guildId?: string; }) => {
        const owner = guildId ? shardOf(guildId) : undefined;
        const rtc = RTCConnectionStore.getRTCConnection();
        // The voice server checks the session that sent op 4; RTCConnection reads sessionId when its socket opens
        if (rtc && owner?.sessionId && rtc.guildId === guildId) rtc.sessionId = owner.sessionId;
    });
}
