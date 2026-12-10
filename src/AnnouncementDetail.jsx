import { useEffect, useState } from "react";

const timestamp = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit",
});

const unavailable = {
  no_text: "这份 PDF 暂无可提取的文字内容，请查看原公告。",
  too_large: "这份 PDF 超出自动提取的尺寸或页数限制，请查看原公告。",
  unavailable: "暂时无法提取正文，请查看原公告。",
};

export default function AnnouncementDetail({ id }) {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    const request = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/announcements?${new URLSearchParams({ id })}`, { signal: request.signal });
        const data = await response.json();
        if (!request.signal.aborted) {
          setState(response.ok ? { data } : { error: data.message ?? "暂时无法读取公告详情。" });
        }
      } catch {
        if (!request.signal.aborted) setState({ error: "暂时无法读取公告详情，请稍后重试。" });
      }
    }
    load();
    return () => request.abort();
  }, [id]);

  const item = state.data;
  return (
    <main className="container main">
      <article className="announcement-detail" aria-busy={!!state.loading}>
        <a className="news-back" href="#announcements">← 返回公告列表</a>
        {state.loading && <p role="status">正在读取公告详情…</p>}
        {state.error && <p className="news-alert" role="alert">{state.error}</p>}
        {item && <>
          <div className="announcement-meta detail-meta">
            <span>{item.company} · {item.symbol}</span>
            <span>发布于 <time dateTime={item.publishedAt}>{timestamp.format(new Date(item.publishedAt))}</time></span>
          </div>
          <h1 className="detail-title">{item.title}</h1>
          <div className="detail-source-row">
            <span>巨潮资讯网{item.fetchedAt && <> · 采集于 <time dateTime={item.fetchedAt}>{timestamp.format(new Date(item.fetchedAt))}</time></>}</span>
            <a href={item.url} target="_blank" rel="noreferrer">查看巨潮原公告 ↗</a>
          </div>
          <h2 className="detail-body-title">清洗后正文</h2>
          {item.bodyText
            ? <div className="announcement-body">{item.bodyText}</div>
            : <p className="announcement-excerpt muted">{unavailable[item.parseStatus] ?? "正文暂不可用，请查看原公告。"}</p>}
        </>}
      </article>
    </main>
  );
}
