import { test } from "node:test";
import assert from "node:assert/strict";
import { closeStripeCustomer, deleteAccount, listTree, purgeUserStorage, resumePendingDeletions } from "../../src/lib/account/deletion.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const USER = "d1d1d1d1-d1d1-4d1d-8d1d-d1d1d1d1d1d1";

/** Supabase simulado: Storage en memoria, Auth, payment_customers y las funciones de account_deletions. */
function fakeDb(opts: { files?: Record<string, string[]>; customers?: string[]; failAuthDelete?: boolean; failRemoveOnce?: boolean; authExists?: boolean } = {}) {
  const files: Record<string, Set<string>> = { media: new Set(opts.files?.media ?? []), locked: new Set(opts.files?.locked ?? []) };
  const calls: string[] = [];
  let authExists = opts.authExists ?? true;
  let failRemove = opts.failRemoveOnce ?? false;
  let row: any = null;
  const db: any = {
    calls,
    files,
    get authExists() {
      return authExists;
    },
    storage: {
      from: (bucket: string) => ({
        list: async (dir: string, { limit, offset }: { limit: number; offset: number }) => {
          const entries = new Map<string, string | null>();
          for (const f of files[bucket]) {
            if (!f.startsWith(`${dir}/`)) continue;
            const rest = f.slice(dir.length + 1).split("/");
            entries.set(rest[0], rest.length > 1 ? null : `id-${f}`);
          }
          const data = [...entries].map(([name, id]) => ({ name, id })).slice(offset, offset + limit);
          return { data, error: null };
        },
        remove: async (paths: string[]) => {
          calls.push(`remove:${bucket}:${paths.length}`);
          if (failRemove) {
            failRemove = false;
            return { data: null, error: { message: "storage caído" } };
          }
          paths.forEach((p) => files[bucket].delete(p));
          return { data: [], error: null };
        },
      }),
    },
    auth: {
      admin: {
        getUserById: async () => (authExists ? { data: { user: { id: USER } }, error: null } : { data: { user: null }, error: { status: 404, message: "User not found" } }),
        deleteUser: async () => {
          calls.push("auth.delete");
          if (opts.failAuthDelete) return { error: { status: 500, message: "auth caído" } };
          authExists = false;
          return { error: null };
        },
      },
    },
    from: (table: string) => {
      assert.equal(table, "payment_customers");
      const q: any = { select: () => q, eq: async () => ({ data: authExists ? (opts.customers ?? []).map((c) => ({ customer_ref: c })) : [], error: null }) };
      return q;
    },
    rpc: async (fn: string, args: any) => {
      calls.push(`rpc:${fn}${args.p_step ? `:${args.p_step}` : ""}${args.p_error ? ":error" : ""}`);
      if (fn === "account_deletion_begin") {
        if (row?.busy) return { data: [], error: null };
        row ??= { id: "del-1", user_id: args.p_user, step: "started", stripe_customers: [], attempts: 0 };
        row.attempts++;
        return { data: [{ ...row }], error: null };
      }
      if (fn === "account_deletion_step") {
        row.step = args.p_step;
        if (args.p_customers) row.stripe_customers = [...new Set([...row.stripe_customers, ...args.p_customers])];
        return { data: null, error: null };
      }
      if (fn === "account_deletion_finish") {
        const left = files.media.size + files.locked.size + (authExists ? 1 : 0);
        return { data: left ? `residue: ${left}` : "completed", error: null };
      }
      if (fn === "account_deletion_pending") return { data: row && row.step !== "completed" ? [{ ...row }] : [], error: null };
      throw new Error(`rpc inesperada ${fn}`);
    },
    setBusy: () => (row = { ...(row ?? { id: "del-1", user_id: USER, stripe_customers: [], attempts: 1 }), busy: true }),
  };
  return db;
}

/** Stripe simulado (TEST). */
function fakeStripe(state: { customers: Record<string, { deleted?: boolean; livemode?: boolean; subs: { id: string; status: string }[]; open: string[] }>; searchHits?: string[] }) {
  const log: string[] = [];
  const missing = () => Object.assign(new Error("No such customer"), { code: "resource_missing", statusCode: 404 });
  const s: any = {
    log,
    customers: {
      search: async ({ query }: { query: string }) => {
        log.push(`search:${query}`);
        return { data: (state.searchHits ?? []).map((id) => ({ id })) };
      },
      retrieve: async (id: string) => {
        const c = state.customers[id];
        if (!c) throw missing();
        return c.deleted ? { id, deleted: true } : { id, livemode: !!c.livemode };
      },
      del: async (id: string) => {
        log.push(`del:${id}`);
        state.customers[id].deleted = true;
        return { id, deleted: true };
      },
    },
    subscriptions: {
      list: async ({ customer }: { customer: string }) => ({ data: state.customers[customer].subs }),
      cancel: async (id: string, params: any) => {
        log.push(`cancel:${id}:${params.prorate}`);
        for (const c of Object.values(state.customers)) for (const sub of c.subs) if (sub.id === id) sub.status = "canceled";
        return { id };
      },
    },
    checkout: {
      sessions: {
        list: async ({ customer }: { customer: string }) => ({ data: state.customers[customer].open.map((id) => ({ id })) }),
        expire: async (id: string) => {
          log.push(`expire:${id}`);
          for (const c of Object.values(state.customers)) c.open = c.open.filter((x) => x !== id);
          return { id };
        },
      },
    },
  };
  return s;
}

