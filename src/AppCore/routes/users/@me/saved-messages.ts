/* Copyright Elysia © 2025. All rights reserved */

import { Router } from "express";

const app = Router({ mergeParams: true });

app.all("/", (req, res) => {
    // Bots have no saved messages; build 698700 reads reminders and bookmark_ids, older builds read results
    res.send({
        results: [],
        reminders: [],
        bookmark_ids: [],
    });
});

export default app;
