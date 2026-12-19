/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "@utils/Logger";
import { Constants, RestAPI } from "@webpack/common";

import { buildDiscordAPIErrorMessage } from "./common";
import { addSample, nextRoundRobin, type SpeedSample } from "./downloadMath";
import { mediaAttachments, type MediaKind } from "./mediaDownload";
import { showToast, Toasts } from "./toast";

const logger = new Logger("BotClient/Downloads");

const PAGE_SIZE = 100;
// The API limits a bot's requests per second, so only a few channels are read at a time
const MAX_SCANNERS = 3;
// The CDN isn't limited like the API: several files at once hide each file's start-up time
const MAX_FILES = 8;
const MAX_ATTEMPTS = 4;
const RETRY_BASE_MS = 1_000;
// What the CDN answers for an expired or revoked signed URL; the message is fetched again for a fresh one
const EXPIRED_STATUSES = new Set([403, 404, 410]);
// The disk or folder is the problem, so every other file would fail the same way
const FATAL_ERROR = /ENOSPC|EROFS|Unknown download folder/;
const NETWORK_ERROR = /net::|ECONN|ETIMEDOUT|EPIPE|socket|network|fetch failed|terminated/i;
// Downloads from before a page reload can still be running in the main process; their IDs must not clash
const PAGE_ID = crypto.randomUUID().slice(0, 8);
const NO_ATTACHMENTS_HINT = "Without the Message Content intent, Discord hides attachments from bots.";

export type JobState = "queued" | "scanning" | "downloading" | "done" | "failed" | "cancelled";

interface FileTask {
    id: string;
    messageId: string;
    url: string;
    name: string;
    size: number;
    attempts: number;
    refreshed: boolean;
}

export interface NewDownload {
    channelId: string;
    title: string;
    subtitle: string;
    kind: MediaKind;
    folder: { id: string; path: string; };
}

export interface DownloadJob extends NewDownload {
    id: string;
    state: JobState;
    /** Messages read so far, and whether the whole channel has been read */
    scanned: number;
    scanDone: boolean;
    found: number;
    bytesFound: number;
    saved: number;
    skipped: number;
    failed: number;
    /** Bytes of finished files, saved or already there */
    bytesDone: number;
    /** Bytes of files that gave up, so the bar and estimate don't wait for them */
    bytesFailed: number;
    /** Newly received bytes only: skipped files would make the speed look far higher than it is */
    samples: SpeedSample[];
    /** Why reading the channel stopped */
    error: string;
    lastFailure: string;
    note: string;
    startedAt: number;
    finishedAt: number;
    announced: boolean;
    queue: FileTask[];
    failedFiles: FileTask[];
    /** Bytes received so far by each file in flight */
    transfers: Map<string, number>;
    retrying: number;
}

const jobs = new Map<string, DownloadJob>();
const transferOwners = new Map<string, DownloadJob>();
const listeners = new Set<() => void>();
let scanners = 0;
let fileSlots = 0;
let lastTurn = -1;
let transferCount = 0;
let progressHooked = false;

const changed = () => listeners.forEach(listener => listener());
const errorText = (error: any) => (error?.body ? buildDiscordAPIErrorMessage(error.body) : String(error?.message ?? error));
const statusOf = (error: unknown) => Number(/HTTP (\d{3})/.exec(errorText(error))?.[1]) || 0;

export const isActive = (job: DownloadJob) => job.state === "queued" || job.state === "scanning" || job.state === "downloading";
export const getDownloads = () => [...jobs.values()];
export const activeDownloadFor = (channelId: string, kind: MediaKind) => {
    const job = jobs.get(`${channelId}:${kind}`);
    return job && isActive(job) ? job : undefined;
};
export const inFlightBytes = (job: DownloadJob) => [...job.transfers.values()].reduce((sum, bytes) => sum + bytes, 0);

export function subscribeDownloads(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
}

function hookProgress() {
    if (progressHooked) return;
    progressHooked = true;
    window.BotClientNative.onDownloadProgress((transferId: string, received: number) => {
        const job = transferOwners.get(transferId);
        const before = job?.transfers.get(transferId);
        if (!job || before === undefined || received <= before) return;
        job.transfers.set(transferId, received);
        job.samples = addSample(job.samples, received - before, Date.now());
    });
}

