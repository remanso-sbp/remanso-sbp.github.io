import { RULES, SUMMARY_RULES, MEMORY_RULES } from "./prompts.js";

const DEFAULT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

// Las instrucciones viven aquí, no en el navegador: así este endpoint solo sirve para Remanso.
const MODES = {
  chat:    { system: RULES,         maxTokens: 1200, temperature: 0.7, maxMessages: 20, maxChars: 6000 },
  summary: { system: SUMMARY_RULES, maxTokens: 650, temperature: 0.5, maxMessages: 1,  maxChars: 20000 },
  memory:  { system: MEMORY_RULES,  maxTokens: 400, temperature: 0.2, maxMessages: 1,  maxChars: 20000 },
};

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
}

function corsFor(origin, env) {
  if (!origin || !allowedOrigins(env).includes(origin)) return null;
  return {
    "Access-Control-Allow-Origin": origin,
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}

function reply(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...(cors || {}), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function extractText(out) {
  let t = "";
  if (typeof out === "string") t = out;
  else if (out && typeof out.response === "string") t = out.response;
  else if (out && out.choices && out.choices[0]) {
    const c = out.choices[0];
    t = (c.message && c.message.content) || c.text || "";
  }
  return String(t).replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

export default {
  async fetch(request, env) {
    const cors = corsFor(request.headers.get("Origin"), env);
    if (!cors) return reply({ code: "forbidden" }, 403, null);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method === "GET" && new URL(request.url).pathname === "/geo") {
      // Solo el país (código de 2 letras) que Cloudflare deduce de la conexión. No se guarda ni se registra nada.
      const c = request.cf && typeof request.cf.country === "string" ? request.cf.country.toUpperCase() : "";
      return reply({ country: /^[A-Z]{2}$/.test(c) ? c : null }, 200, cors);
    }
    if (request.method !== "POST") return reply({ code: "method_not_allowed" }, 405, cors);

    const raw = await request.text();
    if (raw.length > 80000) return reply({ code: "refused" }, 413, cors);
    let body;
    try { body = JSON.parse(raw); } catch (e) { return reply({ code: "refused" }, 400, cors); }

    const cfg = body && MODES[body.mode];
    if (!cfg) return reply({ code: "refused" }, 400, cors);
    const msgs = body.messages;
    if (!Array.isArray(msgs) || msgs.length < 1 || msgs.length > cfg.maxMessages) return reply({ code: "refused" }, 400, cors);
    for (const m of msgs) {
      if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string" || !m.content.trim()) {
        return reply({ code: "refused" }, 400, cors);
      }
    }
    if (msgs[0].role !== "user" || msgs[msgs.length - 1].role !== "user") return reply({ code: "refused" }, 400, cors);

    const messages = [{ role: "system", content: cfg.system }].concat(
      msgs.map((m) => ({ role: m.role, content: m.content.slice(0, cfg.maxChars) }))
    );

    try {
      const model = env.MODEL || DEFAULT_MODEL;
      const params = { messages, max_tokens: cfg.maxTokens, temperature: cfg.temperature };
      // Gemma 4 razona antes de responder; se desactiva para que conteste directo y rápido.
      if (/gemma-4/.test(model)) params.chat_template_kwargs = { enable_thinking: false };
      const out = await env.AI.run(model, params);
      const text = extractText(out);
      if (!text) return reply({ code: "empty_completion" }, 502, cors);
      return reply({ text }, 200, cors);
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/daily free allocation|neurons|rate limit|429|4006/i.test(msg)) return reply({ code: "rate_limited" }, 429, cors);
      return reply({ code: "upstream_error" }, 502, cors);
    }
  },
};
