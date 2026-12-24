import test from "node:test";
import assert from "node:assert/strict";
import {
  alignPublishedDay,
  extractTextEvent,
  deduplicateEvents,
  scoreSynthesis,
} from "./synthesis-core.js";

test("aligns pre-market, after-close, and weekend text to observed trading days", () => {
  const sessions = ["2026-12-04", "2026-12-07", "2026-12-08"];
  assert.equal(alignPublishedDay("2026-12-04T08:00:00+08:00", sessions), "2026-12-04");
  assert.equal(alignPublishedDay("2026-12-04T16:01:00+08:00", sessions), "2026-12-07");
  assert.equal(alignPublishedDay("2026-12-05T11:00:00+08:00", sessions), "2026-12-07");
  assert.equal(alignPublishedDay(null, sessions), null);
});

test("extracts a positive production-sales event with an evidence excerpt", () => {
  const event = extractTextEvent({
    title: "2026年11月产销快报",
    text: "比亚迪11月销量同比增长，产销创下新高。",
    sourceType: "announcement",
    publishedAt: "2026-12-02T00:00:00+08:00",
  });
  assert.equal(event.eventType, "产销");
  assert.equal(event.direction, "positive");
  assert.ok(event.sentiment > 0);
  assert.match(event.evidence, /销量同比增长/);
});

test("deduplicates repeated reporting without double-counting sentiment", () => {
  const events = [
    { ...extractTextEvent({ title: "比亚迪销量同比增长", text: "销量同比增长", sourceType: "hotspot", publishedAt: "2026-12-02T01:00:00Z" }), id: "a", url: "https://a.example/story" },
    { ...extractTextEvent({ title: "比亚迪：销量同比增长", text: "销量同比增长", sourceType: "news", publishedAt: "2026-12-02T02:00:00Z" }), id: "b", url: "https://b.example/story" },
  ];
  const result = deduplicateEvents(events);
  assert.equal(result.length, 1);
  assert.equal(result[0].sourceCount, 2);
});

test("scores text and technical signals separately before producing bounded bias", () => {
  const scores = scoreSynthesis({
    events: [{ sentiment: 1, intensity: 0.8, sourceWeight: 1, timeWeight: 0.9, sourceCount: 1 }],
    bars: [
      { date: "2026-12-01", close: 70, volume: 100, ma5: 69, ma10: 68, ma20: 67, macd: { dif: 1, dea: 0.5, histogram: 1 }, volumeRatio: 1 },
      { date: "2026-12-02", close: 72, volume: 150, ma5: 70, ma10: 69, ma20: 68, macd: { dif: 1.2, dea: 0.7, histogram: 1 }, volumeRatio: 1.5 },
    ],
    excessReturn: 1.4,
  });
  assert.ok(scores.textScore > 0);
  assert.ok(scores.technicalScore > 0);
  assert.ok(scores.integratedScore > 0);
  assert.equal(scores.upsideBias + scores.downsideBias, 100);
  assert.ok(scores.upsideBias >= 50 && scores.upsideBias <= 95);
});
import { attachEventWindows, rsiSeries } from './synthesis-core.js';

test('date-only disclosures remain unaligned and future windows stay incomplete',()=>{
  const bars=Array.from({length:20},(_,i)=>({date:`2026-12-${String(i+1).padStart(2,'0')}`,close:100+i,volume:100}));
  const events=attachEventWindows([{id:'date-only',publishedAt:'2026-12-10T00:00:00+08:00',timePrecision:'date'},{id:'late',publishedAt:'2026-12-19T10:00:00+08:00',timePrecision:'time'}],bars,[],'2026-12-20');
  assert.equal(events[0].tradingDay,null);assert.equal(events[0].window.postReturn5,null);assert.equal(events[1].window.complete,false);assert.equal(events[1].window.postReturn5,null);
});

test('RSI uses Wilder smoothing with an explicit neutral flat series',()=>{
  const flat=rsiSeries(Array.from({length:20},()=>({close:10})));assert.equal(flat[13],null);assert.equal(flat[14],50);
  assert.equal(rsiSeries(Array.from({length:20},(_,i)=>({close:i+1})))[14],100);
});

test('a missing benchmark reduces component coverage without inventing relative performance',()=>{
  const result=scoreSynthesis({events:[],bars:[{close:10},{close:11,volumeRatio:2}],excessReturn:null});
  assert.equal(result.components.at(-1).score,null);assert.equal(result.textScore,0);assert.equal(result.probabilityCalibrated,false);
});

test('low-volume moves do not reverse the direction of volume confirmation',()=>{
  for(const close of [9,11]){
    const result=scoreSynthesis({events:[],bars:[{close:10},{close,volumeRatio:.5}]});
    assert.equal(result.components.find(c=>c.name==='成交量').score,0);
  }
});

test('event windows use five close-to-close intervals and prior-close indicator snapshots',()=>{
  const bars=Array.from({length:20},(_,i)=>({date:`2026-12-${String(i+1).padStart(2,'0')}`,close:100+i,volume:i<10?100:200,ma20:80+i,macd:{dif:i,dea:0,histogram:i*2}}));
  const [event]=attachEventWindows([{publishedAt:'2026-12-11T08:00:00+08:00',timePrecision:'time'}],bars,[],'2026-12-20');
  assert.equal(event.window.postTo,'2026-12-15');
  assert.equal(event.window.postReturn5,4.59);
  assert.equal(event.window.volumeChange5,100);
  assert.equal(event.technicalSnapshot.asOf,'2026-12-10');
  assert.equal(event.technicalSnapshot.ma20,89);
});

test('rule extraction respects the same 4000-character document budget as model review',()=>{
  const event=extractTextEvent({title:'公开信息',text:'甲'.repeat(4100)+'公司遭到立案处罚',sourceType:'announcement'});
  assert.equal(event.text.length,4000);assert.equal(event.direction,'neutral');assert.equal(event.textTruncated,true);
});
