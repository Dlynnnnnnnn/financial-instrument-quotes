import { cleaningVersion, findCompanies, searchAnnouncements, extractAnnouncement } from "./cninfo.js";
import { stocks } from "../api/stocks.js";

const maxDays = 90;
const cacheMinutes = 30;
const maxPdfPerRequest = 5;
const active = new Map();

function normalize(value) {
  return value.normalize("NFKC").toLowerCase().replace(/[\s.·_-]+/g, "").trim();
}

function dateParam(value, field) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw Object.assign(new Error(`请提供有效的${field}日期。`), { status: 400 });
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw Object.assign(new Error(`请提供有效的${field}日期。`), { status: 400 });
  }
  return date;
}

function resolveMode(mode, query) {
  if (mode !== "company" && mode !== "keyword") {
    throw Object.assign(new Error("请选择按股票查询或按标题关键词查询。"), { status: 400 });
  }
  if (!query || Array.from(query).length > 80) {
    throw Object.assign(new Error("请输入不超过 80 个字符的股票名称或关键词。"), { status: 400 });
  }
  if (/\p{Cc}/u.test(query)) {
    throw Object.assign(new Error("输入中包含不可用字符。"), { status: 400 });
  }
  return mode;
}

async function resolveCompany(query, findCompany = findCompanies) {
  const normalized = normalize(query);
  const local = stocks.flatMap((stock) => [[stock.symbol, stock.symbol], [stock.name, stock.symbol], ...stock.aliases.map((alias) => [alias, stock.symbol])])
    .find(([alias]) => normalize(alias) === normalized);
  const lookup = local?.[1] ?? query;
  const matches = await findCompany(lookup);
  const exact = matches.filter((company) => normalize(company.code) === normalized || normalize(company.name) === normalized);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw Object.assign(new Error("公司名称对应多个结果，请改用六位股票代码查询。"), { status: 422 });
  }
  if (local) {
    const bySymbol = matches.find((company) => company.code === local[1]);
    if (bySymbol) return bySymbol;
  }
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    const names = matches.slice(0, 5).map(({ code, name }) => `${name}（${code}）`).join("、");
    throw Object.assign(new Error(`匹配到多个公司：${names}。请使用六位股票代码或更完整的公司名称。`), { status: 422 });
  }
  throw Object.assign(new Error("未能在巨潮资讯网识别该股票，请检查代码或使用上市公司全名。"), { status: 404 });
}

