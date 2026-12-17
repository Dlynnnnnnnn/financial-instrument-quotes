import { marketFor } from "./market-data.js";
import { parseKlines } from "./kline-source.js";

export const benchmarks = {
  sh000300: "沪深300",
  sh000001: "上证指数",
  sz399001: "深证成指",
  sz399006: "创业板指",
  sh000688: "科创50",
  bj899050: "北证50",
};

const invalid = () => new Error("分析数据源返回了无效数据。");
const numeric = (value) => value !== null && value !== undefined && String(value).trim() !== "" && Number.isFinite(Number(value));
const optionalNumber = (value) => numeric(value) ? Number(value) : null;
export function validDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function defaultBenchmark(symbol) {
  if (!marketFor(symbol)) throw invalid();
  if (/^(4|8|92)/.test(symbol)) return "bj899050";
  if (symbol.startsWith("68")) return "sh000688";
  if (symbol.startsWith("30")) return "sz399006";
  return symbol.startsWith("60") ? "sh000001" : "sz399001";
}

async function getJson(url, fetchImpl) {
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(12000), redirect: "error",
    headers: { Accept: "application/json", Referer: "https://money.finance.sina.com.cn/moneyflow/" },
  });
  if (!response.ok) throw invalid();
  return response.json();
}

export function parseFundFlow(payload, symbol) {
  if (!marketFor(symbol) || !Array.isArray(payload) || !payload.length) throw invalid();
  const unique = new Map();
  for (const row of payload) {
    if (!validDay(row?.opendate) || !numeric(row.r0_net) || !numeric(row.netamount) ||
        !numeric(row.r0_ratio) || Math.abs(Number(row.r0_ratio)) > 1) throw invalid();
    unique.set(row.opendate, {
      date: row.opendate, mainNet: Number(row.r0_net), totalNet: Number(row.netamount),
      mainRatio: Number(row.r0_ratio) * 100,
    });
  }
  const bars = [...unique.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-60);
  const sum = (count) => bars.length >= count ? Number(bars.slice(-count).reduce((value, bar) => value + bar.mainNet, 0).toFixed(2)) : null;
  return {
    symbol, source: "sina", sourceName: "新浪财经", amountUnit: "元", ratioUnit: "%",
    asOf: bars.at(-1).date, bars,
    summary: { latestMainNet: bars.at(-1).mainNet, mainRatio: bars.at(-1).mainRatio, net5: sum(5), net20: sum(20) },
    methodology: "主力净流入采用新浪 r0_net，净流入率采用 r0_ratio。资金为数据商按成交单分类估算，不代表账户级资金进出，不能据此识别投资者身份。",
  };
}

export async function fetchFundFlow(symbol, { fetchImpl = fetch } = {}) {
  const market = marketFor(symbol);
  if (!market) throw invalid();
  const url = new URL("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_qsfx_zjlrqs");
  url.search = new URLSearchParams({ daima: `${market.prefix}${symbol}`, page: "1", num: "60", sort: "opendate", asc: "0" });
  return parseFundFlow(await getJson(url, fetchImpl), symbol);
}

export function parseBenchmark(payload, key) {
  if (!Object.hasOwn(benchmarks, key)) throw invalid();
  const data = payload?.data?.[key];
  const quote = data?.qt?.[key];
  if (payload?.code !== 0 || !Array.isArray(quote) || quote[2] !== key.slice(2) || !Array.isArray(data.day)) throw invalid();
  const klines = data.day.map((row) => {
    if (!Array.isArray(row) || row.length < 6) throw invalid();
    return [...row.slice(0, 6), ""].join(",");
  });
  const result = parseKlines({ rc: 0, data: { code: key.slice(2), name: benchmarks[key], klines } }, key.slice(2), "daily", "none", { allowMissingAmount: true });
  return { key, name: benchmarks[key], source: "tencent", sourceName: "腾讯财经", adjustment: "none", bars: result.bars };
}

export async function fetchBenchmark(key, { fetchImpl = fetch } = {}) {
  if (!Object.hasOwn(benchmarks, key)) throw invalid();
  const url = new URL("https://web.ifzq.gtimg.cn/appstock/app/fqkline/get");
  url.searchParams.set("param", `${key},day,,,500,`);
  return parseBenchmark(await getJson(url, fetchImpl), key);
}

export function parseSectors(payload) {
  if (!Array.isArray(payload) || !payload.length) throw invalid();
  const unique = new Map();
  for (const row of payload) {
    if (!/^new_[a-z0-9_]{1,30}$/.test(row?.category ?? "") || typeof row.name !== "string" ||
        !row.name.trim() || row.name.length > 40 || !numeric(row.avg_changeratio) || !numeric(row.netamount)) throw invalid();
    const leaderRate = optionalNumber(row.ts_changeratio);
    unique.set(row.category, {
      id: row.category, name: row.name.trim(), changePercent: Number(row.avg_changeratio) * 100,
      netInflow: Number(row.netamount),
      leader: typeof row.ts_name === "string" && row.ts_name.trim() && /^(sh|sz|bj)\d{6}$/.test(row.ts_symbol ?? "") ? {
        name: row.ts_name.trim().slice(0, 40), symbol: row.ts_symbol.slice(2),
        changePercent: leaderRate === null ? null : leaderRate * 100,
      } : null,
    });
  }
  return {
    source: "sina", sourceName: "新浪财经", asOf: null, sectors: [...unique.values()],
    warning: "行业分类与涨跌幅采用新浪板块口径。源端未提供交易日期，以下为抓取时的最近可用快照，不能确认与个股行情同日。板块净流入与个股主力净流入口径不同。",
  };
}

export async function fetchSectors({ fetchImpl = fetch } = {}) {
  const url = new URL("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/MoneyFlow.ssl_bkzj_bk");
  url.search = new URLSearchParams({ fenlei: "0", page: "1", num: "100", sort: "netamount", asc: "0" });
  return parseSectors(await getJson(url, fetchImpl));
}
