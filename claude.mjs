// Vercel serverless function: the only place that talks to Claude.
// - Your ANTHROPIC_API_KEY stays here on Vercel's server; the browser never sees it.
// - Only logged-in users whose email is allowed (ALLOWED_EMAILS, or OWNER_EMAIL) can use it,
//   so strangers who create an account can't spend your API credits.
// GET  /api/claude  -> { enabled, reason?, maxImages }   (is Claude switched on for me?)
// POST /api/claude  -> { text, truncated }               body: { prompt, images:[{media_type,data}], quick }
import Anthropic from "@anthropic-ai/sdk";

const client = process.env.ANTHROPIC_API_KEY ? new Anthropic() : null; // reads ANTHROPIC_API_KEY
const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
// Models that accept server-side refusal fallbacks
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1"]);
const MAX_IMAGES = 3;
const MAX_PROMPT_CHARS = 60000;
const DAILY_LIMIT = Number(process.env.CLAUDE_DAILY_LIMIT || 60);
const usage = new Map(); // best-effort daily count per warm server instance

function allowedEmail(email) {
  const list = (process.env.ALLOWED_EMAILS || process.env.OWNER_EMAIL || "")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.length > 0 && list.includes(String(email || "").toLowerCase());
}

// Check the Supabase login token the browser sends
async function getUser(req) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  if (!token || !url || !process.env.SUPABASE_ANON_KEY) return null;
  try {
    const r = await fetch(url + "/auth/v1/user", {
      headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: "Bearer " + token },
    });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const user = await getUser(req);

  if (req.method === "GET") {
    if (!client) return res.status(200).json({ enabled: false, reason: "nokey" });
    if (!user) return res.status(200).json({ enabled: false, reason: "signin" });
    if (!allowedEmail(user.email)) return res.status(200).json({ enabled: false, reason: "notallowed" });
    return res.status(200).json({ enabled: true, maxImages: MAX_IMAGES });
  }
  if (req.method !== "POST") return res.status(405).json({ code: "invalid_request" });
  if (!client) return res.status(503).json({ code: "nokey" });
  if (!user) return res.status(401).json({ code: "session_expired" });
  if (!allowedEmail(user.email)) return res.status(403).json({ code: "notallowed" });

  const day = new Date().toISOString().slice(0, 10);
  const key = user.id + ":" + day;
  const count = (usage.get(key) || 0) + 1;
  if (count > DAILY_LIMIT) return res.status(429).json({ code: "rate_limited" });
  usage.set(key, count);

  let body = req.body || {};
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { return res.status(400).json({ code: "invalid_request" }); }
  }
  const prompt = String(body.prompt || "").slice(0, MAX_PROMPT_CHARS);
  if (!prompt.trim()) return res.status(400).json({ code: "invalid_request" });

  const content = [];
  for (const img of (Array.isArray(body.images) ? body.images : []).slice(0, MAX_IMAGES)) {
    if (!img || typeof img.data !== "string" || !/^image\/(jpeg|png|webp|gif)$/.test(img.media_type)) {
      return res.status(400).json({ code: "image_rejected" });
    }
    content.push({ type: "image", source: { type: "base64", media_type: img.media_type, data: img.data } });
  }
  content.push({ type: "text", text: prompt });

  const params = {
    model: MODEL,
    max_tokens: 16000,
    output_config: { effort: body.quick ? "low" : "medium" },
    messages: [{ role: "user", content }],
  };

  try {
    // On models that support it, a refused request is retried on a fallback model automatically
    const response = FALLBACK_MODELS.has(MODEL)
      ? await client.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
      : await client.messages.create(params);

    if (response.stop_reason === "refusal") return res.status(422).json({ code: "refused" });
    const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    if (!text.trim()) return res.status(502).json({ code: "empty_completion" });
    return res.status(200).json({ text, truncated: response.stop_reason === "max_tokens" });
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) return res.status(429).json({ code: "rate_limited" });
    if (error instanceof Anthropic.AuthenticationError) return res.status(503).json({ code: "badkey" });
    if (error instanceof Anthropic.PermissionDeniedError) return res.status(503).json({ code: "badkey" });
    if (error instanceof Anthropic.BadRequestError) return res.status(400).json({ code: "invalid_request", message: error.message });
    if (error instanceof Anthropic.APIError) return res.status(502).json({ code: "upstream_error" });
    return res.status(500).json({ code: "upstream_error" });
  }
}
