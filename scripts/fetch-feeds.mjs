#!/usr/bin/env node
// Muse News Web — RSS collector.
// Fetches only public RSS/Atom feeds, keeps title + short feed description + link.
// No full text, no images, no tracking, no API keys.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const sources = JSON.parse(await readFile(`${root}/data/sources.json`, "utf8"));
const config = JSON.parse(await readFile(`${root}/config.json`, "utf8"));

const decode = (s = "") =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");

const strip = (s = "") =>
  decode(s).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

const pick = (block, tags) => {
  for (const t of tags) {
    const m = block.match(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`, "i"));
    if (m) return m[1];
  }
  return "";
};

function parseFeed(xml, src) {
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) || [];
  const items = [];
  for (const b of blocks) {
    const title = strip(pick(b, ["title"]));
    let link = strip(pick(b, ["link"]));
    if (!link) {
      const m = b.match(/<link[^>]*href=["']([^"']+)["']/i);
      link = m ? decode(m[1]) : "";
    }
    if (!title || !/^https?:\/\//.test(link)) continue;
    const desc = strip(pick(b, ["description", "summary", "content:encoded"])).slice(0, 320);
    const dateRaw = strip(pick(b, ["pubDate", "published", "updated", "dc:date"]));
    const ts = Date.parse(dateRaw);
    items.push({
      id: `${src.id}:${link}`,
      title,
      summary: desc,
      link,
      source: src.name,
      sourceId: src.id,
      group: src.group || src.id,
      category: src.category,
      region: src.region,
      lang: src.lang,
      kind: src.kind,
      access: src.access === "paywall"
        ? (config.subscribedGroups.includes(src.group) ? "subscribed" : "paywall")
        : "free",
      publishedAt: Number.isFinite(ts) ? new Date(ts).toISOString() : null,
    });
  }
  return items.slice(0, config.maxItemsPerSource ?? 30);
}

async function fetchSource(src) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(src.url, {
      signal: ctrl.signal,
      headers: { "user-agent": "MuseNewsWeb/1.0 (+https://github.com/) RSS reader" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const items = parseFeed(xml, src);
    return { src, items, ok: items.length > 0, error: items.length ? null : "no items parsed" };
  } catch (e) {
    return { src, items: [], ok: false, error: String(e.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

// Greedy diversity pass: no outlet more than twice in a row, at most 4 in any 20.
function diversify(items) {
  const pool = [...items];
  const out = [];
  const remaining = {};
  for (const it of pool) remaining[it.group] = (remaining[it.group] || 0) + 1;
  while (pool.length) {
    let best = 0, bestScore = Infinity;
    const last2 = out.slice(-2);
    const windowCounts = {};
    for (const x of out.slice(-19)) windowCounts[x.group] = (windowCounts[x.group] || 0) + 1;
    for (let i = 0; i < pool.length; i++) {
      const it = pool[i];
      const triple = last2.length === 2 && last2.every((x) => x.group === it.group);
      const inWindow = windowCounts[it.group] || 0;
      // Hard violations first; then balance crowding against freshness, and
      // favour outlets with many items left so they don't pile up at the tail.
      const score = (triple ? 10000 : 0) + (inWindow >= 4 ? 5000 : 0)
        + inWindow * 20 + i * 0.2 - remaining[it.group] * 10;
      if (score < bestScore) { bestScore = score; best = i; }
    }
    const [picked] = pool.splice(best, 1);
    remaining[picked.group] -= 1;
    out.push(picked);
  }
  return out;
}

const results = await Promise.all(sources.map(fetchSource));
const cutoff = Date.now() - (config.retentionDays ?? 7) * 86400_000;
const seen = new Set();
let articles = [];
for (const r of results) {
  for (const it of r.items) {
    const key = it.link.replace(/[?#].*$/, "") + "|" + it.title.toLowerCase().slice(0, 80);
    if (seen.has(key)) continue;
    seen.add(key);
    if (it.publishedAt && Date.parse(it.publishedAt) < cutoff) continue;
    const hay = `${it.title} ${it.summary}`.toLowerCase();
    it.keywordHits = (config.keywords || []).filter((k) => hay.includes(k.toLowerCase())).length;
    articles.push(it);
  }
}
articles.sort((a, b) =>
  (Date.parse(b.publishedAt || 0) - Date.parse(a.publishedAt || 0)) ||
  (b.keywordHits - a.keywordHits));
articles = diversify(articles);

const payload = {
  generatedAt: new Date().toISOString(),
  articleCount: articles.length,
  sources: results.map((r) => ({
    id: r.src.id, name: r.src.name, category: r.src.category,
    ok: r.ok, itemCount: r.items.length, error: r.error,
  })),
  articles,
};

await mkdir(`${root}/data`, { recursive: true });
await writeFile(`${root}/data/news.json`, JSON.stringify(payload));
const okCount = results.filter((r) => r.ok).length;
console.log(`sources ok: ${okCount}/${results.length}, articles: ${articles.length}`);
for (const r of results.filter((r) => !r.ok)) console.log(`  ✗ ${r.src.id}: ${r.error}`);
if (articles.length === 0) process.exit(1);
