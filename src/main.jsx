import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";

const examples = [
  ["600519", "贵州茅台"],
  ["000001", "平安银行"],
  ["300750", "宁德时代"],
];
const money = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const signed = (value) =>
  `${value > 0 ? "+" : value < 0 ? "−" : ""}${money.format(Math.abs(value))}`;

function Brand() {
  return (
    <div className="brand">
      <span className="brand-icon" aria-hidden="true">
        ↗
      </span>
      <span>金融标的行情查询系统</span>
    </div>
  );
}

function Chart({ quote }) {
  const { history, name } = quote;
  const canvas = useRef(null);
  const values = history.map((point) => point.close);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const spread = max - min || 1;
  const ceiling = max + spread * 0.15;
  const floor = min - spread * 0.12;
  const labels = Array.from({ length: 4 }, (_, index) =>
    money.format(ceiling - (index / 3) * (ceiling - floor)),
  );

  useEffect(() => {
    const element = canvas.current;
    const ctx = element.getContext("2d");
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      const ratio = window.devicePixelRatio || 1;
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

      const margin = 4;
      const bottom = height - margin;
      const plotHeight = bottom - margin;
      const edge = width - margin;
      const series = getComputedStyle(element)
        .getPropertyValue("--series")
        .trim();
      const points = history.map(({ close }, index) => [
        margin + (index / (history.length - 1)) * (edge - margin),
        bottom - ((close - floor) / (ceiling - floor)) * plotHeight,
      ]);

      ctx.strokeStyle = "#3b4137";
      ctx.setLineDash([2, 4]);
      for (let index = 0; index < 4; index++) {
        const row = margin + (index / 3) * plotHeight;
        ctx.beginPath();
        ctx.moveTo(margin, row);
        ctx.lineTo(edge, row);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      const area = ctx.createLinearGradient(0, 0, 0, bottom);
      area.addColorStop(0, `${series}38`);
      area.addColorStop(1, `${series}00`);
      ctx.beginPath();
      ctx.moveTo(margin, bottom);
      points.forEach(([x, y]) => ctx.lineTo(x, y));
      ctx.lineTo(edge, bottom);
      ctx.closePath();
      ctx.fillStyle = area;
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(...points[0]);
      points.slice(1).forEach(([x, y]) => ctx.lineTo(x, y));
      ctx.strokeStyle = series;
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(...points.at(-1), 3, 0, Math.PI * 2);
      ctx.fillStyle = series;
      ctx.fill();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [history, floor, ceiling]);

  return (
    <figure
      className="chart"
      aria-label={`${name}最近 ${history.length} 个样本的模拟收盘价走势`}
    >
      <figcaption>
        <span>收盘价走势</span>
        <span>最近 {history.length} 个样本</span>
      </figcaption>
      <div className="plot" aria-hidden="true">
        <canvas ref={canvas} />
        <ul className="chart-scale">
          {labels.map((label, index) => (
            <li key={index}>{label}</li>
          ))}
        </ul>
        <div className="chart-dates">
          {[
            history[0],
            history[Math.floor(history.length / 2)],
            history.at(-1),
          ].map(({ date }) => (
            <span key={date}>{date.slice(5).replace("-", "/")}</span>
          ))}
        </div>
      </div>
    </figure>
  );
}

function Quote({ data }) {
  return (
    <article className={`quote panel ${data.change < 0 ? "negative" : ""}`}>
      <div className="quote-top">
        <div>
          <div className="eyebrow">
            <span className="signal" /> {data.symbol}{" "}
            <span className="separator">/</span> {data.exchange}
          </div>
          <h2>{data.name}</h2>
        </div>
        <span className="quote-unit">
          CNY <span>·</span> 人民币
        </span>
      </div>
      <div className="price-row">
        <span className="price">{money.format(data.price)}</span>
        <span className="move">
          {signed(data.change)} <span>({signed(data.changePercent)}%)</span>
        </span>
      </div>
      <Chart quote={data} />
      <dl className="stats">
        <div>
          <dt>前一收盘</dt>
          <dd>{money.format(data.previousClose)}</dd>
        </div>
        <div>
          <dt>所属行业</dt>
          <dd>{data.sector}</dd>
        </div>
        <div>
          <dt>样本日期</dt>
          <dd>{data.asOf}</dd>
        </div>
      </dl>
    </article>
  );
}

function App() {
  const [field, setField] = useState("symbol");
  const [input, setInput] = useState("600519");
  const byName = field === "name";
  const [state, setState] = useState({ loading: true });
  const pending = useRef(null);

  async function lookup(query) {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setState({ loading: true });
    try {
      const response = await fetch(`/api/quote?${new URLSearchParams(query)}`, {
        signal: request.signal,
      });
      const payload = await response.json();
      if (!response.ok) {
        setState({ error: payload.message });
      } else {
        setState({ data: payload });
      }
    } catch (error) {
      if (error.name !== "AbortError")
        setState({ error: "暂时无法获取行情，请检查连接后重试。" });
    }
  }

  useEffect(() => {
    lookup({ symbol: "600519" });
    return () => pending.current?.abort();
  }, []);

  return (
    <>
      <header className="header">
        <div className="container header-inner">
          <Brand />
          <span className="header-status">
            <span className="signal" />
            模拟行情
          </span>
        </div>
      </header>
      <main className="container main">
        <div className="intro">
          <h1>股票行情查询</h1>
          <p>按 A 股代码或中文名称查询模拟报价与近期收盘走势。</p>
        </div>
        <div className="board">
          <section className="search panel" aria-labelledby="search-title">
            <h2 id="search-title">查找股票</h2>
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                lookup({ [field]: input.trim() });
              }}
            >
              <div className="search-modes" role="group" aria-label="查询方式">
                {[
                  ["symbol", "按代码"],
                  ["name", "按中文名称"],
                ].map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={field === mode}
                    onClick={() => {
                      if (field === mode) return;
                      setField(mode);
                      setInput("");
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label htmlFor="stock-query">
                {byName ? "股票中文名称" : "股票代码"}
              </label>
              <input
                id="stock-query"
                name={field}
                type="text"
                inputMode={byName ? "text" : "numeric"}
                autoComplete="off"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder={byName ? "例如 贵州茅台" : "例如 600519"}
              />
              <button type="submit" className="submit">
                查询行情 <span aria-hidden="true">→</span>
              </button>
            </form>
            <div className="examples">
              <h3>查询示例</h3>
              {examples.map(([symbol, name]) => (
                <button
                  type="button"
                  key={symbol}
                  className="example"
                  aria-pressed={state.data?.symbol === symbol}
                  onClick={() => {
                    const value = byName ? name : symbol;
                    setInput(value);
                    lookup({ [field]: value });
                  }}
                >
                  <span>{name}</span>
                  <span>{symbol}</span>
                </button>
              ))}
            </div>
          </section>
          <section
            className="results"
            aria-label="查询结果"
            aria-live="polite"
            aria-busy={!!state.loading}
          >
            {state.data ? (
              <Quote data={state.data} />
            ) : (
              <div className="panel placeholder">
                <span className="eyebrow">查询结果</span>
                <h2>{state.loading ? "正在查询…" : "未能显示行情"}</h2>
                {state.error && <p>{state.error}</p>}
              </div>
            )}
          </section>
        </div>
      </main>
      <footer className="container footer">
        固定模拟数据，仅用于课程演示。
      </footer>
    </>
  );
}

createRoot(document.getElementById("root")).render(<App />);
