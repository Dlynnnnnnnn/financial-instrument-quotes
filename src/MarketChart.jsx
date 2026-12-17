import { useCallback, useEffect, useRef, useState } from "react";
import * as echarts from "echarts/core";
import { BarChart, CandlestickChart, LineChart } from "echarts/charts";
import { AriaComponent, AxisPointerComponent, DataZoomComponent, GridComponent, LegendComponent, MarkPointComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { createChartOptions } from "./market-chart-options.js";

echarts.use([BarChart, CandlestickChart, LineChart, AriaComponent, AxisPointerComponent, DataZoomComponent,
  GridComponent, LegendComponent, MarkPointComponent, TooltipComponent, CanvasRenderer]);

function ChartCanvas({ data, settings }) {
  const target = useRef(null);
  const instance = useRef(null);
  useEffect(() => {
    const chart = echarts.init(target.current);
    instance.current = chart;
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(target.current);
    document.fonts?.ready.then(() => { if (!chart.isDisposed()) chart.resize(); });
    return () => { observer.disconnect(); chart.dispose(); instance.current = null; };
  }, []);
  useEffect(() => {
    const chart = instance.current;
    const zoom = chart.getOption()?.dataZoom?.[0];
    const option = createChartOptions(data, settings);
    if (zoom) option.dataZoom.forEach((item) => { item.start = zoom.start; item.end = zoom.end; });
    chart.setOption(option, { notMerge: true });
  }, [data, settings]);
  return <div ref={target} className="kline-canvas" aria-label={`${data.name}K线、成交量和技术指标联动图`} />;
}

const time = (value) => new Date(value).toLocaleTimeString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });

export default function MarketChart({ quote }) {
  const [interval, setIntervalValue] = useState("daily");
  const [settings, setSettings] = useState({ ma: true, macd: true, markers: true });
  const [state, setState] = useState({ loading: true });
  const active = useRef(null);
  const mounted = useRef(false);
  const load = useCallback(async (refresh = false) => {
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    setState((old) => ({ ...old, loading: true, error: null }));
    try {
      const params = new URLSearchParams({ symbol: quote.symbol, interval, ...(refresh ? { refresh: "1" } : {}) });
      const response = await fetch(`/api/klines?${params}`, { signal: request.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message ?? "真实 K 线暂不可用，请重试。");
      if (!request.signal.aborted) setState({ data, loading: false });
    } catch (error) {
      if (!request.signal.aborted) setState((old) => ({ ...old, loading: false, error: error.message || "网络连接异常，请重试。" }));
    }
  }, [quote.symbol, interval]);

  useEffect(() => {
    mounted.current = true;
    setState({ loading: true });
    load();
    let timer;
    if (interval === "5m") timer = window.setInterval(() => {
      if (mounted.current && !document.hidden) load();
    }, 60_000);
    return () => { mounted.current = false; active.current?.abort(); window.clearInterval(timer); };
  }, [load, interval]);

  const data = state.data?.symbol === quote.symbol && state.data?.interval === interval ? state.data : null;
  function toggle(key) { setSettings((old) => ({ ...old, [key]: !old[key] })); }
  return (
    <figure className="chart market-chart" aria-busy={state.loading}>
      <figcaption className="kline-heading">
        <strong>行情研究室</strong>
        <span>{interval === "daily" ? "日线 · 前复权" : "分时 · 5分钟 · 不复权"}</span>
      </figcaption>
      <div className="kline-toolbar">
        <div className="kline-tabs" role="group" aria-label="行情周期">
          <button type="button" aria-pressed={interval === "daily"} onClick={() => setIntervalValue("daily")}>日线</button>
          <button type="button" aria-pressed={interval === "5m"} onClick={() => setIntervalValue("5m")}>分时 · 5分钟</button>
        </div>
        <button type="button" className="kline-refresh" disabled={state.loading} onClick={() => load(true)}>{state.loading ? "获取中…" : "刷新行情"}</button>
      </div>
      <div className="kline-switches" role="group" aria-label="技术指标和标记">
        <button type="button" aria-pressed={settings.ma} onClick={() => toggle("ma")}>MA 5 / 10 / 20</button>
        <button type="button" aria-pressed={settings.macd} onClick={() => toggle("macd")}>MACD 12 / 26 / 9</button>
        <button type="button" aria-pressed={settings.markers} onClick={() => toggle("markers")}>异常标记</button>
      </div>
      {state.error && <div className="kline-alert" role="alert">
        <p>{state.error}{data ? " 当前图表保留上次成功获取的数据。" : ""}</p>
        <button type="button" onClick={() => load(true)} disabled={state.loading}>重试</button>
      </div>}
      {data ? <>
        <div className="kline-meta"><span>{data.sourceName} · {data.bars.length} 根 K 线</span><span>行情截至 {data.asOf}（北京时间）</span></div>
        <ChartCanvas key={`${quote.symbol}:${interval}`} data={data} settings={settings} />
        <div className="kline-meta"><span>获取于 {time(data.fetchedAt)} · {data.cached ? "缓存命中" : "源端获取"}</span><span>红涨绿跌 · 金色菱形为放量</span></div>
        {data.warning && <p className="kline-note">{data.warning}</p>}
      </> : <div className="kline-empty" role="status">{state.loading ? "正在获取真实行情并计算技术指标…" : "K 线暂未加载，最新报价仍可查看。"}</div>}
      <p className="kline-note">滚轮或双指缩放，拖动底部滑块选择区间，悬停查看联动数据。日线提供最近约一年，分时显示最近一个有数据的交易日，每60秒刷新。</p>
      <details className="kline-method">
        <summary>指标与数据说明</summary>
        <p>MA 为收盘价的简单移动平均。MACD 使用 EMA12 − EMA26 计算 DIF，DEA 为 DIF 的 EMA9，柱值为 2 ×（DIF − DEA）。EMA 从首个收盘价初始化，后端先用较早行情预热，再截取显示区间。样本不足时显示空值。</p>
        <p>放量为本根成交量超过此前20根 K 线平均成交量的2倍。分时均线与放量均按5分钟根数计算，成交量单位为手。</p>
        <p>日线涨跌停参考使用不复权收盘价、上一交易日收盘价及分币取整，按主板10%、创业板/科创板20%、北交所30%判断。当前名称含ST的主板股票，其2026年7月6日之前的数据按5%参考，之后按10%参考，并排除可识别的上市初期。历史ST变更、除权除息、重新上市等特殊状态尚未完整覆盖，标记仅供参考。分时不标涨跌停。</p>
        <p>公开接口可能延迟或中断。日线缓存15分钟、分时缓存30秒，手动刷新绕过服务端缓存。非交易时段展示最近交易日数据，所有日期均以数据源为准。技术指标仅用于课程演示。</p>
      </details>
    </figure>
  );
}
