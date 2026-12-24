export function ruleNarrative(events,scores,warnings,{asOf,name}) {
  const positive=events.filter(e=>e.sentiment>0),negative=events.filter(e=>e.sentiment<0);
  const eventPoint=e=>`${e.title}。规则证据“${e.evidence}”，来源 ${e.source??e.sourceType}。`;
  const strong=scores.components.filter(c=>c.score>0).map(c=>`${c.name}项偏强，得分${c.score}。`),weak=scores.components.filter(c=>c.score<0).map(c=>`${c.name}项偏弱，得分${c.score}。`);
  return {bullCase:[...positive.slice(0,4).map(eventPoint),...strong].slice(0,6),bearCase:[...negative.slice(0,4).map(eventPoint),...weak].slice(0,6),riskReview:warnings,
    summary:`截至${asOf}，${name}文本情绪指数为${scores.textScore}，技术指数为${scores.technicalScore}，按文本45%、技术55%得到综合指数${scores.integratedScore}，整体${scores.integratedScore>15?'偏积极':scores.integratedScore< -15?'偏谨慎':'中性/分歧'}。采用${events.length}条去重文本，其中正向${positive.length}条、负向${negative.length}条，其余为中性。正负事件数量与强度、来源可靠性和14日时间衰减共同影响文本分。上行倾向${scores.upsideBias}%为未校准评分展示值，未进行收益预测能力验证。`,
    fusionLogic:'文本分=100×各事件[极性×强度×来源权重×exp(-距截止日自然日数/14)]之和/去重事件数。未知时间按0.25折减。技术项按既定权重相加，缺失项贡献0。重复来源仅记录佐证，不额外累加情绪。'};
}
