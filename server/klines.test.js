import assert from "node:assert/strict";
import test from "node:test";
import { calculateFeatures, calculateMacd, movingAverage, referenceLimitRate } from "./indicators.js";
import { fetchKlines, parseKlines } from "./kline-source.js";
import { createKlineHandler } from "./klines.js";
import { createChartOptions } from "../src/market-chart-options.js";
import { createResilientKlineSource, fetchTencentKlines, parseTencentKlines } from "./tencent-kline-source.js";

function payload(rows = ["2026-12-16,10.00,11.00,11.00,9.50,120,120000.00", "2026-12-17,11.00,11.50,12.00,10.50,300,345000.00"]) {
  return { rc: 0, data: { code: "600519", name: "贵州茅台", dktotal: 5000, klines: rows } };
}

function bars(count = 80, price = (index) => 10 + index) {
  return Array.from({ length: count }, (_, index) => ({
    date: new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10),
    open: price(index), close: price(index), high: price(index) + 1, low: price(index) - 1, volume: 100, amount: 100000,
  }));
}

function response() {
  return { statusCode: null, headers: {}, body: null,
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
  };
}
async function query(handler, path = "?symbol=600519", method = "GET") {
  const res = response();
  await handler({ url: `/api/klines${path}`, method }, res);
  return res;
}
const series = () => ({ ...parseKlines(payload(), "600519"), bars: bars(400) });

test("parses validated OHLCV and source units, sorts and deduplicates by time", () => {
  const input = payload();
  input.data.klines.reverse();
  input.data.klines.push(input.data.klines[0]);
  const result = parseKlines(input, "600519");
  assert.equal(result.bars.length, 2);
  assert.equal(result.bars[0].date, "2026-12-16");
  assert.deepEqual(result.bars[1], { date: "2026-12-17", open: 11, close: 11.5, high: 12, low: 10.5, volume: 300, amount: 345000 });
  assert.equal(result.volumeUnit, "手");
  assert.equal(result.adjustment, "qfq");
});

test("rejects invalid dates, missing prices, invalid envelopes, negative volume and inconsistent OHLC", () => {
  for (const row of [
    "2026-02-30,10,10,11,9,20,20000", "2026-12-17,,10,11,9,20,20000",
    "2026-12-17,10,10,9,9,20,20000", "2026-12-17,10,10,11,9,-1,20000",
    "2026-12-17,0,10,11,9,20,20000", "2026-12-17 25:00,10,10,11,9,20,20000", "garbage",
  ]) assert.throws(() => parseKlines(payload([row]), "600519"));
  assert.throws(() => parseKlines(payload(), "000001"));
  assert.throws(() => parseKlines(payload([]), "600519"));
  assert.throws(() => parseKlines({ rc: 0, data: null }, "600519"));
  const minute = parseKlines(payload(["2026-12-17 09:35,10,10,11,9,20,20000"]), "600519", "5m", "none");
  assert.equal(minute.bars[0].date, "2026-12-17 09:35");
});

test("source request maps exchanges and periods, with raw minute prices and bounded requests", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push([new URL(url), options]);
    const data = payload();
    data.data.code = url.searchParams.get("secid").split(".")[1];
    if (url.searchParams.get("klt") === "5") data.data.klines = ["2026-12-17 09:35,10,10,11,9,20,20000"];
    return { ok: true, json: async () => data };
  };
  await fetchKlines("600519", { fetchImpl });
  await fetchKlines("920002", { interval: "5m", fetchImpl });
  assert.equal(calls[0][0].searchParams.get("secid"), "1.600519");
  assert.equal(calls[0][0].searchParams.get("fqt"), "1");
  assert.equal(calls[1][0].searchParams.get("secid"), "0.920002");
  assert.equal(calls[1][0].searchParams.get("klt"), "5");
  assert.equal(calls[1][0].searchParams.get("fqt"), "0");
  assert.ok(calls[0][1].signal);
});

test("MA has exact window boundaries and handles short data", () => {
  assert.deepEqual(movingAverage([1, 2, 3, 4, 5, 6], 5), [null, null, null, null, 3, 4]);
  assert.deepEqual(movingAverage([1, 2], 3), [null, null]);
  assert.throws(() => movingAverage([1], 0));
});

