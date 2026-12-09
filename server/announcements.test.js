import test from "node:test";
import assert from "node:assert/strict";
import { createAnnouncementHandler } from "./announcements.js";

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
      if (existing) return existing.parseStatus;
      rows.push({ ...item, excerpt: null, parseStatus: "pending" });
      return "pending";
    },
    async saveText(item, parsed) {
      const row = rows.find((candidate) => candidate.id === item.id);
      Object.assign(row, { excerpt: parsed.excerpt ?? null, parseStatus: parsed.status });
    },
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
        return { status: "ready", excerpt: "证券代码：600519 公告正文" };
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