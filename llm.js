// lib/LLM.js
import OpenAI from "openai";
import dotenv from "dotenv";
dotenv.config();

// ✅ OpenRouter Config
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
if (!OPENROUTER_API_KEY) {
  console.warn("Warning: OPENROUTER_API_KEY not set — LLM calls will fail.");
}

const client = new OpenAI({
  baseURL: "https://openrouter.ai/api/v1",
  apiKey: OPENROUTER_API_KEY,
  defaultHeaders: {
    "HTTP-Referer": process.env.SITE_URL || "http://localhost",
    "X-Title": process.env.SITE_NAME || "Startup Blog Generator",
  },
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

// ✅ Safe JSON Parse
function safeJsonParse(raw) {
  let clean = raw.trim();

  // Remove Markdown code fences
  if (clean.startsWith("```")) {
    clean = clean.replace(/```(json)?/g, "").trim();
  }

  try {
    return JSON.parse(clean);
  } catch {
    // Try fallback regex
    const match = clean.match(/(\[.*\]|\{.*\})/s);
    if (match) {
      return JSON.parse(match[0]);
    }
    throw new Error("LLM did not return valid JSON. Raw: " + clean.slice(0, 400));
  }
}

// ✅ Call LLM
async function callLLM(prompt, progress = () => {}) {
  progress("Calling OpenRouter LLM...");
  const res = await client.chat.completions.create({
    model: "openai/gpt-4.1", // or any other OpenRouter model
    messages: [
      { role: "system", content: "You only output JSON. No extra text." },
      { role: "user", content: prompt },
    ],
    temperature: 0.2,
    max_tokens: 4000,
    top_p: 1,
  });

  const text = res.choices?.[0]?.message?.content;
  if (!text) throw new Error("Empty LLM response");

  return safeJsonParse(text);
}

// ✅ Chunking
function chunkArray(arr, size) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

// ✅ Generate Posts
async function generatePostsFromArticles(items, progress = () => {}) {
  progress("Preparing articles for LLM...");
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

  progress("Selecting 10 final posts...");
  return allPosts.slice(0, 10);
}

export { generatePostsFromArticles };
