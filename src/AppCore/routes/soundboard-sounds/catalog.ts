/* Copyright Elysia © 2026. All rights reserved */

// Custom API: Discord answers "Bots cannot use this endpoint" here; the default sounds endpoint has the same sounds

import { net } from "electron";
import { Router } from "express";
import Constants from "src/AppCore/Constants";

const app = Router({ mergeParams: true });

app.get("/", (req, res) => {
    net.fetch("https://canary.discord.com/api/v10/soundboard-default-sounds", {
        headers: {
            authorization: req.headers.authorization,
            "user-agent": Constants.UserAgentDiscordBot,
        } as Record<string, string>,
    })
        .then(async r => {
            const body = await r.json();
            if (!r.ok) return res.status(r.status).send(body);
            // Premium sounds are Nitro-only, which a bot never has
            return res.send({ default_sounds: body, premium_sounds: [] });
        })
        .catch(err => {
            console.error("Error in /soundboard-sounds/catalog:", err);
            if (!res.headersSent) res.status(500).send({ message: "Internal Server Error", code: 500 });
        });
});

export default app;
