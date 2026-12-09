"use strict";
const TABS = [
  ["foryou", "为你混排"], ["top", "要闻"], ["biztech", "商业 · 科技"],
  ["politics", "国际政治"], ["society", "人文 · 社会"],
  ["science", "科学 · 环境"], ["life", "生活 · 文化"],
];
const MIX = { biztech: 25, politics: 25, society: 20, science: 15, life: 15 };
const PAGE = 40;
let articles = [], tab = "foryou", access = "all", query = "", onlySaved = false, shown = PAGE;
const saved = new Set(JSON.parse(localStorage.getItem("muse-news-saved") || "[]"));

const $ = (s) => document.querySelector(s);
const esc = (s = "") => s.replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function forYou(list) {
  // Interleave categories by the configured mix so no single beat eats the page.
  const buckets = {};
  for (const a of list) (buckets[a.category] ||= []).push(a);
  const order = Object.keys(MIX).sort((x, y) => MIX[y] - MIX[x]);
  const out = [], quota = {};
  let guard = list.length * 2;
  while (out.length < list.length && guard-- > 0) {
    for (const cat of order) {
      quota[cat] = (quota[cat] || 0) + MIX[cat] / 100;
      while (quota[cat] >= 1 && buckets[cat]?.length) {
        out.push(buckets[cat].shift()); quota[cat] -= 1;
      }
    }
    if (order.every((c) => !buckets[c]?.length)) break;
  }
  for (const cat of Object.keys(buckets)) out.push(...buckets[cat]);
  return out;
}

function visible() {
  let list = articles;
  if (tab !== "foryou") list = list.filter((a) => a.category === tab);
  if (access !== "all") list = list.filter((a) => a.access === access);
  if (onlySaved) list = list.filter((a) => saved.has(a.id));
  if (query) {
    const q = query.toLowerCase();
    list = list.filter((a) => `${a.title} ${a.source} ${a.summary}`.toLowerCase().includes(q));
  }
  return tab === "foryou" ? forYou(list) : list;
}

function when(iso) {
  if (!iso) return "";
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (mins < 60) return `${Math.max(mins, 1)} 分钟前`;
  if (mins < 1440) return `${Math.round(mins / 60)} 小时前`;
  return new Date(iso).toLocaleDateString("zh-CN");
}

function render() {
  const list = visible();
  const slice = list.slice(0, shown);
  $("#status").textContent = list.length
    ? `共 ${list.length} 条，正在显示 ${slice.length} 条。慢慢看，世界不赶时间。`
    : "这里暂时空空的。换个分类，或者去喝杯茶等下一轮更新。";
  $("#feed").innerHTML = slice.map((a) => `
    <article class="card">
      <div class="meta">
        <span>${esc(a.source)}</span><span>·</span><span>${esc(a.region || "")}</span>
        <span>·</span><span>${when(a.publishedAt)}</span>
        <span class="badge ${a.access}">${a.access === "free" ? "Free" : a.access === "subscribed" ? "Subscribed" : "Paywall"}</span>
        ${a.keywordHits ? `<span class="badge">兴趣命中 ×${a.keywordHits}</span>` : ""}
        <button class="star ${saved.has(a.id) ? "saved" : ""}" data-save="${esc(a.id)}"
          aria-label="收藏">${saved.has(a.id) ? "★" : "☆"}</button>
      </div>
      <h2><a href="${esc(a.link)}" target="_blank" rel="noopener noreferrer">${esc(a.title)}</a></h2>
      ${a.summary ? `<p class="summary">${esc(a.summary)}</p>` : ""}
    </article>`).join("");
  $("#moreBtn").hidden = shown >= list.length;
}

$("#tabs").innerHTML = TABS.map(([id, label]) =>
  `<button data-tab="${id}" class="${id === tab ? "active" : ""}">${label}</button>`).join("");
$("#tabs").addEventListener("click", (e) => {
  const b = e.target.closest("[data-tab]"); if (!b) return;
  tab = b.dataset.tab; shown = PAGE;
  document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("active", x === b));
  render();
});
$("#accessFilter").addEventListener("click", (e) => {
  const b = e.target.closest("[data-access]"); if (!b) return;
  access = b.dataset.access; shown = PAGE;
  document.querySelectorAll("#accessFilter button").forEach((x) => x.classList.toggle("active", x === b));
  render();
});
$("#search").addEventListener("input", (e) => { query = e.target.value.trim(); shown = PAGE; render(); });
$("#bookmarkToggle").addEventListener("click", (e) => {
  onlySaved = !onlySaved; shown = PAGE;
  e.currentTarget.classList.toggle("active", onlySaved); render();
});
$("#moreBtn").addEventListener("click", () => { shown += PAGE; render(); });
$("#feed").addEventListener("click", (e) => {
  const b = e.target.closest("[data-save]"); if (!b) return;
  saved.has(b.dataset.save) ? saved.delete(b.dataset.save) : saved.add(b.dataset.save);
  localStorage.setItem("muse-news-saved", JSON.stringify([...saved]));
  render();
});

const savedTheme = localStorage.getItem("muse-news-theme");
if (savedTheme) document.documentElement.dataset.theme = savedTheme;
$("#themeBtn").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "paper" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("muse-news-theme", next);
});

fetch("data/news.json")
  .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
  .then((data) => {
    articles = data.articles || [];
    $("#updated").textContent = data.generatedAt
      ? `更新于 ${new Date(data.generatedAt).toLocaleString("zh-CN", { hour12: false })}` : "";
    const ok = (data.sources || []).filter((s) => s.ok).length;
    $("#sourceHealth").textContent =
      `本轮 ${ok}/${(data.sources || []).length} 个订阅源成功送达，共 ${data.articleCount} 条。没送达的源不会被假装成送达了。`;
    render();
  })
  .catch(() => {
    $("#status").textContent = "还没生成新闻数据。先运行 node scripts/fetch-feeds.mjs，再刷新这一页。";
  });
