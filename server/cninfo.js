import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const require = createRequire(import.meta.url);
const pdfAssets = dirname(require.resolve("pdfjs-dist/package.json"));
const assetUrl = (name) => `${join(pdfAssets, name).replaceAll("\\", "/")}/`;
const site = "https://www.cninfo.com.cn";
const files = "https://static.cninfo.com.cn";
const maxPdfBytes = 12 * 1024 * 1024;
export const cleaningVersion = 3;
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

function normalizePdfLine(value) {
  return value
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b\u200e\u200f\ufeff\u00ad]/g, "")
    .replace(/\bFF[\da-f]{3}\b/gi, " ")
    .replace(/[\u00a0\u3000]/g, " ")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\s+([，。！？；：、）》】」』])/g, "$1")
    .replace(/([（【「『])\s+/g, "$1")
    .replace(/(?:\p{Script=Han} +){2,}\p{Script=Han}/gu, (spaced) => spaced.replaceAll(" ", ""))
    .trim();
}

export function cleanAnnouncementPages(pages) {
  const pageNumber = /^(?:v?\s*第\s*[\d０-９]+\s*[页頁](?:\s*[/／共]\s*[\d０-９]+\s*[页頁]?)?(?:\s+[\d０-９]+(?:\.[\d０-９]+)*)?|[-—–]\s*[\d０-９]+\s*[-—–])$/i;
  const prepared = pages.map((text) => {
    const lines = text.split(/\r\n?|\n/).map(normalizePdfLine);
    const first = lines.findIndex(Boolean);
    const last = lines.findLastIndex(Boolean);
    return lines.slice(first, last + 1).filter((line) => !pageNumber.test(line));
  });
  const counts = (edge) => {
    const totals = new Map();
    for (const lines of prepared) {
      const line = lines.at(edge);
      if (lines.filter(Boolean).length > 1 && line && line.length <= 80 && /\p{Script=Han}/u.test(line)) {
        totals.set(line, (totals.get(line) ?? 0) + 1);
      }
    }
    return totals;
  };
  const headers = counts(0);
  const footers = counts(-1);
  const seenHeaders = new Set();
  const seenFooters = new Set();

  return prepared.map((lines) => {
    // Preserve one occurrence of repeated edge text, including document titles.
    const header = lines[0];
    const footer = lines.at(-1);
    const repeatedHeader = lines.filter(Boolean).length > 1 && headers.get(header) >= 2;
    const repeatedFooter = lines.filter(Boolean).length > 2 && footers.get(footer) >= 2;
    const start = repeatedHeader && seenHeaders.has(header) ? 1 : 0;
    const end = repeatedFooter && seenFooters.has(footer) ? -1 : lines.length;
    if (repeatedHeader) seenHeaders.add(header);
    if (repeatedFooter) seenFooters.add(footer);
    const result = [];
    for (const line of lines.slice(start, end)) {
      const previous = result.at(-1) ?? "";
      const looksLikeHeading = /^(?:第.{1,8}[章节条]|[一二三四五六七八九十]+[、．]|[（(][一二三四五六七八九十\d]+[）)]|\d+[、.．])/;
      if (previous.length >= 32 && /\p{Script=Han}$/u.test(previous) && /^\p{Script=Han}/u.test(line) &&
          !looksLikeHeading.test(line) && !looksLikeHeading.test(previous) &&
          !previous.includes(" ") && !line.includes(" ") && !/^.{1,12}[：:]/u.test(line)) {
        result[result.length - 1] += line;
      } else {
        result.push(line);
      }
    }
    return result.join("\n").trim();
  }).filter(Boolean).join("\n\n").replace(/\n{3,}/g, "\n\n");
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
    const body = cleanAnnouncementPages(pages);
    if (!body) return { status: "no_text" };
    const excerpt = Array.from(body.replace(/\s+/g, " "));
    return { status: "ready", body, excerpt: excerpt.slice(0, 160).join("") + (excerpt.length > 160 ? "…" : "") };
  } finally {
    await task.destroy();
  }
}
