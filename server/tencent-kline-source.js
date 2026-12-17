import { marketFor } from "./market-data.js";
import { fetchKlines, parseKlines } from "./kline-source.js";

export function parseTencentKlines(payload, symbol, interval = "daily", adjustment = interval === "daily" ? "qfq" : "none") {
  const key = marketFor(symbol)?.prefix + symbol;
  const data = payload?.data?.[key];
  const quote = data?.qt?.[key];
  const rows = data?.[interval === "5m" ? "m5" : adjustment === "qfq" ? "qfqday" : "day"];
  if (payload?.code !== 0 || !Array.isArray(quote) || quote[2] !== symbol ||
      !Array.isArray(rows)) throw new Error("腾讯 K 线数据无效。");
  const klines = rows.map((row) => {
    if (!Array.isArray(row) || row.length < 6 || typeof row[0] !== "string") throw new Error("腾讯 K 线记录无效。");
    const value = row[0];
    if (interval === "5m" && !/^\d{12}$/.test(value)) throw new Error("腾讯分时时间无效。");
    const date = interval === "daily" ? value : `${value.slice(0,4)}-${value.slice(4,6)}-${value.slice(6,8)} ${value.slice(8,10)}:${value.slice(10,12)}`;
    // Tencent returns date, open, close, high, low, volume in hands.
    // No historical amount is supplied. Keep it missing rather than estimating it.
    return [date, ...row.slice(1,6), ""].join(",");
  });
  return { ...parseKlines({ rc: 0, data: { code: symbol, name: quote[1], klines } },
    symbol, interval, adjustment, { allowMissingAmount: true }),
    source: "tencent", sourceName: "腾讯财经", amountUnit: "元", totalTradingDays: null };
}

export async function fetchTencentKlines(symbol, { interval = "daily", adjustment = interval === "daily" ? "qfq" : "none", fetchImpl = fetch } = {}) {
  const market = marketFor(symbol);
  if (!market) throw new Error("无效股票代码。");
  const key = market.prefix + symbol;
  const url = new URL(interval === "daily" ? "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get" :
    "https://ifzq.gtimg.cn/appstock/app/kline/mkline");
  url.searchParams.set("param", interval === "daily" ? `${key},day,,,500,${adjustment === "qfq" ? "qfq" : ""}` : `${key},m5,,600`);
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(10000), redirect: "error" });
  if (!response.ok) throw new Error("腾讯 K 线请求失败。");
  return parseTencentKlines(await response.json(), symbol, interval, adjustment);
}

export function createResilientKlineSource({ primary = fetchKlines, fallback = fetchTencentKlines, clock = Date.now } = {}) {
  let retryPrimaryAt = 0;
  return async function fetchSeries(symbol, options) {
    if (clock() >= retryPrimaryAt) {
      try { return await primary(symbol, options); }
      catch { retryPrimaryAt = clock() + 60_000; }
    }
    const data = await fallback(symbol, options);
    return { ...data, sourceWarning: "东方财富暂不可用，已切换腾讯财经真实行情。该接口不提供历史成交额及上市交易天数，成交额显示为空，涨跌停参考标记暂停。" };
  };
}
