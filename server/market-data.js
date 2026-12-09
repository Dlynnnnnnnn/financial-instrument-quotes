const markets = [
  { pattern: /^(60|68)\d{4}$/, prefix: "sh", exchange: "上海证券交易所" },
  { pattern: /^(00|30)\d{4}$/, prefix: "sz", exchange: "深圳证券交易所" },
  { pattern: /^(4\d|8\d|92)\d{4}$/, prefix: "bj", exchange: "北京证券交易所" },
];

export function marketFor(symbol) {
  return markets.find(({ pattern }) => pattern.test(symbol));
}

function unavailable(message = "行情源暂时无法提供有效数据，请稍后重试。", status = 502) {
  return Object.assign(new Error(message), { status });
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function parseMarketData(payload, symbol) {
  const market = marketFor(symbol);
  if (!market || payload?.code !== 0) throw unavailable();
  const key = market.prefix + symbol;
  const data = payload.data?.[key];
  if (!data) throw unavailable("未找到该 A 股的行情，请检查股票代码。", 404);
  const fields = data.qt?.[key];
  if (!Array.isArray(fields) || fields[2] !== symbol || !fields[1]?.trim()) throw unavailable();
  const price = Number(fields[3]);
  const previousClose = Number(fields[4]);
  const timestamp = fields[30];
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(previousClose) || previousClose <= 0 ||
      !/^\d{14}$/.test(timestamp)) throw unavailable();
  const asOf = `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}`;
  const time = `${timestamp.slice(8, 10)}:${timestamp.slice(10, 12)}:${timestamp.slice(12, 14)}`;
  if (!validDate(asOf) || !/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time)) throw unavailable();
  const quotedAt = `${asOf}T${time}+08:00`;
  if (!Array.isArray(data.day) || data.day.length === 0) throw unavailable();
  const points = new Map();
  for (const row of data.day) {
    if (!Array.isArray(row) || !validDate(row[0]) || !Number.isFinite(Number(row[2])) || Number(row[2]) <= 0) {
      throw unavailable();
    }
    if (row[0] <= asOf) points.set(row[0], { date: row[0], close: Number(row[2]) });
  }
  const history = [...points.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-30);
  if (!history.length) throw unavailable();
  return {
    symbol, name: fields[1].trim(), exchange: market.exchange, currency: "CNY",
    source: "tencent", sourceName: "腾讯财经", asOf, quotedAt, adjustment: "none",
    price, previousClose,
    change: Number((price - previousClose).toFixed(2)),
    changePercent: Number(((price / previousClose - 1) * 100).toFixed(2)),
    history,
  };
}

export async function fetchMarketQuote(symbol) {
  const key = marketFor(symbol).prefix + symbol;
  const url = new URL("https://web.ifzq.gtimg.cn/appstock/app/fqkline/get");
  url.searchParams.set("param", `${key},day,,,30,`);
  const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: "error" });
  if (!response.ok) throw unavailable();
  return parseMarketData(await response.json(), symbol);
}
