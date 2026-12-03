import { createServer } from "node:http";
import quote from "../api/quote.js";

createServer((req, res) => {
  if (new URL(req.url, "http://localhost").pathname === "/api/quote") {
    return quote(req, res);
  }
  res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ message: "接口不存在。" }));
}).listen(3001, "127.0.0.1", () => {
  console.log("Stock API listening on http://127.0.0.1:3001");
});
