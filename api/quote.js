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

const instruments = {
  600519: {
    name: "贵州茅台",
    exchange: "上海证券交易所",
    sector: "食品饮料",
    prices: [
      1457.2, 1473.6, 1462.7, 1498.4, 1487.9, 1504.1, 1526.0, 1509.2, 1538.6,
    ],
  },
  "000001": {
    name: "平安银行",
    exchange: "深圳证券交易所",
    sector: "银行",
    prices: [11.6, 11.78, 11.64, 11.92, 11.74, 11.83, 11.68, 11.72, 11.55],
  },
  300750: {
    name: "宁德时代",
    exchange: "深圳证券交易所",
    sector: "电力设备",
    prices: [263.2, 268.5, 266.1, 272.8, 270.12, 274.6, 279.25, 276.15, 281.8],
  },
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

  const symbol = byName
    ? Object.keys(instruments).find((code) => instruments[code].name === value)
    : value;
  const instrument = instruments[symbol];
  if (!instrument) {
    return send(404, {
      message: `模拟数据中未收录 ${value}。可试试下方示例。`,
    });
  }

  const { name, exchange, sector, prices } = instrument;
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
