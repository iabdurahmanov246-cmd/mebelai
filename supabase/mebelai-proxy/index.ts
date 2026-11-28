// Мебель.AI: посредник Supabase -> Cloudflare Worker (workers.dev недоступен у провайдера пользователя).
// Переводит комментарий клиента (русский/узбекский) на английский: модель FLUX понимает только английский.
const WORKER = "https://mebelai.iabdurahmanov246.workers.dev";
const ALLOWED = ["https://iabdurahmanov246-cmd.github.io"];

function cors(origin: string) {
  return {
    "Access-Control-Allow-Origin": ALLOWED.includes(origin) ? origin : ALLOWED[0],
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey, x-client-info",
    "Access-Control-Expose-Headers": "x-details-en",
    "Vary": "Origin",
  };
}

const hasCyr = (s: string) => /[\u0400-\u04FF]/.test(s);
async function viaGoogle(text: string): Promise<string> {
  const u = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q=" + encodeURIComponent(text);
  const r = await fetch(u, { signal: AbortSignal.timeout(5000), headers: { "User-Agent": "Mozilla/5.0" } });
  const j = await r.json();
  return (j?.[0] || []).map((x: unknown[]) => x?.[0] ?? "").join("").trim();
}
async function viaMyMemory(text: string): Promise<string> {
  const src = /[ўқғҳЎҚҒҲ]/.test(text) || !hasCyr(text) ? "uz" : "ru";
  const u = "https://api.mymemory.translated.net/get?langpair=" + src + "|en&q=" + encodeURIComponent(text.slice(0, 450));
  const r = await fetch(u, { signal: AbortSignal.timeout(6000) });
  const j = await r.json();
  return String(j?.responseData?.translatedText || "").trim();
}
// возвращает перевод и каким сервисом он сделан
async function translate(text: string): Promise<{ en: string; via: string; err?: string }> {
  if (!text) return { en: "", via: "empty" };
  const errs: string[] = [];
  for (const [name, fn] of [["google", viaGoogle], ["mymemory", viaMyMemory]] as const) {
    try { const out = await fn(text); if (out && !hasCyr(out)) return { en: out, via: name }; errs.push(name + ": empty/cyrillic"); }
    catch (e) { errs.push(name + ": " + String((e as Error)?.message || e)); }
  }
  return { en: text, via: "none", err: errs.join("; ") };
}
async function toEnglish(text: string): Promise<string> { return (await translate(text)).en; }

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin") || "";
  const h = cors(origin);
  if (req.method === "OPTIONS") return new Response(null, { headers: h });
  if (req.method !== "POST") {
    const url = new URL(req.url);
    const m = url.pathname.match(/\/tr\/(.+)$/);
    const t = url.searchParams.get("t") || (m ? decodeURIComponent(m[1]) : "");
    if (t) return new Response(JSON.stringify(await translate(t)), { headers: { ...h, "Content-Type": "application/json" } });
    try {
      const r = await fetch(WORKER + "/ping");
      const tx = await r.text();
      return new Response(JSON.stringify({ ok: r.ok, proxy: "mebelai-proxy v3", worker: tx.slice(0, 200) }), { headers: { ...h, "Content-Type": "application/json" } });
    } catch (e) {
      return new Response(JSON.stringify({ ok: false, error: String(e) }), { status: 502, headers: { ...h, "Content-Type": "application/json" } });
    }
  }
  if (origin && !ALLOWED.includes(origin)) {
    return new Response(JSON.stringify({ error: "Запрещённый источник" }), { status: 403, headers: { ...h, "Content-Type": "application/json" } });
  }
  try {
    const fd = await req.formData();
    const details = String(fd.get("details") || "").trim().slice(0, 600);
    fd.delete("details");
    let en = "";
    const prompt = String(fd.get("prompt") || "");
    if (prompt.includes("{{DETAILS}}")) {
      en = (await toEnglish(details)).replace(/[{}]/g, "");
      fd.set("prompt", prompt.replace("{{DETAILS}}", en));
    }
    const r = await fetch(WORKER, { method: "POST", body: fd });
    const body = await r.arrayBuffer();
    const out: Record<string, string> = { ...h, "Content-Type": r.headers.get("Content-Type") || "text/plain" };
    if (en) out["x-details-en"] = encodeURIComponent(en);
    return new Response(body, { status: r.status, headers: out });
  } catch (e) {
    return new Response(JSON.stringify({ error: "Прокси: " + String((e as Error)?.message || e) }), { status: 502, headers: { ...h, "Content-Type": "application/json" } });
  }
});