export function createAnnouncementHandler({ store, source = { findCompanies, searchAnnouncements, extractAnnouncement }, clock = () => new Date() }) {
  const parsing = new Map();
  async function parse(item) {
    const key = `${item.id}:${item.url}`;
    if (!parsing.has(key)) {
      const task = (async () => {
        let parsed;
        try {
          parsed = await source.extractAnnouncement(item.url);
        } catch (error) {
          parsed = { status: "unavailable" };
          console.warn("Announcement PDF extraction failed:", error.message);
        }
        await store.saveText(item, parsed, cleaningVersion);
      })().finally(() => parsing.delete(key));
      parsing.set(key, task);
    }
    await parsing.get(key);
  }

  return async function announcements(req, res) {
    const send = (status, value) => res.status(status).json(value);
    if (req.method !== "GET") {
      res.set("Allow", "GET");
      return send(405, { message: "请使用 GET 请求。" });
    }
    if (!store.enabled) {
      return send(503, { message: "公告数据库尚未配置。请为服务设置持久化 PostgreSQL 的 DATABASE_URL 后重试。" });
    }
    try {
      const params = new URL(req.originalUrl ?? req.url, "http://localhost").searchParams;
      if (params.has("id")) {
        const ids = params.getAll("id");
        if (ids.length !== 1 || !/^\d{1,40}$/.test(ids[0])) {
          return send(400, { message: "公告编号无效。" });
        }
        let item = await store.getById(ids[0]);
        if (item && (item.parseStatus === "pending" ||
            (item.parseStatus === "ready" && item.cleaningVersion < cleaningVersion))) {
          await parse(item);
          item = await store.getById(ids[0]);
        }
        return item ? send(200, item) : send(404, { message: "未找到该公告。" });
      }
      const mode = resolveMode(params.get("mode"), (params.get("query") ?? "").trim());
      if (params.getAll("mode").length !== 1 || params.getAll("query").length !== 1) {
        return send(400, { message: "请提供唯一的查询方式和查询内容。" });
      }
      const from = dateParam(params.get("from"), "开始");
      const to = dateParam(params.get("to"), "结束");
      if (from > to) return send(400, { message: "开始日期不能晚于结束日期。" });
      if ((to - from) / 86_400_000 > maxDays) {
        return send(400, { message: "日期范围不能超过 90 天。" });
      }
      const page = Number(params.get("page") ?? 1);
      if (!Number.isInteger(page) || page < 1 || page > 100) return send(400, { message: "页码无效。" });
      const query = params.get("query").trim();
      const fromText = params.get("from");
      const toText = params.get("to");
      const keyword = mode === "keyword" ? query : "";
      const companies = mode === "company" ? await resolveCompany(query, source.findCompanies) : null;
      const symbol = companies?.code ?? null;
      const cacheKey = `${mode}:${symbol ?? normalize(keyword)}:${fromText}:${toText}`;
      const filter = { symbol, keyword, from: fromText, to: toText, page };
      let warning;
      let fetchState = await store.getFetch(cacheKey);
      const lastSuccess = fetchState?.succeeded_at ? new Date(fetchState.succeeded_at) : null;
      const isFresh = lastSuccess && clock() - lastSuccess < cacheMinutes * 60_000;
      if (!isFresh) {
        if (!active.has(cacheKey)) {
          const refresh = (async () => {
            try {
              const items = await source.searchAnnouncements({ company: companies, keyword, from: fromText, to: toText });
              let parsed = 0;
              for (const item of items) {
                const saved = await store.saveMetadata(item);
                const status = typeof saved === "string" ? saved : saved.parseStatus;
                const version = typeof saved === "string" ? 0 : saved.cleaningVersion;
                if (parsed >= maxPdfPerRequest || (status === "ready" && version >= cleaningVersion)) continue;
                parsed += 1;
                await parse(item);
              }
              await store.saveFetch(cacheKey, { symbol, keyword }, items.length);
            } catch (error) {
              const safeMessage = /^CNINFO HTTP \d+$/.test(error.message) ? error.message : "上游公告服务暂时不可用。";
              await store.saveFetch(cacheKey, { symbol, keyword }, null, safeMessage);
              console.warn("Announcement refresh failed:", error.message);
            }
          })().finally(() => active.delete(cacheKey));
          active.set(cacheKey, refresh);
        }
        await active.get(cacheKey);
        fetchState = await store.getFetch(cacheKey);
        if (fetchState?.error && !fetchState?.succeeded_at) throw Object.assign(new Error(fetchState.error), { status: 502 });
        if (fetchState?.error) warning = "上游暂时不可用，以下为已保存数据。";
      }
      const result = await store.list(filter);
      return send(200, {
        mode, query, company: companies ? { symbol: companies.code, name: companies.name } : null,
        items: result.items, page, hasMore: result.hasMore,
        fetchedAt: fetchState?.succeeded_at ?? null, warning,
        note: mode === "keyword" ? "关键词检索范围：公告标题。" : "正文显示 PDF 可提取文本，扫描版或暂不可解析的附件可查看原公告。",
      });
    } catch (error) {
      const status = [400, 404, 422, 502].includes(error.status) ? error.status : 502;
      if (status === 502) console.error("Announcement query failed:", error.message);
      return send(status, { message: error.message || "公告查询暂时失败。" });
    }
  };
}
