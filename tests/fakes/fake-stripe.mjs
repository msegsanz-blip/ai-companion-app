// Stripe SIMULADO (F4) para pruebas locales: suscripciones, precios, facturas y Subscription Schedules (bajada de plan al
// final del periodo). La app lo usa con STRIPE_API_BASE=http://127.0.0.1:<puerto> y una clave sk_test_ ficticia.
// Nunca contacta con Stripe. Uso: node tests/fakes/fake-stripe.mjs 3905
//
// Controles de la prueba:
//   POST /__sub      { customer, plan, status?, daysLeft? }      crea (o sustituye) la suscripción del cliente
//   POST /__status   { sub, status?, cancel_at_period_end?, plan? }  impago (past_due), cancelación, mejora (como el portal: prorrateo a la próxima factura)
//   POST /__advance  { sub }                                     fin del periodo: aplica la fase siguiente del schedule
//   POST /__fail     { op, on }                                  fallo simulado (op: schedule_create | schedule_update | release)
//   GET  /__state                                                suscripciones, schedules y llamadas recibidas
import http from "node:http";
import crypto from "node:crypto";

const PORT = Number(process.argv[2] ?? 3905);
const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
const PRICES = {
  basic: { id: "price_fake_basic", object: "price", livemode: false, active: true, currency: "eur", unit_amount: 999, lookup_key: "kascai_plan_basic_monthly", recurring: { interval: "month", interval_count: 1 } },
  premium: { id: "price_fake_premium", object: "price", livemode: false, active: true, currency: "eur", unit_amount: 1999, lookup_key: "kascai_plan_premium_monthly", recurring: { interval: "month", interval_count: 1 } },
};
// Packs de créditos (pago único): mismo catálogo que fake-supabase.
for (const [id, amount] of [["pack_10", 1000], ["pack_20", 2000], ["pack_50", 5000]]) {
  PRICES[id] = { id: `price_fake_${id}`, object: "price", livemode: false, active: true, currency: "eur", unit_amount: amount, lookup_key: `kascai_${id}`, recurring: null };
}
const priceById = (id) => Object.values(PRICES).find((p) => p.id === id);
const S = { subs: new Map(), schedules: new Map(), idem: new Map(), fail: new Set(), calls: [] };

const json = (res, status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
const stripeError = (res, status, message) => json(res, status, { error: { type: "api_error", message } });
const list = (data, url) => ({ object: "list", url, has_more: false, data });

/** Decodifica application/x-www-form-urlencoded con corchetes (a[b][0][c]=x) como hace Stripe. */
function parseForm(raw) {
  const out = {};
  for (const [k, v] of new URLSearchParams(raw)) {
    const keys = k.replace(/\]/g, "").split("[");
    let o = out;
    keys.forEach((key, i) => {
      if (i === keys.length - 1) o[key] = v;
      else o = o[key] ??= /^\d+$/.test(keys[i + 1]) ? [] : {};
    });
  }
  return out;
}

