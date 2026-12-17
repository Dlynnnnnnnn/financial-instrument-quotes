import { createResilientKlineSource } from "./tencent-kline-source.js";
import { marketFor } from "./market-data.js";
import { calculateFeatures } from "./indicators.js";

export function createKlineHandler({ fetchSeries = createResilientKlineSource(), clock = Date.now } = {}) {
  const cache = new Map();
  const active = new Map();
  return async function klines(req, res) {
    res.setHeader("Cache-Control", "no-store");
    const send = (status, data) => res.status(status).json(data);
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return send(405, { message: "请使用 GET 请求。" });
    }
    const params = new URL(req.originalUrl ?? req.url, "http://localhost").searchParams;
    const symbol = params.get("symbol") ?? "";
    const interval = params.get("interval") ?? "daily";
    if (params.getAll("symbol").length !== 1 || !marketFor(symbol) ||
        params.getAll("interval").length > 1 || !["daily", "5m"].includes(interval) ||
        params.getAll("refresh").length > 1 || (params.has("refresh") && params.get("refresh") !== "1")) {
      return send(400, { message: "请提供有效 A 股代码，周期支持 daily 或 5m。" });
    }
    const key = `${symbol}:${interval}`;
    const ttl = interval === "daily" ? 900_000 : 30_000;
    const cached = cache.get(key);
    if (params.get("refresh") !== "1" && cached && clock() - cached.time < ttl) {
      return send(200, { ...cached.data, cached: true });
    }
    if (!active.has(key)) {
      const task = (async () => {
        const series = await fetchSeries(symbol, { interval });
        let rawBars = [], warning = series.sourceWarning ?? null;
        if (interval === "daily" && series.source !== "tencent") {
          try { rawBars = (await fetchSeries(symbol, { interval, adjustment: "none" })).bars; }
          catch { warning = "不复权数据暂不可用，本次未计算涨跌停参考标记。"; }
        }
        const enriched = calculateFeatures(series.bars, {
          symbol, name: series.name, interval, rawBars, totalTradingDays: series.totalTradingDays,
        });
        const lastDate = enriched.at(-1).date.slice(0, 10);
        const bars = interval === "daily" ? enriched.slice(-252) : enriched.filter((bar) => bar.date.startsWith(lastDate));
        const time = clock();
        const data = {
          ...series, bars, warning, asOf: bars.at(-1).date, fetchedAt: new Date(time).toISOString(),
          cacheTtlSeconds: ttl / 1000, cached: false,
          indicators: { ma: [5, 10, 20], macd: { fast: 12, slow: 26, signal: 9, histogramScale: 2 } },
        };
        cache.delete(key);
        cache.set(key, { data, time });
        if (cache.size > 100) cache.delete(cache.keys().next().value);
        return data;
      })();
      active.set(key, task);
      // Register cleanup before awaiting, also handling rejected requests.
      task.then(() => active.delete(key), () => active.delete(key));
    }
    try { return send(200, await active.get(key)); }
    catch (error) {
      console.error("Kline request:", error.message);
      return send(502, { message: "真实 K 线数据暂不可用，请稍后重试。最新报价仍可查看。" });
    }
  };
}