/** Queues a channel download; the same channel and kind already running is returned instead. */
export function addDownload(download: NewDownload): DownloadJob {
    hookProgress();
    const id = `${download.channelId}:${download.kind}`;
    const existing = jobs.get(id);
    if (existing && isActive(existing)) return existing;
    const job: DownloadJob = {
        ...download, id, state: "queued", scanned: 0, scanDone: false, found: 0, bytesFound: 0,
        saved: 0, skipped: 0, failed: 0, bytesDone: 0, bytesFailed: 0, samples: [], error: "", lastFailure: "", note: "",
        startedAt: Date.now(), finishedAt: 0, announced: false, queue: [], failedFiles: [], transfers: new Map(), retrying: 0,
    };
    jobs.delete(id);
    jobs.set(id, job);
    pump();
    changed();
    return job;
}

/** Starts channel reads and file downloads while there are free slots. */
function pump() {
    for (const job of jobs.values()) {
        if (scanners >= MAX_SCANNERS) break;
        if (job.state === "queued") void scan(job);
    }
    const list = [...jobs.values()];
    while (fileSlots < MAX_FILES) {
        const turn = nextRoundRobin(list.length, lastTurn, i => isActive(list[i]) && list[i].queue.length > 0);
        if (turn < 0) break;
        lastTurn = turn;
        void download(list[turn], list[turn].queue.shift()!);
    }
}

/** Reads the channel newest first and queues its files as it goes, so downloads start on the first page. */
async function scan(job: DownloadJob) {
    scanners++;
    job.state = "scanning";
    try {
        for (let before = ""; isActive(job);) {
            const { body } = await RestAPI.get({
                url: Constants.Endpoints.MESSAGES(job.channelId),
                query: before ? { limit: PAGE_SIZE, before } : { limit: PAGE_SIZE },
                retries: 2,
            });
            if (!Array.isArray(body) || !body.length) break;
            job.scanned += body.length;
            for (const message of body) {
                for (const file of mediaAttachments(message, job.kind)) {
                    job.queue.push({ ...file, messageId: message.id, attempts: 0, refreshed: false });
                    job.found++;
                    job.bytesFound += file.size;
                }
            }
            pump();
            if (body.length < PAGE_SIZE) break;
            before = body[body.length - 1].id;
        }
    } catch (error) {
        job.error = errorText(error);
        logger.error("Reading messages failed", job.channelId, error);
    } finally {
        scanners--;
        job.scanDone = true;
        settle(job);
        pump();
    }
}

async function download(job: DownloadJob, task: FileTask) {
    fileSlots++;
    const transferId = `dbc-${PAGE_ID}-${++transferCount}`;
    job.transfers.set(transferId, 0);
    transferOwners.set(transferId, job);
    try {
        const result = await window.BotClientNative.downloadMedia(job.folder.id, task.url, task.name, transferId);
        const streamed = job.transfers.get(transferId) ?? 0;
        job.bytesDone += result.bytes;
        if (result.status === "saved") {
            job.saved++;
            if (result.bytes > streamed) job.samples = addSample(job.samples, result.bytes - streamed, Date.now());
        } else {
            job.skipped++;
        }
    } catch (error) {
        if (isActive(job)) await handleFailure(job, task, error);
    } finally {
        job.transfers.delete(transferId);
        transferOwners.delete(transferId);
        fileSlots--;
        settle(job);
        pump();
    }
}

