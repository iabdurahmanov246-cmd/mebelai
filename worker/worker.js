// Мебель.AI — посредник для Cloudflare Workers AI (FLUX.2 klein).
// Нужна привязка Workers AI с именем переменной AI.
// Бесплатно: 10 000 нейронов в день (примерно 80–90 картинок на модели klein-4b).

const ALLOWED = ["https://iabdurahmanov246-cmd.github.io"]; // откуда разрешены запросы
const MODELS = {
  fast: "@cf/black-forest-labs/flux-2-klein-4b",   // дёшево: ~110 нейронов за картинку
  best: "@cf/black-forest-labs/flux-2-klein-9b"    // лучше качество: ~1400 нейронов
};

function cors(origin) {
  const ok = ALLOWED.includes(origin) ? origin : ALLOWED[0];
  return {
    "Access-Control-Allow-Origin": ok,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin"
  };
}
const json = (data, status, h) =>
  new Response(JSON.stringify(data), { status, headers: { ...h, "Content-Type": "application/json" } });

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const h = cors(origin);
    if (req.method === "OPTIONS") return new Response(null, { headers: h });
    if (req.method !== "POST") return json({ ok: true, info: "Мебель.AI worker работает" }, 200, h);
    if (origin && !ALLOWED.includes(origin)) return json({ error: "Запрещённый источник" }, 403, h);
    if (!env.AI) return json({ error: "Нет привязки Workers AI с именем AI (Settings → Bindings)" }, 500, h);

    try {
      const inForm = await req.formData();
      const prompt = String(inForm.get("prompt") || "").slice(0, 2000);
      const image = inForm.get("image");
      const quality = inForm.get("quality") === "best" ? "best" : "fast";
      if (!prompt || !image) return json({ error: "Нужны prompt и image" }, 400, h);

      const form = new FormData();
      form.append("prompt", prompt);
      form.append("input_image_0", image);
      // образцы материалов цеха (до 3 шт.) — дополнительные референсы для FLUX.2
      for (let i = 0; i < 3; i++) {
        const ref = inForm.get("ref_" + i);
        if (ref && typeof ref !== "string" && ref.size < 300000) form.append("input_image_" + (i + 1), ref);
      }
      for (const k of ["width", "height"]) {
        const v = parseInt(inForm.get(k), 10);
        if (v >= 256 && v <= 1536) form.append(k, String(v));
      }
      const fr = new Response(form);
      const out = await env.AI.run(MODELS[quality], {
        multipart: { body: fr.body, contentType: fr.headers.get("content-type") }
      });
      if (!out || !out.image) return json({ error: "Модель не вернула картинку" }, 502, h);
      // отдаём base64 как обычный текст — меньше нагрузки на процессор (лимит бесплатного плана 10 мс)
      return new Response(out.image, { status: 200, headers: { ...h, "Content-Type": "text/plain" } });
    } catch (e) {
      return json({ error: String((e && e.message) || e) }, 500, h);
    }
  }
};