const quiet = () => undefined;

test("Storage: recorre subcarpetas y borra todo lo del usuario, sin tocar a otros", async () => {
  const db = fakeDb({
    files: {
      media: [`${USER}/char1/portrait.webp`, `${USER}/char1/tts-1.mp3`, `${USER}/blur.webp`, "otro-usuario/x.webp"],
      locked: [`${USER}/orig.webp`],
    },
  });
  assert.deepEqual((await listTree(db, "media", USER)).sort(), [`${USER}/blur.webp`, `${USER}/char1/portrait.webp`, `${USER}/char1/tts-1.mp3`]);
  assert.equal(await purgeUserStorage(db, USER), 4);
  assert.deepEqual([...db.files.media], ["otro-usuario/x.webp"]);
  assert.equal(db.files.locked.size, 0);
  assert.equal(await purgeUserStorage(db, USER), 0, "repetir: no hay nada que borrar");
});

test("Stripe: cancela suscripciones activas sin prorrateo, caduca pagos abiertos y borra el cliente; repetible", async () => {
  const state = { customers: { cus_1: { subs: [{ id: "sub_a", status: "active" }, { id: "sub_old", status: "canceled" }], open: ["cs_open"] } } };
  const s = fakeStripe(state);
  assert.deepEqual(await closeStripeCustomer(s, "cus_1"), { canceled: 1, expired: 1, deleted: true });
  assert.deepEqual(s.log, ["cancel:sub_a:false", "expire:cs_open", "del:cus_1"]);
  assert.deepEqual(await closeStripeCustomer(s, "cus_1"), { canceled: 0, expired: 0, deleted: false }, "cliente ya borrado: nada que hacer");
  assert.deepEqual(await closeStripeCustomer(s, "cus_inexistente"), { canceled: 0, expired: 0, deleted: false });
  await assert.rejects(closeStripeCustomer(fakeStripe({ customers: { cus_live: { livemode: true, subs: [], open: [] } } }), "cus_live"), /LIVE/);
});

test("borrado completo: Stripe → archivos → Auth → archivos → comprobación", async () => {
  const db = fakeDb({ files: { media: [`${USER}/c/p.webp`], locked: [`${USER}/o.webp`] }, customers: ["cus_db"] });
  const state = { customers: { cus_db: { subs: [{ id: "sub_1", status: "active" }], open: [] }, cus_meta: { subs: [], open: [] } }, searchHits: ["cus_meta"] };
  const s = fakeStripe(state);
  const result = await deleteAccount({ db, stripe: () => s, log: quiet }, USER);
  assert.deepEqual(result, { status: "completed" });
  assert.ok(s.log.includes(`search:metadata['user_id']:'${USER}'`), "busca también clientes por metadata");
  assert.ok(state.customers.cus_db.deleted && state.customers.cus_meta.deleted && state.customers.cus_db.subs[0].status === "canceled");
  const order = db.calls.filter((c: string) => c.startsWith("rpc:account_deletion_step") || c === "auth.delete" || c.startsWith("remove"));
  assert.deepEqual(order, [
    "rpc:account_deletion_step:stripe",
    "rpc:account_deletion_step:storage",
    "remove:media:1",
    "remove:locked:1",
    "rpc:account_deletion_step:auth",
    "auth.delete",
    "rpc:account_deletion_step:storage_final",
    "rpc:account_deletion_step:verify",
  ]);
  assert.equal(db.authExists, false);
});

test("fallo antes de borrar la cuenta: error reintentable y la cuenta sigue; el reintento termina", async () => {
  const db = fakeDb({ files: { media: [`${USER}/p.webp`] }, failRemoveOnce: true });
  await assert.rejects(deleteAccount({ db, stripe: null, log: quiet }, USER), (e: any) => e.status === 503 && /sigue activa/.test(e.message));
  assert.equal(db.authExists, true, "la cuenta no se ha borrado");
  assert.ok(db.calls.includes("rpc:account_deletion_step:storage:error"), "el fallo queda anotado");
  assert.deepEqual(await deleteAccount({ db, stripe: null, log: quiet }, USER), { status: "completed" });
});

