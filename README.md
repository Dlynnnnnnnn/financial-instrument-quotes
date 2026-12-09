# 金融标的行情与公告检索系统

自然语言处理课程大作业第一阶段的可运行前后端分离项目。页面保留原有的模拟行情查询，同时新增“场外信息”模块：输入 A 股代码／公司名称或公告标题关键词，服务端从巨潮资讯网检索上市公司公告，清洗可提取的 PDF 文本，并将公告元数据与摘要持久化到 PostgreSQL。

## 功能范围

- **模拟行情**：输入中文名称、英文名、拼音或六位股票代码，展示固定模拟收盘价和走势。
- **真实场外信息**：数据源为[巨潮资讯网](https://www.cninfo.com.cn/)的上市公司公告接口和公告 PDF。
- **两种检索方式**：
  - 股票代码／公司名称：先解析公司，再按公司查询公告；
  - 公告标题关键词：只在巨潮公告标题字段中检索，不宣称对 PDF 正文做全文检索。
- **文本处理**：服务端下载 PDF，使用 `pdfjs-dist` 提取文字，去除控制字符、重复空白和多余换行，保存前 160 个字符摘要。
- **去重与持久化**：以 `source + source_id` 做唯一键；重复查询走 30 分钟成功缓存，并使用 UPSERT 更新公告元数据。
- **安全边界**：单次最多解析 5 份 PDF；单份最多 12 MB、120 页；扫描版或过大的附件保留原文链接并标记为不可解析。

## 本地运行

需要 Node.js 22.12+ 或 24.x。

```sh
npm ci
npm run dev
```

浏览器打开 `http://127.0.0.1:5173`。Vite 会把 `/api/quote` 和 `/api/announcements` 转发到 `http://127.0.0.1:3001`。

开发模式默认使用项目目录下的 `.announcement-db`（PGlite），不需要另装数据库。它只用于本地验证，不应作为 Render 生产数据盘。

```sh
npm test
npm run build
```

## 公告接口

```text
GET /api/announcements?mode=company&query=002594&from=2026-12-01&to=2026-12-09
GET /api/announcements?mode=keyword&query=股份回购&from=2026-12-01&to=2026-12-09
```

参数说明：

- `mode`：`company` 或 `keyword`；
- `query`：六位股票代码／公司名称，或公告标题关键词，最长 80 个字符；
- `from`、`to`：`YYYY-MM-DD` 日期，范围最多 90 天；
- `page`：从 1 开始，页面大小 10。

返回结果中的 `parseStatus` 可能为 `ready`、`pending`、`no_text`、`too_large` 或 `unavailable`。`ready` 才代表成功抽取了 PDF 文本；所有结果都提供巨潮原公告 URL。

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
4. 访问 Render 分配的 HTTPS 地址，先查询 `002594`，再查询标题关键词，例如 `股份回购`。

不要把真实 `DATABASE_URL` 写入 Git、README、前端代码或截图。连接串可能包含数据库密码。

## 已验证场景

在本地已验证：

- `002594` 在 2026 年 12 月 1 日至 9 日返回比亚迪公告并成功抽取 PDF 摘要；
- 标题关键词“向特定对象发行股票”在 2026 年 12 月 8 日返回多条公告；
- 重复查询命中本地持久化记录；
- 生产模式无 `DATABASE_URL` 时返回可解释的 503；
- `npm test` 与 `npm run build` 通过。

## 字体与课程说明

页面沿用课程演示所需的杂志／报纸风格和本地字体。行情数据仍为固定模拟数据；公告内容来自第三方公开披露平台，页面提供原文链接，使用时应以原公告及其更新时间为准。
