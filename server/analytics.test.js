import test from "node:test";
import assert from "node:assert/strict";
import { benchmarks, defaultBenchmark, fetchBenchmark, fetchFundFlow, fetchSectors, parseBenchmark, parseFundFlow, parseSectors } from "./analytics-sources.js";
import { buildComparison, createComparisonHandler, createFundFlowHandler, createSectorHandler } from "./analytics.js";
import { createComparisonOptions, createFlowOptions } from "../src/insight-chart-options.js";

const day = (index) => new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10);
function flowRows(count = 60) {
  return Array.from({ length: count }, (_, index) => ({ opendate: day(index), r0_net: String(index % 2 ? -10000 : 30000), netamount: "0", r0_ratio: index % 2 ? "-0.2" : "0.1" }));
}
function stock(count = 140) {
  return { symbol: "002594", name: "比亚迪", sourceName: "测试源", adjustment: "qfq",
    bars: Array.from({ length: count }, (_, index) => ({ date: day(index), close: 10 + index })) };
}
const indexSeries = (key = "sh000300", count = 140) => ({ ...stock(count), key, name: benchmarks[key], sourceName: "腾讯财经", adjustment: "none" });
function benchmarkPayload(key = "sh000300", rows = [["2026-12-17", "10", "11", "12", "9", "100"]]) {
  return { code: 0, data: { [key]: { qt: { [key]: ["1", benchmarks[key], key.slice(2)] }, day: rows } } };
}
const sectorRows = () => [{ category: "new_qczz", name: "汽车制造", avg_changeratio: "0.02", netamount: "-100000000", ts_symbol: "sz002594", ts_name: "比亚迪", ts_changeratio: "0.1" }];
async function query(handler, path = "?symbol=002594", method = "GET") {
  const res = { code: 0, headers: {}, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await handler({ url: `/api/test${path}`, method }, res);
  return res;
}

test("fund flow parses real source units, percentages, ordering, deduplication and cumulative windows", () => {
  const rows = flowRows();
  const result = parseFundFlow([...rows].reverse().concat(rows[0]), "002594");
  assert.equal(result.bars.length, 60);
  assert.equal(result.bars[0].date, day(0));
  assert.equal(result.bars[0].totalNet, 0);
  assert.equal(result.bars[0].mainRatio, 10);
  assert.equal(result.bars[1].mainRatio, -20);
  assert.equal(result.summary.latestMainNet, -10000);
  assert.equal(result.summary.net5, 30000);
  assert.equal(result.summary.net20, 200000);
  assert.equal(result.amountUnit, "元");
  assert.equal(result.source, "sina");
});

test("short fund histories retain missing cumulative values and limit large responses to sixty days", () => {
  const result = parseFundFlow(flowRows(2), "600519");
  assert.equal(result.summary.net5, null);
  assert.equal(result.summary.net20, null);
  assert.equal(parseFundFlow(flowRows(80), "600519").bars.length, 60);
});

test("fund parser rejects empty, malformed, impossible dates, missing and non-finite fields", () => {
  for (const rows of [null, [], {}, [{ ...flowRows(1)[0], opendate: "2026-02-30" }],
    [{ ...flowRows(1)[0], r0_net: "" }], [{ ...flowRows(1)[0], netamount: null }],
    [{ ...flowRows(1)[0], r0_ratio: "Infinity" }], [{ ...flowRows(1)[0], r0_ratio: "1.01" }]]) {
    assert.throws(() => parseFundFlow(rows, "002594"));
  }
  assert.throws(() => parseFundFlow(flowRows(), "sh000300"));
});

test("source requests are bounded, use fixed hosts and pass exchange-prefixed symbols", async () => {
  const calls = [];
  await fetchFundFlow("002594", { fetchImpl: async (url, options) => {
    calls.push(new URL(url));
    assert.ok(options.signal);
    assert.equal(options.redirect, "error");
    return { ok: true, json: async () => flowRows() };
  } });
  assert.equal(calls[0].hostname, "vip.stock.finance.sina.com.cn");
  assert.equal(calls[0].searchParams.get("daima"), "sz002594");
  assert.equal(calls[0].searchParams.get("num"), "60");
  await fetchBenchmark("sh000300", { fetchImpl: async (url) => {
    calls.push(new URL(url)); return { ok: true, json: async () => benchmarkPayload() };
  } });
  assert.equal(calls[1].hostname, "web.ifzq.gtimg.cn");
  assert.equal(calls[1].searchParams.get("param"), "sh000300,day,,,500,");
  await fetchSectors({ fetchImpl: async (url) => {
    assert.equal(new URL(url).searchParams.get("num"), "100");
    return { ok: true, json: async () => sectorRows() };
  } });
});

test("source errors propagate and unsupported keys are rejected before network access", async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return { ok: false }; };
  await assert.rejects(fetchFundFlow("002594", { fetchImpl }));
  await assert.rejects(fetchBenchmark("sh000300", { fetchImpl }));
  await assert.rejects(fetchSectors({ fetchImpl }));
  assert.equal(calls, 3);
  await assert.rejects(fetchFundFlow("file:///secret", { fetchImpl }));
  await assert.rejects(fetchBenchmark("https://example.com", { fetchImpl }));
  assert.equal(calls, 3);
});

