import test from "node:test";
import assert from "node:assert/strict";
import { createHotspotHandler } from "./hotspots.js";

function response() {
  return {
    statusCode: null, body: null, headers: {},
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    set(name, value) { this.headers[name] = value; return this; },
  };
}

async function query(handler, url, method = "GET") {
  const res = response();
  await handler({ method, url, originalUrl: url }, res);
  return res;
}

const payload = () => ({ results: [
  { title: "比亚迪最新销量", url: "https://news.example.com/byd", content: " 比亚迪销量持续增长。 ", published_date: "2026-12-10T03:00:00Z" },
  { title: "Malformed", url: "javascript:alert(1)", content: "unsafe" },
] });

test("returns cleaned search results and caches for 60 seconds", async () => {
  let now = 1000;
  let calls = 0;
  const handler = createHotspotHandler({ apiKey: () => "test-key", clock: () => now, fetchImpl: async (url, options) => {
    calls += 1;
    assert.equal(url, "https://api.tavily.com/search");
    assert.equal(options.headers["Content-Type"], "application/json");
    const request = JSON.parse(options.body);
    assert.match(request.query, /比亚迪/);
    assert.equal(request.time_range, "week");
    assert.equal(request.max_results, 6);
    return { ok: true, json: async () => payload() };
  } });
  const first = await query(handler, "/api/hotspots?symbol=002594&name=%E6%AF%94%E4%BA%9A%E8%BF%AA");
  assert.equal(first.statusCode, 200);
  assert.equal(first.body.results.length, 1);
  assert.equal(first.body.results[0].source, "news.example.com");
  assert.equal(first.body.results[0].summary, "比亚迪销量持续增长。");
  await query(handler, "/api/hotspots?symbol=002594&name=%E6%AF%94%E4%BA%9A%E8%BF%AA");
  assert.equal(calls, 1);
  now += 60_000;
  await query(handler, "/api/hotspots?symbol=002594&name=%E6%AF%94%E4%BA%9A%E8%BF%AA");
  assert.equal(calls, 2);
});

test("validates requests, reports missing key and returns safe upstream errors", async () => {
  const missing = await query(createHotspotHandler({ apiKey: () => "" }), "/api/hotspots?symbol=002594&name=%E6%AF%94%E4%BA%9A%E8%BF%AA");
  assert.equal(missing.statusCode, 503);
  assert.match(missing.body.message, /TAVILY_API_KEY/);

  const invalid = await query(createHotspotHandler(), "/api/hotspots?symbol=2&name=x");
  assert.equal(invalid.statusCode, 400);

  const method = await query(createHotspotHandler(), "/api/hotspots", "POST");
  assert.equal(method.statusCode, 405);
  assert.equal(method.headers.Allow, "GET");

  const upstream = await query(createHotspotHandler({ apiKey: () => "test-key", fetchImpl: async () => ({ ok: false, status: 401 }) }),
    "/api/hotspots?symbol=002594&name=%E6%AF%94%E4%BA%9A%E8%BF%AA");
  assert.equal(upstream.statusCode, 502);
  assert.match(upstream.body.message, /密钥无效/);
});

test("merges simultaneous searches for the same stock", async () => {
  let calls = 0;
  const handler = createHotspotHandler({ apiKey: () => "test-key", fetchImpl: async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { ok: true, json: async () => payload() };
  } });
  const url = "/api/hotspots?symbol=002594&name=%E6%AF%94%E4%BA%9A%E8%BF%AA";
  const [left, right] = await Promise.all([query(handler, url), query(handler, url)]);
  assert.equal(calls, 1);
  assert.deepEqual(left.body, right.body);
});