test("MACD matches an independent EMA reference and masks its warm-up", () => {
  const values = Array.from({ length: 90 }, (_, index) => 20 + Math.sin(index) * 3 + index * 0.2);
  const ema = (data, span) => data.reduce((result, value, index) => {
    result.push(index ? value * (2 / (span + 1)) + result[index - 1] * (1 - 2 / (span + 1)) : value);
    return result;
  }, []);
  const fast = ema(values, 12), slow = ema(values, 26);
  const dif = fast.map((value, index) => value - slow[index]);
  const dea = ema(dif, 9);
  const result = calculateMacd(values);
  assert.equal(result[24].dif, null);
  assert.equal(result[32].dea, null);
  for (let index = 33; index < values.length; index++) {
    assert.ok(Math.abs(result[index].dif - dif[index]) < 1e-6);
    assert.ok(Math.abs(result[index].dea - dea[index]) < 1e-6);
    assert.ok(Math.abs(result[index].histogram - 2 * (dif[index] - dea[index])) < 1e-6);
  }
  assert.deepEqual(calculateMacd(Array(40).fill(10)).at(-1), { dif: 0, dea: 0, histogram: 0 });
});

test("volume spike excludes the current bar from the 20-bar baseline", () => {
  const data = bars(22);
  data[20].volume = 201;
  const result = calculateFeatures(data);
  assert.equal(result[19].volumeRatio, null);
  assert.equal(result[20].volumeRatio, 2.01);
  assert.equal(result[20].markers[0].type, "volume-spike");
  assert.equal(result[21].markers.length, 0);
});

test("limit references use unadjusted closes, board rules and tick rounding", () => {
  assert.equal(referenceLimitRate("600519", "ST测试", "2026-07-03"), 0.05);
  assert.equal(referenceLimitRate("600519", "ST测试", "2026-07-06"), 0.1);
  assert.equal(referenceLimitRate("300001", "ST测试"), 0.2);
  assert.equal(referenceLimitRate("688981", "中芯国际"), 0.2);
  assert.equal(referenceLimitRate("920002", "测试"), 0.3);
  const raw = bars(2, (i) => i ? 11.03 : 10.03);
  const adjusted = bars(2, () => 8);
  const options = { symbol: "600519", name: "测试", rawBars: raw, totalTradingDays: 100 };
  assert.equal(calculateFeatures(adjusted, options)[1].markers[0].type, "limit-up");
  assert.equal(calculateFeatures(adjusted, { ...options, totalTradingDays: 2 })[1].markers.length, 0);
  assert.equal(calculateFeatures(adjusted, { ...options, interval: "5m" })[1].markers.length, 0);
  assert.equal(calculateFeatures(adjusted, { ...options, totalTradingDays: null })[1].markers.length, 0);
});

test("daily endpoint warms indicators before clipping to 252 bars and merges concurrent requests", async () => {
  let calls = 0, now = 1_000_000;
  const handler = createKlineHandler({ clock: () => now, fetchSeries: async () => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 2));
    return series();
  } });
  const [first, second] = await Promise.all([query(handler), query(handler)]);
  assert.equal(first.statusCode, 200);
  assert.equal(calls, 2); // adjusted and raw series, one request each
  assert.deepEqual(first.body, second.body);
  assert.equal(first.body.bars.length, 252);
  assert.notEqual(first.body.bars[0].macd.dea, null);
  now += 899999;
  assert.equal((await query(handler)).body.cached, true);
  assert.equal(calls, 2);
  now++;
  await query(handler);
  assert.equal(calls, 4);
  await query(handler, "?symbol=600519&refresh=1");
  assert.equal(calls, 6);
});

test("5-minute endpoint keeps latest source trading day after indicator warm-up, caches for 30 seconds", async () => {
  let calls = 0, now = 1000;
  const data = bars(60).map((bar, index) => ({ ...bar, date: `${index < 48 ? "2026-12-16" : "2026-12-17"} ${String(10 + Math.floor(index % 48 / 12)).padStart(2, "0")}:${String(index % 12 * 5).padStart(2, "0")}` }));
  const handler = createKlineHandler({ clock: () => now, fetchSeries: async () => {
    calls++;
    return { ...series(), interval: "5m", adjustment: "none", bars: data };
  } });
  const result = await query(handler, "?symbol=600519&interval=5m");
  assert.equal(result.body.bars.length, 12);
  assert.ok(result.body.bars.every((bar) => bar.date.startsWith("2026-12-17")));
  assert.notEqual(result.body.bars[0].ma20, null);
  assert.equal(result.body.cacheTtlSeconds, 30);
  assert.equal(calls, 1);
  now += 30000;
  await query(handler, "?symbol=600519&interval=5m");
  assert.equal(calls, 2);
});