test("benchmark parser validates identity and OHLC and preserves missing amount", () => {
  const result = parseBenchmark(benchmarkPayload(), "sh000300");
  assert.equal(result.bars[0].close, 11);
  assert.equal(result.bars[0].amount, null);
  assert.equal(result.adjustment, "none");
  assert.throws(() => parseBenchmark(benchmarkPayload(), "sz399001"));
  assert.throws(() => parseBenchmark(benchmarkPayload("sh000300", [["2026-12-17", 10, 11, 9, 8, 100]]), "sh000300"));
  assert.throws(() => parseBenchmark(benchmarkPayload(), "sh600519"));
});

test("automatic benchmark selection covers Shanghai, Shenzhen, ChiNext, STAR and Beijing", () => {
  for (const [symbol, key] of [["600519", "sh000001"], ["002594", "sz399001"], ["300750", "sz399006"], ["688981", "sh000688"], ["920002", "bj899050"]]) assert.equal(defaultBenchmark(symbol), key);
  assert.throws(() => defaultBenchmark("123456"));
});

test("sector snapshots convert ratios, keep an unknown source date and sanitize optional leader fields", () => {
  const result = parseSectors(sectorRows());
  assert.equal(result.asOf, null);
  assert.equal(result.sectors[0].changePercent, 2);
  assert.equal(result.sectors[0].leader.changePercent, 10);
  assert.equal(result.sectors[0].netInflow, -1e8);
  assert.match(result.warning, /未提供交易日期/);
  assert.equal(parseSectors([{ ...sectorRows()[0], ts_symbol: "javascript:alert(1)" }]).sectors[0].leader, null);
  assert.equal(parseSectors([{ ...sectorRows()[0], ts_changeratio: "--" }]).sectors[0].leader.changePercent, null);
  assert.equal(parseSectors([...sectorRows(), ...sectorRows()]).sectors.length, 1);
});

test("sector parser rejects malformed names, identifiers and numeric values", () => {
  for (const payload of [[], null, [{ ...sectorRows()[0], category: "../../test" }], [{ ...sectorRows()[0], name: "" }], [{ ...sectorRows()[0], avg_changeratio: "" }], [{ ...sectorRows()[0], netamount: "NaN" }]]) assert.throws(() => parseSectors(payload));
});

test("comparison aligns common dates before clipping and computes same-base returns and excess percentage points", () => {
  const input = stock(100);
  const market = indexSeries("sh000300", 99);
  market.bars = market.bars.filter((_, i) => i !== 80).map((bar) => ({ ...bar, close: bar.close * 2 }));
  const board = indexSeries("sz399001", 95);
  const result = buildComparison(input, [market, board], 20);
  assert.equal(result.count, 20);
  assert.equal(result.asOf, day(94));
  assert.ok(!result.series[0].points.some((point) => point.date === day(80)));
  for (const item of result.series) {
    assert.equal(item.points[0].normalized, 100);
    assert.deepEqual(item.points.map((point) => point.date), result.series[0].points.map((point) => point.date));
  }
  assert.equal(result.excessReturn, 0);
  assert.equal(result.base, 100);
  assert.equal(result.series[0].points.at(-1).close, 104);
});

test("comparison explains insufficient board history without inventing observations", () => {
  const result = buildComparison(stock(10), [indexSeries("sh000300", 10), indexSeries("bj899050", 1)], 60);
  assert.equal(result.series.length, 2);
  assert.equal(result.count, 10);
  assert.match(result.warning, /北证50历史数据不足/);
  assert.match(result.warning, /少于所选60个/);
  const noOverlap = indexSeries("sh000688", 2);
  noOverlap.bars = [{ date: "2020-01-01", close: 10 }, { date: "2020-01-02", close: 11 }];
  assert.equal(buildComparison(stock(), [indexSeries(), noOverlap], 20).series.length, 2);
});

test("comparison requires an actual market benchmark with sufficient common history", () => {
  assert.throws(() => buildComparison(stock(), [], 20));
  assert.throws(() => buildComparison(stock(), [indexSeries("sh000300", 1)], 20));
  const market = indexSeries("sh000300", 2);
  market.bars = [{ date: "2020-01-01", close: 10 }, { date: "2020-01-02", close: 11 }];
  assert.throws(() => buildComparison(stock(), [market], 20));
});

test("fund endpoint merges concurrent requests, caches sixty seconds, bypasses on refresh and then expires", async () => {
  let calls = 0, now = 0, resolve;
  const gate = new Promise((done) => { resolve = done; });
  const handler = createFundFlowHandler({ clock: () => now, fetchFlow: async () => { calls++; await gate; return parseFundFlow(flowRows(), "002594"); } });
  const first = query(handler), second = query(handler);
  resolve();
  const responses = await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.equal(responses[0].code, 200);
  assert.equal(responses[0].headers["Cache-Control"], "no-store");
  assert.equal((await query(handler)).body.cached, true);
  assert.equal(calls, 1);
  assert.equal((await query(handler, "?symbol=002594&refresh=1")).body.cached, false);
  assert.equal(calls, 2);
  now = 60_001;
  await query(handler);
  assert.equal(calls, 3);
});

