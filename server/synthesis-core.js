import { createHash } from 'node:crypto';

export const synthesisVersion = '1.0.1';
export const clamp = (value, min = -100, max = 100) => Math.max(min, Math.min(max, value));
export const rounded = (n) => Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
export const fingerprint = (text) => createHash('sha256').update(String(text)).digest('hex');
export const chinaDay = (value) => new Date(new Date(value).getTime() + 8 * 3600000).toISOString().slice(0, 10);
const normalized = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const sourceWeights = { announcement: 1, news: .75, hotspot: .55, community: .35 };

export function cleanAnalysisText(value) {
  const text = String(value ?? '').normalize('NFKC').replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/\r/g, '').replace(/[ \t]+/g, ' ');
  const seen = new Set();
  return text.split(/\n+/).map(s => s.trim()).filter(s => s && !/^(打开APP|下载APP|登录|注册|首页|分享|免责声明|风险提示[:：]?$)/.test(s)).filter(s => { const key = normalized(s); if (seen.has(key)) return false; seen.add(key); return true; }).join('\n').trim();
}

export function alignPublishedDay(publishedAt, sessions, precision = 'time') {
  if (!publishedAt || precision !== 'time' || !Number.isFinite(new Date(publishedAt).getTime())) return null;
  const local = new Date(new Date(publishedAt).getTime() + 8 * 3600000).toISOString();
  const day = local.slice(0, 10), afterClose = local.slice(11, 16) >= '15:00';
  return [...new Set(sessions)].sort().find(d => afterClose ? d > day : d >= day) ?? null;
}

const eventPatterns = [
  ['监管', /监管|立案|处罚|问询|调查/], ['诉讼', /诉讼|仲裁|判决|起诉/],
  ['产销', /产销|销量|产量|交付/], ['业绩', /业绩|利润|营收|财报|年度报告|季度报告/],
  ['订单', /订单|中标|签约|合同/], ['融资', /融资|发行|募资|债券|授信/],
  ['并购', /并购|收购|重组/], ['股东行为', /增持|减持|回购|股东|持股|锁定期/],
  ['产品', /产品|新品|车型|上市|技术/], ['战略', /战略|合作|投资|扩产/],
];
const positive = ['同比增长', '环比增长', '扭亏', '增持', '回购', '中标', '订单增长', '净利润增长', '创新高', '新高', '超预期', '获批', '销量增长'];
const negative = ['同比下降', '环比下降', '亏损', '减持', '处罚', '立案', '诉讼', '违约', '下滑', '终止', '不及预期', '召回', '销量下降'];

export function extractTextEvent(item) {
  const cleaned = cleanAnalysisText(item.text ?? item.bodyText ?? item.summary ?? item.excerpt ?? '');
  const text = cleaned.slice(0,4000);
  const title = cleanAnalysisText(item.title).slice(0, 240), all = title + '。' + text;
  // Boilerplate guarantees and generic risk language do not determine polarity.
  const sentences = all.split(/[。！？\n]/).filter(s => s.trim() && !/保证.*真实|虚假记载|重大遗漏|敬请.*风险|风险提示$/.test(s));
  let pos = 0, neg = 0;
  const hits = [];
  for (const sentence of sentences) {
    for (const word of positive) if (sentence.includes(word) && !new RegExp('未|没有|不存在|不涉及').test(sentence.slice(Math.max(0, sentence.indexOf(word) - 5), sentence.indexOf(word)))) { pos++; hits.push(sentence); }
    for (const word of negative) if (sentence.includes(word) && !new RegExp('未|没有|不存在|不涉及').test(sentence.slice(Math.max(0, sentence.indexOf(word) - 5), sentence.indexOf(word)))) { neg++; hits.push(sentence); }
  }
  const sentiment = pos + neg ? clamp((pos - neg) / (pos + neg), -1, 1) : 0;
  const intensity = Math.min(1, (pos + neg) / 4);
  const eventType = eventPatterns.find(([, pattern]) => pattern.test(title))?.[0] ?? eventPatterns.find(([, pattern]) => pattern.test(text))?.[0] ?? '其他';
  let timestamp = item.publishedAt ? new Date(item.publishedAt) : null;
  if (!Number.isFinite(timestamp?.getTime())) timestamp = null;
  const localTime = timestamp ? new Date(timestamp.getTime() + 8 * 3600000).toISOString().slice(11,19) : '';
  const timePrecision = item.timePrecision ?? (!timestamp ? 'unknown' : localTime === '00:00:00' ? 'date' : 'time');
  return { ...item, id: item.id ?? fingerprint((item.url ?? '') + title).slice(0,24), title, text: text.slice(0,4000), rawText: String(item.text ?? item.bodyText ?? item.summary ?? item.excerpt ?? '').slice(0,12000),
    eventType, direction: sentiment > 0 ? 'positive' : sentiment < 0 ? 'negative' : 'neutral', sentiment: rounded(sentiment), intensity: rounded(intensity),
    subject: item.company ?? item.name ?? '', object: title, publishedAt: timestamp?.toISOString() ?? null, timePrecision,
    eventDate: timestamp ? chinaDay(timestamp) : null, evidence: (hits[0] ?? sentences[0] ?? title).trim().slice(0,280),
    sourceType: item.sourceType ?? 'hotspot', sourceWeight: sourceWeights[item.sourceType] ?? .55,
    confidence: pos + neg ? .65 : .35, extractionMode: 'rule', textTruncated: cleaned.length > 4000 };
}

