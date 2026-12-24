import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSynthesisReport } from './synthesis.js';
import { enrichWithLlm } from './synthesis-llm.js';

function report() {
  const bars=Array.from({length:80},(_,i)=>({date:new Date(Date.UTC(2026,8,1+i)).toISOString().slice(0,10),open:70+i/10,close:70+i/10,high:71+i/10,low:69+i/10,volume:100+i,amount:null}));
  return buildSynthesisReport({symbol:'002594',name:'比亚迪',from:'2026-10-01',to:'2026-11-10',stock:{sourceName:'腾讯财经',bars},texts:[{id:'1',title:'销量公告',text:'本月销量同比增长。',sourceType:'announcement',publishedAt:'2026-10-05T08:00:00+08:00'}],warnings:[],generatedAt:'2026-11-11T08:00:00Z'});
}
const valid={bullCase:[],bearCase:[],riskReview:[],summary:'证据有限，仍需核实。'};
const options={apiKey:'secret-do-not-log',baseUrl:'https://example.com/v1',model:'test',logFailure:()=>{}};
const response=content=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content}}]})});

test('LLM may omit optional events without rejecting its qualitative review',async()=>{
  const run=report();
  const result=await enrichWithLlm(run,{...options,fetchImpl:async()=>response(JSON.stringify(valid))});
  assert.equal(result.llmStatus,'success');
  assert.deepEqual(result.events,run.events);
  assert.deepEqual(result.scores,run.scores);
});

test('one complete JSON fence is accepted while invented citations are still rejected',async()=>{
  const fenced='```json\n'+JSON.stringify(valid)+'\n```';
  assert.equal((await enrichWithLlm(report(),{...options,fetchImpl:async()=>response(fenced)})).llmStatus,'success');
  const invented={...valid,bullCase:[{text:'销量改善。',eventIds:['invented-id']}]};
  const rejected=await enrichWithLlm(report(),{...options,fetchImpl:async()=>response(JSON.stringify(invented))});
  assert.equal(rejected.llmStatus,'fallback');
  assert.equal(rejected.llmFailure.code,'invalid-output');
});

test('upstream HTTP failures retain a safe specific diagnostic and existing risk review',async()=>{
  for(const [httpStatus,code] of [[400,'request-rejected'],[401,'authentication'],[402,'quota'],[404,'endpoint-or-model'],[429,'rate-limit'],[503,'upstream-unavailable']]){
    const run=report();run.report.riskReview.push('保留已有的风险审查结论。');let logged;
    const result=await enrichWithLlm(run,{...options,logFailure:value=>{logged=value},fetchImpl:async()=>({ok:false,status:httpStatus,json:async()=>{throw new Error('must not read private error body')}})});
    assert.equal(result.llmFailure.code,code);
    assert.equal(result.llmFailure.httpStatus,httpStatus);
    assert.deepEqual(logged,result.llmFailure);
    assert.ok(result.report.riskReview.includes('保留已有的风险审查结论。'));
    assert.ok(result.warnings.some(s=>s.includes(String(httpStatus))));
    assert.ok(!JSON.stringify({result,logged}).includes(options.apiKey));
  }
});

test('timeout, malformed JSON, truncation and network errors have distinct diagnostics',async()=>{
  const cases=[
    ['timeout',async()=>{throw new DOMException('secret-do-not-log','TimeoutError')}],
    ['invalid-json',async()=>response('invalid secret-do-not-log')],
    ['output-truncated',async()=>({ok:true,json:async()=>({choices:[{finish_reason:'length',message:{content:'{}'}}]})})],
    ['network',async()=>{throw new Error('secret-do-not-log')}],
  ];
  for(const [code,fetchImpl]of cases){
    const result=await enrichWithLlm(report(),{...options,fetchImpl});
    assert.equal(result.llmFailure.code,code);
    assert.ok(!JSON.stringify(result).includes(options.apiKey));
  }
});

test('the timeout is configurable, bounded and covers reading the response body',async()=>{
  const run=report();
  let signal;
  const result=await enrichWithLlm(run,{...options,timeoutMs:20,fetchImpl:async(url,init)=>{
    signal=init.signal;
    return{ok:true,json:async()=>new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>resolve({choices:[{message:{content:JSON.stringify(valid)}}]}),1500);
      signal.addEventListener('abort',()=>{clearTimeout(timer);reject(signal.reason)},{once:true});
    })};
  }});
  assert.equal(result.llmFailure.code,'timeout');
  assert.equal(result.llmFailure.timeoutMs,1000);
  assert.ok(signal.aborted);
});
