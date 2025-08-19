const OpenAI = require("openai");
require("dotenv").config();

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_BASE = process.env.GITHUB_LLM_BASE || "https://models.github.ai/inference";
const GITHUB_MODEL = process.env.GITHUB_MODEL || "openai/gpt-4.1";

if (!GITHUB_TOKEN) {
  console.warn("Warning: GITHUB_TOKEN not set — LLM calls will fail until you set it.");
}

const client = new OpenAI({
  baseURL: GITHUB_BASE,
  apiKey: GITHUB_TOKEN
});

// ✅ Prompt builder
function buildGenerationPrompt(items) {
  return `
You are an expert startup advisor and writer. I will give you an array of scraped startup-related article metadata (title, link, excerpt). 

Your task:
- Produce 3-5 unique, helpful, insight-driven blog posts for startup founders and early teams.
- Do NOT copy scraped text. Use the input to summarize trends, extract insights, provide practical advice, frameworks, or actionable tips.
- Output must be ONLY valid JSON: an array of objects.
- Each object must have keys:
  id (short unique string),
  title (string),
  category (one of: "Startup News","Founder Tips","AI & Product","Growth & Marketing","Fundraising & Ops"),
  excerpt (1-2 sentences),
  body (3-6 short paragraphs, useful actionable content),
  tags (array of short words),
  reading_time_minutes (integer),
  source_urls (array of the original article URLs used as references),
  generated_at (ISO 8601 timestamp)

Input articles:
${JSON.stringify(items, null, 2)}

Return JSON only.
`;
}

// ✅ Call LLM
async function callLLM(prompt, progress = () => {}) {
  progress("Calling LLM...");
  const res = await client.chat.completions.create({
    model: GITHUB_MODEL,
    messages: [
      { role: "system", content: "You only output JSON." },
      { role: "user", content: prompt }
    ],
    temperature: 0.2,
    max_tokens: 4000,
    top_p: 1
  });

  const text = res.choices?.[0]?.message?.content;
  if (!text) throw new Error("Empty LLM response");

  try {
    return JSON.parse(text);
  } catch (err) {
    const m = text.match(/(\[.*\])/s);
    if (m) return JSON.parse(m[1]);
    throw new Error("Failed to parse JSON from LLM: " + err.message + " — raw: " + text.slice(0, 400));
  }
}

// ✅ Chunking algorithm
function chunkArray(arr, size) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

// ✅ Generate posts from many articles (with chunking)
async function generatePostsFromArticles(items, progress = () => {}) {
  progress("Preparing articles for LLM...");

  // Break into chunks of 30 articles each
  const chunks = chunkArray(items, 30);
  let allPosts = [];

  for (let i = 0; i < chunks.length; i++) {
    progress(`Processing chunk ${i + 1}/${chunks.length}...`);
    const prompt = buildGenerationPrompt(chunks[i]);
    const posts = await callLLM(prompt, progress);
    if (Array.isArray(posts)) {
      allPosts.push(...posts);
    }
  }

  // Take the freshest 10 posts only
  progress("Selecting 10 final posts...");
  return allPosts.slice(0, 10);
}

module.exports = { generatePostsFromArticles };