function canonicalUrl(value) {
  try { const u = new URL(value); for (const k of [...u.searchParams.keys()]) if (/^utm_|^spm$|^from$/.test(k)) u.searchParams.delete(k); u.hash=''; return u.href; } catch { return ''; }
}
function similarity(a, b) {
  const grams = s => new Set([...s].slice(1).map((_, i) => s.slice(i,i+2)));
  const aa = grams(a), bb = grams(b);
  return aa.size + bb.size ? 2 * [...aa].filter(x => bb.has(x)).length / (aa.size + bb.size) : 0;
}
export function deduplicateEvents(events) {
  const unique=[];
  for (const input of [...events].sort((a,b) => b.sourceWeight-a.sourceWeight)) {
    const event = { ...input, sourceCount: 1, sources: [{ id: input.id, url: input.url, source: input.source, publishedAt: input.publishedAt }], timeWeight: input.timeWeight ?? 1 };
    const title=normalized(event.title), url=canonicalUrl(event.url);
    const duplicate=unique.find(e => (url && canonicalUrl(e.url) === url) || (e.eventDate === event.eventDate && (normalized(e.title) === title || (title.length > 8 && similarity(normalized(e.title),title) > .9))));
    if (duplicate) { if (!duplicate.sources.some(s => s.url === event.url && s.id === event.id)) duplicate.sources.push(...event.sources); duplicate.sourceCount=duplicate.sources.length; }
    else unique.push(event);
  }
  return unique;
}