test("bad parameters and methods never call source", async () => {
  let calls = 0;
  const handler = createKlineHandler({ fetchSeries: () => { calls++; throw new Error("unexpected"); } });
  for (const value of ["", "?symbol=bad", "?symbol=510300", "?symbol=600519&symbol=000001", "?symbol=600519&interval=1m", "?symbol=600519&refresh=bad"]) {
    assert.equal((await query(handler, value)).statusCode, 400);
  }
  const result = await query(handler, "?symbol=600519", "POST");
  assert.equal(result.statusCode, 405);
  assert.equal(result.headers.Allow, "GET");
  assert.equal(calls, 0);
});

test("failures return errors without mock bars, next request retries, optional raw failure warns", async () => {
  let fails = true;
  const handler = createKlineHandler({ fetchSeries: async (_symbol, options) => {
    if (fails || options.adjustment === "none") throw new Error("offline");
    return series();
  } });
  const failed = await query(handler);
  assert.equal(failed.statusCode, 502);
  assert.equal(failed.body.bars, undefined);
  fails = false;
  const retried = await query(handler);
  assert.equal(retried.statusCode, 200);
  assert.match(retried.body.warning, /未计算涨跌停/);
});

test("chart options use standard OHLC order, linked grids, indicator switches and tooltip data", () => {
  const source = series();
  source.bars = calculateFeatures(source.bars);
  const result = createChartOptions(source);
  assert.equal(result.grid.length, 3);
  assert.deepEqual(result.series[0].data[0], [10, 10, 9, 11]);
  assert.equal(result.series.filter((item) => /^MA\d/.test(item.name)).length, 3);
  assert.equal(result.series.find((item) => item.name === "MACD").yAxisIndex, 2);
  assert.deepEqual(result.dataZoom[0].xAxisIndex, [0, 1, 2]);
  assert.match(result.tooltip.formatter([{ dataIndex: 40 }]), /成交量/);
  const compact = createChartOptions(source, { ma: false, macd: false, markers: false });
  assert.equal(compact.grid.length, 2);
  assert.equal(compact.series.length, 2);
});

test("Tencent fallback validates OHLC, minute timestamps and explicit missing amount", async () => {
  const data = { code: 0, data: { sh600519: { qt: { sh600519: ["1", "贵州茅台", "600519"] },
    qfqday: [["2026-12-17", "10", "11", "12", "9", "123"]],
    m5: [["202612170935", "10", "11", "12", "9", "123", {}]] } } };
  const daily = parseTencentKlines(data, "600519");
  assert.equal(daily.source, "tencent");
  assert.equal(daily.bars[0].amount, null);
  assert.equal(daily.bars[0].volume, 123);
  assert.equal(daily.totalTradingDays, null);
  assert.equal(parseTencentKlines(data, "600519", "5m").bars[0].date, "2026-12-17 09:35");
  assert.throws(() => parseTencentKlines(data, "000001"));
  assert.throws(() => parseTencentKlines(data, "600519", "daily", "none"));
  const requested = [];
  await fetchTencentKlines("600519", { interval: "5m", fetchImpl: async (url) => {
    requested.push(url); return { ok: true, json: async () => data };
  } });
  assert.equal(requested[0].hostname, "ifzq.gtimg.cn");
  assert.equal(requested[0].searchParams.get("param"), "sh600519,m5,,600");
  const enriched = { ...daily, bars: calculateFeatures(daily.bars) };
  assert.match(createChartOptions(enriched).tooltip.formatter([{ dataIndex: 0 }]), /成交额 — 万元/);
});

test("source fails over to real Tencent data, backs off primary and later retries", async () => {
  let now = 1000, primaryCalls = 0, fallbackCalls = 0;
  const source = createResilientKlineSource({ clock: () => now,
    primary: async () => { primaryCalls++; if (now < 61000) throw new Error("blocked"); return series(); },
    fallback: async () => { fallbackCalls++; return { ...series(), source: "tencent" }; },
  });
  assert.equal((await source("600519", {})).source, "tencent");
  assert.match((await source("600519", {})).sourceWarning, /腾讯/);
  assert.equal(primaryCalls, 1);
  assert.equal(fallbackCalls, 2);
  now = 61000;
  assert.equal((await source("600519", {})).source, "eastmoney");
  assert.equal(primaryCalls, 2);
});

test("Tencent daily fallback skips unavailable raw-reference fetch", async () => {
  let calls = 0;
  const handler = createKlineHandler({ fetchSeries: async () => {
    calls++; return { ...series(), source: "tencent", totalTradingDays: null, sourceWarning: "备用真实数据" };
  } });
  const result = await query(handler);
  assert.equal(result.statusCode, 200);
  assert.equal(calls, 1);
  assert.equal(result.body.warning, "备用真实数据");
  assert.ok(result.body.bars.every((bar) => !bar.markers.some((marker) => marker.type.startsWith("limit"))));
});
