import express from "express";
import { fileURLToPath } from "node:url";
import quote from "../api/quote.js";
import { createAnnouncementHandler } from "./announcements.js";
import { createAnnouncementStore } from "./announcement-store.js";
import { createHotspotHandler } from "./hotspots.js";
import { createKlineHandler } from "./klines.js";
import { createComparisonHandler, createFundFlowHandler, createSectorHandler } from "./analytics.js";

const app = express();
const production = process.argv.includes("--production");
const host = production ? "0.0.0.0" : "127.0.0.1";
const port = production ? Number(process.env.PORT ?? 10000) : 3001;

app.disable("x-powered-by");
app.all("/api/quote", quote);
app.all("/api/klines", createKlineHandler());
app.all("/api/fund-flow", createFundFlowHandler());
app.all("/api/comparison", createComparisonHandler());
app.all("/api/sectors", createSectorHandler());
app.all("/api/announcements", createAnnouncementHandler({ store: createAnnouncementStore({ production }) }));
app.all("/api/hotspots", createHotspotHandler());
app.use("/api", (_req, res) => {
  res.status(404).json({ message: "接口不存在。" });
});

if (production) {
  app.use(express.static(fileURLToPath(new URL("../dist/", import.meta.url))));
}

app.listen(port, host, () => {
  console.log(`Stock web service listening on http://${host}:${port}`);
});
