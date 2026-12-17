const up = "#ad4038";
const down = "#34705a";
const ink = "#55554e";
const format = (value, digits = 2) => value === null || value === undefined ? "—" :
  Number(value).toLocaleString("zh-CN", { maximumFractionDigits: digits, minimumFractionDigits: digits });
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));

export function createChartOptions(payload, { ma = true, macd = true, markers = true } = {}) {
  const { bars, interval } = payload;
  const dates = bars.map((bar) => bar.date);
  const grids = [
    { left: 58, right: 18, top: 44, height: macd ? "42%" : "57%" },
    { left: 58, right: 18, top: macd ? "53%" : "68%", height: "13%" },
    ...(macd ? [{ left: 58, right: 18, top: "73%", height: "16%" }] : []),
  ];
  const axes = grids.map((_, index) => ({
    type: "category", data: dates, gridIndex: index, boundaryGap: true,
    axisLine: { lineStyle: { color: "#adaca3" } }, axisTick: { show: false },
    axisLabel: { show: index === grids.length - 1, color: ink, hideOverlap: true,
      formatter: (value) => interval === "daily" ? value.slice(5) : value.slice(11) },
    axisPointer: { show: true, label: { show: true } },
  }));
  const colors = ["#2444a3", "#b07b21", "#80529d"];
  const points = markers ? bars.flatMap((bar) => (bar.markers ?? []).filter((marker) => marker.type !== "volume-spike").map((marker) => ({
    name: marker.label, coord: [bar.date, marker.type === "limit-up" ? bar.high : bar.low],
    value: marker.type === "limit-up" ? "涨" : "跌", symbol: "pin", symbolSize: 24,
    itemStyle: { color: marker.type === "limit-up" ? up : down },
    label: { fontSize: 9, color: "#fff" },
  }))) : [];
  const series = [{
    name: "K线", type: "candlestick", xAxisIndex: 0, yAxisIndex: 0,
    data: bars.map((bar) => [bar.open, bar.close, bar.low, bar.high]),
    itemStyle: { color: up, color0: down, borderColor: up, borderColor0: down },
    markPoint: { data: points, animation: false },
  }];
  if (ma) for (const [index, period] of [5, 10, 20].entries()) series.push({
    name: `MA${period}`, type: "line", data: bars.map((bar) => bar[`ma${period}`]),
    xAxisIndex: 0, yAxisIndex: 0, symbol: "none", lineStyle: { width: 1.4, color: colors[index] },
    itemStyle: { color: colors[index] }, connectNulls: false,
  });
  series.push({
    name: "成交量", type: "bar", xAxisIndex: 1, yAxisIndex: 1,
    data: bars.map((bar) => ({ value: bar.volume, itemStyle: { color: bar.close >= bar.open ? up : down } })),
    markPoint: { symbol: "diamond", symbolSize: 10, label: { show: false }, itemStyle: { color: "#b07b21" },
      data: markers ? bars.filter((bar) => bar.markers?.some((marker) => marker.type === "volume-spike"))
        .map((bar) => ({ name: "放量", coord: [bar.date, bar.volume] })) : [] },
  });
  if (macd) {
    series.push({ name: "MACD", type: "bar", xAxisIndex: 2, yAxisIndex: 2,
      data: bars.map((bar) => ({ value: bar.macd.histogram, itemStyle: { color: bar.macd.histogram >= 0 ? up : down } })) });
    for (const [field, label, color] of [["dif", "DIF", "#2444a3"], ["dea", "DEA", "#b07b21"]]) series.push({
      name: label, type: "line", xAxisIndex: 2, yAxisIndex: 2, symbol: "none",
      data: bars.map((bar) => bar.macd[field]), lineStyle: { width: 1.3, color }, itemStyle: { color },
    });
  }
  return {
    animation: false, backgroundColor: "transparent",
    textStyle: { fontFamily: '"REEJI Zhenyan", "Microsoft YaHei", sans-serif', color: ink },
    aria: { enabled: true, description: `${payload.name}的${interval === "daily" ? "日线" : "5分钟"}K线、成交量及技术指标图。` },
    legend: { type: "scroll", top: 4, left: 4, right: 4, pageIconSize: 10, itemWidth: 12, itemHeight: 8, itemGap: 10, selectedMode: false, textStyle: { fontSize: 11, color: ink },
      data: ["K线", ...(ma ? ["MA5", "MA10", "MA20"] : []), ...(macd ? ["DIF", "DEA", "MACD"] : [])] },
    grid: grids, xAxis: axes,
    yAxis: grids.map((_, index) => ({
      gridIndex: index, scale: true, splitNumber: index === 0 ? 4 : 2,
      name: index === 0 ? "价格 / 元" : index === 1 ? "成交量 / 手" : "MACD",
      nameTextStyle: { color: ink, fontSize: 10, align: "left" }, nameGap: 9,
      axisLabel: { fontSize: 10, color: ink, formatter: (value) => Math.abs(value) >= 1e4 ? `${format(value / 1e4, 1)}万` : format(value, index === 1 ? 0 : 2) },
      splitLine: { lineStyle: { color: "#adaca355", type: "dashed" } },
    })),
    axisPointer: { link: [{ xAxisIndex: "all" }], label: { backgroundColor: "#3e424b" } },
    tooltip: { trigger: "axis", axisPointer: { type: "cross" }, confine: true,
      backgroundColor: "#f5f4eff5", borderColor: "#adaca3", padding: 10,
      textStyle: { fontSize: 12, color: "#20211f" },
      formatter: (params) => {
        const index = params.find((item) => Number.isInteger(item.dataIndex))?.dataIndex;
        const bar = bars[index];
        if (!bar) return "";
        return [
          `<strong>${escape(bar.date)} · 北京时间</strong>`,
          `开 ${format(bar.open)}　收 ${format(bar.close)}`,
          `高 ${format(bar.high)}　低 ${format(bar.low)}`,
          `成交量 ${format(bar.volume, 0)} 手`,
          `成交额 ${format(bar.amount == null ? null : bar.amount / 1e4)} 万元`,
          ...(ma ? [`MA5 ${format(bar.ma5)} / MA10 ${format(bar.ma10)} / MA20 ${format(bar.ma20)}`] : []),
          ...(macd ? [`DIF ${format(bar.macd.dif, 3)} / DEA ${format(bar.macd.dea, 3)}`, `MACD ${format(bar.macd.histogram, 3)}`] : []),
          `相对此前20根均量 ${format(bar.volumeRatio)} 倍`,
          ...(markers && bar.markers?.length ? [bar.markers.map((marker) => escape(marker.label)).join(" · ")] : []),
        ].join("<br/>");
      },
    },
    dataZoom: [
      { type: "inside", xAxisIndex: grids.map((_, index) => index), start: interval === "daily" ? 55 : 0, end: 100 },
      { type: "slider", xAxisIndex: grids.map((_, index) => index), bottom: 1, height: 18, start: interval === "daily" ? 55 : 0, end: 100,
        borderColor: "#adaca3", fillerColor: "#2444a319", dataBackground: { lineStyle: { color: "#adaca3" } }, showDetail: false },
    ],
    series,
  };
}
