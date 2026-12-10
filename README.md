# 金融标的行情与公告检索系统

自然语言处理课程大作业的前后端分离项目。行情模块接入腾讯财经最新报价与不复权日线数据，场外信息模块接入真实上市公司公告。输入 A 股代码／公司名称或公告标题关键词，服务端从巨潮资讯网检索上市公司公告，清洗可提取的 PDF 文本，并将公告元数据与摘要持久化到 PostgreSQL。

## 功能范围

- **真实行情**：通过腾讯财经公开行情接口获取最新价格、昨收、涨跌额、涨跌幅及最近最多 30 个交易日的不复权日线。支持沪深北 A 股代码，常用标的支持英文和拼音别名，其他中文公司名通过巨潮解析。联想列表提供本地常用标的。页面展示源端行情时间（北京时间），查询时更新，服务端缓存 30 秒。同股票并发请求合并，上游失败返回可重试错误。
- **真实场外信息**：数据源为[巨潮资讯网](https://www.cninfo.com.cn/)的上市公司公告接口和公告 PDF；实时新闻热点由服务端通过 Tavily Search API 检索。
- **实时新闻热点**：选中股票后自动搜索最近一周的关联财经报道，展示标题、摘要、媒体域名、发布时间和查询时间；提供手动刷新，服务器缓存 60 秒。API 密钥只从服务端环境变量 `TAVILY_API_KEY` 读取。
- **两种检索方式**：
  - 股票代码／公司名称：先解析公司，再按公司查询公告；
  - 公告标题关键词：只在巨潮公告标题字段中检索，不宣称对 PDF 正文做全文检索。
- **文本处理**：服务端下载 PDF，使用 `pdfjs-dist` 提取文字，去除控制字符、重复空白和多余换行，保存前 160 个字符摘要。
- **正文清洗与详情**：提取 PDF 文本后清理控制／零宽字符和字体映射残码，移除页码及跨页重复边缘文字，整理空白、中文断行与段落；点击公告标题可打开完整清洗正文详情，并直达巨潮原公告。清洗版本升级时，旧正文在列表刷新或打开详情时重新提取。
- **去重与持久化**：以 `source + source_id` 做唯一键；重复查询走 30 分钟成功缓存，并使用 UPSERT 更新公告元数据。
- **安全边界**：单次最多解析 5 份 PDF；单份最多 12 MB、120 页；扫描版或过大的附件保留原文链接并标记为不可解析。

## 本地运行

需要 Node.js 22.12+ 或 24.x。

```sh
npm ci
npm run dev
```

浏览器打开 `http://127.0.0.1:5173`。Vite 会把 `/api/quote`、`/api/announcements` 和 `/api/hotspots` 转发到 `http://127.0.0.1:3001`。实时热点还需要设置 `TAVILY_API_KEY`；未设置时行情和公告功能不受影响，热点区域会提示配置方法。

开发模式默认使用项目目录下的 `.announcement-db`（PGlite），不需要另装数据库。它只用于本地验证，不应作为 Render 生产数据盘。

```sh
npm test
npm run build
```

## 行情接口

```text
GET /api/quote?symbol=600519
GET /api/quote?name=比亚迪
GET /api/quote?name=Moutai
```

`symbol` 和 `name` 二选一。返回 `price`、`previousClose`、`change`、`changePercent`、`history`，以及 `source=tencent`、`sourceName`、`asOf`、`quotedAt`、`fetchedAt` 和 `adjustment=none`。`asOf` 是源端行情日期，`quotedAt` 是带北京时间偏移的行情时间，`fetchedAt` 是服务器获取时间。名称不明确时返回候选公司和代码。行业信息来自本地常用标的表，其他股票显示“未提供”。

源端使用 `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh600519,day,,,30,`，最后一个空参数请求不复权日线。报价和日线从同一个响应解析。日线的当日数据会随行情变化，非交易时段展示源端最后更新的报价。公开接口可能有延迟，时效以页面行情时间为准。

## 公告接口

```text
GET /api/announcements?mode=company&query=002594&from=2026-12-01&to=2026-12-09
GET /api/announcements?mode=keyword&query=股份回购&from=2026-12-01&to=2026-12-09
GET /api/announcements?id=announcementId
```

参数说明：

- `mode`：`company` 或 `keyword`；
- `query`：六位股票代码／公司名称，或公告标题关键词，最长 80 个字符；
- `from`、`to`：`YYYY-MM-DD` 日期，范围最多 90 天；
- `page`：从 1 开始，页面大小 10。
- `id`：读取已归档公告详情及完整清洗后正文；详情页也提供巨潮原文链接。

返回结果中的 `parseStatus` 可能为 `ready`、`pending`、`no_text`、`too_large` 或 `unavailable`。`ready` 才代表成功抽取了 PDF 文本；所有结果都提供巨潮原公告 URL。

## 实时热点接口

```text
GET /api/hotspots?symbol=002594&name=比亚迪
GET /api/hotspots?symbol=002594&name=比亚迪&refresh=1
```

热点只在服务端访问 Tavily，不会把 API Key 返回给浏览器。设置 `TAVILY_API_KEY` 后即可使用；每只股票结果缓存 60 秒，`refresh=1` 会立即重新搜索。来源标题链接直接指向原报道。

## 生产环境与 Render

Render 的 Web Service 文件系统不适合保存生产数据库，因此必须单独准备一个托管 PostgreSQL（推荐 Render PostgreSQL、Neon 或 Supabase），再把连接串作为服务环境变量 `DATABASE_URL`。如果生产进程没有 `DATABASE_URL`，行情页面仍可启动，但公告接口会明确返回 HTTP 503，而不会把数据写到临时磁盘。

本项目根目录的 [`render.yaml`](./render.yaml) 已定义 Node.js Web Service：

- 构建：`npm ci --include=dev && npm run build`；
- 启动：`npm start`；
- 健康检查：`/`。

部署步骤：

1. 将代码推送到 GitHub，并在 Render 选择该仓库；
2. 创建 PostgreSQL 数据库，复制 Internal Database URL；
3. 在 Web Service 的 Environment 中新增 `DATABASE_URL`，保存并重新部署；
4. 在 Web Service 环境变量中新增 `TAVILY_API_KEY`（从 Tavily 控制台创建 API Key）；
5. 保存并部署后，访问 Render 分配的 HTTPS 地址，查询股票即可查看热点报道。

不要把真实 `DATABASE_URL` 写入 Git、README、前端代码或截图。连接串可能包含数据库密码。

## 已验证场景

在本地已验证：

- `002594` 在 2026 年 12 月 1 日至 9 日返回比亚迪公告并成功抽取 PDF 摘要；
- 标题关键词“向特定对象发行股票”在 2026 年 12 月 8 日返回多条公告；
- 重复查询命中本地持久化记录；
- 生产模式无 `DATABASE_URL` 时返回可解释的 503；
- `npm test` 与 `npm run build` 通过。

## 字体与课程说明

页面沿用课程演示所需的杂志／报纸风格和本地字体。行情来自腾讯财经公开接口，公告来自巨潮资讯公开披露平台。页面展示行情源端时间及公告原文链接。
