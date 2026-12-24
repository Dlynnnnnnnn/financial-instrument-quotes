import { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts/core';
import { LineChart, ScatterChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent, DataZoomComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { synthesisMarkdown } from './synthesis-report.js';
echarts.use([LineChart,ScatterChart,GridComponent,TooltipComponent,LegendComponent,DataZoomComponent,CanvasRenderer]);
const day=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
const initialFrom=()=>new Date(new Date(day()).getTime()-29*86400000).toISOString().slice(0,10);
const fmt=value=>value===null||value===undefined?'—':Number(value).toFixed(2);
const stamp=value=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value));

function Timeline({run}){
  const root=useRef(null);
  useEffect(()=>{
    const chart=echarts.init(root.current);
    const bars=run.market.bars.filter(b=>b.date>=run.from);
    const prices=new Map(bars.map(b=>[b.date,b.close]));
    const series=[{name:'前复权收盘',type:'line',showSymbol:false,data:bars.map(b=>[b.date,b.close]),lineStyle:{color:'#344d83',width:2}}];
    for(const [direction,label,color]of [['positive','正向事件','#b14b3f'],['negative','负向事件','#39715b'],['neutral','中性事件','#a0804d']]){
      series.push({name:label,type:'scatter',symbol:'diamond',symbolSize:13,itemStyle:{color},data:run.events.filter(e=>e.direction===direction&&e.tradingDay&&prices.has(e.tradingDay)).map(e=>({value:[e.tradingDay,prices.get(e.tradingDay)],name:e.title}))});
    }
    chart.setOption({animation:false,color:['#344d83','#b14b3f','#39715b','#a0804d'],textStyle:{fontFamily:'Microsoft YaHei'},grid:{left:55,right:20,top:65,bottom:65},legend:{top:2,textStyle:{fontSize:10}},tooltip:{trigger:'item',renderMode:'richText',formatter:p=>p.seriesType==='scatter'?`${p.name}\n${p.value[0]} · ${p.value[1]} 元`:`${p.value[0]}\n前复权收盘 ${p.value[1]} 元`},xAxis:{type:'category',data:bars.map(b=>b.date),axisLabel:{fontSize:10,formatter:v=>v.slice(5)}},yAxis:{type:'value',scale:true,name:'元',splitLine:{lineStyle:{type:'dashed',color:'#cecec4'}},axisLabel:{fontSize:10}},dataZoom:[{type:'inside'},{type:'slider',height:17,bottom:5}],series});
    const observer=new ResizeObserver(()=>chart.resize());observer.observe(root.current);
    return()=>{observer.disconnect();chart.dispose()};
  },[run]);
  return <div className='synthesis-timeline' ref={root} role='img' aria-label='文本事件与前复权收盘价格同期关联图，事件详情见下方列表'/>;
}

