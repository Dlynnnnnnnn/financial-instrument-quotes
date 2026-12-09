import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const require = createRequire(import.meta.url);
const pdfAssets = dirname(require.resolve("pdfjs-dist/package.json"));
const assetUrl = (name) => `${join(pdfAssets, name).replaceAll("\\", "/")}/`;
const site = "https://www.cninfo.com.cn";
const files = "https://static.cninfo.com.cn";
const maxPdfBytes = 12 * 1024 * 1024;
const entities = { amp: "&", lt: "<", gt: ">", nbsp: " ", quot: '"', apos: "'" };

function plainTitle(value = "") {
  return String(value)
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (match, name) => {
      if (!name.startsWith("#")) return entities[name] ?? match;
      const point = name.toLowerCase().startsWith("#x") ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return point <= 0x10ffff ? String.fromCodePoint(point) : match;
    })
    .replace(/\s+/g, " ")
    .trim();
}

async function post(path, values) {
  const response = await fetch(site + path, {
    method: "POST", body: new URLSearchParams(values), redirect: "error", signal: AbortSignal.timeout(7000),
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`CNINFO HTTP ${response.status}`);
  return response.json();
}

export async function findCompanies(query) {
  const result = await post("/new/information/topSearch/query", { keyWord: query, maxNum: "10" });
  if (!Array.isArray(result)) throw new Error("Unexpected company response");
  return result
    .filter((stock) => stock.category === "A股" && /^\d{6}$/.test(stock.code) && stock.orgId)
    .map(({ code, orgId, zwjc }) => ({ code, orgId, name: plainTitle(zwjc) }));
}

export async function searchAnnouncements({ company, keyword, from, to }) {
  const result = await post("/new/hisAnnouncement/query", {
    pageNum: "1", pageSize: "20", column: "szse", tabName: "fulltext", seDate: `${from}~${to}`,
    stock: company ? `${company.code},${company.orgId}` : "", searchkey: keyword,
    isHLtitle: "true", plate: "", secid: "", category: "", trade: "", sortName: "", sortType: "",
  });
  if (!Number.isFinite(result?.totalAnnouncement) ||
      (!Array.isArray(result.announcements) && result.totalAnnouncement !== 0)) {
    throw new Error("Unexpected announcement response");
  }
  const unique = new Map();
  for (const item of result.announcements ?? []) {
    if (!item.announcementId || !/^\d{6}$/.test(item.secCode) || !Number.isFinite(item.announcementTime)) continue;
    if (company && item.secCode !== company.code) continue;
    const title = plainTitle(item.announcementTitle);
    if (!title || !/^\/?finalpage\/[\w./-]+\.pdf$/i.test(item.adjunctUrl ?? "")) continue;
    const url = new URL(item.adjunctUrl, files);
    if (url.origin !== files || !url.pathname.startsWith("/finalpage/")) continue;
    unique.set(String(item.announcementId), {
      id: String(item.announcementId), symbol: item.secCode, company: plainTitle(item.secName), title,
      publishedAt: new Date(item.announcementTime).toISOString(), url: url.href,
    });
  }
  return [...unique.values()].slice(0, 20);
}

async function readPdf(url) {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(8000) });
  if (!response.ok || !response.body) throw new Error(`PDF HTTP ${response.status}`);
  if (Number(response.headers.get("content-length")) > maxPdfBytes) {
    await response.body.cancel();
    return null;
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > maxPdfBytes) {
      await response.body.cancel();
      return null;
    }
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

export async function extractAnnouncement(url) {
  if (new URL(url).origin !== files || !new URL(url).pathname.startsWith("/finalpage/")) {
    throw new Error("Unexpected announcement host");
  }
  const data = await readPdf(url);
  if (!data) return { status: "too_large" };
  const task = getDocument({ data, cMapUrl: assetUrl("cmaps"), cMapPacked: true,
    standardFontDataUrl: assetUrl("standard_fonts"), useSystemFonts: false });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 120) return { status: "too_large" };
    const pages = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index);
      const { items } = await page.getTextContent();
      pages.push(items.map((item) => item.str === undefined ? "" : item.str + (item.hasEOL ? "\n" : "")).join(""));
      page.cleanup();
    }
    const body = pages.join("\n\n").replace(/\r\n?/g, "\n")
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b\u200e\u200f\ufeff]/g, "")
      .replace(/[^\S\n]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
    if (!body) return { status: "no_text" };
    const excerpt = Array.from(body.replace(/\s+/g, " "));
    return { status: "ready", body, excerpt: excerpt.slice(0, 160).join("") + (excerpt.length > 160 ? "…" : "") };
  } finally {
    await task.destroy();
  }
}
