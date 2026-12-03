# AI Money · 股票行情查询

自然语言处理课程大作业第一阶段。输入 A 股代码，浏览器向 Node.js 接口发出查询，随后展示模拟收盘价、涨跌幅和历史走势。

## 本地运行

使用 Node.js 22.12+ 或 24.x。

```sh
npm ci
npm run dev
```

浏览器打开 `http://127.0.0.1:5173`。Vite 将 `/api` 请求转发到 `127.0.0.1:3001`。`npm run build` 生成前端产物 `dist/`。

## 验收用例

| 股票代码 | HTTP | 页面结果 |
| --- | --- | --- |
| `600519` | 200 | 贵州茅台，模拟收盘价 1,538.60 元，涨幅 +1.95% |
| `000001` | 200 | 平安银行，保留代码前导零 |
| `ABC` | 400 | 提示输入 6 位数字股票代码 |
| `123456` | 404 | 提示该代码未收录 |

接口为 `GET /api/quote?symbol=600519`。返回 JSON，其中 `source` 为 `mock`，`history` 包含 9 个固定收盘价样本。页面数据仅供课程演示。

## 部署到 Vercel

在 Vercel 导入该 GitHub 仓库。仓库根目录的 `vercel.json` 已配置 Vite 构建，`api/quote.js` 作为同源 HTTP 接口。也可以在登录 Vercel CLI 后执行 `npx vercel --prod`。
