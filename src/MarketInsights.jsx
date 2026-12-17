import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart } from "echarts/charts";
import { AriaComponent, DataZoomComponent, GridComponent, LegendComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { createComparisonOptions, createFlowOptions } from "./insight-chart-options.js";

echarts.use([BarChart, LineChart, AriaComponent, DataZoomComponent, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

const benchmarkChoices = [
  ["auto", "按交易板块选择"], ["sh000300", "仅对照沪深300"], ["sh000001", "上证指数"],
  ["sz399001", "深证成指"], ["sz399006", "创业板指"], ["sh000688", "科创50"], ["bj899050", "北证50"],
];
// A convenience preset for the existing sample stocks, exposed explicitly in the UI.
const sectorPresets = {
  "600519": "new_ljhy", "000858": "new_ljhy", "002594": "new_qczz", "300750": "new_dqhy",
  "600036": "new_jrhy", "000001": "new_jrhy", "601318": "new_jrhy", "601398": "new_jrhy",
  "601899": "new_ysjs", "000333": "new_jdhy", "600900": "new_dlhy", "601012": "new_dqhy",
};
const format = (value, digits = 2) => Number.isFinite(value) ? value.toLocaleString("zh-CN", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "—";
const signed = (value, suffix = "%") => Number.isFinite(value) ? `${value > 0 ? "+" : ""}${format(value)}${suffix}` : "—";
const amount = (value) => Number.isFinite(value) ? `${value > 0 ? "+" : ""}${format(value / 1e8)} 亿` : "—";
const tone = (value) => value > 0 ? "insight-up" : value < 0 ? "insight-down" : "";
const localTime = (value) => new Date(value).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });

function useRemoteData(url, enabled, autoRefresh = false) {
  const [state, setState] = useState({});
  const active = useRef(null);
  const load = useCallback(async (refresh = false) => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setState((old) => ({ ...(old.url === url ? old : {}), url, loading: true, error: null }));
    try {
      const response = await fetch(`${url}${refresh ? `${url.includes("?") ? "&" : "?"}refresh=1` : ""}`, { signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? "真实分析数据暂不可用，请重试。");
      if (!controller.signal.aborted) setState({ url, data, loading: false });
    } catch (error) {
      if (!controller.signal.aborted) setState((old) => ({ ...old, loading: false, error: error.message || "网络连接异常，请重试。" }));
    }
  }, [url]);
  useEffect(() => {
    if (!enabled) return;
    load();
    const timer = autoRefresh ? window.setInterval(() => { if (!document.hidden) load(); }, 60_000) : null;
    return () => { active.current?.abort(); if (timer) window.clearInterval(timer); };
  }, [enabled, autoRefresh, load]);
  return { ...(state.url === url ? state : {}), reload: () => load(true) };
}

function InsightChart({ options, label }) {
  const target = useRef(null), instance = useRef(null);
  useEffect(() => {
    const chart = echarts.init(target.current);
    instance.current = chart;
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(target.current);
    document.fonts?.ready.then(() => { if (!chart.isDisposed()) chart.resize(); });
    return () => { observer.disconnect(); chart.dispose(); instance.current = null; };
  }, []);
  useEffect(() => { instance.current?.setOption(options, { notMerge: true }); }, [options]);
  return <div ref={target} className="insight-chart" aria-label={label} />;
}

function ResourceStatus({ resource, label }) {
  return <>
    {resource.error && <div className="insight-alert" role="alert"><p>{resource.error}{resource.data ? " 当前保留上次成功数据，请查看获取时间。" : ""}</p><button type="button" onClick={resource.reload} disabled={resource.loading}>重试{label}</button></div>}
    {!resource.data && !resource.error && <p className="insight-empty" role="status">正在获取真实{label}…</p>}
  </>;
}
function Stamp({ data }) {
  return <p className="insight-stamp">获取于 {localTime(data.fetchedAt)} · {data.cached ? "缓存命中" : "源端获取"} · 北京时间</p>;
}
function Metric({ label, value, text, suffix }) {
  return <div><dt>{label}</dt><dd className={tone(value)}>{text ?? signed(value, suffix)}</dd></div>;
}

export default function MarketInsights({ quote }) {
  const [tab, setTab] = useState("flow");
  const [flowCount, setFlowCount] = useState(20);
  const [period, setPeriod] = useState(60);
  const [benchmark, setBenchmark] = useState("auto");
  const [sectorId, setSectorId] = useState(sectorPresets[quote.symbol] ?? "");
  const [ranking, setRanking] = useState("changePercent");
  const flow = useRemoteData(`/api/fund-flow?symbol=${quote.symbol}`, tab === "flow", true);
  const comparison = useRemoteData(`/api/comparison?symbol=${quote.symbol}&period=${period}&benchmark=${benchmark}`, tab === "comparison");
  const sectors = useRemoteData("/api/sectors", tab === "sectors", true);
  const flowOptions = useMemo(() => flow.data ? createFlowOptions(flow.data, flowCount) : null, [flow.data, flowCount]);
  const comparisonOptions = useMemo(() => comparison.data ? createComparisonOptions(comparison.data) : null, [comparison.data]);
  const selectedSector = sectors.data?.sectors.find((entry) => entry.id === sectorId);
  const ranked = [...(sectors.data?.sectors ?? [])].sort((a, b) => b[ranking] - a[ranking]);
  const resources = { flow, comparison, sectors };
  const resource = resources[tab];

  return <section className="market-insights" aria-labelledby={`insights-${quote.symbol}`}>
    <div className="insight-heading">
      <div><span className="insight-kicker">MARKET NOTES / 市场札记</span><h3 id={`insights-${quote.symbol}`}>资金与市场观察 <span aria-hidden="true">✳</span></h3></div>
      <button type="button" onClick={resource.reload} disabled={resource.loading}>{resource.loading ? "获取中…" : "刷新本栏"}</button>
    </div>
    <div className="insight-tabs" role="tablist" aria-label="增强分析栏目">
      {[ ["flow", "资金流向"], ["comparison", "大盘与板块对照"], ["sectors", "行业板块快照"] ].map(([id, label]) =>
        <button key={id} type="button" role="tab" id={`tab-${id}`} aria-controls={`panel-${id}`} aria-selected={tab === id} tabIndex={tab === id ? 0 : -1}
          onKeyDown={(event) => {
            const ids = ["flow", "comparison", "sectors"], index = ids.indexOf(id);
            const next = event.key === "ArrowRight" ? ids[(index + 1) % 3] : event.key === "ArrowLeft" ? ids[(index + 2) % 3] : event.key === "Home" ? ids[0] : event.key === "End" ? ids[2] : null;
            if (next) { event.preventDefault(); setTab(next); document.getElementById(`tab-${next}`)?.focus(); }
          }} onClick={() => setTab(id)}>{label}</button>)}
    </div>
    <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} aria-busy={Boolean(resource.loading)}>
      <ResourceStatus resource={resource} label={tab === "flow" ? "资金流向" : tab === "comparison" ? "指数对比" : "行业板块"} />

      {tab === "flow" && flow.data && <>
        <div className="insight-subhead"><strong>主力资金轨迹</strong><span>{flow.data.sourceName} · 行情日期 {flow.data.asOf}</span></div>
        <dl className="insight-metrics">
          <Metric label="最近单日主力净流入" value={flow.data.summary.latestMainNet} text={amount(flow.data.summary.latestMainNet)} />
          <Metric label="近5日主力累计" value={flow.data.summary.net5} text={amount(flow.data.summary.net5)} />
          <Metric label="近20日主力累计" value={flow.data.summary.net20} text={amount(flow.data.summary.net20)} />
          <Metric label="最近单日主力净流入率" value={flow.data.summary.mainRatio} />
        </dl>
        <div className="insight-controls" role="group" aria-label="资金图表区间">{[5, 20, 60].map((count) => <button key={count} type="button" aria-pressed={flowCount === count} onClick={() => setFlowCount(count)}>近{count}日</button>)}</div>
        <InsightChart options={flowOptions} label={`${quote.name}主力资金净流入及累计趋势`} />
        {flow.data.bars.length < flowCount && <p className="insight-note">源端仅提供{flow.data.bars.length}个交易日，按实际样本展示。累计卡片样本不足时显示空值。</p>}
        <Stamp data={flow.data} />
        <details className="insight-method"><summary>资金明细与口径说明</summary>
          <p>{flow.data.methodology} 红柱为净流入，绿柱为净流出。蓝线从所选区间的首日累计，左右轴分别对应单日与累计金额。</p>
          <div className="insight-table-scroll"><table><caption>最近60个可用交易日，金额单位为万元</caption><thead><tr><th>交易日</th><th>主力净流入</th><th>总净流入</th><th>主力净流入率</th></tr></thead><tbody>
            {[...flow.data.bars].reverse().map((bar) => <tr key={bar.date}><td>{bar.date}</td><td className={tone(bar.mainNet)}>{format(bar.mainNet / 1e4)}</td><td className={tone(bar.totalNet)}>{format(bar.totalNet / 1e4)}</td><td>{signed(bar.mainRatio)}</td></tr>)}
          </tbody></table></div>
        </details>
      </>}

      {tab === "comparison" && <>
        <div className="insight-controls">
          <label>对照区间<select aria-label="指数对照区间" value={period} onChange={(event) => setPeriod(Number(event.target.value))}>{[20, 60, 120].map((value) => <option key={value} value={value}>{value}个交易日</option>)}</select></label>
          <label>参考指数<select aria-label="参考指数" value={benchmark} onChange={(event) => setBenchmark(event.target.value)}>{benchmarkChoices.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
        </div>
        {comparison.data && <>
          <div className="insight-subhead"><strong>同一起点，看见相对走势</strong><span>{comparison.data.from} — {comparison.data.asOf}</span></div>
          <dl className="insight-metrics">{comparison.data.series.map((entry) => <Metric key={entry.key} label={`${entry.name}区间涨跌`} value={entry.returnPercent} />)}
            <Metric label="相对沪深300超额" value={comparison.data.excessReturn} suffix=" 个百分点" />
          </dl>
          <InsightChart options={comparisonOptions} label={`${quote.name}与大盘及交易板块指数走势对比`} />
          <p className="insight-note">{comparison.data.count}个共同交易日 · 起点为100 · 个股前复权 · 指数原始点位。滚轮可缩放，图例可切换曲线。</p>
          {comparison.data.warning && <p className="insight-note insight-warning">{comparison.data.warning}</p>}
          <Stamp data={comparison.data} />
          <details className="insight-method"><summary>对比计算与来源</summary><p>{comparison.data.methodology}</p><p>按代码预选上证指数、深证成指、创业板指、科创50或北证50作为交易板块参考，可手动切换。指数成分与个股经营行业可能不同，行业信息见另一栏目。</p><p>{comparison.data.series.map((entry) => `${entry.name}来自${entry.sourceName}`).join("，")}。</p></details>
        </>}
      </>}

      {tab === "sectors" && sectors.data && <>
        <div className="insight-controls"><label>参考行业<select aria-label="参考行业" value={sectorId} onChange={(event) => setSectorId(event.target.value)}><option value="">请选择行业板块</option>{[...sectors.data.sectors].sort((a, b) => a.name.localeCompare(b.name, "zh-CN")).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label></div>
        <p className="insight-note">{sectorPresets[quote.symbol] ? "初始行业按本地常用标的分类预选，归属仅作参考，可手动调整。" : "该标的未设置行业预选，请手动选择参考行业。"}</p>
        {selectedSector && <div className="insight-sector-card"><div className="insight-subhead"><strong>{selectedSector.name}</strong><span>{sectors.data.sourceName} · 最近可用快照</span></div>
          <dl className="insight-metrics">
            <Metric label="板块快照涨跌幅" value={selectedSector.changePercent} />
            <Metric label="板块净流入" value={selectedSector.netInflow} text={amount(selectedSector.netInflow)} />
            <Metric label={`${quote.name}涨跌幅 · ${quote.asOf}`} value={quote.changePercent} />
            <Metric label="板块领涨股" text={selectedSector.leader ? `${selectedSector.leader.name} ${signed(selectedSector.leader.changePercent)}` : "未提供"} />
          </dl>
        </div>}
        <div className="insight-subhead"><strong>板块速览</strong><div className="insight-controls" role="group" aria-label="板块排名方式"><button type="button" aria-pressed={ranking === "changePercent"} onClick={() => setRanking("changePercent")}>涨幅排序</button><button type="button" aria-pressed={ranking === "netInflow"} onClick={() => setRanking("netInflow")}>净流入排序</button></div></div>
        <ol className="insight-ranking">{ranked.slice(0, 8).map((entry, index) => <li key={entry.id}><button type="button" aria-pressed={sectorId === entry.id} onClick={() => setSectorId(entry.id)}><span className="insight-rank-no">{String(index + 1).padStart(2, "0")}</span><strong>{entry.name}</strong><span className={tone(entry[ranking])}>{ranking === "changePercent" ? signed(entry.changePercent) : amount(entry.netInflow)}</span></button></li>)}</ol>
        <p className="insight-note insight-warning">{sectors.data.warning} 个股与板块并列展示，未计算同日超额。</p>
        <Stamp data={sectors.data} />
      </>}
    </div>
    <p className="insight-disclaimer">公开行情可能延迟或中断。资金与行业快照缓存60秒，对照缓存15分钟，刷新本栏可重新获取。仅用于课程研究。</p>
  </section>;
}
