import { benchmarks, defaultBenchmark, fetchBenchmark, fetchFundFlow, fetchSectors } from "./analytics-sources.js";
import { createResilientKlineSource } from "./tencent-kline-source.js";
import { marketFor } from "./market-data.js";

const round = (value) => Math.round(value * 1e6) / 1e6;
const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

// All series use exactly the same observed dates and the same starting date.
export function buildComparison(stock, indexes, period, warnings = []) {
  const usable = indexes.filter((index) => {
    if (index.bars.length >= 2) return true;
    warnings.push(`${index.name}历史数据不足，本次未纳入走势对比。`);
    return false;
  });
  if (!usable.some((index) => index.key === "sh000300")) throw new Error("沪深300历史行情暂不可用。");
  const stockDates = new Set(stock.bars.map((bar) => bar.date));
  const aligned = [];
  let dates = [...stockDates].sort();
  for (const index of usable) {
    const map = new Map(index.bars.map((bar) => [bar.date, bar]));
    const common = dates.filter((date) => map.has(date));
    if (common.length < 2) {
      if (index.key === "sh000300") throw new Error("个股与沪深300缺少共同交易日期。");
      warnings.push(`${index.name}与个股共同交易日期不足，本次未纳入。`);
      continue;
    }
    aligned.push(index);
    dates = common;
  }
  dates = dates.slice(-period);
  if (dates.length < period) warnings.push(`共同交易日共${dates.length}个，少于所选${period}个，已按实际样本展示。`);
  const all = [{ key: stock.symbol, name: stock.name, sourceName: stock.sourceName, adjustment: stock.adjustment, bars: stock.bars }, ...aligned];
  const series = all.map((entry) => {
    const map = new Map(entry.bars.map((bar) => [bar.date, bar.close]));
    const base = map.get(dates[0]);
    const points = dates.map((date) => ({ date, close: map.get(date), normalized: round(map.get(date) / base * 100) }));
    return { key: entry.key, name: entry.name, sourceName: entry.sourceName, adjustment: entry.adjustment,
      returnPercent: round((map.get(dates.at(-1)) / base - 1) * 100), points };
  });
  const market = series.find((entry) => entry.key === "sh000300");
  return {
    symbol: stock.symbol, name: stock.name, period, count: dates.length,
    from: dates[0], asOf: dates.at(-1), base: 100, series,
    excessReturn: round(series[0].returnPercent - market.returnPercent),
    warning: warnings.length ? warnings.join(" ") : null,
    methodology: "仅保留各曲线共同交易日，首个共同收盘点设为100。个股采用前复权收盘价，指数采用原始点位，均未计现金再投资。区间涨跌幅为首尾收盘点之比减1，超额为个股减沪深300的百分点差。20个观测点包含19个相邻交易区间。",
  };
}

function createCachedHandler({ validate, load, ttl, errorMessage, clock }) {
  const cache = new Map(), active = new Map();
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return res.status(405).json({ message: "请使用 GET 请求。" });
    }
    const params = new URL(req.originalUrl ?? req.url, "http://localhost").searchParams;
    let args;
    try {
      if (params.getAll("refresh").length > 1 || (params.has("refresh") && params.get("refresh") !== "1")) throw badRequest("刷新参数仅支持 refresh=1。");
      args = validate(params);
    } catch (error) { return res.status(400).json({ message: error.message }); }
    const key = JSON.stringify(args);
    const saved = cache.get(key);
    if (!params.has("refresh") && saved && clock() - saved.time < ttl) return res.status(200).json({ ...saved.data, cached: true });
    if (!active.has(key)) {
      const task = (async () => {
        const result = await load(args);
        const time = clock();
        const data = { ...result, fetchedAt: new Date(time).toISOString(), cacheTtlSeconds: ttl / 1000, cached: false };
        cache.delete(key);
        cache.set(key, { data, time });
        if (cache.size > 100) cache.delete(cache.keys().next().value);
        return data;
      })();
      active.set(key, task);
      task.then(() => active.delete(key), () => active.delete(key));
    }
    try { return res.status(200).json(await active.get(key)); }
    catch (error) {
      console.error("Market analytics:", error.message);
      return res.status(502).json({ message: errorMessage });
    }
  };
}

const symbolFrom = (params) => {
  const symbol = params.get("symbol") ?? "";
  if (params.getAll("symbol").length !== 1 || !marketFor(symbol)) throw badRequest("请提供有效的沪深北 A 股股票代码。");
  return symbol;
};

export function createFundFlowHandler({ fetchFlow = fetchFundFlow, clock = Date.now } = {}) {
  return createCachedHandler({ clock, ttl: 60_000,
    validate: (params) => ({ symbol: symbolFrom(params) }), load: ({ symbol }) => fetchFlow(symbol),
    errorMessage: "真实资金流向暂不可用，源端可能尚未覆盖该股票，请稍后重试。K 线和其他栏目仍可查看。",
  });
}

export function createComparisonHandler({ fetchStock = createResilientKlineSource(), fetchIndex = fetchBenchmark, clock = Date.now } = {}) {
  return createCachedHandler({ clock, ttl: 900_000,
    validate: (params) => {
      const symbol = symbolFrom(params);
      const period = params.get("period") ?? "60";
      const benchmark = params.get("benchmark") ?? "auto";
      if (params.getAll("period").length > 1 || !["20", "60", "120"].includes(period) ||
          params.getAll("benchmark").length > 1 || !(benchmark === "auto" || Object.hasOwn(benchmarks, benchmark))) {
        throw badRequest("区间仅支持20、60或120个交易日，指数须为支持的基准。");
      }
      return { symbol, period: Number(period), benchmark: benchmark === "auto" ? defaultBenchmark(symbol) : benchmark };
    },
    load: async ({ symbol, period, benchmark }) => {
      const keys = [...new Set(["sh000300", benchmark])];
      const [stockResult, ...results] = await Promise.allSettled([
        fetchStock(symbol, { interval: "daily", adjustment: "qfq" }), ...keys.map((key) => fetchIndex(key)),
      ]);
      if (stockResult.status !== "fulfilled") throw stockResult.reason;
      const warnings = [], indexes = [];
      results.forEach((result, index) => {
        if (result.status === "fulfilled") indexes.push(result.value);
        else warnings.push(`${benchmarks[keys[index]]}暂不可用。`);
      });
      if (stockResult.value.sourceWarning) warnings.push("个股历史行情已切换腾讯财经备用源。");
      return { ...buildComparison(stockResult.value, indexes, period, warnings), benchmark };
    },
    errorMessage: "真实指数对比暂不可用，请稍后重试。K 线和资金栏目仍可查看。",
  });
}

export function createSectorHandler({ fetchBoards = fetchSectors, clock = Date.now } = {}) {
  return createCachedHandler({ clock, ttl: 60_000, validate: () => ({}), load: () => fetchBoards(),
    errorMessage: "真实行业板块快照暂不可用，请稍后重试。其他栏目仍可查看。",
  });
}
