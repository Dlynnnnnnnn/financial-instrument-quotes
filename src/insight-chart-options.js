const red = "#ad4038", green = "#34705a", blue = "#2444a3", gold = "#b07b21";
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
const number = (value, digits = 2) => Number.isFinite(value) ? value.toLocaleString("zh-CN", { maximumFractionDigits: digits, minimumFractionDigits: digits }) : "—";

function baseOptions() {
  return {
    animation: false, backgroundColor: "transparent",
    textStyle: { fontFamily: '"REEJI Zhenyan", "Microsoft YaHei", sans-serif', color: "#55554e" },
    grid: { left: 55, right: 55, top: 58, bottom: 38 },
    legend: { type: "scroll", top: 4, left: 4, right: 4, itemWidth: 13, itemHeight: 8, textStyle: { fontSize: 11 } },
    tooltip: { trigger: "axis", confine: true, backgroundColor: "#f5f4eff5", borderColor: "#adaca3", textStyle: { fontSize: 12, color: "#20211f" } },
  };
}

export function createFlowOptions(data, count = 20) {
  const bars = data.bars.slice(-count);
  let cumulative = 0;
  const totals = bars.map((bar) => (cumulative += bar.mainNet) / 1e8);
  const base = baseOptions();
  return {
    ...base,
    aria: { enabled: true, description: `最近${bars.length}个交易日的新浪主力净流入与区间累计净流入，单位亿元。` },
    xAxis: { type: "category", data: bars.map((bar) => bar.date), axisTick: { show: false }, axisLabel: { hideOverlap: true, fontSize: 10, formatter: (date) => date.slice(5) } },
    yAxis: ["单日 / 亿元", "累计 / 亿元"].map((name) => ({
      type: "value", name, nameTextStyle: { fontSize: 10 }, axisLabel: { fontSize: 10 }, splitNumber: 3,
      splitLine: { lineStyle: { color: "#adaca344", type: "dashed" } },
    })),
    series: [
      { name: "主力净流入", type: "bar", data: bars.map((bar) => ({ value: bar.mainNet / 1e8, itemStyle: { color: bar.mainNet >= 0 ? red : green } })), barMaxWidth: 15 },
      { name: "区间累计", type: "line", yAxisIndex: 1, data: totals, symbol: "none", lineStyle: { color: blue, width: 2 }, itemStyle: { color: blue } },
    ],
    tooltip: { ...base.tooltip, formatter: (params) => {
      const index = params[0]?.dataIndex;
      const bar = bars[index];
      return bar ? `<strong>${escape(bar.date)}</strong><br/>主力净流入 ${number(bar.mainNet / 1e8)} 亿元<br/>区间累计 ${number(totals[index])} 亿元<br/>主力净流入率 ${number(bar.mainRatio)}%` : "";
    } },
  };
}

export function createComparisonOptions(data) {
  const base = baseOptions();
  const colors = [blue, gold, "#80529d"];
  return {
    ...base, grid: { ...base.grid, right: 18 },
    aria: { enabled: true, description: `${data.series.map((entry) => entry.name).join("、")}的共同交易日走势，起点均为100。` },
    xAxis: { type: "category", boundaryGap: false, data: data.series[0].points.map((point) => point.date), axisTick: { show: false },
      axisLabel: { hideOverlap: true, fontSize: 10, formatter: (date) => date.slice(5) } },
    yAxis: { type: "value", scale: true, name: "起点 = 100", nameTextStyle: { fontSize: 10 }, splitNumber: 4,
      axisLabel: { fontSize: 10 }, splitLine: { lineStyle: { color: "#adaca344", type: "dashed" } } },
    dataZoom: [{ type: "inside", xAxisIndex: 0 }],
    series: data.series.map((entry, index) => ({
      name: entry.name, type: "line", data: entry.points.map((point) => point.normalized), symbol: "none", connectNulls: false,
      lineStyle: { color: colors[index % colors.length], width: index === 0 ? 2.2 : 1.5 }, itemStyle: { color: colors[index % colors.length] },
    })),
    tooltip: { ...base.tooltip, formatter: (params) => {
      const index = params[0]?.dataIndex;
      const date = data.series[0]?.points[index]?.date;
      if (!date) return "";
      return [`<strong>${escape(date)}</strong>`, ...data.series.map((entry) => `${escape(entry.name)} ${number(entry.points[index].normalized)}（${number(entry.points[index].normalized - 100)}%）`)].join("<br/>");
    } },
  };
}
