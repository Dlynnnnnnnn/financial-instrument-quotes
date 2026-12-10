import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import StockSearch from "./StockSearch.jsx";
import AnnouncementSearch from "./AnnouncementSearch.jsx";
import AnnouncementDetail from "./AnnouncementDetail.jsx";
import Hotspots from "./Hotspots.jsx";
import { stocks } from "../api/stocks.js";
import "./style.css";

const money = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const quoteTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const signed = (value) =>
  `${value > 0 ? "+" : value < 0 ? "−" : ""}${money.format(Math.abs(value))}`;

function MarketDoodle() {
  const canvas = useRef(null);

  useEffect(() => {
    const ctx = canvas.current.getContext("2d");
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, 386, 164);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    function ink(path, color, width) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke(new Path2D(path));
    }

    const blue = "#2444a3";
    const pencil = "#494945";
    ctx.setLineDash([2, 5]);
    ink("M28 42 Q141 44 275 41 M27 72 Q153 70 275 72 M27 101 Q151 103 275 102", "#a9a9a2", 1);
    ctx.setLineDash([]);
    ink("M35 30 Q31 90 34 132 Q137 138 278 132 M31 135 Q179 138 268 134", pencil, 1.15);
    ink("M57 133 L56 107 L78 106 L78 134 M91 134 L91 96 L113 95 L113 134 M127 133 L128 103 L150 102 L150 134 M164 134 L166 81 L187 81 L187 134 M202 133 L203 68 L224 67 L224 133 M240 133 L239 56 L262 54 L263 133", pencil, 1.25);
    ink("M59 126 L74 112 M93 116 L109 99 M94 129 L109 111 M132 123 L147 108 M168 109 L184 94 M169 124 L183 110 M205 95 L220 79 M206 110 L220 96 M206 124 L219 111 M243 82 L258 66 M244 100 L258 83 M245 115 L257 102", "#808078", 0.85);
    ink("M43 94 Q58 86 78 77 T113 65 Q125 63 141 75 Q150 80 163 71 Q197 43 222 41 Q235 42 255 33 L285 14 M262 16 Q273 11 286 13 Q284 24 279 35", blue, 2.85);
    ink("M220 44 Q241 45 258 36 L282 20 M23 108 L39 108 M30 101 L30 116", blue, 1.1);
    ink("M322 48 C348 44 368 58 366 82 C365 104 344 120 322 116 C297 112 287 95 290 76 C293 58 305 50 322 48 Z M325 53 C349 51 361 64 360 83 C356 102 341 112 324 110 C303 108 293 94 296 77 C298 64 309 55 325 53 Z", blue, 1.35);
    ink("M315 69 L328 83 L339 67 M328 81 L328 99 M316 83 L340 82 M317 90 L339 89", blue, 2.35);
    ink("M352 30 Q360 27 362 18 Q362 27 371 31 Q363 33 361 42 Q360 34 352 30 Z M307 127 L299 137 M316 131 L315 143 M293 122 L282 126 M10 62 L20 67 M15 60 L13 70", blue, 1.6);
  }, []);

  return (
    <canvas
      className="market-doodle"
      width={772}
      height={328}
      ref={canvas}
      aria-hidden="true"
    />
  );
}

function Chart({ quote }) {
  const { history, name } = quote;
  const canvas = useRef(null);
  const dateLabels = [...new Set([
    history[0].date,
    history[Math.floor(history.length / 2)].date,
    history.at(-1).date,
  ])];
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
        margin + (index / Math.max(history.length - 1, 1)) * (edge - margin),
        bottom - ((close - floor) / (ceiling - floor)) * plotHeight,
      ]);

      ctx.strokeStyle = "#9d9c93";
      ctx.setLineDash([2, 5]);
      for (let index = 0; index < 4; index++) {
        const row = margin + (index / 3) * plotHeight;
        ctx.beginPath();
        ctx.moveTo(margin, row);
        ctx.lineTo(edge, row);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      const area = ctx.createLinearGradient(0, 0, 0, bottom);
      area.addColorStop(0, `${series}22`);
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
      aria-label={`${name}最近 ${history.length} 个交易日的不复权日线走势`}
    >
      <figcaption>
        <span>日线走势 · 不复权</span>
        <span>最近 {history.length} 个交易日</span>
      </figcaption>
      <div className="plot" aria-hidden="true">
        <canvas ref={canvas} />
        <ul className="chart-scale">
          {labels.map((label, index) => (
            <li key={index}>{label}</li>
          ))}
        </ul>
        <div className="chart-dates">
          {dateLabels.map((date) => (
            <span key={date}>{date.slice(5).replace("-", "/")}</span>
          ))}
        </div>
      </div>
    </figure>
  );
}

