// EMA starts at the first close. Warm-up values are hidden until 26/34 bars.
const round = (value) => Math.round(value * 1e6) / 1e6;

export function movingAverage(values, period) {
  if (!Number.isInteger(period) || period < 1) throw new RangeError("Invalid MA period");
  let sum = 0;
  return values.map((value, index) => {
    sum += value;
    if (index >= period) sum -= values[index - period];
    return index + 1 < period ? null : round(sum / period);
  });
}

export function calculateMacd(values) {
  let fast, slow, signal = 0;
  return values.map((value, index) => {
    fast = index === 0 ? value : fast + (2 / 13) * (value - fast);
    slow = index === 0 ? value : slow + (2 / 27) * (value - slow);
    const dif = fast - slow;
    signal += (2 / 10) * (dif - signal);
    return {
      dif: index >= 25 ? round(dif) : null,
      dea: index >= 33 ? round(signal) : null,
      histogram: index >= 33 ? round(2 * (dif - signal)) : null,
    };
  });
}

export function referenceLimitRate(symbol, name, date = "9999-12-31") {
  if (/^(4|8|92)/.test(symbol)) return 0.3;
  if (/^(30|68)/.test(symbol)) return 0.2;
  // Main-board risk-warning bands changed from 5% to 10% on 2026-07-06.
  return /ST/i.test(name) && date < "2026-07-06" ? 0.05 : 0.1;
}

export function calculateFeatures(bars, { symbol, name = "", interval = "daily", rawBars = [], totalTradingDays = null } = {}) {
  const close = bars.map((bar) => bar.close);
  const mas = [5, 10, 20].map((period) => movingAverage(close, period));
  const macd = calculateMacd(close);
  const raw = new Map(rawBars.map((bar, index) => [bar.date, { bar, previous: rawBars[index - 1], index }]));
  return bars.map((bar, index) => {
    const baseline = index < 20 ? null : bars.slice(index - 20, index).reduce((sum, item) => sum + item.volume, 0) / 20;
    const volumeRatio = baseline > 0 ? round(bar.volume / baseline) : null;
    const markers = [];
    if (volumeRatio > 2) markers.push({ type: "volume-spike", label: "放量", value: volumeRatio });
    // Raw prices are used for tick rounding. Current ST status cannot reconstruct past rules.
    const match = raw.get(bar.date);
    const rate = referenceLimitRate(symbol ?? "", name, bar.date);
    if (interval === "daily" && match?.previous && Number.isInteger(totalTradingDays)) {
      const listedDay = totalTradingDays - rawBars.length + match.index + 1;
      const ipoExemptDays = /^(4|8|92)/.test(symbol) ? 1 : 5;
      if (listedDay > ipoExemptDays && !/^[NC]/i.test(name)) {
        const previous = match.previous.close;
        const upper = Math.round(previous * (1 + rate) * 100 + 1e-7) / 100;
        const lower = Math.round(previous * (1 - rate) * 100 + 1e-7) / 100;
        if (Math.abs(match.bar.close - upper) < 0.005) markers.push({ type: "limit-up", label: "涨停参考", rate });
        if (Math.abs(match.bar.close - lower) < 0.005) markers.push({ type: "limit-down", label: "跌停参考", rate });
      }
    }
    return { ...bar, ma5: mas[0][index], ma10: mas[1][index], ma20: mas[2][index], macd: macd[index], volumeRatio, markers };
  });
}
