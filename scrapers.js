const Parser = require("rss-parser");
const axios = require("axios");
const cheerio = require("cheerio");

const parser = new Parser({ timeout: 10000 });
const FEED_PATHS = ["/feed","/rss","/rss.xml","/feed.xml","/index.xml","/blog/rss","/blog/feed","/atom.xml"];

async function findFeedForDomain(domain) {
  for (const p of FEED_PATHS) {
    try {
      const url = domain.startsWith("http") ? `${domain}${p}` : `https://${domain}${p}`;
      const feed = await parser.parseURL(url);
      if (feed && feed.items && feed.items.length) return feed;
    } catch (err) {}
  }
  try {
    const feed = await parser.parseURL(`https://${domain}`);
    if (feed && feed.items && feed.items.length) return feed;
  } catch (e) {}
  return null;
}

async function fetchFeedItems(domain, maxItems = 12) {
  if (domain.startsWith("http") && (domain.includes("/feed") || domain.includes("/rss") || domain.includes(".xml"))) {
    try {
      const feed = await parser.parseURL(domain);
      return (feed.items || []).slice(0, maxItems).map(item => ({
        title: item.title,
        link: item.link,
        excerpt: item.contentSnippet || item.summary || item.content || "",
        published_at: item.isoDate || item.pubDate || null,
        raw: item
      }));
    } catch (err) {
      return [];
    }
  }

  const feed = await findFeedForDomain(domain);
  if (!feed) return [];

  return (feed.items || []).slice(0, maxItems).map(item => ({
    title: item.title,
    link: item.link,
    excerpt: item.contentSnippet || item.summary || item.content || "",
    published_at: item.isoDate || item.pubDate || null,
    raw: item
  }));
}

async function fetchSnippetFromPage(url) {
  try {
    const r = await axios.get(url, { timeout: 10000, headers: { "User-Agent": "Mozilla/5.0" } });
    const $ = cheerio.load(r.data);
    const p = $("meta[name='description']").attr("content") || $("p").first().text();
    return p ? p.trim() : "";
  } catch (e) {
    return "";
  }
}

module.exports = { fetchFeedItems, fetchSnippetFromPage };