/** An expired link gets a fresh URL once, network trouble is retried with backoff, anything else fails the file. */
async function handleFailure(job: DownloadJob, task: FileTask, error: unknown) {
    const status = statusOf(error);
    if (FATAL_ERROR.test(errorText(error))) return failJob(job, errorText(error).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
    if (EXPIRED_STATUSES.has(status) && !task.refreshed) {
        const url = await freshUrl(job.channelId, task).catch(() => null);
        if (url) return void job.queue.unshift({ ...task, url, refreshed: true });
    }
    const transient = status === 429 || status >= 500 || (!status && NETWORK_ERROR.test(errorText(error)));
    if (transient && task.attempts + 1 < MAX_ATTEMPTS) return retryLater(job, { ...task, attempts: task.attempts + 1 });
    job.failed++;
    job.bytesFailed += task.size;
    job.failedFiles.push(task);
    job.lastFailure = `${task.name}: ${status ? `HTTP ${status}` : errorText(error)}`;
    logger.error("Download failed", task.name, error);
}

async function freshUrl(channelId: string, task: FileTask) {
    const { body } = await RestAPI.get({ url: Constants.Endpoints.MESSAGE(channelId, task.messageId) });
    return mediaAttachments(body, "files").find(file => file.id === task.id)?.url ?? null;
}

function retryLater(job: DownloadJob, task: FileTask) {
    job.retrying++;
    setTimeout(() => {
        job.retrying--;
        if (isActive(job)) job.queue.unshift(task);
        settle(job);
        pump();
    }, RETRY_BASE_MS * 3 ** (task.attempts - 1));
}

/** Stops a whole job: what's left would fail for the same reason. */
function failJob(job: DownloadJob, reason: string) {
    job.state = "failed";
    job.error = reason;
    job.finishedAt = Date.now();
    job.queue = [];
    for (const transferId of job.transfers.keys()) void window.BotClientNative.cancelDownload(transferId);
    logger.error("Download stopped", job.channelId, reason);
    announce();
    changed();
}

/** Moves a job on once its channel is read and no file is left, in flight or waiting to retry. */
function settle(job: DownloadJob) {
    if (!isActive(job) || !job.scanDone) return;
    if (job.queue.length || job.transfers.size || job.retrying) {
        job.state = "downloading";
        return;
    }
    job.state = job.error && !job.saved && !job.skipped ? "failed" : "done";
    if (!job.found && !job.error) job.note = `No ${job.kind} found. ${NO_ATTACHMENTS_HINT}`;
    job.finishedAt = Date.now();
    announce();
    changed();
}

/** One toast when the last running download ends, covering every job since the previous toast. */
function announce() {
    if (getDownloads().some(isActive)) return;
    const batch = getDownloads().filter(job => !job.announced && job.state !== "cancelled");
    batch.forEach(job => (job.announced = true));
    if (!batch.length) return;
    const saved = batch.reduce((sum, job) => sum + job.saved, 0);
    const skipped = batch.reduce((sum, job) => sum + job.skipped, 0);
    const failedFiles = batch.reduce((sum, job) => sum + job.failed, 0);
    const brokenJobs = batch.filter(job => job.state === "failed");
    const where = batch.length === 1 ? ` from ${batch[0].title}` : ` from ${batch.length} channels`;
    const problems = [
        failedFiles ? `${failedFiles} file(s) failed` : "",
        brokenJobs.length === 1 ? `${brokenJobs[0].title}: ${brokenJobs[0].error}` : brokenJobs.length ? `${brokenJobs.length} channels failed` : "",
    ].filter(Boolean);
    const already = skipped ? `, ${skipped} already there` : "";
    const text = `Downloads finished: ${saved} file(s) saved${where}${already}.${problems.length ? ` ${problems.join(". ")}.` : ""}`;
    showToast(text, problems.length ? Toasts.Type.FAILURE : Toasts.Type.SUCCESS, { duration: 8000 });
}

export function cancelDownload(job: DownloadJob) {
    if (!isActive(job)) return;
    job.state = "cancelled";
    job.finishedAt = Date.now();
    job.queue = [];
    for (const transferId of job.transfers.keys()) void window.BotClientNative.cancelDownload(transferId);
    pump();
    changed();
}

export function cancelRunningDownloads() {
    for (const job of jobs.values()) cancelDownload(job);
}

/** Queues the files that failed again, with fresh attempts. */
export function retryFailed(job: DownloadJob) {
    if (!job.failedFiles.length || job.state === "cancelled") return;
    job.queue.push(...job.failedFiles.map(task => ({ ...task, attempts: 0, refreshed: false })));
    job.failed -= job.failedFiles.length;
    job.bytesFailed = 0;
    job.failedFiles = [];
    job.lastFailure = "";
    job.announced = false;
    if (!isActive(job)) {
        job.state = "downloading";
        job.finishedAt = 0;
    }
    pump();
    changed();
}

export function removeDownload(job: DownloadJob) {
    if (isActive(job)) return;
    jobs.delete(job.id);
    changed();
}

export function clearFinishedDownloads() {
    for (const job of jobs.values()) if (!isActive(job)) jobs.delete(job.id);
    changed();
}

export function openDownloadFolder(job: DownloadJob) {
    window.BotClientNative.openDownloadFolder(job.folder.id).then(
        (problem: string) => problem && showToast(`Couldn't open the folder: ${problem}`, Toasts.Type.FAILURE),
        (error: unknown) => showToast(`Couldn't open the folder: ${errorText(error)}`, Toasts.Type.FAILURE),
    );
}

/** For plugin stop: cancels everything and forgets the jobs. */
export function cancelAllDownloads() {
    for (const job of jobs.values()) cancelDownload(job);
    jobs.clear();
    if (progressHooked) window.BotClientNative.onDownloadProgress(() => { });
    progressHooked = false;
    changed();
}
