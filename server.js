const express = require("express");
const cors = require("cors");
const { fetchFeedItems } = require("./scrapers");
const { generatePostsFromArticles } = require("./llm");
const { supabase } = require("./db");
const { v4: uuidv4 } = require("uuid");
require("dotenv").config();

const PORT = process.env.PORT || 5000;
const SCRAPE_SOURCES = (process.env.SCRAPE_SOURCES || "techcrunch.com").split(",").map(s => s.trim());
const MAX_PER_SOURCE = parseInt(process.env.MAX_ARTICLES_PER_SOURCE || "12", 10);

const app = express();
app.use(cors());
app.use(express.json());

let isProcessing = false;

async function upsertArticles(items) {
  for (const it of items) {
    try {
      const url = it.link || it.url;
      if (!url) continue;
      await supabase
        .from("raw_articles")
        .upsert({
          url,
          title: it.title,
          source: it.source || new URL(url).hostname,
          excerpt: it.excerpt || null,
          content: it.content || null,
          published_at: it.published_at || null,
          raw: it.raw || null
        }, { onConflict: "url" });
    } catch (err) {
      console.warn("upsertArticles error", err.message);
    }
  }
}

async function runPipeline(progressCallback = (s) => {}) {
  if (isProcessing) { progressCallback("Pipeline is already running"); return; }
  isProcessing = true;

  try {
    progressCallback("Starting scraping pipeline");
    let allItems = [];

    for (const domain of SCRAPE_SOURCES) {
      progressCallback(`Fetching feed for ${domain}...`);
      try {
        const items = await fetchFeedItems(domain, MAX_PER_SOURCE);
        const normalized = items.map(i => ({ ...i, source: domain }));
        progressCallback(`Found ${normalized.length} items on ${domain}`);
        allItems.push(...normalized);
      } catch (err) {
        progressCallback(`Failed scraping ${domain}: ${err.message}`);
      }
    }

    const seen = new Set();
    const dedup = [];
    for (const it of allItems) {
      const k = (it.link || it.url || it.title || "").slice(0, 500);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      dedup.push(it);
    }

    progressCallback(`Total unique scraped items: ${dedup.length}`);
    progressCallback("Saving raw articles to DB...");
    await upsertArticles(dedup);

    progressCallback("Selecting latest items for LLM...");
    const latest = dedup.slice(0, 80); // send bigger pool, chunking will handle it
    progressCallback(`Sending ${latest.length} items to LLM...`);

    const posts = await generatePostsFromArticles(latest, (msg) => progressCallback("LLM: " + msg));

    if (!Array.isArray(posts)) throw new Error("LLM did not return an array");

    progressCallback(`Received ${posts.length} posts from LLM. Inserting to DB...`);

    for (const p of posts) {
      const slug = (p.title || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 120) || uuidv4();
      try {
        await supabase.from("generated_posts").upsert({
          title: p.title,
          slug,
          category: p.category,
          excerpt: p.excerpt,
          body: p.body,
          tags: p.tags || [],
          reading_time: p.reading_time_minutes || 3,
          source_urls: p.source_urls || [],
          published_at: p.published_at || null,
          generated_at: p.generated_at || new Date().toISOString()
        }, { onConflict: "slug" });
      } catch (err) {
        console.warn("Insert post error", err.message);
      }
    }

    progressCallback("Pipeline complete — posts saved.");
    return { ok: true, count: posts.length || 0 };
  } finally {
    isProcessing = false;
  }
}

app.get("/api/v1/scrape/stream", async (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders && res.flushHeaders();

  function send(data) {
    res.write(`data: ${JSON.stringify({ step: data, ts: new Date().toISOString() })}\n\n`);
  }

  (async () => {
    try {
      await runPipeline((msg) => send(msg));
      send("done");
    } catch (err) {
      send("error: " + err.message);
    } finally {
      res.end();
    }
  })();
});

app.post("/api/v1/scrape", async (req, res) => {
  try {
    const result = await runPipeline((m) => console.log("[pipeline]", m));
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/v1/blogs", async (req, res) => {
  const { data, error } = await supabase
    .from("generated_posts")
    .select("*")
    .order("generated_at", { ascending: false })
    .limit(50);
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ items: data || [] });
});

app.get("/api/v1/blogs/:slug", async (req, res) => {
  const slug = req.params.slug;
  const { data, error } = await supabase
    .from("generated_posts")
    .select("*")
    .eq("slug", slug)
    .maybeSingle();
  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(404).json({ error: "Not found" });
  return res.json({ item: data });
});

app.get("/api/health", (req, res) => res.json({ ok: true, ts: new Date().toISOString() }));

app.listen(PORT, () => console.log(`Backend listening on http://localhost:${PORT}`));