function subscription(id) {
  const s = S.subs.get(id);
  if (!s) return null;
  return {
    id: s.id, object: "subscription", livemode: false, customer: s.customer, status: s.status, created: s.created,
    cancel_at_period_end: s.cancel_at_period_end, cancel_at: null, schedule: s.schedule,
    // Impago: factura abierta con el siguiente reintento automático (Smart Retries).
    latest_invoice: s.status === "past_due" ? `in_fake_${s.id}` : null,
    items: { object: "list", data: [{ id: `si_${s.id}`, price: PRICES[s.plan], quantity: 1, current_period_start: s.start, current_period_end: s.end }] },
  };
}
const schedule = (id) => S.schedules.get(id) ?? null;

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString();
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const p = url.pathname;
  const isJson = (req.headers["content-type"] ?? "").includes("json");
  const body = raw ? (isJson ? JSON.parse(raw) : parseForm(raw)) : {};
  if (!p.startsWith("/__")) S.calls.push(`${req.method} ${p}`);

  // ---- controles
  if (p === "/__state") return json(res, 200, { subs: [...S.subs.values()], schedules: [...S.schedules.values()], calls: S.calls, checkouts: S.checkouts ?? [] });
  if (p === "/__fail") { body.on === false ? S.fail.delete(body.op) : S.fail.add(body.op); return json(res, 200, [...S.fail]); }
  if (p === "/__sub") {
    const id = body.id ?? `sub_fake_${crypto.randomUUID().slice(0, 8)}`;
    const start = now() - DAY;
    S.subs.set(id, { id, customer: body.customer, plan: body.plan, status: body.status ?? "active", created: now(), start, end: now() + (body.daysLeft ?? 20) * DAY, cancel_at_period_end: false, schedule: null });
    return json(res, 200, subscription(id));
  }
  if (p === "/__status") {
    const s = S.subs.get(body.sub);
    if (!s) return json(res, 404, {});
    if (body.status) s.status = body.status;
    if (typeof body.cancel_at_period_end === "boolean") s.cancel_at_period_end = body.cancel_at_period_end;
    if (body.plan && body.plan !== s.plan) {
      // create_prorations: la diferencia por los días restantes se añade a la próxima factura (no se cobra ahora).
      const left = Math.max(0, s.end - now()) / Math.max(1, s.end - s.start);
      s.proration = (s.proration ?? 0) + Math.round((PRICES[body.plan].unit_amount - PRICES[s.plan].unit_amount) * left);
      s.plan = body.plan;
    }
    return json(res, 200, subscription(s.id));
  }
  if (p === "/__advance") {
    // Fin del periodo pagado: si hay un schedule con fase siguiente, empieza con su precio y el schedule se libera
    // (end_behavior: release). Sin schedule, renovación con el mismo plan.
    const s = S.subs.get(body.sub);
    if (!s) return json(res, 404, {});
    const sc = s.schedule && schedule(s.schedule);
    const next = sc?.phases?.[1];
    if (next) {
      s.plan = priceById(next.items[0].price)?.id === PRICES.basic.id ? "basic" : "premium";
      sc.status = "released"; sc.released_subscription = s.id; sc.subscription = null;
      s.schedule = null;
    }
    const len = s.end - s.start;
    s.start = now(); s.end = now() + Math.max(len, 30 * DAY);
    return json(res, 200, { subscription: subscription(s.id), schedule: sc ?? null });
  }

  // ---- API (subconjunto que usa la app)
  const auth = req.headers.authorization ?? "";
  if (!/^Bearer (sk|rk)_test_/.test(auth)) return json(res, 401, { error: { type: "invalid_request_error", message: "test key required" } });
  const idem = req.method === "POST" ? req.headers["idempotency-key"] : null;
  if (idem && S.idem.has(`${p}:${idem}`)) return json(res, 200, S.idem.get(`${p}:${idem}`)());

  if (p === "/v1/prices" && req.method === "GET") {
    const keys = [...url.searchParams].filter(([k]) => k.startsWith("lookup_keys")).map(([, v]) => v);
    return json(res, 200, list(Object.values(PRICES).filter((x) => !keys.length || keys.includes(x.lookup_key)), "/v1/prices"));
  }
  if (p === "/v1/invoices" && req.method === "GET") return json(res, 200, list([], "/v1/invoices"));
  if (p === "/v1/subscriptions" && req.method === "GET") {
    const c = url.searchParams.get("customer");
    return json(res, 200, list([...S.subs.values()].filter((s) => s.customer === c).map((s) => subscription(s.id)), "/v1/subscriptions"));
  }
  let m = p.match(/^\/v1\/subscriptions\/([\w-]+)$/);
  if (m && req.method === "GET") {
    const s = subscription(m[1]);
    if (!s) return stripeError(res, 404, "No such subscription");
    const expand = [...url.searchParams].filter(([k]) => k.startsWith("expand")).map(([, v]) => v);
    if (expand.includes("latest_invoice") && s.latest_invoice) {
      s.latest_invoice = { id: s.latest_invoice, object: "invoice", livemode: false, status: "open", amount_due: s.items.data[0].price.unit_amount, currency: "eur", next_payment_attempt: now() + 3 * DAY };
    }
    return json(res, 200, s);
  }
  if (p === "/v1/invoices/create_preview" && req.method === "POST") {
    const st = S.subs.get(body.subscription);
    if (!st) return stripeError(res, 404, "No such subscription");
    const amount = PRICES[st.plan].unit_amount + (st.proration ?? 0);
    return json(res, 200, { object: "invoice", livemode: false, amount_due: amount, currency: "eur", next_payment_attempt: st.end, period_end: st.end, subscription: st.id });
  }

  if (m && req.method === "DELETE") {
    // Cancelación inmediata (eliminación de cuenta).
    const st = S.subs.get(m[1]);
    if (!st) return stripeError(res, 404, "No such subscription");
    st.status = "canceled";
    return json(res, 200, subscription(st.id));
  }
  // Clientes (eliminación de cuenta): búsqueda por metadata, lectura y borrado.
  if (p === "/v1/customers/search" && req.method === "GET") return json(res, 200, { object: "search_result", data: [], has_more: false });
  const cm = p.match(/^\/v1\/customers\/([\w-]+)$/);
  if (cm) {
    const deleted = (S.deletedCustomers ??= new Set());
    if (req.method === "DELETE") { deleted.add(cm[1]); return json(res, 200, { id: cm[1], object: "customer", deleted: true }); }
    return json(res, 200, deleted.has(cm[1]) ? { id: cm[1], object: "customer", deleted: true } : { id: cm[1], object: "customer", livemode: false });
  }
  // Sesión de Checkout: se guarda lo que envía la app (modo, cliente y metadatos) para poder comprobarlo.
  if (p === "/v1/checkout/sessions" && req.method === "POST") {
    const id = `cs_test_fake_${(S.checkouts ??= []).length + 1}`;
    S.checkouts.push({ id, mode: body.mode, customer: body.customer, metadata: body.metadata ?? {} });
    return json(res, 200, { id, object: "checkout.session", livemode: false, mode: body.mode, url: `https://checkout.stripe.com/c/pay/${id}` });
  }
  if (p === "/v1/checkout/sessions" && req.method === "GET") return json(res, 200, list([], "/v1/checkout/sessions"));

  if (p === "/v1/subscription_schedules" && req.method === "POST") {
    if (S.fail.has("schedule_create")) return stripeError(res, 500, "simulated failure");
    const s = S.subs.get(body.from_subscription);
    if (!s) return stripeError(res, 404, "No such subscription");
    if (s.schedule) return stripeError(res, 400, "subscription already has a schedule");
    const id = `sub_sched_fake_${crypto.randomUUID().slice(0, 8)}`;
    S.schedules.set(id, { id, object: "subscription_schedule", status: "active", subscription: s.id, released_subscription: null, end_behavior: "release", metadata: {},
      phases: [{ start_date: s.start, end_date: s.end, items: [{ price: PRICES[s.plan].id, quantity: 1 }] }] });
    s.schedule = id;
    if (idem) S.idem.set(`${p}:${idem}`, () => schedule(id));
    return json(res, 200, schedule(id));
  }
  m = p.match(/^\/v1\/subscription_schedules\/([\w-]+)(\/release|\/cancel)?$/);
  if (m) {
    const sc = schedule(m[1]);
    if (!sc) return stripeError(res, 404, "No such subscription_schedule");
    if (req.method === "GET") return json(res, 200, sc);
    if (m[2] === "/release") {
      if (S.fail.has("release")) return stripeError(res, 500, "simulated failure");
      if (sc.status !== "released") { const s = S.subs.get(sc.subscription); if (s) s.schedule = null; sc.status = "released"; sc.released_subscription = sc.subscription; sc.subscription = null; }
      return json(res, 200, sc);
    }
    if (S.fail.has("schedule_update")) return stripeError(res, 500, "simulated failure");
    if (sc.status !== "active") return stripeError(res, 400, "schedule is not active");
    const s = S.subs.get(sc.subscription);
    const phases = (body.phases ?? []).map((ph, i) => {
      const start = Number(ph.start_date ?? (i === 0 ? s.start : s.end));
      const end = ph.end_date ? Number(ph.end_date) : start + 30 * DAY;
      return { start_date: start, end_date: end, items: ph.items.map((it) => ({ price: it.price, quantity: Number(it.quantity ?? 1) })) };
    });
    if (phases.length && (phases[0].end_date !== s.end || !phases.every((ph) => ph.items.every((it) => priceById(it.price))))) return stripeError(res, 400, "invalid phases");
    Object.assign(sc, { phases: phases.length ? phases : sc.phases, end_behavior: body.end_behavior ?? sc.end_behavior, proration_behavior: body.proration_behavior ?? null, metadata: { ...sc.metadata, ...(body.metadata ?? {}) } });
    if (idem) S.idem.set(`${p}:${idem}`, () => schedule(sc.id));
    return json(res, 200, sc);
  }
  stripeError(res, 404, `fake stripe: ${req.method} ${p}`);
}).listen(PORT, () => console.log(`fake stripe on ${PORT}`));
