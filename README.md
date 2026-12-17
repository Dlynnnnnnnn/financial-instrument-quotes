# 金融标的行情与公告检索系统

自然语言处理课程大作业的前后端分离项目。行情模块接入腾讯财经最新报价与东方财富真实日线／5分钟行情数据，场外信息模块接入真实上市公司公告。输入 A 股代码／公司名称或公告标题关键词，服务端从巨潮资讯网检索上市公司公告，清洗可提取的 PDF 文本，并将公告元数据与摘要持久化到 PostgreSQL。

## 功能范围

- **真实行情**：通过腾讯财经公开行情接口获取最新价格、昨收、涨跌额、涨跌幅。交互图表独立从东方财富获取最近约一年的前复权日线及最近交易日的5分钟不复权行情。支持沪深北 A 股代码，常用标的支持英文和拼音别名，其他中文公司名通过巨潮解析。联想列表提供本地常用标的。页面展示源端行情时间（北京时间），查询时更新，服务端缓存 30 秒。同股票并发请求合并，上游失败返回可重试错误。
- **量化图表**：ECharts 联动展示规范 OHLC K 线、成交量及 MACD 子图，叠加 MA5／10／20，支持周期切换、指标开关、十字光标、悬停详情、滚轮缩放和区间拖动。标记异常放量及日线涨跌停参考。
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

浏览器打开 `http://127.0.0.1:5173`。Vite 会把 `/api/quote`、`/api/klines`、`/api/announcements` 和 `/api/hotspots` 转发到 `http://127.0.0.1:3001`。实时热点还需要设置 `TAVILY_API_KEY`；未设置时行情和公告功能不受影响，热点区域会提示配置方法。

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

## K 线与量化特征接口

```text
GET /api/klines?symbol=600519&interval=daily
GET /api/klines?symbol=002594&interval=5m
GET /api/klines?symbol=600519&interval=daily&refresh=1
```

- `symbol` 接受沪深北 A 股六位代码，`interval` 支持 `daily`（默认）和 `5m`。
- 日线从东方财富获取最多500根前复权行情，预热指标后返回最近252根。5分钟线获取最多600根不复权行情，预热后仅返回最近有数据的交易日。
- 每根记录包含 `date/open/close/high/low/volume/amount`、`ma5/ma10/ma20`、`macd`、`volumeRatio` 和 `markers`。价格单位为元，成交量为手，成交额为元。时间按北京时间解释。
- 返回源端名称、复权方式、行情截止时间 `asOf`、获取时间 `fetchedAt` 及 `cached`。最新未结束的 K 线会随上游更新。最新报价快照与图表可能有时间差，应分别查看各自时间。
- 日线缓存15分钟，5分钟线缓存30秒，同标的同周期并发合并。`refresh=1` 绕过已有缓存，并复用进行中的上游请求。分时页面在可见时每60秒刷新。
- 上游超时、空数据或无效 OHLC 返回502，参数错误返回400。图表首次失败提供重试，刷新失败保留并明确标注上次成功数据。腾讯报价独立提供，不用模拟行情填补失败。

### 指标方法

MA 为最近 N 根收盘价的简单平均。DIF = EMA12 − EMA26，DEA = EMA9(DIF)，MACD 柱 = 2 × (DIF − DEA)。EMA 从请求历史的首个收盘价初始化。MA 不足 N 根时为空，DIF 前25根为空，DEA／MACD 前33根为空。5分钟模式按 K 线根数计算，预热包含此前交易日。

异常放量定义为本根成交量严格大于此前20根平均成交量的2倍，当前根不参与基准。日线涨跌停参考使用另取的不复权收盘价及上一交易日收盘价，按分取整。规则区分主板10%、创业板／科创板20%和北交所30%。当前名称含ST的主板股票，2026年7月6日之前的历史按5%参考，此后按10%参考。结合源端总交易天数排除可识别的上市初期。缺少原始行情或上市天数时跳过标记。

历史ST身份变化、除权除息参考价、重新上市等特殊状态尚未完整覆盖，因此涨跌停标记仅供参考。公开数据源可能延迟、限流或中断，非交易时间展示最近交易日。项目用于课程演示，不承诺交易级实时性。资金流向和指数对比暂未加入。

采用现有 Node 服务直接接入公开数据源，保持单个 Render 服务部署，无需新增 Python 运行环境或行情密钥。来源为东方财富公开行情接口，上游服务可用性及使用条件以提供方为准。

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
- `npm test` 与 `npm run build` 通过；
- K 线解析、MA／MACD 数值、指标预热、异常放量、涨跌停参考、接口缓存／并发／失败重试和图表映射均有自动化测试；
- 沪市 `600519`、深市 `002594`、北交所 `920002` 的日线与5分钟真实行情已完成本地接入验证。

## 字体与课程说明

页面沿用课程演示所需的杂志／报纸风格和本地字体。行情来自腾讯财经和东方财富公开接口，公告来自巨潮资讯公开披露平台。页面展示行情源端时间及公告原文链接。