test("fund endpoint validates duplicate parameters, symbols, methods and refresh before upstream calls", async () => {
  let calls = 0;
  const handler = createFundFlowHandler({ fetchFlow: async () => { calls++; } });
  for (const path of ["", "?symbol=123456", "?symbol=002594&symbol=600519", "?symbol=002594&refresh=0", "?symbol=002594&refresh=1&refresh=1"]) assert.equal((await query(handler, path)).code, 400);
  const result = await query(handler, "?symbol=002594", "POST");
  assert.equal(result.code, 405);
  assert.equal(result.headers.Allow, "GET");
  assert.equal(calls, 0);
});

test("failed analytics requests return safe errors, contain no fake bars and allow subsequent retries", async () => {
  let calls = 0;
  const handler = createFundFlowHandler({ fetchFlow: async () => { if (calls++ === 0) throw new Error("secret upstream detail"); return parseFundFlow(flowRows(), "002594"); } });
  const failed = await query(handler);
  assert.equal(failed.code, 502);
  assert.equal(failed.body.bars, undefined);
  assert.ok(!JSON.stringify(failed.body).includes("secret"));
  assert.equal((await query(handler)).code, 200);
});

test("comparison endpoint selects board automatically, permits manual selection and caches fifteen minutes", async () => {
  let now = 0, calls = 0;
  const requested = [];
  const handler = createComparisonHandler({ clock: () => now, fetchStock: async (symbol, options) => { calls++; assert.equal(options.adjustment, "qfq"); return stock(); },
    fetchIndex: async (key) => { requested.push(key); return indexSeries(key); } });
  assert.equal((await query(handler)).body.benchmark, "sz399001");
  assert.deepEqual(requested, ["sh000300", "sz399001"]);
  assert.equal((await query(handler)).body.cached, true);
  assert.equal(calls, 1);
  now = 900_001;
  assert.equal((await query(handler)).body.cached, false);
  const single = await query(handler, "?symbol=002594&benchmark=sh000300&period=120");
  assert.equal(single.body.series.length, 2);
  assert.equal(single.body.count, 120);
});

test("comparison endpoint handles optional benchmark failures independently and rejects malformed filters", async () => {
  let calls = 0;
  const handler = createComparisonHandler({ fetchStock: async () => { calls++; return stock(); }, fetchIndex: async (key) => { if (key !== "sh000300") throw new Error("offline"); return indexSeries(); } });
  const result = await query(handler);
  assert.equal(result.code, 200);
  assert.equal(result.body.series.length, 2);
  assert.match(result.body.warning, /深证成指暂不可用/);
  for (const path of ["?symbol=002594&period=21", "?symbol=002594&period=20&period=60", "?symbol=002594&benchmark=bogus", "?symbol=002594&benchmark=auto&benchmark=sh000001"]) assert.equal((await query(handler, path)).code, 400);
  assert.equal(calls, 1);
  const failed = createComparisonHandler({ fetchStock: async () => stock(), fetchIndex: async () => { throw new Error("offline"); } });
  assert.equal((await query(failed)).code, 502);
});

test("sector endpoint shares its cache and refreshes explicitly", async () => {
  let calls = 0;
  const handler = createSectorHandler({ fetchBoards: async () => { calls++; return parseSectors(sectorRows()); } });
  assert.equal((await query(handler, "")).code, 200);
  assert.equal((await query(handler, "")).body.cached, true);
  assert.equal(calls, 1);
  assert.equal((await query(handler, "?refresh=1")).body.cached, false);
  assert.equal(calls, 2);
});

test("flow chart maps yuan to hundred-million yuan, uses independent axes and resets cumulative to selected window", () => {
  const payload = parseFundFlow(flowRows(), "002594");
  const result = createFlowOptions(payload, 5);
  assert.equal(result.series[0].data.length, 5);
  assert.equal(result.series[0].data[0].value, -0.0001);
  assert.equal(result.series[1].data[0], -0.0001);
  assert.equal(result.series[1].yAxisIndex, 1);
  assert.ok(Math.abs(result.series[1].data.at(-1) - 0.0003) < 1e-10);
  assert.match(result.tooltip.formatter([{ dataIndex: 0 }]), /主力净流入率 -20.00%/);
});

test("comparison chart preserves aligned values and escapes external names in HTML tooltips", () => {
  const input = stock();
  input.name = '<img src=x onerror="alert(1)">';
  const payload = buildComparison(input, [indexSeries()], 20);
  const result = createComparisonOptions(payload);
  assert.equal(result.series[0].data[0], 100);
  assert.deepEqual(result.xAxis.data, payload.series[0].points.map((point) => point.date));
  const tooltip = result.tooltip.formatter([{ dataIndex: 0 }]);
  assert.ok(tooltip.includes("&lt;img"));
  assert.ok(!tooltip.includes("<img"));
  assert.match(tooltip, /100.00/);
});
