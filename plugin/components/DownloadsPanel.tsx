/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./DownloadsPanel.css";

import { createRoot, useEffect, useState } from "@webpack/common";
import type { Root } from "react-dom/client";

import { formatBytes, formatDuration, secondsLeft, speedOf } from "../utils/downloadMath";
import {
    cancelDownload,
    cancelRunningDownloads,
    clearFinishedDownloads,
    type DownloadJob,
    getDownloads,
    inFlightBytes,
    isActive,
    openDownloadFolder,
    removeDownload,
    retryFailed,
    subscribeDownloads,
} from "../utils/downloadQueue";
import { Glyph, type GlyphName } from "./SearchIcons";

// Progress changes many times a second; the panel redraws at this pace while anything runs
const REDRAW_MS = 300;
const KIND_LABELS = { videos: "Videos", images: "Images", files: "Every file" } as const;

let host: HTMLDivElement | null = null;
let root: Root | null = null;

export function mountDownloadsPanel() {
    if (root) return;
    host = document.createElement("div");
    host.id = "dbc-downloads-root";
    document.body.appendChild(host);
    root = createRoot(host);
    root.render(<DownloadsPanel />);
}

export function unmountDownloadsPanel() {
    root?.unmount();
    host?.remove();
    root = null;
    host = null;
}

function useDownloads() {
    const [, redraw] = useState(0);
    const jobs = getDownloads();
    const running = jobs.some(isActive);
    useEffect(() => {
        return subscribeDownloads(() => redraw(n => n + 1));
    }, []);
    useEffect(() => {
        if (!running) return;
        const timer = setInterval(() => redraw(n => n + 1), REDRAW_MS);
        return () => clearInterval(timer);
    }, [running]);
    return jobs;
}

interface Progress {
    done: number;
    total: number;
    fraction: number;
    speed: number;
    left: number | null;
}

function progressOf(job: DownloadJob, now: number): Progress {
    const done = job.bytesDone + job.bytesFailed + inFlightBytes(job);
    const total = Math.max(job.bytesFound, done);
    const files = job.saved + job.skipped + job.failed;
    const fraction = job.state === "done" ? 1 : total ? done / total : job.found ? files / job.found : 0;
    const speed = isActive(job) ? speedOf(job.samples, now) : 0;
    // No estimate until the whole channel is read: more files may still turn up
    const left = job.scanDone ? secondsLeft(total - done, speed) : null;
    return { done, total, fraction: Math.min(1, fraction), speed, left };
}

function statusLine(job: DownloadJob, p: Progress) {
    const files = job.saved + job.skipped + job.failed;
    const speed = p.speed ? ` · ${formatBytes(p.speed)}/s` : "";
    switch (job.state) {
        case "queued":
            return "Waiting for a free slot";
        case "scanning":
            return `Reading messages: ${job.scanned.toLocaleString()} read, ${job.found.toLocaleString()} files found (${formatBytes(job.bytesFound)}) · ${files.toLocaleString()} saved${speed}`;
        case "downloading":
            return `${files.toLocaleString()} of ${job.found.toLocaleString()} files · ${formatBytes(p.done)} of ${formatBytes(p.total)}${speed}${p.left !== null ? ` · ${formatDuration(p.left)} left` : ""}`;
        case "done": {
            const already = job.skipped ? `, ${job.skipped.toLocaleString()} already there` : "";
            return `Done: ${job.saved.toLocaleString()} saved${already} · ${formatBytes(job.bytesDone)} in ${formatDuration((job.finishedAt - job.startedAt) / 1000)}`;
        }
        case "failed":
            return `Failed: ${job.error}`;
        case "cancelled":
            return `Cancelled after ${job.saved.toLocaleString()} saved`;
    }
}

function IconButton({ glyph, label, onClick, tone }: { glyph: GlyphName; label: string; onClick(): void; tone?: "danger"; }) {
    return (
        <button type="button" className="dbc-dl-icon" data-tone={tone} title={label} aria-label={label} onClick={onClick}>
            <Glyph name={glyph} size={16} />
        </button>
    );
}