function download(content,name,type){const url=URL.createObjectURL(new Blob([content],{type}));const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
async function readResponse(response){try{return await response.json()}catch{throw new Error('分析服务未返回有效数据，请稍后重试。')}}

export default function Synthesis({quote}){
  const [from,setFrom]=useState(initialFrom),[to,setTo]=useState(day),[run,setRun]=useState(null),[history,setHistory]=useState([]),[stage,setStage]=useState(''),[error,setError]=useState('');
  const request=useRef(null);
  const alive=useRef(true);
  async function loadHistory(signal){const res=await fetch('/api/synthesis/history?symbol='+quote.symbol,{signal});if(!res.ok)return;const data=await res.json();setHistory(data.items??[])}
  useEffect(()=>{alive.current=true;const controller=new AbortController();loadHistory(controller.signal).catch(()=>{});return()=>{alive.current=false;controller.abort();request.current?.abort()}},[quote.symbol]);
  async function generate(refresh=false){
    request.current?.abort();const controller=new AbortController();request.current=controller;setError('');setStage('整理文本');
    try{
      let res=await fetch('/api/synthesis',{method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,body:JSON.stringify({symbol:quote.symbol,from,to,refresh})});
      let payload=await readResponse(res);
      if(!res.ok)throw new Error(payload.message??'生成失败');
      const deadline=Date.now()+240000;
      while(res.status===202){
        if(Date.now()>deadline)throw new Error('任务仍在后台运行，请稍后查看历史报告。');
        setStage(payload.stage??'处理中');
        await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{controller.signal.removeEventListener('abort',abort);resolve()},1500);const abort=()=>{clearTimeout(timer);reject(new DOMException('Aborted','AbortError'))};controller.signal.addEventListener('abort',abort,{once:true});if(controller.signal.aborted)abort()});
        res=await fetch('/api/synthesis/'+payload.id,{signal:controller.signal});payload=await readResponse(res);
        if(!res.ok)throw new Error(payload.message??'生成失败');
      }
      if(alive.current){setRun(payload);await loadHistory(controller.signal)}
    }catch(e){if(e.name!=='AbortError'&&alive.current)setError(e.message)}
    finally{if(request.current===controller&&alive.current)setStage('')}
  }
  async function openReport(id){if(!id)return;request.current?.abort();const controller=new AbortController();request.current=controller;setStage('读取历史报告');setError('');try{const res=await fetch('/api/synthesis/'+id,{signal:controller.signal});const data=await readResponse(res);if(!res.ok)throw new Error(data.message);setRun(data)}catch(e){if(e.name!=='AbortError')setError(e.message)}finally{if(request.current===controller)setStage('')}}
  return <section className='synthesis panel' aria-labelledby={'synthesis-title-'+quote.symbol} aria-busy={!!stage}>
    <header className='synthesis-heading'><div><span className='insight-kicker'>RESEARCH DOSSIER / 研判专刊</span><h2 id={'synthesis-title-'+quote.symbol}>场内外综合研判 <span>✳</span></h2><p>{quote.name} · {quote.symbol} · 文本与盘面同轴观察</p></div><span className='synthesis-mode'>{run?.mode==='llm'?'LLM 复核 + 规则评分':run?'规则分析':'按需生成'}</span></header>
    <form className='synthesis-controls' onSubmit={e=>{e.preventDefault();generate(false)}}><label>分析开始日期<input type='date' aria-label='综合分析开始日期' value={from} max={to} onChange={e=>setFrom(e.target.value)} required/></label><label>分析结束日期<input type='date' aria-label='综合分析结束日期' value={to} min={from} max={day()} onChange={e=>setTo(e.target.value)} required/></label><button type='submit' disabled={!!stage}>{stage?'生成中…':'生成综合研判'}</button>{run&&<button type='button' disabled={!!stage} onClick={()=>generate(true)}>重新生成</button>}</form>
    <p className='synthesis-note'>默认近30个自然日，最长90天。主动生成才调用分析模型。历史热点仅使用已归档快照。</p>
    {stage&&<div className='synthesis-progress' role='status'><span className='synthesis-spinner'/> {stage}…</div>}
    {error&&<p className='synthesis-error' role='alert'>{error} {run?'下方保留上次报告。':''}</p>}
    {history.length>0&&<label className='synthesis-history'>最近5份报告<select aria-label='综合研判历史报告' value={run?.id??''} onChange={e=>openReport(e.target.value)} disabled={!!stage}><option value=''>选择历史记录</option>{history.map(item=><option value={item.id} key={item.id}>{stamp(item.generatedAt)} · 综合 {item.integratedScore} · {item.mode==='llm'?'LLM':'规则'}</option>)}</select></label>}
    {!run&&!stage&&<div className='synthesis-intro'><strong>让每项结论都有据可查。</strong><p>公告与热点量化 → 交易日对齐 → 技术特征融合 → 多空观点与风险审查。</p><p>生成后显示文本数量、行情区间、事件证据和完整计算依据，并支持导出报告。</p></div>}
    {run&&<div className='synthesis-result'>
      <div className='synthesis-stamp'>{run.name} · 报告区间 {run.from} 至 {run.to}<br/>生成于 {stamp(run.generatedAt)} · 完整日线截至 {run.market.asOf}{run.cached?' · 缓存命中':''}</div>
      <div className='synthesis-score-grid'>{[['综合研判',run.scores.integratedScore],['场外文本',run.scores.textScore],['场内技术',run.scores.technicalScore]].map(([label,value])=><div key={label}><span>{label}指数</span><strong className={value>0?'synthesis-positive':value<0?'synthesis-negative':''}>{value>0?'+':''}{fmt(value)}</strong><meter min='-100' max='100' value={value} aria-label={label+'指数'}/><small>−100 至 +100</small></div>)}</div>
      <div className='synthesis-bias'><span>上行倾向 {fmt(run.scores.upsideBias)}%</span><span>下行倾向 {fmt(run.scores.downsideBias)}%</span><div><i style={{width:run.scores.upsideBias+'%'}}/></div><small>{run.scores.biasNote}</small></div>
      <p className='synthesis-quality'>数据质量 {run.dataQuality.score}/100 · 去重文本 {run.events.length} 条 · 严格完整窗口 {run.dataQuality.completeWindowCount} 个<br/>{run.dataQuality.confidenceNote}</p>
      <h3>综合结论</h3><p className='synthesis-summary'>{run.report.summary}</p>{run.report.llmSummary&&<p className='synthesis-summary'>{run.report.llmSummary}</p>}
      <h3>事件与价格时间线</h3><Timeline run={run}/><p className='synthesis-note'>菱形为精确时间映射事件，只有日期的公告展示在下方证据列表。图示为同期关联，后5日收益仅为回顾观察。</p>
      <div className='synthesis-voices'>{[['多头分析师','bullCase'],['空头分析师','bearCase'],['风险审查员','riskReview']].map(([title,key])=><section key={key}><h3>{title}</h3><ul>{run.report[key].length?run.report[key].map((text,i)=><li key={i}>{text}</li>):<li>当前证据不足，暂不形成该方向观点。</li>}</ul></section>)}</div>
      <details className='synthesis-method'><summary>评分公式与技术特征</summary><p>{run.scores.formula}</p><p>{run.report.fusionLogic}</p><p>RSI14 {fmt(run.scores.rsi14)} · 近20交易区间相对沪深300 {fmt(run.scores.excessReturn)} 个百分点</p><table><thead><tr><th>技术项</th><th>分数</th><th>权重</th><th>贡献</th></tr></thead><tbody>{run.scores.components.map(c=><tr key={c.name}><td>{c.name}</td><td>{fmt(c.score)}</td><td>{c.weight}</td><td>{fmt(c.contribution)}</td></tr>)}</tbody></table>{run.market.fundFlow&&<p>资金快照截至 {run.market.fundFlow.asOf}，主力净流入 {fmt(run.market.fundFlow.mainNet/1e8)} 亿元。仅作背景观察，未纳入评分。{run.market.fundFlow.note}</p>}<p>{run.inputSummary.cutoffPolicy}</p><p>{run.inputSummary.historyPolicy}</p></details>
      <details className='synthesis-method'><summary>文本证据与事件窗口（{run.events.length} 条）</summary>{run.events.map(e=><article className='synthesis-event' key={e.id}><h4>{e.title}</h4><p>{e.eventType} · {e.direction==='positive'?'正向':e.direction==='negative'?'负向':'中性'} · 极性 {e.sentiment} · 强度 {e.intensity}</p><p>来源 {e.source} · 发布时间 {e.publishedAt?stamp(e.publishedAt):'未知'} · {e.timePrecision==='time'?'精确时间':e.timePrecision==='date'?'仅有日期':'时间未知'}</p><blockquote>{e.evidence}</blockquote><p>归属交易日 {e.tradingDay??'未严格对齐'} · 前5日 {fmt(e.window.preReturn5)}% · 后5日 {fmt(e.window.postReturn5)}% · 超额 {fmt(e.window.excessReturn5)} 个百分点 · {e.window.complete?'完整窗口':'窗口不足'}</p>{e.technicalSnapshot&&<p>披露前收盘快照 {e.technicalSnapshot.asOf} · MA20 {fmt(e.technicalSnapshot.ma20)} · RSI14 {fmt(e.technicalSnapshot.rsi14)} · 量比 {fmt(e.technicalSnapshot.volumeRatio)}</p>}<a href={e.url} target='_blank' rel='noreferrer'>查看原文 ↗</a><details><summary>原始文本 / 清洗后文本 / 事件 JSON</summary><h5>原始文本</h5><pre>{e.rawText}</pre><h5>清洗后文本</h5><pre>{e.text}</pre><h5>结构化事件</h5><pre>{JSON.stringify({id:e.id,eventType:e.eventType,direction:e.direction,sentiment:e.sentiment,intensity:e.intensity,sourceType:e.sourceType,sourceWeight:e.sourceWeight,timeWeight:e.timeWeight,publishedAt:e.publishedAt,timePrecision:e.timePrecision,tradingDay:e.tradingDay,evidence:e.evidence,technicalSnapshot:e.technicalSnapshot,window:e.window},null,2)}</pre></details></article>)}</details>
      <div className='synthesis-download'><button type='button' onClick={()=>download(synthesisMarkdown(run),run.symbol+'-综合研判.md','text/markdown;charset=utf-8')}>导出 Markdown 报告 ↓</button><button type='button' onClick={()=>download(JSON.stringify(run,null,2),run.symbol+'-综合研判.json','application/json')}>导出完整 JSON ↓</button></div>
      <p className='synthesis-disclaimer'>{run.disclaimer}</p>
    </div>}
  </section>;
}
