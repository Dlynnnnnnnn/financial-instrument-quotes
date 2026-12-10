import test from "node:test";
import assert from "node:assert/strict";
import { createAnnouncementHandler } from "./announcements.js";
import { cleanAnnouncementPages } from "./cninfo.js";

function request(url, method = "GET") {
  return { method, url, originalUrl: url };
}

function response() {
  return {
    statusCode: null,
    body: null,
    headers: {},
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    set(name, value) { this.headers[name] = value; return this; },
  };
}

function memoryStore() {
  const fetches = new Map();
  const rows = [];
  return {
    enabled: true,
    rows,
    fetches,
    async getFetch(key) { return fetches.get(key) ?? null; },
    async saveFetch(key, details, count, error = null) {
      const previous = fetches.get(key);
      fetches.set(key, {
        resolved_symbol: details.symbol,
        keyword: details.keyword,
        result_count: count,
        error,
        succeeded_at: error ? previous?.succeeded_at ?? null : "2026-12-09T00:45:00.000Z",
      });
    },
    async saveMetadata(item) {
      const existing = rows.find((row) => row.id === item.id);
      if (existing) return { parseStatus: existing.parseStatus, cleaningVersion: existing.cleaningVersion ?? 0 };
      rows.push({ ...item, excerpt: null, parseStatus: "pending", cleaningVersion: 1 });
      return { parseStatus: "pending", cleaningVersion: 0 };
    },
    async saveText(item, parsed, cleaningVersion) {
      const row = rows.find((candidate) => candidate.id === item.id);
      if (row.parseStatus === "ready" && parsed.status !== "ready") return;
      Object.assign(row, { bodyText: parsed.body ?? null, excerpt: parsed.excerpt ?? null, parseStatus: parsed.status, cleaningVersion });
    },
    async getById(id) { return rows.find((row) => row.id === id) ?? null; },
    async list() {
      return { items: rows, hasMore: false };
    },
  };
}

test("queries CNINFO announcements, extracts text and returns saved rows", async () => {
  const store = memoryStore();
  const calls = { companies: 0, search: 0, extract: 0 };
  const handler = createAnnouncementHandler({
    store,
    clock: () => new Date("2026-12-09T01:00:00.000Z"),
    source: {
      async findCompanies(query) {
        calls.companies += 1;
        assert.equal(query, "600519");
        return [{ code: "600519", orgId: "gshk0000001", name: "贵州茅台" }];
      },
      async searchAnnouncements({ company, from, to }) {
        calls.search += 1;
        assert.deepEqual(company, { code: "600519", orgId: "gshk0000001", name: "贵州茅台" });
        assert.equal(from, "2026-12-01");
        assert.equal(to, "2026-12-09");
        return [{
          id: "1001", symbol: "600519", company: "贵州茅台", title: "年度报告提示性公告",
          publishedAt: "2026-12-08T08:00:00.000Z", url: "https://static.cninfo.com.cn/finalpage/2026-12-08/1001.PDF",
        }];
      },
      async extractAnnouncement(url) {
        calls.extract += 1;
        assert.match(url, /1001\.PDF$/);
        return { status: "ready", body: "证券代码：600519\n公告正文", excerpt: "证券代码：600519 公告正文" };
      },
    },
  });

  const res = response();
  await handler(request("/api/announcements?mode=company&query=600519&from=2026-12-01&to=2026-12-09"), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.company.symbol, "600519");
  assert.equal(res.body.items[0].excerpt, "证券代码：600519 公告正文");
  assert.equal(res.body.items[0].parseStatus, "ready");
  assert.deepEqual(calls, { companies: 1, search: 1, extract: 1 });

  const detail = response();
  await handler(request("/api/announcements?id=1001"), detail);
  assert.equal(detail.statusCode, 200);
  assert.equal(detail.body.bodyText, "证券代码：600519\n公告正文");

  const missing = response();
  await handler(request("/api/announcements?id=9999"), missing);
  assert.equal(missing.statusCode, 404);

  const invalid = response();
  await handler(request("/api/announcements?id=bad"), invalid);
  assert.equal(invalid.statusCode, 400);

  const cached = response();
  await handler(request("/api/announcements?mode=company&query=600519&from=2026-12-01&to=2026-12-09"), cached);
  assert.equal(cached.statusCode, 200);
  assert.deepEqual(calls, { companies: 2, search: 1, extract: 1 });
});

test("rejects unsupported methods and date ranges before fetching", async () => {
  const store = memoryStore();
  const handler = createAnnouncementHandler({
    store,
    source: { findCompanies: async () => [], searchAnnouncements: async () => [], extractAnnouncement: async () => ({ status: "no_text" }) },
  });

  const methodResponse = response();
  await handler(request("/api/announcements?mode=keyword&query=回购&from=2026-12-01&to=2026-12-09", "POST"), methodResponse);
  assert.equal(methodResponse.statusCode, 405);
  assert.equal(methodResponse.headers.Allow, "GET");

  const dateResponse = response();
  await handler(request("/api/announcements?mode=keyword&query=回购&from=2026-01-01&to=2026-04-10"), dateResponse);
  assert.equal(dateResponse.statusCode, 400);
  assert.match(dateResponse.body.message, /90 天/);
});

test("reports a missing production database explicitly", async () => {
  const handler = createAnnouncementHandler({ store: { enabled: false } });
  const res = response();
  await handler(request("/api/announcements?mode=keyword&query=回购&from=2026-12-01&to=2026-12-09"), res);
  assert.equal(res.statusCode, 503);
  assert.match(res.body.message, /DATABASE_URL/);
});

test("cleans PDF text while preserving paragraphs and removes repeated page edges", () => {
  const cleaned = cleanAnnouncementPages([
    "证券股份有限公司\n第一章 公司概况\n公司　名称：甲​公司。\n第 1 页",
    "证券股份有限公司\n公司名称：甲公司。\n第 2 页",
  ]);
  assert.equal(cleaned, "证券股份有限公司\n第一章 公司概况\n公司 名称：甲公司。\n\n公司名称：甲公司。");
  const repeated = cleanAnnouncementPages([
    "某某股份有限公司\nv第 1 頁 共 3 頁 1.2.1\n第一章 公司概况\n这是第一段公告正文内容。\n第 1 页",
    "某某股份有限公司\nv第 2 頁 共 3 頁 1.2.1\n这是第二段公告正文内容。\n第 2 页",
    "某某股份有限公司\nv第 3 頁 共 3 頁 1.2.1\nFF301 FF301 正文中的映射乱码被移除。\n第 3 页",
  ]);
  assert.equal(repeated, "某某股份有限公司\n第一章 公司概况\n这是第一段公告正文内容。\n\n这是第二段公告正文内容。\n\n正文中的映射乱码被移除。");
});

test("upgrades previously archived text when opening its detail", async () => {
  const store = memoryStore();
  store.rows.push({ id: "1001", url: "https://static.cninfo.com.cn/finalpage/1001.PDF",
    bodyText: "旧正文", parseStatus: "ready", cleaningVersion: 1 });
  let attempts = 0;
  const handler = createAnnouncementHandler({ store, source: {
    async extractAnnouncement() {
      attempts += 1;
      return attempts === 1 ? { status: "no_text" } : { status: "ready", body: "新正文" };
    },
  } });
  for (const expected of ["旧正文", "新正文", "新正文"]) {
    const res = response();
    await handler(request("/api/announcements?id=1001"), res);
    assert.equal(res.body.bodyText, expected);
  }
  assert.equal(attempts, 2);
});
