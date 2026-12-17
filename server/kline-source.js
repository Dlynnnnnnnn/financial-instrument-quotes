import { marketFor } from "./market-data.js";

const invalid = () => Object.assign(new Error("行情源返回的数据无效。"), { status: 502 });

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function parseKlines(payload, symbol, interval = "daily", adjustment = "qfq", { allowMissingAmount = false } = {}) {
  const data = payload?.data;
  if (payload?.rc !== 0 || data?.code !== symbol || typeof data.name !== "string" || !data.name.trim() ||
      !Array.isArray(data.klines) || !data.klines.length) throw invalid();
  const unique = new Map();
  for (const row of data.klines) {
    if (typeof row !== "string") throw invalid();
    const fields = row.split(",");
    const date = fields[0];
    if (!validDate(date.slice(0, 10)) || (interval === "daily" ? date.length !== 10 :
      !/^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/.test(date))) throw invalid();
    const values = fields.slice(1, 7).map((field) => field.trim() === "" ? NaN : Number(field));
    if (allowMissingAmount && fields[6] === "") values[5] = null;
    if (values.length !== 6 || !values.slice(0, 5).every(Number.isFinite) ||
        !(Number.isFinite(values[5]) || (allowMissingAmount && values[5] === null))) throw invalid();
    const [open, close, high, low, volume, amount] = values;
    if (Math.min(open, close, high, low) <= 0 || volume < 0 || amount < 0 ||
        low > Math.min(open, close) || high < Math.max(open, close) || high < low) throw invalid();
    unique.set(date, { date, open, close, high, low, volume, amount });
  }
  return {
    symbol, name: data.name.trim(), interval, adjustment,
    source: "eastmoney", sourceName: "东方财富", volumeUnit: "手", amountUnit: "元", timeZone: "Asia/Shanghai",
    totalTradingDays: Number.isInteger(data.dktotal) && data.dktotal >= unique.size ? data.dktotal : null,
    bars: [...unique.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export async function fetchKlines(symbol, { interval = "daily", adjustment = interval === "daily" ? "qfq" : "none", fetchImpl = fetch } = {}) {
  const market = marketFor(symbol);
  if (!market) throw Object.assign(new Error("请输入沪、深或北交所 A 股股票代码。"), { status: 400 });
  const url = new URL("https://push2his.eastmoney.com/api/qt/stock/kline/get");
  url.search = new URLSearchParams({
    secid: `${market.prefix === "sh" ? 1 : 0}.${symbol}`,
    fields1: "f1,f2,f3,f4,f5,f6", fields2: "f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61",
    klt: interval === "daily" ? "101" : "5", fqt: adjustment === "qfq" ? "1" : "0",
    lmt: interval === "daily" ? "500" : "600", end: "20500101",
  });
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(12000), redirect: "error" });
  if (!response.ok) throw invalid();
  return parseKlines(await response.json(), symbol, interval, adjustment);
}
