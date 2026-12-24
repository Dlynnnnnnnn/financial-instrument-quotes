export function synthesisMarkdown(run) {
  const fmt=value=>value===null||value===undefined?'缺失':value;
  const lines=[`# ${run.name}（${run.symbol}）场内外综合分析`,``, `生成时间 ${run.generatedAt}`,`分析区间 ${run.from} 至 ${run.to}`,`行情截止 ${run.market.asOf}`,`模式 ${run.mode==='llm'?'LLM复核+规则评分':'规则分析'}，版本 ${run.version}`,``,
    '## 一、综合结论',run.report.summary,run.report.llmSummary??'',``,
    '## 二、数据与清洗',`公告 ${run.inputSummary.announcementCount} 条，热点 ${run.inputSummary.hotspotCount} 条，去重后 ${run.events.length} 条。`,
    `行情来自 ${run.market.source}，前复权日线 ${run.dataQuality.barsCount} 根。`,`文本经过NFKC、HTML标签和重复段落清理，最长保留4000字。通过URL、标题和同日相似标题去重。`,
    `数据质量 ${run.dataQuality.score}/100。${run.dataQuality.confidenceNote}`,``,
    '## 三、时间对齐',run.inputSummary.cutoffPolicy,run.inputSummary.historyPolicy,
    '北京时间15点及以后披露映射到下个已观测交易日。周末节假日按指数和个股观测交易日映射。仅日期或时间未知文本不做严格事件窗。',``,
    '## 四、特征融合',run.scores.formula,run.report.fusionLogic,`文本指数 ${run.scores.textScore}，技术指数 ${run.scores.technicalScore}，综合指数 ${run.scores.integratedScore}。`,
    `上行倾向 ${run.scores.upsideBias}%，下行倾向 ${run.scores.downsideBias}%。${run.scores.biasNote}`,
    `RSI14 ${fmt(run.scores.rsi14)}，近20交易区间相对沪深300 ${fmt(run.scores.excessReturn)} 个百分点。`,
    ...run.scores.components.map(c=>`- ${c.name}分 ${fmt(c.score)}，权重 ${c.weight}，贡献 ${c.contribution}`),``,
    run.market.fundFlow?`资金快照截至 ${run.market.fundFlow.asOf}，主力净流入 ${run.market.fundFlow.mainNet} 元，未纳入评分。${run.market.fundFlow.note??''}`:'资金流向未作为本次评分特征。',``,
    '## 五、事件与盘面窗口',`完整窗口 ${run.evaluation.sampleCount} 个。${run.evaluation.note}`,
    ...run.events.flatMap(e=>[``, `### ${e.title}`,`事件ID ${e.id}`,`来源 ${e.source??e.sourceType}，原文 ${e.url??'未提供'}`,`发布时间 ${e.publishedAt??'未知'}，时间精度 ${e.timePrecision}，抓取时间 ${e.fetchedAt??run.generatedAt}`,`类型 ${e.eventType}，方向 ${e.direction}，极性 ${e.sentiment}，强度 ${e.intensity}，来源权重 ${e.sourceWeight}，时间权重 ${e.timeWeight}`,`证据 ${e.evidence}`,e.technicalSnapshot?`披露前收盘技术快照 ${JSON.stringify(e.technicalSnapshot)}`:'无严格对齐技术快照。',`归属交易日 ${e.tradingDay??'未严格对齐'}，前5日 ${fmt(e.window.preReturn5)}%，后5日 ${fmt(e.window.postReturn5)}%，同期大盘 ${fmt(e.window.benchmarkReturn5)}%，超额 ${fmt(e.window.excessReturn5)} 个百分点，窗口 ${e.window.status}。`]),``,
    '## 六、多头观点',...(run.report.bullCase.length?run.report.bullCase.map(s=>'- '+s):['当前没有足够的独立利好论据。']),``,
    '## 七、空头观点',...(run.report.bearCase.length?run.report.bearCase.map(s=>'- '+s):['当前没有足够的独立利空论据。']),``,
    '## 八、风险审查',...run.report.riskReview.map(s=>'- '+s),``,
    '## 九、可复现信息',`报告ID ${run.id}`,`输入指纹 ${run.inputSummary.inputHash}`,`模型 ${run.model??'未配置或回退'}`,``,run.disclaimer];
  return lines.join('\n\n');
}
