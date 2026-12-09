import { stocks } from "./stocks.js";
import { fetchMarketQuote, marketFor } from "../server/market-data.js";

const normalize = (value) => value.normalize("NFKC").toLowerCase().replace(/[\s.·_-]+/g, "");
const inputError = (message, status = 400) => Object.assign(new Error(message), { status });

async function findCompanies(query) {
  const source = await import("../server/cninfo.js");
  return source.findCompanies(query);
}

export function createQuoteHandler({ fetchQuote = fetchMarketQuote, findCompany = findCompanies, clock = Date.now } = {}) {
  const cache = new Map();
  const active = new Map();

  async function resolveSymbol(value) {
    const query = normalize(value);
    const local = stocks.filter((stock) => [stock.name, ...stock.aliases].some((name) => normalize(name) === query));
    if (local.length === 1) return local[0].symbol;
    const matches = local.length ? local : await findCompany(value);
    const exact = matches.filter((company) => normalize(company.name) === query);
    if (exact.length === 1) return exact[0].symbol ?? exact[0].code;
    if (matches.length === 1) return matches[0].symbol ?? matches[0].code;
    if (!matches.length) throw inputError("未找到该公司，请使用六位股票代码或完整公司名称查询。", 404);
    const names = matches.slice(0, 5).map((company) => `${company.name}（${company.symbol ?? company.code}）`).join("、");
    throw inputError(`匹配到多个公司：${names}。请使用六位股票代码查询。`, 422);
  }

  async function load(symbol) {
    const cached = cache.get(symbol);
    if (cached && clock() - cached.time < 30000) return cached.data;
    if (active.has(symbol)) return active.get(symbol);
    const request = (async () => {
      const result = await fetchQuote(symbol);
      const time = clock();
      const data = {
        ...result,
        sector: stocks.find((stock) => stock.symbol === symbol)?.sector ?? "未提供",
        fetchedAt: new Date(time).toISOString(),
      };
      cache.delete(symbol);
      cache.set(symbol, { data, time });
      if (cache.size > 100) cache.delete(cache.keys().next().value);
      return data;
    })();
    active.set(symbol, request);
    try {
      return await request;
    } finally {
      active.delete(symbol);
    }
  }

  return async function quote(req, res) {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    function send(status, payload) {
      res.statusCode = status;
      res.end(JSON.stringify(payload));
    }
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return send(405, { message: "请使用 GET 请求。" });
    }
    try {
      const params = new URL(req.url, "http://localhost").searchParams;
      const byName = params.has("name");
      const field = byName ? "name" : "symbol";
      const value = (params.get(field) ?? "").trim();
      if (byName && params.has("symbol")) throw inputError("请按股票代码或名称查询。");
      if (params.getAll(field).length !== 1 || !value || Array.from(value).length > 80 || /\p{Cc}/u.test(value)) {
        throw inputError(byName ? "请输入不超过 80 个字符的股票名称。" : "请输入 6 位数字 A 股代码。");
      }
      if (!byName && !/^\d{6}$/.test(value)) throw inputError("请输入 6 位数字 A 股代码。");
      const symbol = byName ? await resolveSymbol(value) : value;
      if (!marketFor(symbol)) throw inputError("请输入沪、深或北交所 A 股股票代码。", 400);
      return send(200, await load(symbol));
    } catch (error) {
      const status = error.status ?? 502;
      if (status >= 500) console.error("Market data request:", error.message);
      return send(status, { message: status >= 500 ? "行情源暂时无法提供有效数据，请稍后重试。" : error.message });
    }
  };
}

export default createQuoteHandler();