test("con clientes de Stripe pero pagos sin configurar: no se borra la cuenta (no se puede cancelar)", async () => {
  const db = fakeDb({ customers: ["cus_x"] });
  await assert.rejects(deleteAccount({ db, stripe: null, log: quiet }, USER), (e: any) => e.status === 503);
  assert.equal(db.authExists, true);
  assert.ok(!db.calls.includes("auth.delete"));
});

test("fallo en Auth: la cuenta sigue y se puede reintentar", async () => {
  const db = fakeDb({ failAuthDelete: true });
  await assert.rejects(deleteAccount({ db, stripe: null, log: quiet }, USER), (e: any) => e.status === 503);
  assert.equal(db.authExists, true);
});

test("ejecución simultánea: la segunda recibe 409", async () => {
  const db = fakeDb();
  db.setBusy();
  await assert.rejects(deleteAccount({ db, stripe: null, log: quiet }, USER), (e: any) => e.status === 409);
  assert.ok(!db.calls.includes("auth.delete"));
});

test("identificador no válido: rechazado antes de tocar nada", async () => {
  const db = fakeDb();
  await assert.rejects(deleteAccount({ db, stripe: null, log: quiet }, "../otro"), (e: any) => e.status === 400);
  assert.equal(db.calls.length, 0);
});

test("reanudación: completa un borrado interrumpido tras borrar la cuenta, con los clientes de Stripe anotados", async () => {
  const db = fakeDb({ files: { media: [`${USER}/p.webp`] }, customers: ["cus_db"] });
  const state = { customers: { cus_db: { subs: [{ id: "sub_1", status: "active" }], open: [] } } };
  // Primera ejecución: Stripe sin responder en la búsqueda → falla antes de Auth (cuenta intacta).
  const broken: any = fakeStripe(state);
  broken.customers.search = async () => {
    throw new Error("stripe caído");
  };
  await assert.rejects(deleteAccount({ db, stripe: () => broken, log: quiet }, USER));
  assert.deepEqual(await resumePendingDeletions({ db, stripe: () => fakeStripe(state), log: quiet }), [{ id: "del-1", status: "awaiting_user" }], "con la cuenta viva, la tarea no la borra: decide el usuario");
  // Segunda: la cuenta se borra pero falla la limpieza final de archivos (otra pestaña subió uno).
  const db2 = fakeDb({ customers: ["cus_db"] });
  const origDelete = db2.auth.admin.deleteUser;
  db2.auth.admin.deleteUser = async () => {
    db2.files.media.add(`${USER}/tardio.webp`);
    return origDelete();
  };
  const origFrom = db2.storage.from;
  let n = 0;
  db2.storage.from = (b: string) => {
    const api = origFrom(b);
    return { ...api, remove: async (p: string[]) => (++n === 1 ? { data: null, error: { message: "caído" } } : api.remove(p)) };
  };
  assert.deepEqual(await deleteAccount({ db: db2, stripe: () => fakeStripe(state), log: quiet }, USER), { status: "pending", step: "storage_final" });
  assert.equal(db2.authExists, false);
  assert.deepEqual(await resumePendingDeletions({ db: db2, stripe: () => fakeStripe(state), log: quiet }), [{ id: "del-1", status: "completed" }]);
  assert.equal(db2.files.media.size, 0);
});

test("correo de confirmación: se avisa una vez, DESPUÉS de borrar la cuenta, con la dirección leída antes", async () => {
  const db = fakeDb();
  const original = db.auth.admin.getUserById;
  db.auth.admin.getUserById = async (id: string) => (db.authExists ? { data: { user: { id, email: "persona@example.com" } }, error: null } : original(id));
  const notes: string[] = [];
  const result = await deleteAccount({ db, stripe: null, log: quiet, notifyDeleted: async (id, email) => notes.push(`${id}:${email}:${db.authExists ? "antes" : "después"}`) }, USER);
  assert.deepEqual(result, { status: "completed" });
  assert.deepEqual(notes, ["del-1:persona@example.com:después"]);
});

test("correo de confirmación: si falla, la eliminación sigue; si falla Auth, no se avisa", async () => {
  const db = fakeDb();
  db.auth.admin.getUserById = async (id: string) => ({ data: { user: db.authExists ? { id, email: "p@example.com" } : null }, error: db.authExists ? null : { status: 404, message: "User not found" } });
  const r1 = await deleteAccount({ db, stripe: null, log: quiet, notifyDeleted: async () => { throw new Error("cola caída"); } }, USER);
  assert.deepEqual(r1, { status: "completed" });
  const db2 = fakeDb({ failAuthDelete: true });
  db2.auth.admin.getUserById = async (id: string) => ({ data: { user: { id, email: "p@example.com" } }, error: null });
  let called = 0;
  await assert.rejects(deleteAccount({ db: db2, stripe: null, log: quiet, notifyDeleted: async () => called++ }, USER));
  assert.equal(called, 0);
});