function Quote({ data, isSaved, onToggle, saveMessage }) {
  const trend = data.change < 0 ? "negative" : data.change > 0 ? "positive" : "flat";
  return (
    <article className={`quote panel ${trend}`}>
      <div className="quote-top">
        <div>
          <div className="eyebrow">
            {data.symbol}{" "}
            <span className="separator">/</span> {data.exchange}
          </div>
          <h2>{data.name}</h2>
        </div>
        <div className="quote-actions">
          <span className="quote-unit">
            最新价 <span>·</span> CNY
          </span>
          <button
            type="button"
            className="add-stock"
            aria-pressed={isSaved}
            onClick={() => onToggle(data)}
          >
            {isSaved ? "－ 取消常用标的" : "＋ 添加到常用标的"}
          </button>
        </div>
      </div>
      {saveMessage && <p className="stock-save-message" role="status">{saveMessage}</p>}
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
          <dt>行情时间 · 北京时间</dt>
          <dd><time dateTime={data.quotedAt}>{quoteTime.format(new Date(data.quotedAt))}</time></dd>
        </div>
      </dl>
      <p className="quote-source">来源：{data.sourceName} · 查询时更新，服务端缓存 30 秒。日线当日数据随行情更新，可能存在延迟。</p>
    </article>
  );
}

const savedStocksKey = "financial-instrument-quotes.saved-stocks";

function readSavedStocks() {
  try {
    const saved = JSON.parse(localStorage.getItem(savedStocksKey) ?? "null");
    if (saved === null) return stocks;
    // Earlier versions stored only user additions. The new format stores the full list.
    const entries = Array.isArray(saved) ? [...stocks, ...saved] : saved.stocks;
    if (!Array.isArray(entries)) return stocks;
    const seen = new Set();
    return entries.filter((stock) => {
      if (!stock || typeof stock.symbol !== "string" || !/^\d{6}$/.test(stock.symbol) ||
          typeof stock.name !== "string" || !stock.name.trim() || seen.has(stock.symbol)) return false;
      seen.add(stock.symbol);
      return true;
    }).map(({ symbol, name }) => ({ symbol, name, aliases: [] }));
  } catch {
    return stocks;
  }
}

function Home() {
  const [state, setState] = useState({ loading: true });
  const [commonStocks, setCommonStocks] = useState(readSavedStocks);
  const [saveMessage, setSaveMessage] = useState("");
  const searchStocks = [...stocks, ...commonStocks.filter((saved) =>
    !stocks.some((stock) => stock.symbol === saved.symbol))];
  const pending = useRef(null);

  function toggleStock(quote) {
    const isSaved = commonStocks.some((stock) => stock.symbol === quote.symbol);
    const updated = isSaved
      ? commonStocks.filter((stock) => stock.symbol !== quote.symbol)
      : [...commonStocks, { symbol: quote.symbol, name: quote.name, aliases: [] }];
    const message = isSaved
      ? `已将${quote.name}移出常用标的。`
      : `已将${quote.name}添加到常用标的。`;
    setCommonStocks(updated);
    try {
      localStorage.setItem(savedStocksKey, JSON.stringify({ version: 2, stocks: updated }));
      setSaveMessage(message);
    } catch {
      setSaveMessage(`${message}浏览器存储不可用，本次更改仅在当前页面生效。`);
    }
  }

  async function lookup(query) {
    setSaveMessage("");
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
      <main className="container main">
        <div className="intro">
          <div>
            <div className="eyebrow intro-market">沪深北 A 股 · 人民币</div>
            <h1>股票行情查询</h1>
            <p>输入中文、英文、拼音或股票代码，查看最新报价与日线走势。</p>
          </div>
          <MarketDoodle />
        </div>
        <div className="board">
          <StockSearch
            lookup={lookup}
            selectedSymbol={state.data?.symbol}
            stocks={searchStocks}
            commonStocks={commonStocks}
          />
          <section
            className="results"
            aria-label="查询结果"
            aria-live="polite"
            aria-busy={!!state.loading}
          >
            {state.data ? (
              <>
                <Quote
                  data={state.data}
                  isSaved={commonStocks.some((stock) => stock.symbol === state.data.symbol)}
                  onToggle={toggleStock}
                  saveMessage={saveMessage}
                />
                <Hotspots quote={state.data} />
              </>
            ) : (
              <div className="panel placeholder">
                <h2>{state.loading ? "正在查询…" : "未能显示行情"}</h2>
                {state.error && <p>{state.error}</p>}
              </div>
            )}
          </section>
        </div>
        <AnnouncementSearch />
      </main>
  );
}

function App() {
  const [hash, setHash] = useState(() => location.hash);
  const id = hash.match(/^#announcement\/(\d{1,40})$/)?.[1];
  useEffect(() => {
    function update() {
      setHash(location.hash);
    }
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  useEffect(() => {
    if (id) window.scrollTo(0, 0);
    else if (hash === "#announcements") document.getElementById("announcements")?.scrollIntoView();
  }, [hash, id]);
  return (
    <>
      <header className="header">
        <div className="container header-inner">
          <span className="brand">金融标的行情查询系统</span>
          <span className="header-status">{id ? "真实公告" : "真实行情"}</span>
        </div>
      </header>
      <div hidden={!!id}><Home /></div>
      {id && <AnnouncementDetail key={id} id={id} />}
      <footer className="container footer">
        行情来源：腾讯财经 · 公告来源：巨潮资讯网。
      </footer>
    </>
  );
}

createRoot(document.getElementById("root")).render(<App />);
