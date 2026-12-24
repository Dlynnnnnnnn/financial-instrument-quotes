const cacheTtl = 60_000;

function error(status, message) {
  return Object.assign(new Error(message), { status });
}

function publishedAt(value) {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function createHotspotHandler({ apiKey = () => process.env.TAVILY_API_KEY, fetchImpl = fetch, clock = Date.now, store = null } = {}) {
  const cache = new Map();
  const active = new Map();

  return async function hotspots(req, res) {
    const send = (status, data) => res.status(status).json(data);
    if (req.method !== "GET") {
      res.set("Allow", "GET");
      return send(405, { message: "请使用 GET 请求。" });
    }
    const params = new URL(req.originalUrl ?? req.url, "http://localhost").searchParams;
    const symbol = params.get("symbol") ?? "";
    const name = (params.get("name") ?? "").trim();
    if (params.getAll("symbol").length !== 1 || params.getAll("name").length !== 1 ||
        !/^\d{6}$/.test(symbol) || !name || Array.from(name).length > 80 || /\p{Cc}/u.test(name)) {
      return send(400, { message: "请提供有效的股票代码和名称。" });
    }
    const key = apiKey();
    if (!key) return send(503, { message: "实时热点搜索尚未配置。请在服务环境变量中设置 TAVILY_API_KEY。" });

    const cacheKey = `${symbol}:${name}`;
    const cached = cache.get(cacheKey);
    if (params.get("refresh") !== "1" && cached && clock() - cached.time < cacheTtl) {
      return send(200, cached.data);
    }
    if (active.has(cacheKey)) {
      try { return send(200, await active.get(cacheKey)); }
      catch (cause) { return send(cause.status ?? 502, { message: cause.status ? cause.message : "热点搜索暂时不可用，请稍后重试。" }); }
    }

    const task = (async () => {
      let response;
      try {
        response = await fetchImpl("https://api.tavily.com/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({
            api_key: key,
            query: `A股 ${name} ${symbol} 财经 新闻 市场动态`,
            topic: "news",
            search_depth: "basic",
            time_range: "week",
            max_results: 6,
            include_answer: false,
            include_raw_content: false,
          }),
          signal: AbortSignal.timeout(12000),
        });
      } catch {
        throw error(502, "热点搜索暂时不可用，请稍后重试。");
      }
      if (response.status === 401 || response.status === 403) {
        throw error(502, "热点搜索服务密钥无效或权限不足，请检查 TAVILY_API_KEY 配置。");
      }
      if (!response.ok) throw error(502, "热点搜索服务暂时不可用，请稍后重试。");

      let payload;
      try { payload = await response.json(); }
      catch { throw error(502, "热点搜索服务返回了无法读取的数据。"); }
      if (!Array.isArray(payload?.results)) throw error(502, "热点搜索服务返回了无法读取的数据。");
      const results = payload.results.flatMap((item) => {
        if (typeof item?.title !== "string" || typeof item?.url !== "string" || typeof item?.content !== "string") return [];
        let url;
        try { url = new URL(item.url); } catch { return []; }
        if (!["http:", "https:"].includes(url.protocol)) return [];
        return [{
          title: item.title.slice(0, 240),
          url: url.href,
          summary: item.content.replace(/\s+/g, " ").trim().slice(0, 600),
          source: url.hostname.replace(/^www\./, ""),
          publishedAt: publishedAt(item.published_date),
        }];
      }).slice(0, 6);
      const data = { symbol, name, source: "Tavily Search", fetchedAt: new Date(clock()).toISOString(), results };
      if (store) {
        try { await store.saveHotspots(symbol, results, data.fetchedAt); }
        catch { data.warning = "热点已返回，但历史快照保存失败。"; }
      }
      cache.set(cacheKey, { data, time: clock() });
      if (cache.size > 100) cache.delete(cache.keys().next().value);
      return data;
    })();
    active.set(cacheKey, task);
    try {
      return send(200, await task);
    } catch (cause) {
      return send(cause.status ?? 502, { message: cause.status ? cause.message : "热点搜索暂时不可用，请稍后重试。" });
    } finally {
      active.delete(cacheKey);
    }
  };
}
