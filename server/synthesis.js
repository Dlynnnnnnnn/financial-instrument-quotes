import { randomUUID } from 'node:crypto';
import { marketFor } from './market-data.js';
import { validDay, fetchBenchmark, fetchFundFlow } from './analytics-sources.js';
import { createResilientKlineSource } from './tencent-kline-source.js';
import { createAnnouncementHandler } from './announcements.js';
import { createHotspotHandler } from './hotspots.js';
import { calculateFeatures } from './indicators.js';
import { attachEventWindows, deduplicateEvents, extractTextEvent, scoreSynthesis, chinaDay, rounded, synthesisVersion, fingerprint } from './synthesis-core.js';
import { enrichWithLlm } from './synthesis-llm.js';
import { ruleNarrative } from './synthesis-narrative.js';

// Reuse the existing data loaders via their handler interface, with no loopback HTTP.
async function callHandler(handler,url) {
  let status=200,data;
  const res={set(){return this},setHeader(){},status(code){status=code;return this},json(value){data=value;return this}};
  await handler({method:'GET',url,originalUrl:url},res);
  if(status>=400) throw new Error('Source unavailable');
  return data;
}

export function createSynthesisLoader(store) {
  const announcement=createAnnouncementHandler({store});
  const hotspot=createHotspotHandler({store:store.enabled?store.synthesis:null});
  const fetchStock=createResilientKlineSource();
  return async ({symbol,from,to},progress) => {
    const warnings=[];
    progress('整理文本与抓取行情');
    const [stockResult,benchmarkResult,fundResult,announcementResult]=await Promise.allSettled([
      fetchStock(symbol,{interval:'daily',adjustment:'qfq'}),fetchBenchmark('sh000300'),fetchFundFlow(symbol),
      callHandler(announcement,'/api/announcements?'+new URLSearchParams({mode:'company',query:symbol,from,to})),
    ]);
    if(stockResult.status!=='fulfilled') throw new Error('真实日线暂不可用，无法生成融合报告。');
    const stock=stockResult.value, texts=[];
    const name=stock.name;
    if(stock.sourceWarning) warnings.push(stock.sourceWarning);
    if(benchmarkResult.status!=='fulfilled') warnings.push('沪深300缺失，相对大盘项贡献0，数据质量已降低。');
    if(fundResult.status!=='fulfilled') warnings.push('资金流向暂缺，本次未纳入文字论据。');
    if(announcementResult.status==='fulfilled'){
      if(announcementResult.value.warning) warnings.push(announcementResult.value.warning);
      const items=announcementResult.value.items.slice(0,10);
      // Load full text through the public detail handler so pending PDF extraction is reused.
      for(let i=0;i<items.length;i+=3){
        const group=await Promise.all(items.slice(i,i+3).map(async item=>{
          try{return await callHandler(announcement,'/api/announcements?id='+item.id)}catch{return item}
        }));
        texts.push(...group.filter(Boolean).map(item=>({...item,text:item.bodyText??item.excerpt??'',source:'巨潮资讯网',sourceType:'announcement'})));
      }
    }else warnings.push('公告来源不可用，已尝试使用已存档内容。');
    if(!texts.length){
      const saved=await store.list({symbol,keyword:'',from,to,page:1});
      for(const item of saved.items.slice(0,10)){const detail=await store.getById(item.id);texts.push({...detail,text:detail?.bodyText??item.excerpt??'',source:'巨潮资讯网（归档）',sourceType:'announcement'});}
    }
    // Live search only runs for a window reaching today. Historical queries use snapshots.
    if(to>=chinaDay(new Date())){
      try { const live=await callHandler(hotspot,'/api/hotspots?'+new URLSearchParams({symbol,name})); if(live.warning) warnings.push(live.warning); }
      catch { warnings.push('实时热点当前不可用，尝试读取已存档快照。'); }
    }
    const savedHotspots=await store.synthesis.listHotspots(symbol,from,to);
    const trustedMedia=/^(finance\.sina\.(com\.cn|cn)|finance\.eastmoney\.com|stcn\.com|cs\.com\.cn|cnstock\.com|yicai\.com)$/;
    for(const item of savedHotspots) texts.push({...item,text:item.summary,sourceType:trustedMedia.test(item.source)?'news':/xueqiu|guba|moomoo/.test(item.source)?'community':'hotspot'});
    return {symbol,name,from,to,stock,benchmark:benchmarkResult.status==='fulfilled'?benchmarkResult.value:null,fundFlow:fundResult.status==='fulfilled'?fundResult.value:null,texts,warnings,generatedAt:new Date().toISOString()};
  };
}

