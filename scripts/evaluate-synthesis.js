import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { findCompanies, searchAnnouncements, extractAnnouncement } from '../server/cninfo.js';
import { createResilientKlineSource } from '../server/tencent-kline-source.js';
import { fetchBenchmark } from '../server/analytics-sources.js';
import { calculateFeatures } from '../server/indicators.js';
import { attachEventWindows, extractTextEvent, chinaDay, fingerprint } from '../server/synthesis-core.js';

// Descriptive observations only. Hypothetical times never enter production scoring.
const symbol=process.argv[2]??'002594';
if(!/^\d{6}$/.test(symbol))throw new Error('A six-digit stock code is required');
const to=process.argv[3]??chinaDay(new Date());
const from=new Date(new Date(to).getTime()-89*86400000).toISOString().slice(0,10);
const directory=resolve(process.argv[4]??'output/场内外综合研判迭代');
await mkdir(directory,{recursive:true});
const fetchedAt=new Date().toISOString();
const companies=await findCompanies(symbol);const company=companies.find(c=>c.code===symbol);
if(!company)throw new Error('Company not found');
const [metadata,stock,benchmark]=await Promise.all([searchAnnouncements({company,keyword:'',from,to}),createResilientKlineSource()(symbol,{interval:'daily',adjustment:'qfq'}),fetchBenchmark('sh000300')]);
const items=metadata.slice(0,12), extracted=[];
for(let i=0;i<items.length;i+=3){
  const group=await Promise.all(items.slice(i,i+3).map(async item=>{
    let parsed;try{parsed=await extractAnnouncement(item.url)}catch{parsed={status:'unavailable'}}
    return extractTextEvent({...item,text:parsed.body??'',parseStatus:parsed.status,source:'巨潮资讯网',sourceType:'announcement',fetchedAt});
  }));extracted.push(...group);
}
const localTime=new Date(Date.now()+8*3600000).toISOString();
const bars=calculateFeatures(stock.bars.filter(b=>b.date<=to&&(b.date<localTime.slice(0,10)||localTime.slice(11,16)>='15:00')),{symbol,name:company.name});
const indexBars=benchmark.bars.filter(b=>b.date<=bars.at(-1).date);
const events=attachEventWindows(extracted,bars,indexBars,bars.at(-1).date);
const rows=events.map(event=>{
  if(event.timePrecision==='time')return{...event,sensitivityScenarios:[]};
  const sensitivityScenarios=event.eventDate?['08:00:00','16:00:00'].map(time=>{
    const [candidate]=attachEventWindows([{...event,publishedAt:event.eventDate+'T'+time+'+08:00',timePrecision:'time'}],bars,indexBars,bars.at(-1).date);
    return{assumption:time==='08:00:00'?'假设当日开盘前已公开':'假设当日收盘后公开',hypothetical:true,tradingDay:candidate.tradingDay,window:candidate.window};
  }):[];
  return{...event,sensitivityScenarios};
});
const result={symbol,name:company.name,from,to,fetchedAt,asOf:bars.at(-1).date,type:'descriptive-event-study',source:stock.sourceName,benchmarkSource:benchmark.sourceName,sampleCount:rows.length,strictCompleteCount:rows.filter(e=>e.window.complete).length,dateOnlyCount:rows.filter(e=>e.timePrecision==='date').length,accuracy:null,
  limitations:['样本取本次查询最近12条公告，存在选择偏差。','同日公告会共享窗口，不能当作独立统计样本。','日期级记录保留两种显式假设，仅用于敏感性观察，不纳入严格事件统计或评分。','全部收益仅为事后关联，前复权版本与公告版本可能包含事后信息。没有预测回测、因果检验或命中率结论。'],rows,inputHash:fingerprint(JSON.stringify({metadata,bars,indexBars})),marketSnapshot:{bars,benchmarkBars:indexBars}};
await writeFile(resolve(directory,'历史事件观察.json'),JSON.stringify(result,null,2));
const fmt=x=>x===null||x===undefined?'—':x;
const show=e=>e.window.complete?[e.tradingDay,fmt(e.window.preReturn5)+'%',fmt(e.window.postReturn5)+'%',fmt(e.window.excessReturn5)+'pp'].join(' / '):'窗口不足';
const lines=['# '+company.name+'历史文本事件与盘面观察','真实抓取时间 '+fetchedAt,'行情截至 '+result.asOf+'，个股来源 '+result.source+'，基准来源 '+result.benchmarkSource+'。','真实公告 '+rows.length+' 条，严格完整窗口 '+result.strictCompleteCount+' 个，仅日期 '+result.dateOnlyCount+' 条。','前窗为t-6至t-1的5个收盘区间。后窗含事件日起5个交易日，按t-1至t+4收盘计算。','下表数值依次为归属日、前5日、后5日、相对沪深300超额。',
  '| 公告 | 原始发布时间 | 严格窗口 | 日期不确定性的两种假设 |','| --- | --- | --- | --- |',
  ...rows.map(e=>'| ['+e.title.replaceAll('|','／')+']('+e.url+') | '+e.publishedAt+' ('+e.timePrecision+') | '+(e.timePrecision==='time'?show(e):'未严格对齐')+' | '+(e.sensitivityScenarios.map(s=>s.assumption+' → '+show(s)).join('<br>')||'无需日期假设')+' |'),'## 适用范围',...result.limitations.map(x=>'- '+x),'输入指纹 '+result.inputHash];
await writeFile(resolve(directory,'历史事件观察.md'),lines.join('\n\n').replaceAll('|\n\n|','|\n|'));
console.log(JSON.stringify({directory,sampleCount:result.sampleCount,strictCompleteCount:result.strictCompleteCount,dateOnlyCount:result.dateOnlyCount}));
