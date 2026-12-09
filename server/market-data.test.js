import assert from "node:assert/strict";
import test from "node:test";
import { createQuoteHandler } from "../api/quote.js";
import { marketFor, parseMarketData } from "./market-data.js";

function payload(symbol = "600519", prefix = "sh") {
  const fields = Array(33).fill("");
  Object.assign(fields, { 1: "贵州茅台", 2: symbol, 3: "1523.00", 4: "1502.00", 30: "20261209161449" });
  return { code: 0, data: { [prefix + symbol]: {
    qt: { [prefix + symbol]: fields },
    day: [["2026-12-08", "1535", "1502"], ["2026-12-09", "1510", "1523"]],
  } } };
}

function response() {
  return {
    statusCode: null, headers: {}, body: null,
    setHeader(name, value) { this.headers[name] = value; },
    end(body) { this.body = JSON.parse(body); },
  };
}

async function query(handler, url, method = "GET") {
  const res = response();
  await handler({ url, method }, res);
  return res;
}

const sample = () => parseMarketData(payload(), "600519");

test("parses source timestamp, actual quote and unadjusted closing prices", () => {
  const result = sample();
  assert.equal(result.source, "tencent");
  assert.equal(result.price, 1523);
  assert.equal(result.previousClose, 1502);
  assert.equal(result.change, 21);
  assert.equal(result.changePercent, 1.4);
  assert.equal(result.quotedAt, "2026-12-09T16:14:49+08:00");
  assert.equal(result.adjustment, "none");
  assert.deepEqual(result.history, [{ date: "2026-12-08", close: 1502 }, { date: "2026-12-09", close: 1523 }]);
});

test("supports a one-day history and Shanghai, Shenzhen and Beijing stock identifiers", () => {
  assert.equal(marketFor("688981").prefix, "sh");
  assert.equal(marketFor("000001").prefix, "sz");
  assert.equal(marketFor("920002").prefix, "bj");
  assert.equal(marketFor("510300"), undefined);
  const data = payload("920002", "bj");
  data.data.bj920002.day = [["2026-12-09", "1510", "1523"]];
  assert.equal(parseMarketData(data, "920002").history.length, 1);
});

test("rejects missing, mismatched and malformed source data", () => {
  assert.throws(() => parseMarketData({ code: 0, data: {} }, "600519"), { status: 404 });
  for (const [field, value] of [[2, "000001"], [3, "--"], [3, ""], [4, "0"], [30, "20260230150000"], [30, "20261209250000"]]) {
    const data = payload();
    data.data.sh600519.qt.sh600519[field] = value;
    assert.throws(() => parseMarketData(data, "600519"), { status: 502 });
  }
  const data = payload();
  data.data.sh600519.day[0][2] = "--";
  assert.throws(() => parseMarketData(data, "600519"), { status: 502 });
});

test("keeps quote endpoint fields and uses a 30-second cache with concurrent request merging", async () => {
  let calls = 0;
  let now = Date.parse("2026-12-09T08:15:00Z");
  const handler = createQuoteHandler({ clock: () => now, fetchQuote: async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return sample();
  } });
  const [first, second] = await Promise.all([
    query(handler, "/api/quote?symbol=600519"), query(handler, "/api/quote?name=Moutai"),
  ]);
  assert.equal(calls, 1);
  assert.equal(first.statusCode, 200);
  assert.deepEqual(first.body, second.body);
  assert.equal(first.body.sector, "食品饮料");
  assert.equal(first.body.fetchedAt, "2026-12-09T08:15:00.000Z");
  now += 29999;
  await query(handler, "/api/quote?symbol=600519");
  assert.equal(calls, 1);
  now += 1;
  await query(handler, "/api/quote?symbol=600519");
  assert.equal(calls, 2);
});

test("queries stocks outside the common index by company name and handles ambiguous names", async () => {
  const handler = createQuoteHandler({
    findCompany: async () => [{ code: "688981", name: "中芯国际" }, { code: "000981", name: "山子高科" }],
    fetchQuote: async (symbol) => ({ ...sample(), symbol, name: "中芯国际" }),
  });
  const result = await query(handler, "/api/quote?name=" + encodeURIComponent("中芯国际"));
  assert.equal(result.statusCode, 200);
  assert.equal(result.body.symbol, "688981");
  assert.equal(result.body.sector, "未提供");
  const ambiguous = await query(handler, "/api/quote?name=" + encodeURIComponent("平安"));
  assert.equal(ambiguous.statusCode, 422);
});

test("rejects invalid methods and parameters before calling the source", async () => {
  let calls = 0;
  const handler = createQuoteHandler({ fetchQuote: async () => { calls += 1; return sample(); } });
  const post = await query(handler, "/api/quote?symbol=600519", "POST");
  assert.equal(post.statusCode, 405);
  assert.equal(post.headers.Allow, "GET");
  for (const path of ["", "?symbol=1", "?symbol=510300", "?symbol=600519&symbol=000001", "?name=茅台&symbol=600519", "?name="]) {
    assert.equal((await query(handler, "/api/quote" + path)).statusCode, 400);
  }
  assert.equal(calls, 0);
});

test("returns a source error on failure and successfully retries the next request", async () => {
  let calls = 0;
  const handler = createQuoteHandler({ fetchQuote: async () => {
    calls += 1;
    if (calls === 1) throw new Error("upstream timeout");
    return sample();
  } });
  const failed = await query(handler, "/api/quote?symbol=600519");
  assert.equal(failed.statusCode, 502);
  assert.match(failed.body.message, /行情源/);
  assert.equal(failed.body.price, undefined);
  const retry = await query(handler, "/api/quote?symbol=600519");
  assert.equal(retry.statusCode, 200);
  assert.equal(calls, 2);
});