export function rsiSeries(bars, period=14) {
  const result=Array(bars.length).fill(null);
  if (bars.length <= period) return result;
  let gain=0,loss=0;
  for(let i=1;i<=period;i++){const d=bars[i].close-bars[i-1].close; gain+=Math.max(0,d)/period; loss+=Math.max(0,-d)/period;}
  const value=()=>gain===0 && loss===0 ? 50 : loss===0 ? 100 : 100-100/(1+gain/loss);
  result[period]=rounded(value());
  for(let i=period+1;i<bars.length;i++){const d=bars[i].close-bars[i-1].close; gain=(gain*(period-1)+Math.max(0,d))/period;loss=(loss*(period-1)+Math.max(0,-d))/period;result[i]=rounded(value());}
  return result;
}
const mean = values => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
export function attachEventWindows(events, bars, benchmarkBars = [], asOf) {
  const sessions=[...new Set(benchmarkBars.map(b=>b.date).concat(bars.map(b=>b.date)))].sort();
  const map=new Map(bars.map(b=>[b.date,b])), bench=new Map(benchmarkBars.map(b=>[b.date,b]));
  const cutoff=asOf ?? bars.at(-1)?.date;
  const rsi=rsiSeries(bars), barIndex=new Map(bars.map((b,i)=>[b.date,i]));
  return events.map(event=>{
    const tradingDay=alignPublishedDay(event.publishedAt,sessions,event.timePrecision);
    const i=sessions.indexOf(tradingDay), base=sessions[i-1], before=sessions[i-6], after=sessions[i+4];
    const ret=(a,b)=>a && b ? rounded((b.close/a.close-1)*100) : null;
    const baseline=map.get(base), end=after && after<=cutoff ? map.get(after) : null;
    const stockReturn=ret(baseline,end), indexReturn=ret(bench.get(base),after<=cutoff?bench.get(after):null);
    const pre=sessions.slice(Math.max(0,i-5),i).map(d=>map.get(d)?.volume).filter(Number.isFinite);
    const post=sessions.slice(i,i+5).filter(d=>d<=cutoff).map(d=>map.get(d)?.volume).filter(Number.isFinite);
    const complete=Boolean(i>=6 && baseline && map.get(before) && end && pre.length===5 && post.length===5);
    return {...event,tradingDay,alignment: tradingDay ? 'observed-session' : event.timePrecision==='time'?'pending-session':'uncertain-time',
      technicalSnapshot: baseline ? {asOf:base,close:baseline.close,ma5:baseline.ma5??null,ma10:baseline.ma10??null,ma20:baseline.ma20??null,macd:baseline.macd??null,rsi14:rsi[barIndex.get(base)]??null,volumeRatio:baseline.volumeRatio??null} : null,
      timeWeight: event.eventDate ? rounded(Math.exp(-Math.max(0,(new Date(cutoff)-new Date(event.eventDate))/86400000)/14)) : .25,
      window:{baselineDate:base??null,preFrom:before??null,eventDay:tradingDay,postTo:after??null,preReturn5:ret(map.get(before),baseline),postReturn5:stockReturn,benchmarkReturn5:indexReturn,excessReturn5:stockReturn!==null&&indexReturn!==null?rounded(stockReturn-indexReturn):null,volumeChange5:complete&&mean(pre)>0?rounded((mean(post)/mean(pre)-1)*100):null,complete,status:complete?'complete':'incomplete',note:'后窗含事件日起5个交易日（t至t+4），收益为t-1至t+4收盘变动。技术快照使用t-1收盘。仅观察同期关联，未检验因果。'},};
  });
}

export function scoreSynthesis({events,bars,excessReturn=null}) {
  const last=bars.at(-1), previous=bars.at(-2);
  const available=events.filter(e=>Number.isFinite(e.sentiment));
  // Divide by count so source reliability and recency actually attenuate magnitude.
  const textScore=available.length?rounded(100*available.reduce((s,e)=>s+e.sentiment*e.intensity*e.sourceWeight*(e.timeWeight??1),0)/available.length):0;
  const sign=v=>v>0?1:v<0?-1:0;
  const trend=last?.ma20&&last?.ma10&&last?.ma5 ? 100*(sign(last.close-last.ma20)+sign(last.ma5-last.ma10)+sign(last.ma10-last.ma20))/3 : null;
  const rsi=rsiSeries(bars).at(-1)??null;
  const macd=last?.macd;
  const macdScore=macd&&Number.isFinite(macd.histogram)?50*sign(macd.histogram)+50*sign(macd.dif-macd.dea):null;
  const momentum=macdScore===null ? null : rsi===null?macdScore:(macdScore+clamp((rsi-50)*2))/2;
  const volume=last?.volumeRatio!==null&&Number.isFinite(last?.volumeRatio)&&previous?(clamp(sign(last.close-previous.close)*Math.max(0,last.volumeRatio-1)*70)||0):null;
  const relative=Number.isFinite(excessReturn)?clamp(excessReturn*10):null;
  const components=[['趋势',trend,.35],['动量',momentum,.25],['成交量',volume,.20],['相对大盘',relative,.20]].map(([name,score,weight])=>({name,score:rounded(score),weight,contribution:score===null?0:rounded(score*weight)}));
  const technicalScore=rounded(components.reduce((s,c)=>s+c.contribution,0));
  const integratedScore=rounded(textScore*.45+technicalScore*.55);
  const upsideBias=rounded(50+integratedScore*.45);
  return {textScore,technicalScore,integratedScore,upsideBias,downsideBias:rounded(100-upsideBias),components,rsi14:rsi,excessReturn:rounded(excessReturn),probabilityCalibrated:false,biasNote:'上行/下行倾向为评分线性映射的展示值，尚未校准，不能解释为真实涨跌概率。',formula:'综合=文本×0.45+技术×0.55。技术=趋势×0.35+动量×0.25+成交量×0.20+相对大盘×0.20。缺失项贡献0且降低数据质量。'};
}
