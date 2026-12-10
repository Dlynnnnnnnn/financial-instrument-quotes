import { useEffect, useRef, useState } from "react";

function dateString(date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function initialDates() {
  const today = new Date();
  const from = new Date(today);
  from.setDate(today.getDate() - 30);
  return { from: dateString(from), to: dateString(today) };
}

const timestamp = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});

export default function AnnouncementSearch() {
  const [mode, setMode] = useState("company");
  const [query, setQuery] = useState("002594");
  const [{ from, to }, setDates] = useState(initialDates);
  const [page, setPage] = useState(1);
  const [state, setState] = useState({ loading: false, data: null, error: null });
  const requestRef = useRef(null);

  useEffect(() => () => requestRef.current?.abort(), []);

  async function search(nextPage = 1) {
    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    setPage(nextPage);
    setState((current) => ({ ...current, loading: true, error: null }));
    const params = new URLSearchParams({ mode, query: query.trim(), from, to, page: String(nextPage) });
    try {
      const response = await fetch(`/api/announcements?${params}`, { signal: request.signal });
      const payload = await response.json();
      if (!response.ok) {
        setState({ loading: false, data: null, error: payload.message ?? "公告查询暂时失败。" });
        return;
      }
      setState({ loading: false, data: payload, error: null });
    } catch (error) {
      if (error.name !== "AbortError") setState({ loading: false, data: null, error: "暂时无法连接公告服务，请稍后重试。" });
    }
  }

  return (
    <section id="announcements" className="news-desk panel" aria-labelledby="news-title">
      <div className="news-heading">
        <div>
          <div className="eyebrow news-kicker">场外信息 · 巨潮资讯网</div>
          <h2 id="news-title">上市公司公告</h2>
        </div>
        <span className="news-source">真实公告</span>
      </div>
      <p className="news-intro">按上市公司或公告标题查找公开披露文件；提取可读 PDF 文本并保存，扫描版公告仍可查看原文。</p>
      <form className="news-form" onSubmit={(event) => { event.preventDefault(); search(); }}>
        <div className="news-mode" role="group" aria-label="公告查询方式">
          {[["company", "股票代码 / 公司"], ["keyword", "公告标题关键词"]].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={mode === value}
              onClick={() => setMode(value)}>{label}</button>
          ))}
        </div>
        <label htmlFor="announcement-query">{mode === "company" ? "输入六位股票代码或公司名称" : "搜索公告标题"}</label>
        <input id="announcement-query" value={query} onChange={(event) => setQuery(event.target.value)}
          maxLength={80} required placeholder={mode === "company" ? "例如 002594、比亚迪、贵州茅台" : "例如 股份回购、业绩预告"} />
        <div className="news-dates">
          <label>开始日期<input type="date" value={from} onChange={(event) => setDates((dates) => ({ ...dates, from: event.target.value }))} required /></label>
          <label>结束日期<input type="date" value={to} onChange={(event) => setDates((dates) => ({ ...dates, to: event.target.value }))} required /></label>
        </div>
        <button className="submit news-submit" type="submit" disabled={state.loading}>
          {state.loading ? "正在获取并整理公告…" : "查询并保存公告"}<span aria-hidden="true">↗</span>
        </button>
      </form>
      <div className="news-results" aria-live="polite" aria-busy={state.loading}>
        {state.error && <p className="news-alert" role="alert">{state.error}</p>}
        {state.data && <>
          {state.data.warning && <p className="news-alert">{state.data.warning}</p>}
          <div className="news-result-meta">
            <span>{state.data.mode === "company" ? `${state.data.company?.name} ${state.data.company?.symbol} · 公告` : `标题关键词：“${state.data.query}”`}</span>
            <span>{state.data.items.length ? `本页 ${state.data.items.length} 条` : "暂无匹配公告"}</span>
          </div>
          {state.data.items.map((item) => <article className="announcement" key={item.id}>
            <div className="announcement-meta"><span>{item.company} · {item.symbol}</span><time dateTime={item.publishedAt}>{timestamp.format(new Date(item.publishedAt))}</time></div>
            <h3><a className="announcement-title" href={`#announcement/${encodeURIComponent(item.id)}`}>{item.title}</a></h3>
            {item.excerpt
              ? <p className="announcement-excerpt">{item.excerpt}</p>
              : <p className="announcement-excerpt muted">{item.parseStatus === "pending" ? "正文待提取，可打开详情查看。" : "暂未能提取文本，仍可查看原公告 PDF。"}</p>}
            <a href={item.url} target="_blank" rel="noreferrer">查看巨潮原公告 <span aria-hidden="true">↗</span></a>
          </article>)}
          <div className="news-pagination">
            <span>数据已归档 · 来源：巨潮资讯网</span>
            {state.data.hasMore && <button type="button" disabled={state.loading} onClick={() => search(page + 1)}>下一页 →</button>}
          </div>
          <p className="news-note">{state.data.note} 最近成功采集：{state.data.fetchedAt ? timestamp.format(new Date(state.data.fetchedAt)) : "本次查询"}</p>
        </>}
        {!state.data && !state.error && <p className="news-empty">输入股票或标题关键词，即可查询真实公告并将整理后的文本存入数据库。</p>}
      </div>
    </section>
  );
}
