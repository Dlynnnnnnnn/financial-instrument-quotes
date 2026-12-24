import test from 'node:test';
import assert from 'node:assert/strict';
import { createSynthesisHandler, buildSynthesisReport } from './synthesis.js';
import { enrichWithLlm } from './synthesis-llm.js';

const bars=Array.from({length:80},(_,i)=>({date:new Date(Date.UTC(2026,8,1+i)).toISOString().slice(0,10),open:70+i/10,close:70+i/10,high:71+i/10,low:69+i/10,volume:100+i,amount:null}));
const fixture={symbol:'002594',name:'比亚迪',from:'2026-10-01',to:'2026-11-10',stock:{symbol:'002594',name:'比亚迪',sourceName:'腾讯财经',bars},benchmark:{bars:bars.map(b=>({...b,close:100}))},texts:[{id:'1',title:'比亚迪销量同比增长',text:'比亚迪本月销量同比增长。',sourceType:'announcement',publishedAt:'2026-10-05T08:00:00+08:00',url:'https://example.com/1'}],warnings:[],generatedAt:'2026-11-11T08:00:00Z'};

 test('historical report excludes bars after the selected cutoff from scoring',()=>{
  const a=buildSynthesisReport(fixture);
  const b=buildSynthesisReport({...fixture,stock:{...fixture.stock,bars:bars.map(x=>x.date>'2026-11-10'?{...x,close:1}:x)}});
  assert.deepEqual(a.scores,b.scores);
  assert.equal(a.market.asOf,'2026-11-10');
  assert.equal(a.events.length,1);
  assert.equal(a.mode,'rule');
  assert.ok(a.report.summary.length>20);
});

test('LLM absence and invalid JSON retain the rule report without leaking errors',async()=>{
  const report=buildSynthesisReport(fixture);
  assert.equal((await enrichWithLlm(report,{apiKey:''})).mode,'rule');
  const fallback=await enrichWithLlm(report,{apiKey:'secret',baseUrl:'https://example.com/v1',model:'test',fetchImpl:async()=>({ok:true,json:async()=>({choices:[{message:{content:'bad'}}]})})});
  assert.equal(fallback.mode,'rule');
  assert.ok(fallback.warnings.some(x=>x.includes('LLM')));
  assert.ok(!JSON.stringify(fallback).includes('secret'));
});

function response(){return {code:0,headers:{},status(n){this.code=n;return this},json(data){this.data=data;return this},setHeader(k,v){this.headers[k]=v}}}
test('API rejects invalid input and serves persisted history through the public endpoint',async()=>{
  const handler=createSynthesisHandler({store:{enabled:true,synthesis:{history:async()=>[{id:'saved'}]}},load:async()=>fixture});
  const bad=response();await handler({method:'POST',originalUrl:'/api/synthesis',body:{symbol:'bad'}},bad);assert.equal(bad.code,400);
  const history=response();await handler({method:'GET',originalUrl:'/api/synthesis/history?symbol=002594'},history);assert.equal(history.code,200);assert.equal(history.data.items[0].id,'saved');
});

test('API runs one shared background job, persists it, and serves cache and event exports',async()=>{
  const saved=new Map();let release;let count=0;
  const gate=new Promise(resolve=>{release=resolve});
  const store={enabled:true,synthesis:{latest:async key=>[...saved.values()].find(r=>r.cacheKey===key),saveRun:async run=>saved.set(run.id,run),getRun:async id=>saved.get(id)}};
  const handler=createSynthesisHandler({store,clock:()=>Date.parse(fixture.generatedAt),load:async()=>{count++;await gate;return fixture}});
  const request={method:'POST',originalUrl:'/api/synthesis',body:{symbol:fixture.symbol,from:fixture.from,to:fixture.to}};
  const first=response();await handler(request,first);assert.equal(first.code,202);
  const duplicate=response();await handler(request,duplicate);assert.equal(duplicate.data.id,first.data.id);assert.equal(count,1);
  const pending=response();await handler({method:'GET',originalUrl:'/api/synthesis/'+first.data.id},pending);assert.equal(pending.code,202);
  release();for(let i=0;i<50&&!saved.size;i++)await new Promise(resolve=>setTimeout(resolve,5));
  const completed=response();await handler({method:'GET',originalUrl:'/api/synthesis/'+first.data.id},completed);assert.equal(completed.code,200);assert.equal(completed.data.symbol,'002594');
  const events=response();await handler({method:'GET',originalUrl:'/api/synthesis/events/'+first.data.id},events);assert.equal(events.data.events.length,1);
  const cached=response();await handler(request,cached);assert.equal(cached.code,200);assert.equal(cached.data.cached,true);assert.equal(count,1);
});

test('a failed source becomes a readable failed job without exposing internal credentials',async()=>{
  const handler=createSynthesisHandler({store:{enabled:true,synthesis:{latest:async()=>null}},load:async()=>{throw new Error('private-token')}});
  const start=response();await handler({method:'POST',originalUrl:'/api/synthesis',body:{symbol:fixture.symbol,from:fixture.from,to:fixture.to}},start);
  await new Promise(resolve=>setTimeout(resolve,5));
  const failed=response();await handler({method:'GET',originalUrl:'/api/synthesis/'+start.data.id},failed);assert.equal(failed.code,502);assert.ok(!JSON.stringify(failed.data).includes('private-token'));
});

