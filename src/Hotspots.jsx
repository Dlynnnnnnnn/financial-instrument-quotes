import { useEffect, useState } from "react";

const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit",
});

function formatDate(value) {
  if (!value) return "时间未提供";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateFormat.format(date) : "时间未提供";
}

export default function Hotspots({ quote }) {
  const [state, setState] = useState({ loading: true });
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const request = new AbortController();
    async function load() {
      setState({ loading: true });
      try {
        const params = new URLSearchParams({ symbol: quote.symbol, name: quote.name });
        if (refresh) params.set("refresh", "1");
        const response = await fetch(`/api/hotspots?${params}`, { signal: request.signal });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.message ?? "实时热点暂时不可用。");
        if (!request.signal.aborted) setState({ data: payload });
      } catch (error) {
        if (error.name !== "AbortError" && !request.signal.aborted) setState({ error: error.message });
      }
    }
    load();
    return () => request.abort();
  }, [quote.symbol, quote.name, refresh]);

  return (
    <section className="hotspots panel" aria-labelledby="hotspots-title" aria-live="polite" aria-busy={!!state.loading}>
      <div className="hotspots-heading">
        <div>
          <div className="eyebrow news-kicker">实时搜索 · 最近一周</div>
          <h2 id="hotspots-title">{quote.name} 相关热点</h2>
        </div>
        <button className="hotspots-refresh" type="button" disabled={state.loading}
          onClick={() => setRefresh((count) => count + 1)}>
          {state.loading ? "搜索中…" : "刷新热点 ↻"}
        </button>
      </div>
      {state.error && <p className="news-alert" role="status">{state.error}</p>}
      {state.data && <>
        <div className="hotspots-meta">
          <span>来源：{state.data.source}</span>
          <span>查询于 {formatDate(state.data.fetchedAt)} · 缓存 60 秒</span>
        </div>
        {state.data.results.length ? <div className="hotspot-list">
          {state.data.results.map((item) => <article className="hotspot" key={item.url}>
            <div className="announcement-meta"><span>{item.source}</span><time>{formatDate(item.publishedAt)}</time></div>
            <h3><a href={item.url} target="_blank" rel="noreferrer">{item.title}</a></h3>
            <p>{item.summary}</p>
          </article>)}
        </div> : <p className="news-empty">最近一周没有检索到相关报道。</p>}
      </>}
    </section>
  );
}
