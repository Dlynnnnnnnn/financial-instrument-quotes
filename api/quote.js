import { stocks } from "./stocks.js";

const dates = [
  "2026-11-23",
  "2026-11-24",
  "2026-11-25",
  "2026-11-26",
  "2026-11-27",
  "2026-11-30",
  "2026-12-01",
  "2026-12-02",
  "2026-12-03",
];

const pricesBySymbol = {
  600519: [
    1457.2, 1473.6, 1462.7, 1498.4, 1487.9, 1504.1, 1526.0, 1509.2, 1538.6,
  ],
  "000001": [11.6, 11.78, 11.64, 11.92, 11.74, 11.83, 11.68, 11.72, 11.55],
  300750: [263.2, 268.5, 266.1, 272.8, 270.12, 274.6, 279.25, 276.15, 281.8],
  "002594": [96.81, 97.4, 98.25, 96.98, 98.72, 100.32, 99.61, 101.25, 102.48],
  600036: [40.88, 41.22, 41.04, 40.62, 41.38, 41.85, 42.11, 41.78, 41.24],
  601318: [53.11, 53.68, 52.85, 54.1, 54.33, 55.24, 54.9, 54.72, 55.38],
  601899: [23.15, 23.82, 23.41, 24.06, 24.32, 23.98, 24.51, 25.08, 25.46],
  "000858": [119.42, 120.65, 119.86, 118.71, 120.22, 118.58, 117.9, 118.33, 117.52],
  "000333": [74.25, 73.81, 74.33, 74.79, 74.32, 75.44, 75.81, 76.28, 76.61],
  600900: [26.21, 26.48, 26.39, 26.55, 26.89, 26.81, 26.64, 26.72, 26.72],
  601012: [17.12, 17.55, 17.33, 16.82, 16.57, 16.92, 17.1, 16.94, 16.53],
  601398: [7.18, 7.2, 7.12, 7.24, 7.26, 7.25, 7.28, 7.34, 7.38],
};

export default function quote(req, res) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");

  function send(status, payload) {
    res.statusCode = status;
    res.end(JSON.stringify(payload));
  }

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(405, { message: "请使用 GET 请求。" });
  }

  const params = new URL(req.url, "http://localhost").searchParams;
  const byName = params.has("name");
  const field = byName ? "name" : "symbol";
  const value = (params.get(field) ?? "").trim();
  if (byName && params.has("symbol")) {
    return send(400, { message: "请按股票代码或中文名称查询。" });
  }
  if (
    params.getAll(field).length !== 1 ||
    !value ||
    (!byName && !/^\d{6}$/.test(value))
  ) {
    return send(400, {
      message: byName ? "请输入股票中文名称。" : "请输入 6 位数字股票代码。",
    });
  }

  const instrument = stocks.find((stock) => stock[field] === value);
  if (!instrument) {
    return send(404, {
      message: `模拟数据中未收录 ${value}。可从标的索引选择其他股票。`,
    });
  }

  const { symbol, name, exchange, sector } = instrument;
  const prices = pricesBySymbol[symbol];
  const price = prices.at(-1);
  const previousClose = prices.at(-2);
  return send(200, {
    symbol,
    name,
    exchange,
    sector,
    currency: "CNY",
    source: "mock",
    asOf: dates.at(-1),
    price,
    previousClose,
    change: Number((price - previousClose).toFixed(2)),
    changePercent: Number(((price / previousClose - 1) * 100).toFixed(2)),
    history: dates.map((date, index) => ({ date, close: prices[index] })),
  });
}
