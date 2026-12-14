// E2E de notas de voz con cuentas: app local + SUPABASE REAL + Venice SIMULADO (tests/fakes/fake-venice-mod.mjs).
// Ninguna llamada real a Venice. Cuenta de prueba creada aquí y borrada al final.
// Requiere: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. Uso: node tests/e2e/voice-supabase-e2e.js [http://localhost:3100] [http://127.0.0.1:3903]
const { request } = require("playwright");
const crypto = require("crypto");
const BASE = process.argv[2] ?? "http://localhost:3100";
const FAKE = process.argv[3] ?? "http://127.0.0.1:3903";
const SB = process.env.SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SB || !SERVICE) throw new Error("faltan variables");

const admin = (path, init = {}) => fetch(SB + path, { ...init, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
const fake = async (p) => (await fetch(`${FAKE}${p}`)).json();
let pass = 0, fail = 0;
let PID; // pareja con la que se habla (desde 0019 se indica siempre)
const check = (label, ok, detail = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `  [${detail}]` : ""}`); };

let userId = null;
(async () => {
  try {
    const api = await request.newContext({ baseURL: BASE, extraHTTPHeaders: { Origin: new URL(BASE).origin } });
    await api.post("/api/verificar-edad", { data: { birthdate: "1990-05-01", acceptTerms: true, acceptRules: true } });
    const email = `kascai-e2e+voz-${crypto.randomBytes(4).toString("hex")}@example.com`;
    const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
    userId = link.id ?? link.user?.id;
    await api.post("/api/auth/verify", { data: { email, code: link.email_otp ?? link.properties?.email_otp, acceptTerms: true } });
    const appearance = "Mujer morena de pelo ondulado y ojos verdes, sonrisa cálida";
    const pr = await (await api.post("/api/companion/portrait", { data: { name: "Lucy", appearance, age: 30, identity: "woman" } })).json();
    const saved = await api.post("/api/companion", { data: { name: "Lucy", appearance, age: 30, identity: "woman", portrait: pr.image, token: pr.token, voiceId: pr.voice?.id } });
    PID = (await saved.json()).partnerId;
    check("cuenta de prueba y pareja creadas", saved.status() === 200 && !!userId, String(saved.status()));
    const used = async () => (await (await admin(`/rest/v1/trial_state?user_id=eq.${userId}&select=chat_messages_used`)).json())[0]?.chat_messages_used ?? 0;
    const rows = async (ids) => (await (await admin(`/rest/v1/messages?id=in.(${ids.join(",")})&select=id,role,kind,status,content,notice`)).json());
    const send = (content, id = crypto.randomUUID()) => api.post("/api/chat", { data: { partnerId: PID, message: { id, content } } });

    // Bloque C (0022): la prueba gratuita no incluye notas de voz. Sin créditos ni autorización, la respuesta va escrita.
    const wallet = async () => (await (await admin(`/rest/v1/wallets?user_id=eq.${userId}&select=balance,reserved`)).json())[0];
    await fake("/__reset");
    const nv = await send("Mándame un audio [[reply_emoji]]");
    const nvj = await nv.json();
    check("bloque C: sin cuota ni créditos → respuesta escrita, 0 TTS y aviso de la app (no_credits)",
      nv.status() === 200 && !nvj.audio && nvj.voice?.reason === "no_credits" && (await fake("/__state")).speech.length === 0, `${nv.status()} ${JSON.stringify(nvj.voice)}`);
    // Créditos de PRUEBA (sin pago: movimiento interno en la cartera de esta cuenta temporal) y autorización única.
    await admin("/rest/v1/rpc/billing_log", { method: "POST", body: JSON.stringify({ p_user: userId, p_type: "adjustment", p_bal: 10, p_res: 0, p_desc: "e2e: saldo de prueba" }) });
    const auth = await api.post("/api/account/voice-credits", { data: { enabled: true } });
    check("bloque C: autorización única guardada", auth.status() === 200 && (await auth.json()).enabled === true && (await wallet())?.balance === 10, JSON.stringify(await wallet()));

    // 1. Conversación normal: solo texto
    await fake("/__reset");
    const n = await send("Hola Lucy, ¿qué tal?");
    const nj = await n.json();
    check("mensaje normal: respuesta de texto, sin audio ni TTS", n.status() === 200 && !nj.audio && !nj.messages.at(-1).audioUrl && (await fake("/__state")).speech.length === 0);

    // 2. Petición de audio: audio guardado en Storage y mensaje con la transcripción exacta
    await fake("/__reset");
    const before2 = await used();
    const msgId = crypto.randomUUID();
    const a = await send("Mándame un audio [[reply_emoji]]", msgId);
    const aj = await a.json();
    const s2 = await fake("/__state");
    const reply = aj.messages?.at(-1);
    const [row] = await rows([reply?.id]);
    const file = reply?.audioUrl ? await api.get(reply.audioUrl, { maxRedirects: 0 }) : null;
    check("audio pedido: 1 llamada TTS, audio en Storage y transcripción guardada = texto hablado",
      a.status() === 200 && aj.audio?.status === "ok" && s2.speech.length === 1 && row?.content === s2.speech[0] && s2.speech[0] === "¡Claro que sí, cariño! Aquí tienes tu audio." && [200, 302].includes(file?.status()),
      `${a.status()} ${JSON.stringify(row?.content)} file=${file?.status()}`);
    check("el mensaje cuenta en la prueba gratuita una vez", (await used()) === before2 + 1);
    check("bloque C: la nota entregada cuesta 1 crédito (10 → 9), cobrada una vez", JSON.stringify(await wallet()) === JSON.stringify({ balance: 9, reserved: 0 }), JSON.stringify(await wallet()));

    // 3. Reintento del mismo mensaje (corte de red): devuelve el audio ya generado, sin volver a llamar al TTS
    await fake("/__reset");
    const r = await send("Mándame un audio [[reply_emoji]]", msgId);
    const rj = await r.json();
    check("reintento: devuelve la respuesta con su audio, sin nueva llamada TTS ni recuento",
      r.status() === 200 && rj.replay === true && rj.messages.at(-1).audioUrl === reply.audioUrl && (await fake("/__state")).speech.length === 0 && (await used()) === before2 + 1);

    // 4. Recargar la conversación: el audio sigue asociado a la respuesta
    const state = await (await api.get("/api/companion")).json();
    check("recarga: la respuesta hablada conserva su audio", state.state.messages.find((m) => m.id === reply.id)?.audioUrl === reply.audioUrl);

    // 5. Fallo del TTS: respuesta escrita + aviso breve guardados; no cuenta
    for (const marker of ["[[tts_prohibited]]", "[[tts_500]]"]) {
      await fake("/__reset");
      const before5 = await used();
      const f = await send(`Mándame un audio ${marker}`);
      const fj = await f.json();
      const last = fj.messages?.at(-1);
      const [frow] = await rows([last?.id]);
      const [wrow] = await rows([fj.messages?.at(-2)?.id]);
      check(`TTS falla ${marker}: respuesta escrita guardada + aviso de la app (status failed, sistema audio, código), sin audio`,
        f.status() === 200 && !fj.audio && frow?.status === "failed" && frow?.notice?.layer === "tts" && !!frow?.notice?.code && /(Lucy te responde por escrito|nota de voz de Lucy falló)/.test(frow?.content)
          && wrow?.role === "assistant" && wrow?.status !== "failed" && /TTSPROHIBITED|TTS500/.test(wrow?.content) && !/content_policy/.test(frow?.content) && (await fake("/__state")).speech.length === 1,
        `${f.status()} ${frow?.status} ${frow?.content?.slice(0, 50)}`);
      check(`   ${marker}: el mensaje no cuenta en la prueba gratuita`, (await used()) === before5, `${before5} -> ${await used()}`);
      check(`   ${marker}: no se descuenta ningún crédito (9/0)`, JSON.stringify(await wallet()) === JSON.stringify({ balance: 9, reserved: 0 }), JSON.stringify(await wallet()));
    }
    await fake("/__reset");
    await send("Hola otra vez");
    const s6 = await fake("/__state");
    const lastChat = s6.chat.at(-1);
    check("el aviso de fallo no llega al modelo de chat como si la pareja lo hubiera dicho", lastChat && !/No se ha podido generar la nota de voz/.test(JSON.stringify(s6.chat)));
  } catch (e) {
    console.log("FAIL excepción:", String(e.message).split("\n")[0].slice(0, 200));
    fail++;
  } finally {
    if (userId) {
      for (const bucket of ["media", "locked"]) {
        const list = await (await admin(`/storage/v1/object/list/${bucket}`, { method: "POST", body: JSON.stringify({ prefix: userId, limit: 1000 }) })).json().catch(() => []);
        const paths = [];
        for (const entry of Array.isArray(list) ? list : []) {
          if (entry.id) paths.push(`${userId}/${entry.name}`);
          else for (const s of await (await admin(`/storage/v1/object/list/${bucket}`, { method: "POST", body: JSON.stringify({ prefix: `${userId}/${entry.name}`, limit: 1000 }) })).json().catch(() => [])) paths.push(`${userId}/${entry.name}/${s.name}`);
        }
        if (paths.length) await admin(`/storage/v1/object/${bucket}`, { method: "DELETE", body: JSON.stringify({ prefixes: paths }) });
      }
      await admin(`/auth/v1/admin/users/${userId}`, { method: "DELETE" });
    }
    console.log(`limpieza: usuario de prueba ${userId ? "eliminado" : "no creado"}`);
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