export function buildSynthesisReport(input) {
  const {symbol,name,from,to,stock,benchmark,texts,generatedAt}=input;
  const warnings=[...(input.warnings??[])];
  const availableBars=stock.bars.filter(b=>b.date<=to);
  // Incomplete same-day daily candles must not masquerade as final daily closes.
  const generatedLocal=new Date(new Date(generatedAt).getTime()+8*3600000).toISOString();
  const completedBars=availableBars.filter(b=>b.date<generatedLocal.slice(0,10)||generatedLocal.slice(11,16)>='15:00');
  if(completedBars.length<2) throw Object.assign(new Error('所选区间缺少可用的完整日线。'),{status:422});
  const bars=calculateFeatures(completedBars,{symbol,name});
  const asOf=bars.at(-1).date;
  if(asOf<to) warnings.push(`最新完整日线为${asOf}，指标按该日计算。`);
  const indexBars=(benchmark?.bars??[]).filter(b=>b.date<=asOf);
  const indexMap=new Map(indexBars.map(b=>[b.date,b]));
  const common=bars.filter(b=>indexMap.has(b.date)).slice(-21);
  const excessReturn=common.length===21?((common.at(-1).close/common[0].close-1)-(indexMap.get(common.at(-1).date).close/indexMap.get(common[0].date).close-1))*100:null;
  let excludedSearchPageCount=0;
  const selected=texts.filter(item=>{
    if(item.sourceType!=='announcement'){
      let path='',host='';try{const url=new URL(item.url);path=url.pathname;host=url.hostname}catch{}
      const listing=/最新消息.*股票资讯|股票最新价格行情|实时走势图|历史数据|股吧.*股吧/.test(item.title??'')||/\/equities\/[^/]+-news(?:\/\d+)?\/?$/.test(path)
        ||(/(^|\.)investing\.com$/.test(host)&&/^\/equities\/[^/]+\/?$/.test(path))
        ||(/(^|\.)tradingview\.com$/.test(host)&&/^\/symbols\/[^/]+(?:\/news)?\/?$/.test(path))
        ||(/(^|\.)aastocks\.com$/.test(host)&&/\/company-fundamental\//.test(path));
      if(listing){excludedSearchPageCount++;return false;}
    }
    if(!item.publishedAt) return Boolean(item.fetchedAt && chinaDay(item.fetchedAt)>=from && chinaDay(item.fetchedAt)<=to);
    const day=chinaDay(item.publishedAt);return day>=from&&day<=to&&new Date(item.publishedAt)<=new Date(generatedAt);
  });
  if(excludedSearchPageCount)warnings.push(excludedSearchPageCount+'条行情页或新闻列表页已剔除，页面更新时间不能作为其中旧闻的发布时间。');
  const normalized=selected.map(extractTextEvent);
  const deduped=deduplicateEvents(normalized);
  const events=attachEventWindows(deduped,bars,indexBars,asOf);
  const scores=scoreSynthesis({events,bars,excessReturn:rounded(excessReturn)});
  const missing=events.filter(e=>e.timePrecision!=='time').length;
  const missingComponents=scores.components.filter(c=>c.score===null).length;
  if(missing) warnings.push(`${missing}条文本只有日期或时间未知，参与情绪汇总，未作严格事件窗口关联。`);
  if(!events.length) warnings.push('没有可用文本，本次文本分为0，场内外覆盖不足。');
  warnings.push('规则词典不能可靠解释财报数表、否定句和复杂语义，事件方向需人工复核。');
  if(to<chinaDay(generatedAt)) warnings.push('历史区间为事后整理，当前抓取的公告修订版和前复权序列可能含事后信息。本结果不能作为无前视偏差的预测回测。');
  const quality=Math.max(0,Math.min(100,100-(events.length?0:35)-missingComponents*10-(events.length?missing/events.length*20:0)-(bars.length<60?10:0)-(input.stock.sourceWarning?5:0)));
  const dataQuality={excludedSearchPageCount,score:rounded(quality),textCount:events.length,rawTextCount:normalized.length,duplicatesRemoved:normalized.length-events.length,preciseTimeCount:events.length-missing,unpairedCount:events.filter(e=>!e.window.complete).length,completeWindowCount:events.filter(e=>e.window.complete).length,barsCount:bars.length,missingComponents,statisticalConfidence:null,confidenceNote:'数据质量仅衡量覆盖和完整性，未经过统计校准，不是预测准确率。'};
  const report=ruleNarrative(events,scores,warnings,{asOf,name});
  const fundBars=(input.fundFlow?.bars??[]).filter(b=>b.date<=asOf);
  const historicalFund=to<chinaDay(generatedAt);
  const run={id:randomUUID(),version:synthesisVersion,symbol,name,from,to,generatedAt,mode:'rule',model:null,scores,dataQuality,confidence:rounded(quality/100),events,report,warnings,
    market:{asOf,source:stock.sourceName,adjustment:'qfq',bars:bars,benchmarkSource:benchmark?.sourceName??null,benchmarkAsOf:indexBars.at(-1)?.date??null,fundFlow:!historicalFund&&fundBars.length?{asOf:fundBars.at(-1).date,mainNet:fundBars.at(-1).mainNet,note:input.fundFlow.methodology}:null},
    inputSummary:{textLimit:20,announcementCount:selected.filter(e=>e.sourceType==='announcement').length,hotspotCount:selected.filter(e=>e.sourceType!=='announcement').length,from,to,analysisAsOf:asOf,inputHash:fingerprint(JSON.stringify({texts:selected,bars:completedBars,indexBars})),textCleaningVersion:1,scoreVersion:synthesisVersion,cutoffPolicy:'所有技术指标只使用分析截止日前的完整K线。后5日收益仅为回顾结果，未输入评分或LLM观点。无时间文本不参与严格事件窗口。',historyPolicy:'抓取时间与发布时间分开保存。历史公告不等于当时已被本系统观察到，未开展无前视偏差预测回测。'},
    evaluation:{type:'descriptive-event-study',sampleCount:events.filter(e=>e.window.complete).length,accuracy:null,note:'事件窗口统计为描述性观察。没有校准集或独立测试集，不报告预测命中率。'},
    disclaimer:'本系统用于课程研究。事件与价格同期变动不代表因果关系。上行/下行倾向是启发式评分映射，不能解释为真实涨跌概率或投资建议。'};
  return run;
}

export function createSynthesisHandler({store,load=createSynthesisLoader(store),clock=Date.now}={}) {
  const jobs=new Map(),active=new Map();
  return async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    const send=(n,data)=>res.status(n).json(data);
    if(!store.enabled) return send(503,{message:'综合分析需要配置持久化数据库。'});
    const url=new URL(req.originalUrl??req.url,'http://localhost');
    const path=url.pathname.replace(/^\/api\/synthesis/,'');
    try{
      if(req.method==='GET'&&path==='/history'){
        const symbol=url.searchParams.get('symbol');if(!marketFor(symbol)) return send(400,{message:'股票代码无效。'});
        return send(200,{items:await store.synthesis.history(symbol)});
      }
      if(req.method==='GET'&&path){
        const eventOnly=path.startsWith('/events/'),id=path.slice(eventOnly?8:1);
        if(!/^[a-f0-9-]{36}$/.test(id)) return send(400,{message:'报告编号无效。'});
        const job=jobs.get(id);if(job&&job.status!=='complete') return send(job.status==='failed'?502:202,job);
        const run=await store.synthesis.getRun(id);if(!run) return send(404,{message:'未找到报告。'});
        return send(200,eventOnly?{id,events:run.events}:run);
      }
      if(req.method!=='POST'||(path&&path!=='/')){res.setHeader('Allow','POST, GET');return send(405,{message:'创建报告使用POST，查询报告使用GET。'});}
      const {symbol,from,to,refresh=false}=req.body??{};
      if(typeof symbol!=='string'||!marketFor(symbol)||!validDay(from)||!validDay(to)||from>to||(new Date(to)-new Date(from))/86400000>=90||to>chinaDay(clock())||typeof refresh!=='boolean') return send(400,{message:'请提供有效股票代码及90天以内的日期区间，结束日期不能晚于今天。'});
      const model=process.env.LLM_API_KEY&&process.env.LLM_MODEL?process.env.LLM_MODEL:'rule';
      const cacheKey=fingerprint(JSON.stringify({symbol,from,to,version:synthesisVersion,model,baseUrl:process.env.LLM_BASE_URL??''}));
      const saved=await store.synthesis.latest(cacheKey);
      const ttl=Math.max(60,Math.min(86400,Number(process.env.ANALYSIS_CACHE_SECONDS)||900));
      if(!refresh&&saved&&clock()-new Date(saved.generatedAt).getTime()<ttl*1000)return send(200,{...saved,cached:true});
      if(active.has(cacheKey))return send(202,jobs.get(active.get(cacheKey)));
      if(active.size>=2)return send(429,{message:'当前生成任务较多，请稍后再试。'});
      const id=randomUUID();
      const job={id,status:'running',stage:'整理文本',createdAt:new Date(clock()).toISOString()};jobs.set(id,job);active.set(cacheKey,id);
      const progress=stage=>{job.stage=stage};
      (async()=>{
        try{
          const input=await load({symbol,from,to},progress);progress('对齐交易日与计算技术特征');
          let run=buildSynthesisReport(input);run.id=id;run.cacheKey=cacheKey;progress('生成多空分析');
          run=await enrichWithLlm(run);progress('保存综合报告');await store.synthesis.saveRun(run);job.status='complete';job.stage='完成';
        }catch(error){job.status='failed';job.message=error.status===422?error.message:'报告生成失败，数据源或数据库暂不可用，请重试。';console.warn('Synthesis job failed');}
        finally{active.delete(cacheKey);for(const [key,value]of jobs)if(value.status!=='running'&&clock()-new Date(value.createdAt)>3600000)jobs.delete(key);}
      })();
      return send(202,{...job});
    }catch(error){console.warn('Synthesis request failed');return send(502,{message:'综合分析暂不可用，请稍后重试。'});}
  };
}
