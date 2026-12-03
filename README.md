# 金融标的行情查询系统

自然语言处理课程大作业第一阶段。输入 A 股代码或完整中文名称，浏览器向 Node.js 接口发出查询，随后展示模拟收盘价、涨跌幅和历史走势。

## 本地运行

使用 Node.js 22.12+ 或 24.x。

```sh
npm ci
npm run dev
```

浏览器打开 `http://127.0.0.1:5173`。Vite 将 `/api` 请求转发到 `127.0.0.1:3001`。`npm run build` 生成前端产物 `dist/`。

输入股票简称、英文名或拼音，例如 `茅台`、`CATL`、`ping an`，可以从输入框下方的建议中选择股票。建议按完整匹配、前缀匹配、包含匹配依次排序，范围为标的索引中的 12 只模拟股票。

## 验收用例

| 查询输入 | HTTP | 页面结果 |
| --- | --- | --- |
| `600519` | 200 | 贵州茅台，模拟收盘价 1,538.60 元，涨幅 +1.95% |
| `000001` | 200 | 平安银行，保留代码前导零 |
| `ABC` | 400 | 提示输入 6 位数字股票代码 |
| `123456` | 404 | 提示该代码未收录 |
| `贵州茅台`（按中文名称） | 200 | 贵州茅台，返回股票代码 `600519` |
| `招商银行`（按中文名称） | 200 | 招商银行，返回股票代码 `600036` |
| `中国石油`（按中文名称） | 404 | 提示该名称未收录 |

按代码使用 `GET /api/quote?symbol=600519`。按名称使用 `GET /api/quote?name=贵州茅台`，发送请求时对中文进行 URL 编码。返回 JSON，其中 `source` 为 `mock`，`history` 包含 9 个固定收盘价样本。页面数据仅供课程演示。

## 部署到 Render

[在 Render 上部署](https://render.com/deploy?repo=https%3A%2F%2Fgithub.com%2FDlynnnnnnnn%2Ffinancial-instrument-quotes)

根目录的 `render.yaml` 定义了一个免费 Node.js Web Service。构建命令为 `npm ci --include=dev && npm run build`，启动命令为 `npm start`。在本地执行 `npm run build` 和 `npm start` 后，可在 `http://127.0.0.1:10000` 验证生产模式。部署后，Render 提供的同一个 HTTPS 地址同时托管页面和 `/api/quote`。

## 网页字体

- 页首站名与主标题使用仓耳非白 W05，随站点提供[仓耳字库授权声明](public/font-licenses/tsanger-feibai.pdf)。
- 正文使用随网站加载的锐字潮牌真言简 2.0（WOFF2），缺字时回退到 Yusei Magic。Yusei Magic 遵循 [SIL Open Font License 1.1](public/font-licenses/yusei-magic-ofl.txt)。字体未覆盖的字形由浏览器使用系统字体显示。