function JobRow({ job, now }: { job: DownloadJob; now: number; }) {
    const p = progressOf(job, now);
    const active = isActive(job);
    const percent = Math.round(p.fraction * 100);
    return (
        <li className="dbc-dl-job" data-state={job.state}>
            <div className="dbc-dl-row">
                <span className="dbc-dl-title" title={job.folder.path}>
                    <strong>{job.title}</strong>
                    <small>{job.subtitle} · {KIND_LABELS[job.kind]}</small>
                </span>
                <span className="dbc-dl-actions">
                    <IconButton glyph="folder" label="Open folder" onClick={() => openDownloadFolder(job)} />
                    {active
                        ? <IconButton glyph="close" label="Cancel" tone="danger" onClick={() => cancelDownload(job)} />
                        : <IconButton glyph="close" label="Remove from list" onClick={() => removeDownload(job)} />}
                </span>
            </div>
            <div
                className="dbc-dl-bar"
                role="progressbar"
                aria-label={`${job.title} progress`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={job.scanDone ? percent : undefined}
                data-reading={job.state === "scanning" || undefined}
            >
                <span style={{ transform: `scaleX(${p.fraction})` }} />
            </div>
            <p className="dbc-dl-meta">
                {job.scanDone && active && <b>{percent}% </b>}
                {statusLine(job, p)}
            </p>
            {(job.failed > 0 || job.note || (job.error && job.state !== "failed")) && (
                <p className="dbc-dl-problem">
                    {job.failed > 0 && <span>{job.failed.toLocaleString()} failed. Last: {job.lastFailure}</span>}
                    {job.error && job.state !== "failed" && <span>Stopped reading the channel: {job.error}</span>}
                    {job.note && <span>{job.note}</span>}
                    {job.failed > 0 && !active && job.state !== "cancelled" && (
                        <button type="button" className="dbc-dl-link" onClick={() => retryFailed(job)}>
                            <Glyph name="retry" size={14} /> Retry failed
                        </button>
                    )}
                </p>
            )}
        </li>
    );
}

function summaryOf(jobs: DownloadJob[], now: number) {
    const running = jobs.filter(isActive);
    if (!running.length) return { text: "All done", fraction: 1 };
    const progress = running.map(job => progressOf(job, now));
    const done = progress.reduce((sum, p) => sum + p.done, 0);
    const total = progress.reduce((sum, p) => sum + p.total, 0);
    const speed = progress.reduce((sum, p) => sum + p.speed, 0);
    const reading = running.some(job => !job.scanDone);
    const left = reading ? null : secondsLeft(total - done, speed);
    const parts = [`${running.length} running`, speed ? `${formatBytes(speed)}/s` : "", left !== null ? `${formatDuration(left)} left` : ""];
    return { text: parts.filter(Boolean).join(" · "), fraction: total ? Math.min(1, done / total) : 0 };
}

function DownloadsPanel() {
    const jobs = useDownloads();
    const [open, setOpen] = useState(true);
    if (!jobs.length) return null;
    const now = Date.now();
    const summary = summaryOf(jobs, now);
    const running = jobs.filter(isActive).length;
    const finished = jobs.length - running;
    return (
        <aside className="dbc-dl" aria-label="Downloads">
            <header className="dbc-dl-head">
                <button type="button" className="dbc-dl-toggle" aria-expanded={open} onClick={() => setOpen(o => !o)}>
                    <Glyph name="download" size={18} />
                    <strong>Downloads</strong>
                    <span>{summary.text}</span>
                </button>
                {finished > 0 && <button type="button" className="dbc-dl-link" onClick={clearFinishedDownloads}>Clear finished</button>}
                {running > 1 && <button type="button" className="dbc-dl-link" data-tone="danger" onClick={cancelRunningDownloads}>Cancel all</button>}
            </header>
            {open
                ? <ol className="dbc-dl-list">{jobs.map(job => <JobRow key={`${job.id}:${job.startedAt}`} job={job} now={now} />)}</ol>
                : <div className="dbc-dl-bar dbc-dl-bar-thin" aria-hidden="true"><span style={{ transform: `scaleX(${summary.fraction})` }} /></div>}
        </aside>
    );
}