test('validated LLM evidence can revise text features while server retains score authority',async()=>{
  const run=buildSynthesisReport(fixture);let prompt;
  const output={events:[{id:'1',eventType:'产销',direction:'positive',sentiment:.8,intensity:.5,confidence:.9,evidence:'本月销量同比增长'}],bullCase:[{text:'销量变化提供正向文本证据。',eventIds:['1']}],bearCase:[],riskReview:[],summary:'文本偏正向，仍需观察后续经营数据。',integratedScore:999};
  const options={apiKey:'secret',baseUrl:'https://example.com/v1',model:'test',fetchImpl:async(url,init)=>{prompt=JSON.parse(init.body);return{ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(output)}}]})}}};
  const enriched=await enrichWithLlm(run,options);assert.equal(enriched.mode,'llm');assert.equal(enriched.events[0].sentiment,.8);assert.equal(enriched.scores.technicalScore,run.scores.technicalScore);assert.ok(enriched.scores.integratedScore<=100);assert.ok(!prompt.messages[1].content.includes('postReturn5'));
  output.events[0].evidence='编造的业绩大幅改善';
  const rejected=await enrichWithLlm(run,options);assert.equal(rejected.mode,'rule');assert.equal(rejected.llmStatus,'fallback');assert.deepEqual(rejected.scores,run.scores);
});

test('DeepSeek official requests disable thinking and preserve JSON output settings',async()=>{
  const run=buildSynthesisReport(fixture);
  const output={events:[],bullCase:[],bearCase:[],riskReview:[],summary:'信息有限。'};
  for(const baseUrl of ['https://api.deepseek.com','https://api.deepseek.com/v1/']){
    const result=await enrichWithLlm(run,{apiKey:'test-secret',baseUrl,model:'deepseek-flash',fetchImpl:async(url,init)=>{
      const body=JSON.parse(init.body);
      assert.deepEqual(body.thinking,{type:'disabled'});
      assert.deepEqual(body.response_format,{type:'json_object'});
      assert.equal(body.max_tokens,2800);
      assert.equal(url,baseUrl.replace(/\/$/,'')+'/chat/completions');
      return{ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(output)}}]})};
    }});
    assert.equal(result.llmStatus,'success',baseUrl);
  }
});

test('other compatible endpoints receive no DeepSeek-only thinking option',async()=>{
  const run=buildSynthesisReport(fixture);
  const output={events:[],bullCase:[],bearCase:[],riskReview:[],summary:'信息有限。'};
  for(const baseUrl of ['https://example.com/v1','https://api.deepseek.com.example.com/v1']){
    const result=await enrichWithLlm(run,{apiKey:'test-secret',baseUrl,model:'test',fetchImpl:async(url,init)=>{
      const body=JSON.parse(init.body);
      assert.equal(Object.hasOwn(body,'thinking'),false);
      return{ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(output)}}]})};
    }});
    assert.equal(result.llmStatus,'success',baseUrl);
  }
});

test('LLM request keeps the complete evidence payload within 30000 characters',async()=>{
  const run=buildSynthesisReport(fixture);let size;
  run.events=Array.from({length:20},(_,i)=>({...run.events[0],id:String(i),title:'标题'.repeat(120),text:'文本'.repeat(2000),source:'来源'.repeat(100)}));
  const value={events:[],bullCase:[],bearCase:[],riskReview:[],summary:'信息有限。'};
  const result=await enrichWithLlm(run,{apiKey:'secret',baseUrl:'https://example.com/v1',model:'test',fetchImpl:async(url,init)=>{size=JSON.parse(init.body).messages[1].content.length;return{ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(value)}}]})}}});
  assert.equal(result.mode,'llm');assert.ok(size<=30000);assert.equal(result.llmTruncated,true);
});

test('news listings and quote pages cannot become fresh sentiment evidence',()=>{
  const common={sourceType:'hotspot',publishedAt:'2026-10-05T08:00:00+08:00',text:'比亚迪销量同比增长'};
  const run=buildSynthesisReport({...fixture,texts:[...fixture.texts,{...common,id:'listing',title:'比亚迪最新消息_今日股票资讯',url:'https://cn.investing.com/equities/byd-news/20'},{...common,id:'quote',title:'比亚迪实时走势图',url:'https://cn.investing.com/equities/byd'},{...common,id:'article',title:'比亚迪本月发布产销报告',url:'https://example.com/news/byd-sales'}]});
  assert.deepEqual(run.events.map(e=>e.id).sort(),['1','article']);
  assert.equal(run.dataQuality.excludedSearchPageCount,2);
  assert.ok(run.warnings.some(w=>w.includes('列表页')));
});

test('known quote, company statement and news-feed routes remain excluded with short titles',()=>{
  const urls=['https://hk.investing.com/equities/byd-a','https://cn.tradingview.com/symbols/SZSE-002594/news','https://wdatacn.aastocks.com/sc/cnhk/analysis/company-fundamental/earnings-summary?shsymbol=002594'];
  const run=buildSynthesisReport({...fixture,texts:urls.map((url,i)=>({id:String(i),url,title:'比亚迪',text:'净利润增长',sourceType:'hotspot',publishedAt:'2026-10-05T08:00:00+08:00'}))});
  assert.equal(run.events.length,0);assert.equal(run.dataQuality.excludedSearchPageCount,3);
});
