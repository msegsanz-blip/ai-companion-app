"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/kascai/icons";
import { AccountMenu } from "@/components/kascai/account-menu";
import { btn } from "@/components/kascai/ui";
import { blobToDataUrl, canRecordVoice, fmtTime, Lightbox, prepareUserPhoto, useVoiceNote, VoiceNotePlayer } from "@/components/kascai/chat/media";
import { api, ApiError, errorText, lastPartner, supportCode, uiError, type UiError, localPayload, rememberPartner, type AppFeatures, type CompanionResponse, type PartnerSummary } from "@/lib/client/api";
import { localStore } from "@/lib/client/local-store";
import { MAX_MESSAGE_LENGTH, moderateText } from "@/lib/safety/moderation";
import { voiceById, voiceSummary } from "@/lib/voice/catalog";
import { wantsSpokenReply } from "@/lib/voice/intent";
import type { Character, ChatMessage, StorageMode } from "@/lib/types";
import { formatDuration, timeStatusFromJson, timeView, type TimeStatus } from "@/lib/kascai/quotas";
import { useActivityHeartbeat } from "@/lib/client/heartbeat";
import { composerMaxHeight, noticeQueue } from "@/lib/kascai/chat-ui";
import { InfoSheet, useChatScroll, useKeyboardViewport } from "@/components/kascai/chat/layout";
import { useConfirmSheet } from "@/components/kascai/sheet";
import { VideoSheet } from "@/components/kascai/chat/video-sheet";
import { FeatureSheet } from "@/components/kascai/chat/feature-sheet";
import { featureView, MEDIA_DRAFT_KEY, readDraft, VOICE_HINT_KEY, voiceHintAllowed, voiceHintDismissal, type Feature } from "@/lib/kascai/feature-offer";
import { messageFor, publicText, supportCodeFrom } from "@/lib/kascai/errors";
import { classifyVideoPoll, startVideoPolling, VIDEO_POLL_TIMEOUT_MS } from "@/lib/kascai/video-poll";
import { ErrorScreen } from "@/components/kascai/error-screen";
import { latestPartnerPhoto, quote, snapshotFromSummary, unlockLabel, type BillingSnapshot } from "@/lib/kascai/credits";

type Pending = null | "text" | "image" | "video" | "voice";
/** Audio de la respuesta, decidido y generado en el servidor (una sola vez). */
type SpokenAudio = { messageId: string; status: "ok"; url?: string; base64?: string; mime?: string };
/** Aviso de la app (nunca de la pareja) cuando una nota de voz no se puede pagar y la respuesta va escrita (bloque C). */
type VoiceOffer = { status: "unavailable"; reason: "needs_activation" | "no_credits" | "unavailable"; credits: number; autoEnabled: boolean };
/** Zona horaria del navegador (el servidor la valida; si no es válida, usa UTC). */
const browserTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
  } catch {
    return "";
  }
};

type Sent = { messages: ChatMessage[]; memory?: string[]; memoryCursor?: string; media?: { kind: "image" | "video"; request: string }; audio?: SpokenAudio; voice?: VoiceOffer; time?: unknown };
/** Con cuentas (Supabase configurado), el chat solo se abre con una pareja indicada (/chat?p=<id>): nunca la última. */
const ACCOUNTS = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL);


export default function ChatPage() {
  const router = useRouter();
  const [mode, setMode] = useState<StorageMode | null>(null);
  const [features, setFeatures] = useState<AppFeatures>({ voiceNotes: false, userPhotos: true });
  const [character, setCharacter] = useState<Character | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [memory, setMemory] = useState<string[]>([]);
  // Modo local: cursor de la memoria (último mensaje ya incorporado); con Supabase lo guarda el servidor.
  const memoryCursor = useRef<string | null>(null);
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Código de soporte del último aviso de error (se muestra aparte, en pequeño). */
  const [noticeCode, setNoticeCode] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<UiError | null>(null);
  const [showInfo, setShowInfo] = useState(false);
  const [viewer, setViewer] = useState<{ src: string; alt: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const voiceNote = useVoiceNote(60);
  // Respuesta hablada que se reproduce sola al llegar (solo la recién recibida, nunca al recargar).
  const [autoplayId, setAutoplayId] = useState<string | null>(null);
  // Aviso comercial de la interfaz (sin presión): opciones cuando no quedan fotos ni créditos.
  const [paywall, setPaywall] = useState<string | null>(null);
  // Tiempo de conversación (0025): prueba, cuota del plan y horas adicionales, siempre del servidor (carga, latidos,
  // cada respuesta y el 402). El aviso aparece solo cuando queda poco; agotado, el compositor ofrece seguir.
  const [time, setTime] = useState<TimeStatus | null>(null);
  const timeInfo = timeView(time);
  const updateTime = useCallback((v: unknown) => {
    const t = timeStatusFromJson(v);
    if (t) setTime(t);
  }, []);
  const markActive = useActivityHeartbeat(mode === "supabase" && character !== null, updateTime);
  const [voiceOffer, setVoiceOffer] = useState<VoiceOffer | null>(null);
  const [voiceOfferState, setVoiceOfferState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [unlocking, setUnlocking] = useState<string | null>(null);
  // Fase 4 UX: diálogos propios (sin window.confirm) y estado de facturación del servidor (precios, saldo, cuota).
  const { askCredits, confirm: askConfirm, dialog } = useConfirmSheet();
  const [billing, setBilling] = useState<BillingSnapshot | null>(null);
  const [billingLoading, setBillingLoading] = useState(false);
  const [videoAsk, setVideoAsk] = useState<{ detail: string } | null>(null);
  /**
   * Ventana común «Fotos» / «Vídeos» / «Notas de voz» (sin prestaciones incluidas ni créditos suficientes). `price` y
   * `balance` son los del 402 hasta que llega el saldo actualizado; `retry` repite la petición si ya hay saldo.
   */
  const [featureAsk, setFeatureAsk] = useState<{
    feature: Feature;
    noCharge: boolean;
    price?: number;
    balance?: number | null;
    reason?: string;
    retry?: { kind: "image" | "video"; request: string; fromChat: boolean };
  } | null>(null);
  const [voiceSheet, setVoiceSheet] = useState(false);
  // Varias parejas (con cuenta): lista para el selector y pareja sin acceso al chat (conservada o pendiente de elegir).
  const [partners, setPartners] = useState<PartnerSummary[]>([]);
  const [canCreate, setCanCreate] = useState(false);
  const [blocked, setBlocked] = useState<PartnerSummary | null>(null);
  const [switcher, setSwitcher] = useState(false);
  const [switching, setSwitching] = useState(false);
  const loadSeq = useRef(0);
  /** Pareja que muestra el chat ahora: una respuesta que llega tras cambiar de pareja no se pinta aquí. */
  const partnerRef = useRef<string | null>(null);

  /**
   * Carga UNA pareja (Supabase) o la pareja local. La pareja la elige el usuario (enlace ?p=, selector o la última que
   * abrió en este navegador); el servidor comprueba que es suya y si está activa. Sin elección, el servidor propone
   * su pareja activa usada más recientemente.
   */
  const load = useCallback(
    async (wanted: string | null) => {
      const seq = ++loadSeq.current;
      try {
        let res: CompanionResponse;
        try {
          res = await api<CompanionResponse>(`/api/companion?${wanted ? `partner=${encodeURIComponent(wanted)}&` : ""}tz=${encodeURIComponent(browserTimeZone())}`);
        } catch (e) {
          // Con cuenta: enlace a una pareja que no existe o no es suya → «Mis parejas» (nunca otra conversación).
          if (ACCOUNTS && wanted && e instanceof ApiError && e.code === "partner_not_found") return router.replace("/parejas");
          // Modo local: pareja recordada que ya no existe (eliminada): se carga la que proponga el servidor.
          if (wanted && e instanceof ApiError && e.code === "partner_not_found") res = await api<CompanionResponse>("/api/companion");
          else throw e;
        }
        if (seq !== loadSeq.current) return;
        setLoadError(null);
        if (res.features) setFeatures(res.features);
        setTime(timeStatusFromJson(res.time));
        if (res.mode === "local") {
          const state = await localStore.load();
          if (!state) return router.replace("/crear");
          setMode("local");
          partnerRef.current = state.character.id;
          setCharacter(state.character);
          setMessages(state.messages);
          setMemory(state.memory);
          memoryCursor.current = state.memoryCursor ?? null;
          return;
        }
        const list = res.partners?.partners ?? [];
        setPartners(list);
        setCanCreate(res.partners?.canCreate === "allowed");
        if (!list.length) return router.replace("/crear");
        if (res.blocked) {
          partnerRef.current = null;
          setBlocked(list.find((p) => p.id === res.partnerId) ?? null);
          setCharacter(null);
          setMode("supabase");
          return;
        }
        if (!res.state) return router.replace("/parejas");
        setBlocked(null);
        setMode("supabase");
        partnerRef.current = res.state.character.id;
        setCharacter(res.state.character);
        setMessages(res.state.messages);
        setMemory(res.state.memory);
        setShowInfo(false);
        rememberPartner(res.state.character.id);
        const url = `/chat?p=${res.state.character.id}`;
        if (window.location.pathname + window.location.search !== url) window.history.replaceState(null, "", url);
      } catch (e) {
        if (seq === loadSeq.current) setLoadError(uiError(e, "No se pudo cargar la conversación."));
      } finally {
        if (seq === loadSeq.current) setSwitching(false);
      }
    },
    [router],
  );

  // Cargar pareja, historial y memoria persistentes (Supabase o IndexedDB).
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("p");
    // Con cuenta: «/chat» sin pareja (acceso, sesión recuperada, app reabierta o un enlace antiguo) lleva a «Mis
    // parejas»; no se recupera la última conversación. Recargar un chat abierto conserva ?p= y sigue en ese chat.
    if (ACCOUNTS && !fromUrl) {
      router.replace("/parejas");
      return;
    }
    // load solo actualiza el estado después de la respuesta del servidor (asíncrono), no durante el efecto.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(fromUrl ?? (ACCOUNTS ? null : lastPartner()));
  }, [load, router]);

  /** Precios, saldo y cuota del plan (solo con cuenta). Se consulta al abrir, al volver a la pestaña y tras cada gasto. */
  const refreshBilling = useCallback(async () => {
    setBillingLoading(true);
    try {
      const snap = snapshotFromSummary(await api<unknown>("/api/billing/summary"));
      setBilling(snap);
      // La ventana «Fotos»/«Vídeos» abierta pasa a mostrar el saldo recién leído (p. ej., tras comprar en otra pestaña).
      if (snap) setFeatureAsk((a) => (a && a.balance !== undefined ? { ...a, balance: undefined } : a));
      return snap;
    } catch {
      return null; // sin estado: la interfaz no muestra precios y el servidor sigue pidiendo confirmación
    } finally {
      setBillingLoading(false);
    }
  }, []);
  useEffect(() => {
    if (mode !== "supabase") return;
    // refreshBilling solo actualiza el estado tras la respuesta del servidor (asíncrono).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshBilling();
    const onVisible = () => document.visibilityState === "visible" && void refreshBilling();
    // Al volver de /planes con «Atrás» (caché del navegador, sin recargar) también se actualizan saldo y plan.
    const onShow = (e: PageTransitionEvent) => e.persisted && void refreshBilling();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onShow);
    };
  }, [mode, refreshBilling]);

  // Petición conservada al ir a comprar créditos o ver planes: vuelve al cuadro de texto de la misma pareja.
  const partnerId = character?.id ?? null;
  useEffect(() => {
    if (!partnerId) return;
    let draft = null;
    try {
      draft = readDraft(sessionStorage.getItem(MEDIA_DRAFT_KEY), partnerId, Date.now());
      if (draft) sessionStorage.removeItem(MEDIA_DRAFT_KEY);
    } catch {}
    // Solo al abrir la pareja: no sustituye lo que el usuario ya esté escribiendo.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (draft?.text) setInput((v) => v || draft.text);
  }, [partnerId]);

  // Modo local: persistir en IndexedDB cada cambio.
  useEffect(() => {
    if (mode === "local" && character) void localStore.saveMessages(messages);
  }, [messages, mode, character]);

  // Fase 3 UX: el chat sigue el último mensaje solo si ya se estaba al final; con el teclado de iPhone, se ajusta al
  // área visible; en táctil, los accesos «Pedir foto / vídeo» se ocultan mientras se escribe.
  const lastMessage = messages[messages.length - 1];
  const { scrollRef, contentRef, onScroll, onUserScroll } = useChatScroll(character?.id ?? null, { length: messages.length, lastIsMine: lastMessage?.role === "user" }, pending);
  const keyboard = useKeyboardViewport();
  const [typing, setTyping] = useState(false);
  // Al salir del cuadro, los accesos rápidos vuelven con un pequeño retraso: si aparecieran en el acto, el pie crecería
  // justo durante el toque y el botón pulsado (p. ej. el de un aviso) se movería bajo el dedo.
  const typingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(typingTimer.current), []);
  const closeInfo = useCallback(() => setShowInfo(false), []);

  // Campo de texto que crece con el contenido (≈ 4 líneas en pantallas bajas, 5–6 en el resto) y luego se desplaza.
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const cap = composerMaxHeight(window.innerHeight);
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, cap)}px`;
    el.style.overflowY = el.scrollHeight > cap ? "auto" : "hidden";
  }, [input, keyboard]);

  const flash = useCallback((text: string, code: string | null = null) => {
    setNotice(text);
    setNoticeCode(code);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 7000);
  }, []);

  // Un aviso de error deja de tener sentido en cuanto el usuario hace algo válido.
  const clearNotice = useCallback(() => {
    clearTimeout(noticeTimer.current);
    setNotice(null);
  }, []);

  const replaceMessage = useCallback((id: string, next: ChatMessage) => {
    setMessages((list) => list.map((m) => (m.id === id ? next : m)));
  }, []);

  // Vídeos en cola: consultar su estado en el servidor hasta que estén listos o hayan fallado DE VERDAD.
  // El estado sale siempre del servidor (mensaje «pending» con su trabajo), así que recargar, cambiar de pareja o
  // volver más tarde retoma la consulta. Una consulta por vídeo a la vez (sin solapes: una entrega lenta no provoca
  // otra descarga en paralelo) y, ante fallos transitorios, reintentos con espera creciente y sin avisos de error.
  const pendingVideos = messages.filter((m) => m.kind === "video" && m.status === "pending" && m.job);
  const pendingKey = pendingVideos.map((m) => m.id).join(",");
  const videoPolls = useRef(new Set<string>());
  useEffect(() => {
    if (!pendingKey || !mode) return;
    const poller = startVideoPolling({
      videos: pendingVideos,
      inFlight: videoPolls.current,
      check: async (video) => {
        const res = await fetch("/api/chat/video/status", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ job: video.job }),
          signal: AbortSignal.timeout(VIDEO_POLL_TIMEOUT_MS),
        });
        if (res.ok && (res.headers.get("content-type") ?? "").startsWith("video/")) {
          // Modo local: el MP4 llega aquí y se guarda en el navegador.
          const url = await localStore.saveVideo(video.id, await res.blob());
          return { kind: "completed", message: { ...video, status: "ready", job: undefined, mediaUrl: url } };
        }
        return classifyVideoPoll(res.status, await res.json().catch(() => null));
      },
      onResult: (video, outcome, active) => {
        // Los resultados definitivos se aplican aunque la vista haya cambiado: sustituyen solo a su mensaje (por id).
        if (outcome.kind === "completed") {
          replaceMessage(video.id, outcome.message);
          if (mode === "supabase") void refreshBilling();
        } else if (outcome.kind === "failed") {
          replaceMessage(video.id, outcome.message ?? { ...video, status: "failed", job: undefined, content: outcome.error ?? video.content });
          if (mode === "supabase") void refreshBilling();
        } else if (outcome.kind === "signed_out" && active) {
          flash(messageFor(401, outcome.error));
        }
        // processing / retry / gone: la tarjeta «Generando…» sigue igual, sin avisos de error.
      },
    });
    // Safari en iPhone congela los temporizadores en segundo plano: al volver a la pestaña se consulta en el acto.
    const onVisible = () => {
      if (document.visibilityState === "visible") poller.pollNow();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      poller.stop();
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- se reinicia solo cuando cambia el conjunto de vídeos pendientes
  }, [pendingKey, mode, replaceMessage, flash, refreshBilling]);

  /**
   * Cambia de pareja sin recargar: el chat deja de mostrar la anterior en el acto (nada de lo escrito, adjuntado o
   * grabado pasa a la nueva) y se carga del servidor la conversación y la memoria de la elegida.
   */
  function switchTo(id: string) {
    partnerRef.current = id;
    setSwitching(true);
    setBlocked(null);
    setCharacter(null);
    setMessages([]);
    setMemory([]);
    setInput("");
    setAttachment(null);
    voiceNote.discard();
    setNotice(null);
    setPaywall(null);
    setVoiceOffer(null);
    setViewer(null);
    setShowInfo(false);
    setAutoplayId(null);
    setLoadError(null);
    return load(id);
  }

  if (blocked && mode === "supabase") {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-cream px-8 text-center text-ink">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={blocked.portraitUrl} alt="" className="h-24 w-24 rounded-[1.75rem] object-cover opacity-60 grayscale" />
        <h1 className="font-display text-2xl font-bold">
          {blocked.status === "selection_required" ? `Elige con quién seguir` : `${blocked.name} se conserva`}
        </h1>
        <p className="max-w-[42ch] text-ink-soft">
          {blocked.status === "selection_required"
            ? `Ahora tienes más parejas de las que permite tu situación. Elige en «Mis parejas» con cuál quieres seguir hablando; ${blocked.name} y las demás conservan su conversación y sus recuerdos.`
            : `Su conversación y sus recuerdos se conservan, pero ahora no está entre las parejas que has elegido. Puedes cambiar tu elección en «Mis parejas» o ampliar tu plan.`}
        </p>
        <div className="flex flex-col gap-3 sm:flex-row">
          {partners.some((p) => p.active) && (
            <button type="button" onClick={() => void switchTo(partners.find((p) => p.active)!.id)} className={`${btn.base} ${btn.brand} ${btn.size.md}`}>
              Volver con {partners.find((p) => p.active)!.name}
            </button>
          )}
          <Link href="/parejas" className={`${btn.base} ${partners.some((p) => p.active) ? btn.ghost : btn.brand} ${btn.size.md}`}>
            Mis parejas
          </Link>
          <Link href="/planes" className={`${btn.base} ${btn.ghost} ${btn.size.md}`}>
            Ver planes
          </Link>
        </div>
      </main>
    );
  }

  if (!character || !mode) {
    // Error de carga (UX-020): pantalla con cabecera, mensaje humano, «Reintentar» y «Volver al inicio».
    if (loadError) return <ErrorScreen title="No se ha podido abrir la conversación" message={loadError.message} code={loadError.code} />;
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-cream px-8 text-center text-ink">
        <span role="status" aria-label="Cargando" className="h-7 w-7 animate-spin rounded-full border-2 border-brand border-t-transparent" />
      </main>
    );
  }

  const busy = pending !== null;
  const voice = voiceById(character.voiceId);
  const payload = (withPortrait = false, list: ChatMessage[] = messages, withPhotos = false) =>
    mode === "local"
      ? { ...localPayload({ character, messages: list, memory, memoryCursor: memoryCursor.current }, { withPortrait, withPhotos }), timeZone: browserTimeZone() }
      : { partnerId: character.id, timeZone: browserTimeZone() };

  function applyMemory(next?: string[], cursor?: string) {
    if (!next) return;
    setMemory(next);
    if (mode === "local") {
      if (cursor) memoryCursor.current = cursor;
      void localStore.saveMemory(next, cursor);
    }
  }

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    try {
      setAttachment(await prepareUserPhoto(file));
      clearNotice();
      textRef.current?.focus();
    } catch (e) {
      flash((e as Error).message);
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  /** Sin tiempo de conversación (402 time_exhausted): en lugar de un aviso, el compositor ofrece cómo seguir. */
  function trialEnded(e: unknown): boolean {
    if (!(e instanceof ApiError) || e.status !== 402 || e.data.reason !== "time_exhausted") return false;
    const t = timeStatusFromJson(e.data.time);
    setTime((prev) => t ?? (prev ? { ...prev, includedRemaining: 0, extraRemaining: 0, totalRemaining: 0 } : prev));
    setPaywall(null);
    return true;
  }

  /**
   * Añadir 1 hora de conversación con créditos: diálogo propio con el coste y el saldo; se cobra solo al confirmar y una
   * sola vez (clave idempotente). Nunca se cobra automáticamente.
   */
  async function buyHour() {
    const snap = billing ?? (await refreshBilling());
    const price = snap?.prices.chat_hour;
    if (typeof price !== "number") return flash("Ahora no se puede añadir tiempo con créditos. Inténtalo de nuevo en unos minutos.");
    const key = crypto.randomUUID();
    await askCredits({
      title: "Añadir 1 hora de conversación",
      body: `Podrás seguir hablando con ${character?.name ?? "tu pareja"} 1 hora más. Solo cuenta el tiempo en que conversáis; las horas añadidas no caducan.`,
      price,
      balance: snap?.available ?? null,
      confirmLabel: `Añadir 1 hora · ${price} créditos`,
      note: "Se usa después del tiempo incluido en tu plan o en tu prueba.",
      run: async () => {
        try {
          const r = await api<{ time?: unknown }>("/api/chat/hour", { body: { idempotencyKey: key, confirmCredits: true, expectedCredits: price } });
          updateTime(r.time);
          void refreshBilling();
        } catch (err) {
          if (err instanceof ApiError) updateTime(err.data.time);
          throw new Error(err instanceof ApiError && err.status === 402 ? err.message : "No se ha podido añadir el tiempo. No se ha cobrado nada; inténtalo de nuevo.");
        }
      },
    });
  }

  async function sendMessage() {
    const text = input.trim();
    const image = attachment;
    if ((!text && !image) || busy || !character) return;
    const mod = moderateText(text);
    if (!mod.allowed) return flash(mod.reason);
    clearNotice();
    setShowInfo(false);

    const optimistic: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      kind: image ? "image" : "text",
      content: text,
      mediaUrl: image ?? undefined,
      createdAt: new Date().toISOString(),
    };
    const base = messages;
    const pid = character.id;
    setMessages([...base, optimistic]);
    setInput("");
    setAttachment(null);
    // Solo para el indicador: quien decide si la respuesta se habla es el servidor.
    setPending(features.voiceNotes && !image && wantsSpokenReply(text) ? "voice" : "text");
    let res: Sent;
    try {
      res = await api<Sent>("/api/chat", {
        body: { ...payload(), message: { id: optimistic.id, content: text, ...(image ? { image } : {}) } },
      });
    } catch (e) {
      setMessages(base);
      setInput(text);
      setAttachment(image);
      if (e instanceof ApiError && (e.code === "partner_inactive" || e.code === "partner_selection_required")) {
        // La pareja dejó de estar entre las elegidas (cambio de plan en otro dispositivo): se recarga y se muestra la pantalla de elección.
        setPending(null);
        void load(pid);
        return;
      }
      if (!trialEnded(e)) {
        if (e instanceof ApiError && e.status === 402) setPaywall(e.message);
        else flash(errorText(e, "No se pudo enviar el mensaje."), supportCode(e));
      }
      setPending(null);
      return;
    }
    updateTime(res.time);
    markActive();
    // Si entretanto se cambió de pareja, la respuesta (ya guardada en su conversación) no se pinta en otra.
    if (partnerRef.current !== pid) return setPending(null);
    const list = await withReplyAudio([...base, ...res.messages], res.audio);
    setMessages(list);
    applyMemory(res.memory, res.memoryCursor);
    setPending(null);
    showVoiceOffer(res.voice);

    // El mensaje pedía una foto o un vídeo: se genera directamente en el chat.
    if (res.media) await generateMedia(res.media.kind, res.media.request, { fromChat: true, list });
  }

  /** Accesos rápidos «Pedir foto / vídeo» (el texto escrito se usa como detalle). */
  async function requestMedia(kind: "image" | "video", confirmed?: { confirmCredits: boolean; expectedCredits?: number }) {
    if (busy || !character || attachment) return;
    const detail = input.trim();
    const mod = moderateText(detail, { media: true });
    if (!mod.allowed) return flash(mod.reason);
    clearNotice();
    // Vídeo: antes de pedir nada se explica de qué imagen parte, cuánto dura y qué cuesta (fase 4 UX, UX-017).
    if (kind === "video" && !confirmed) {
      setVideoAsk({ detail });
      if (mode === "supabase") void refreshBilling();
      return;
    }
    setInput("");
    const ok = await generateMedia(kind, detail, { fromChat: false, list: messages, ...confirmed });
    if (!ok) setInput(detail);
  }

  async function generateMedia(
    kind: "image" | "video",
    request: string,
    opts: { fromChat: boolean; list: ChatMessage[]; idempotencyKey?: string; confirmCredits?: boolean; expectedCredits?: number },
  ): Promise<boolean> {
    setPending(kind);
    const pid = character!.id;
    // Una clave por petición: si se reintenta (confirmación de créditos o corte de red) no se cobra dos veces.
    const idempotencyKey = opts.idempotencyKey ?? crypto.randomUUID();
    try {
      const res = await api<Sent>(kind === "image" ? "/api/chat/photo" : "/api/chat/video", {
        body: {
          ...payload(true, opts.list, kind === "video"),
          request,
          fromChat: opts.fromChat,
          idempotencyKey,
          confirmCredits: opts.confirmCredits === true,
          ...(opts.confirmCredits ? { expectedCredits: opts.expectedCredits } : {}),
        },
      });
      if (partnerRef.current !== pid) return true;
      // Una petición ya entregada se recupera de la conversación (replay): sin duplicarla si ya se ve.
      setMessages((m) => {
        const seen = new Set(m.map((x) => x.id));
        return [...m, ...res.messages.filter((x) => !seen.has(x.id))];
      });
      setPaywall(null);
      if (mode === "supabase") void refreshBilling();
      return true;
    } catch (e) {
      const data = e instanceof ApiError ? e.data : {};
      // Sin derecho a generar: se informa del coste ANTES de consumir nada (interfaz de Kascai, no el personaje).
      if (e instanceof ApiError && e.status === 402) {
        setPending(null);
        const price = Number(data.credits) || 0;
        const balance = typeof data.balance === "number" ? data.balance : null;
        // Sin prestaciones incluidas ni créditos suficientes: ventana común «Fotos»/«Vídeos» (no se ha cobrado nada).
        if (data.code === "payment_required" && (data.reason === "insufficient_credits" || data.reason === "limit_reached")) {
          if (mode === "supabase") void refreshBilling();
          setFeatureAsk({ feature: kind === "image" ? "photo" : "video", noCharge: true, price: price || undefined, balance, reason: String(data.reason), retry: { kind, request, fromChat: opts.fromChat } });
          return false;
        }
        // Con créditos suficientes: diálogo propio con el contenido, el coste y el saldo (antes window.confirm).
        if (price > 0 && data.code === "confirm_credits") {
          const ok = await askCredits({
            title: kind === "image" ? "Pedir una foto" : "Pedir un vídeo",
            body:
              kind === "image"
                ? `${character!.name} te enviará una foto${request ? ` («${request.slice(0, 80)}»)` : ""}.`
                : `${character!.name} te enviará un vídeo corto (unos 5 s). Tarda unos minutos; puedes seguir conversando.`,
            price,
            balance,
            note: "Solo se cobra si se entrega: si no se puede generar, no se descuenta nada.",
          });
          if (ok) {
            // «return await»: sin await, el finally de esta llamada quitaría «preparando…» antes de que llegue la foto.
            return await generateMedia(kind, request, { ...opts, idempotencyKey: String(data.idempotencyKey ?? idempotencyKey), confirmCredits: true, expectedCredits: price });
          }
          return false;
        }
        if (data.code === "payment_required") setPaywall(e.message);
        return false;
      }
      // Clave de petición ya usada (en curso, entregada o fallida): no se genera ni se cobra nada; solo se informa.
      if (e instanceof ApiError && e.status === 409) {
        flash(e.message);
        return false;
      }
      const reason = errorText(e, "No se pudo generar el contenido.");
      const text = typeof data.message === "string" ? data.message : `⚠️ No se ha podido generar ${kind === "image" ? "la foto" : "el vídeo"}. ${reason}`;
      if (opts.fromChat) {
        // Aviso honesto en el propio chat (lo crea el servidor con la fase del fallo):
        // nunca se da a entender que se ha enviado algo.
        const failed: ChatMessage = (data.notice as ChatMessage | undefined) ?? {
          id: crypto.randomUUID(),
          role: "assistant",
          kind: "text",
          status: "failed",
          content: text,
          createdAt: new Date().toISOString(),
        };
        setMessages((m) => [...m, failed]);
      } else {
        flash(publicText(text), supportCodeFrom(data));
      }
      return false;
    } finally {
      setPending(null);
    }
  }

  /** Envía la nota de voz grabada: se transcribe en el servidor y sigue el camino de un mensaje escrito. */
  async function sendVoiceNote() {
    if (busy || !character) return;
    const note = voiceNote.take();
    if (!note) return;
    clearNotice();
    setShowInfo(false);
    const optimistic: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      kind: "audio",
      content: "",
      mediaUrl: note.url,
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    const base = messages;
    const pid = character!.id;
    setMessages([...base, optimistic]);
    setPending("voice");
    let res: Sent;
    try {
      res = await api<Sent>("/api/chat", {
        body: { ...payload(), message: { id: optimistic.id, audio: await blobToDataUrl(note.blob) } },
      });
    } catch (e) {
      setMessages(base);
      voiceNote.restore(note);
      if (!trialEnded(e)) {
        if (e instanceof ApiError && e.status === 402) setPaywall(e.message);
        else flash(errorText(e, "No se pudo enviar la nota de voz."), supportCode(e));
      }
      setPending(null);
      return;
    }
    updateTime(res.time);
    if (partnerRef.current !== pid) return setPending(null);
    // La grabación se conserva: en Supabase la sirve el servidor; en modo local, IndexedDB.
    const saved = res.messages.map((m) => (m.id === optimistic.id && m.kind === "audio" ? { ...m, mediaUrl: m.mediaUrl ?? note.url } : m));
    if (mode === "local") await localStore.saveVoiceNote(optimistic.id, note.blob);
    const list = await withReplyAudio([...base, ...saved], res.audio);
    setMessages(list);
    applyMemory(res.memory, res.memoryCursor);
    setPending(null);
    showVoiceOffer(res.voice);
    if (res.media) await generateMedia(res.media.kind, res.media.request, { fromChat: true, list });
  }

  /**
   * La respuesta pedía voz pero no hay notas incluidas ni créditos autorizados: la pareja responde por escrito y la app
   * lo dice con un aviso discreto (con la opción de autorizar los créditos una sola vez). Si se cierra, no se repite en
   * esta sesión del navegador.
   */
  function showVoiceOffer(v?: VoiceOffer) {
    if (!v || v.reason === "unavailable") return;
    // Cerrado el aviso, no reaparece por el mismo motivo en 24 h (tampoco al recargar); si ya se ve, no se repite.
    try {
      if (!voiceHintAllowed(v.reason, localStorage.getItem(VOICE_HINT_KEY), Date.now())) return;
    } catch {}
    if (mode === "supabase") void refreshBilling();
    setVoiceOffer((cur) => {
      if (cur?.reason !== v.reason) setVoiceOfferState("idle");
      return v;
    });
  }
  function dismissVoiceOffer() {
    try {
      if (voiceOffer) localStorage.setItem(VOICE_HINT_KEY, voiceHintDismissal(voiceOffer.reason, Date.now()));
    } catch {}
    setVoiceOffer(null);
    setVoiceSheet(false);
  }
  async function activateVoiceCredits() {
    setVoiceOfferState("busy");
    try {
      await api<{ enabled: boolean }>("/api/account/voice-credits", { body: { enabled: true } });
      setVoiceOfferState("done");
      // Ya no hace falta el aviso: las próximas respuestas podrán llegar como nota de voz.
      try {
        localStorage.removeItem(VOICE_HINT_KEY);
      } catch {}
    } catch {
      setVoiceOfferState("error");
    }
  }

  /**
   * Respuesta hablada que ha generado el servidor: se adjunta al mensaje (que conserva su texto) y
   * se reproduce sola si el navegador lo permite. Si falló, solo queda el texto con un aviso discreto.
   */
  async function withReplyAudio(list: ChatMessage[], audio?: SpokenAudio): Promise<ChatMessage[]> {
    // Si la nota de voz no se pudo generar, el servidor ya envía un aviso de la app en lugar de la respuesta.
    if (!audio) return list;
    let audioUrl = audio.url;
    if (!audioUrl && audio.base64) {
      const bytes = Uint8Array.from(atob(audio.base64), (c) => c.charCodeAt(0));
      audioUrl = await localStore.saveReplyAudio(audio.messageId, new Blob([bytes], { type: audio.mime ?? "audio/mpeg" }));
    }
    if (!audioUrl) return list;
    setAutoplayId(audio.messageId);
    return list.map((m) => (m.id === audio.messageId ? { ...m, audioUrl } : m));
  }

  /**
   * Desbloquear una foto difuminada: el servidor informa del coste y del saldo, y el diálogo propio lo muestra antes de
   * cobrar nada; tras pagar se muestra exactamente la imagen original (no se regenera). Con cuota del plan se desbloquea
   * sin diálogo (el botón ya decía «incluida en tu plan»). Desbloquearla otra vez no vuelve a cobrar.
   */
  async function unlockPhoto(m: ChatMessage) {
    if (!m.mediaItemId || unlocking) return;
    const id = m.mediaItemId;
    const call = (confirm: boolean, expectedCredits?: number) =>
      api<{ url: string; charged?: number }>("/api/media/unlock", { body: { mediaItemId: id, confirm, ...(confirm ? { expectedCredits } : {}) } });
    const show = (url: string) => {
      setMessages((list) => list.map((x) => (x.id === m.id ? { ...x, locked: false, mediaUrl: url } : x)));
      setPaywall(null);
      void refreshBilling();
    };
    setUnlocking(m.id);
    try {
      show((await call(false)).url);
    } catch (e) {
      const data = e instanceof ApiError ? e.data : {};
      if (e instanceof ApiError && e.status === 402 && data.code === "insufficient_credits") {
        setUnlocking(null);
        void refreshBilling();
        setFeatureAsk({ feature: "photo", noCharge: true, price: Number(data.credits) || undefined, balance: typeof data.balance === "number" ? data.balance : 0 });
        return;
      }
      if (e instanceof ApiError && e.status === 402 && data.code === "confirmation_required") {
        const price = Number(data.credits) || 0;
        const balance = typeof data.balance === "number" ? data.balance : null;
        setUnlocking(null); // el diálogo es modal: la burbuja vuelve a su estado mientras se decide
        await askCredits({
          title: "Desbloquear esta foto",
          preview: m.mediaUrl ? { src: m.mediaUrl, alt: "Vista previa difuminada" } : undefined,
          body: `Verás la foto original que te envió ${character!.name}, sin difuminar. Queda desbloqueada en esta conversación.`,
          price,
          balance,
          note: "La misma foto nunca se cobra dos veces.",
          run: async () => {
            setUnlocking(m.id);
            try {
              show((await call(true, price)).url);
            } catch (err) {
              setUnlocking(null);
              // Respuesta del servidor: la operación no se ha hecho. Sin respuesta (red): no se sabe, y reintentar es seguro.
              if (err instanceof ApiError && err.status > 0) {
                throw new Error(err.status === 402 ? errorText(err, "No se ha podido desbloquear.") : "No se ha podido desbloquear la foto. No se ha cobrado nada; inténtalo de nuevo.");
              }
              throw new Error("No hay conexión. Reintentar es seguro: la misma foto nunca se cobra dos veces.");
            }
          },
        });
        return;
      }
      if (e instanceof ApiError && e.status === 402) setPaywall(e.message);
      else flash(errorText(e, "No se pudo desbloquear la foto."), supportCode(e));
    } finally {
      setUnlocking(null);
    }
  }

  /** Conserva la petición de foto o vídeo mientras se compran créditos o se cambia de plan (misma pestaña, 2 h). */
  function saveDraft(feature: Feature, text: string) {
    if (!character || !text.trim()) return;
    try {
      sessionStorage.setItem(MEDIA_DRAFT_KEY, JSON.stringify({ partnerId: character.id, feature, text: text.trim(), at: Date.now() }));
    } catch {}
  }

  async function deletePartner() {
    if (mode !== "local") return router.push("/parejas");
    const ok = await askConfirm({
      title: `¿Eliminar a ${character!.name}?`,
      body: "Se borrarán vuestra conversación, fotos, vídeos y notas de voz. No se puede deshacer.",
      confirmLabel: "Eliminar",
      destructive: true,
    });
    if (!ok) return;
    try {
      await localStore.reset();
      router.push("/crear");
    } catch (e) {
      flash(errorText(e, "No se pudo eliminar la pareja."), supportCode(e));
    }
  }

  // Precio visible en la foto bloqueada (cuota del plan o créditos) y última foto de la pareja (origen del vídeo).
  const unlockText = mode === "supabase" ? unlockLabel(quote("photo", billing)) : "Desbloquear";
  const latestPhoto = latestPartnerPhoto(messages);
  const status =
    pending === "text" ? "escribiendo…" : pending === "voice" ? "grabando un audio…" : pending === "image" ? "preparando una foto…" : pending === "video" ? "preparando un vídeo…" : "IA · disponible";
  // Un solo aviso visible a la vez (error > pago > oferta de voz > contador de prueba); los demás esperan su turno.
  const notices = noticeQueue({
    error: Boolean(notice),
    paywall: Boolean(paywall),
    voice: Boolean(voiceOffer),
    trial: Boolean(timeInfo?.low),
    trialEnded: Boolean(timeInfo?.exhausted),
  });
  const more = notices.moreText ? <span className="shrink-0 text-xs text-ink-soft">{notices.moreText}</span> : null;
  const openPortrait = () => setViewer({ src: character.portraitUrl, alt: `Retrato de ${character.name}` });
  const nameBlock = (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={character.portraitUrl} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover sm:h-11 sm:w-11" />
      <span className="min-w-0">
        <span className="flex min-w-0 items-center gap-1">
          <span data-partner-name className="truncate text-[16px] font-bold leading-tight">
            {character.name}
          </span>
          {mode === "supabase" && <Icon name="chevron-down" className="h-4 w-4 shrink-0 text-ink-soft" />}
        </span>
        {/* Estado solo en tablet y escritorio («IA · disponible»): en móvil cada píxel es para el nombre. */}
        <span className={`hidden truncate text-xs sm:block ${busy ? "text-brand" : "text-ink-soft"}`} aria-live="polite">
          {status}
        </span>
      </span>
    </>
  );

  return (
    <div
      data-chat-root
      className="fixed inset-x-0 top-0 flex h-dvh flex-col bg-cream text-ink"
      style={keyboard ? { height: keyboard.height, transform: keyboard.top ? `translateY(${keyboard.top}px)` : undefined } : undefined}
    >
      {/* Cabecera: atrás · pareja (tocar para cambiar) · información · cuenta */}
      <header data-state={busy ? "busy" : "idle"} className="z-20 shrink-0 border-b border-line/80 bg-paper/90 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-3xl items-center gap-1 px-1.5 sm:gap-2 sm:px-4 [@media(max-height:500px)]:h-14">
          <Link href={mode === "supabase" ? "/parejas" : "/crear"} aria-label={mode === "supabase" ? "Mis parejas" : "Volver"} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-cream-2">
            <Icon name="back" />
          </Link>
          {mode === "supabase" ? (
            <div className="relative flex min-w-0 flex-1">
              <button
                type="button"
                onClick={() => setSwitcher((v) => !v)}
                disabled={busy || switching}
                aria-label={`${character.name}. Cambiar de pareja`}
                aria-haspopup="menu"
                aria-expanded={switcher}
                aria-controls="partner-switcher"
                title={busy ? "Espera a que termine la respuesta para cambiar de pareja" : "Cambiar de pareja"}
                className="flex min-h-11 min-w-0 max-w-full touch-manipulation items-center gap-2.5 rounded-2xl py-1 pl-1 pr-2 text-left transition hover:bg-cream-2 disabled:cursor-default disabled:hover:bg-transparent"
              >
                {nameBlock}
              </button>
              {switcher && (
                <PartnerSwitcher
                  partners={partners}
                  currentId={character.id}
                  canCreate={canCreate}
                  onClose={() => setSwitcher(false)}
                  onPick={(id) => {
                    setSwitcher(false);
                    if (id !== character.id) void switchTo(id);
                  }}
                />
              )}
            </div>
          ) : (
            <button type="button" onClick={() => setShowInfo(true)} className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-2xl py-1 pl-1 pr-2 text-left hover:bg-cream-2">
              {nameBlock}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowInfo((v) => !v)}
            aria-label={`Información de ${character.name}`}
            aria-expanded={showInfo}
            aria-controls="partner-info"
            className="ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-cream-2"
          >
            <Icon name="info" />
          </button>
          {mode === "supabase" && (
            <AccountMenu
              onBeforeLogout={() => {
                setMessages([]);
                setMemory([]);
              }}
            />
          )}
        </div>
      </header>

      {/* Mensajes */}
      <main ref={scrollRef} onScroll={onScroll} onWheel={onUserScroll} onTouchStart={onUserScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div ref={contentRef} className="mx-auto max-w-3xl space-y-2 px-3 py-4 sm:px-5 sm:py-5">
          <div className="mb-4 flex flex-col items-center text-center sm:mb-5">
            <button type="button" onClick={openPortrait} aria-label={`Ampliar el retrato de ${character.name}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={character.portraitUrl} alt="" className="h-20 w-20 rounded-[1.5rem] object-cover shadow-soft sm:h-24 sm:w-24 sm:rounded-[1.75rem]" />
            </button>
            <p className="mt-3 font-display text-lg font-bold">
              {character.name}
              {character.age ? <span className="font-normal text-ink-soft"> · {character.age} años</span> : null}
            </p>
            <p className="mt-1 max-w-[290px] text-xs leading-relaxed text-ink-soft">
              Personaje ficticio generado por IA. Recuerda lo que le cuentas para retomarlo más adelante.
            </p>
          </div>

          {messages.length === 0 && !pending && (
            <p className="py-6 text-center text-sm text-ink-soft">Escribe tu primer mensaje para saludar a {character.name}.</p>
          )}

          {messages.map((m) => (
            <Bubble
              key={m.id}
              m={m}
              name={character.name}
              onOpen={(src, alt) => setViewer({ src, alt })}
              autoPlay={autoplayId === m.id}
              onUnlock={m.locked ? () => void unlockPhoto(m) : undefined}
              unlocking={unlocking === m.id}
              unlockText={unlockText}
            />
          ))}

          {pending && <PendingBubble kind={pending} />}
        </div>
      </main>

      {/* Redacción */}
      <footer className="shrink-0 border-t border-line/80 bg-paper/95 backdrop-blur-xl">
        <div className="mx-auto max-w-3xl px-3 pb-safe pt-2 sm:px-5">
          {notices.top === "error" && notice && (
            <div data-notice="error" role="alert" className="mb-2 flex items-start gap-2 rounded-2xl border border-brand/25 bg-brand-soft py-1.5 pl-3 pr-1 text-sm text-brand-deep">
              <Icon name="alert" className="mt-1.5 h-4 w-4 shrink-0" />
              <p className="flex-1 py-1">
                {notice}
                {notices.moreText && <span className="ml-1.5 text-xs text-ink-soft">· {notices.moreText}</span>}
                {noticeCode && (
                  <span className="block text-[11px] text-ink-soft/80" data-testid="support-code">
                    Código de soporte: <span className="font-mono">{noticeCode}</span>
                  </span>
                )}
              </p>
              <button type="button" onClick={clearNotice} aria-label="Cerrar el aviso" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-paper/60">
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>
          )}
          {notices.top === "paywall" && paywall && (
            <div data-notice="paywall" className="mb-2 rounded-2xl border border-line bg-paper px-3 py-2.5 text-sm" role="status">
              <p className="text-ink">{paywall}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Link href="/planes" className="inline-flex min-h-9 items-center rounded-full bg-brand px-3.5 font-semibold text-paper">Ver planes</Link>
                <Link href="/planes#creditos-h" className="inline-flex min-h-9 items-center rounded-full border border-line px-3.5 font-semibold text-ink hover:bg-cream-2">
                  Comprar créditos
                </Link>
                <span className="ml-auto flex items-center gap-2">
                  {more}
                  <button type="button" onClick={() => setPaywall(null)} className="inline-flex min-h-9 items-center px-1 text-ink-soft underline underline-offset-2">Cerrar</button>
                </span>
              </div>
            </div>
          )}
          {notices.top === "voice" && voiceOffer && (
            // Aviso breve y cerrable (una línea): no tapa el chat. Al tocarlo se abre la ventana «Notas de voz».
            <div data-notice="voice" data-testid="voice-offer" role="status" className="mb-1.5 flex items-center gap-1 rounded-full border border-line bg-cream-2/60 pl-3 pr-0.5 text-[13px] leading-snug">
              <button type="button" data-action="voice-sheet" onClick={() => setVoiceSheet(true)} className="flex min-h-9 min-w-0 flex-1 items-center gap-2 text-left text-ink-soft">
                <Icon name="voice" className="h-4 w-4 shrink-0 text-brand" />
                <span className="truncate">
                  {voiceOfferState === "done" ? "Notas de voz activadas" : "Te ha respondido por escrito"} ·{" "}
                  <span className="font-semibold text-brand-deep underline underline-offset-2">Notas de voz</span>
                </span>
              </button>
              {more}
              <button type="button" onClick={dismissVoiceOffer} aria-label="Cerrar el aviso" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-paper/60">
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>
          )}
          {notices.top === "trial" && timeInfo && (
            <p data-notice="trial" data-testid="time-counter" role="status" className="mb-1.5 flex items-center gap-2 px-1 text-[13px] text-ink-soft">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" aria-hidden />
              <span className="flex-1">{timeInfo.text}</span>
              {mode === "supabase" && billing?.prices.chat_hour !== undefined && (
                <button type="button" onClick={() => void buyHour()} className="inline-flex min-h-8 items-center font-semibold text-brand-deep underline-offset-2 hover:underline">
                  Añadir 1 h
                </button>
              )}
              <Link href="/planes" className="inline-flex min-h-8 items-center font-semibold text-brand-deep underline-offset-2 hover:underline">
                Ver planes
              </Link>
            </p>
          )}

          {timeInfo?.exhausted && voiceNote.state === "idle" ? (
            <div data-testid="time-ended" className="rounded-3xl border border-brand/30 bg-brand-soft/60 p-4 [@media(max-height:500px)]:p-3">
              <p className="font-semibold text-ink">{time?.state === "trial" ? "Has terminado tu prueba gratuita" : "Se ha acabado tu tiempo de conversación"}</p>
              <p className="mt-1 text-sm leading-snug text-ink-soft">
                {time?.state === "trial"
                  ? `Has usado los ${formatDuration(time.includedTotal)} de prueba.`
                  : time?.state === "plan"
                    ? `Has usado las ${formatDuration(time.includedTotal)} de tu plan este mes${time.periodEnd ? `; se renuevan el ${new Date(time.periodEnd).toLocaleDateString("es-ES", { day: "numeric", month: "long" })}` : ""}.`
                    : "No te queda tiempo de conversación."}{" "}
                {character.name} y vuestra conversación se guardan: puedes seguir justo donde lo dejasteis.
              </p>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                {billing?.prices.chat_hour !== undefined && (
                  <button type="button" data-testid="buy-hour" onClick={() => void buyHour()} className={`${btn.base} ${btn.brand} ${btn.size.md} w-full sm:w-auto`}>
                    Añadir 1 hora · {billing.prices.chat_hour} créditos
                  </button>
                )}
                <Link href="/planes" className={`${btn.base} ${billing?.prices.chat_hour !== undefined ? btn.ghost : btn.brand} ${btn.size.md} w-full sm:w-auto`}>
                  {time?.state === "plan" ? "Ampliar plan" : "Ver planes"}
                </Link>
              </div>
            </div>
          ) : voiceNote.state !== "idle" ? (
            <VoiceNotePanel rec={voiceNote} busy={busy} onSend={() => void sendVoiceNote()} />
          ) : (
          <>
          {/* Accesos rápidos: ocultos mientras se escribe en táctil (vuelven al cerrar el teclado) y, en horizontal con
              poca altura, pasan a iconos dentro de la fila del compositor. */}
          {!attachment && !typing && (
            <div data-chips className="mb-2 flex gap-2 overflow-x-auto [scrollbar-width:none] [@media(max-height:500px)]:hidden">
              <Chip onClick={() => requestMedia("image")} disabled={busy} icon="photo">
                Pedir foto
              </Chip>
              <Chip onClick={() => requestMedia("video")} disabled={busy} icon="video">
                Pedir vídeo
              </Chip>
            </div>
          )}

          {attachment && (
            <div className="mb-2 flex items-center gap-3 rounded-2xl border border-line bg-cream p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={attachment} alt="Foto adjunta" className="h-14 w-14 rounded-xl object-cover [@media(max-height:500px)]:h-10 [@media(max-height:500px)]:w-10" />
              <p className="flex-1 text-sm text-ink-soft">Foto lista para enviar{input.trim() ? "" : ". Puedes añadir un mensaje."}</p>
              <button type="button" onClick={() => setAttachment(null)} aria-label="Quitar la foto" className="flex h-11 w-11 items-center justify-center rounded-full text-ink-soft hover:bg-cream-2">
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage();
            }}
            className="flex items-end gap-1.5 sm:gap-2"
          >
            {features.userPhotos && (
              <>
                <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => void pickPhoto(e.target.files?.[0])} />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={busy}
                  aria-label="Adjuntar una foto"
                  className="flex h-12 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft transition hover:bg-cream-2 disabled:opacity-40 sm:w-12"
                >
                  <Icon name="image" className="h-6 w-6" />
                </button>
              </>
            )}
            {!attachment && (
              <span className="hidden shrink-0 [@media(max-height:500px)]:flex">
                <button type="button" onClick={() => requestMedia("image")} disabled={busy} aria-label="Pedir foto" className="flex h-12 w-11 items-center justify-center rounded-full text-brand hover:bg-cream-2 disabled:opacity-40">
                  <Icon name="photo" className="h-5 w-5" />
                </button>
                <button type="button" onClick={() => requestMedia("video")} disabled={busy} aria-label="Pedir vídeo" className="flex h-12 w-11 items-center justify-center rounded-full text-brand hover:bg-cream-2 disabled:opacity-40">
                  <Icon name="video" className="h-5 w-5" />
                </button>
              </span>
            )}
            <textarea
              ref={textRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onFocus={() => {
                clearTimeout(typingTimer.current);
                setTyping(window.matchMedia("(pointer: coarse)").matches);
              }}
              onBlur={() => {
                clearTimeout(typingTimer.current);
                typingTimer.current = setTimeout(() => setTyping(false), 300);
              }}
              onKeyDown={(e) => {
                // Escritorio: Intro envía y Mayús+Intro hace salto de línea. En móvil, Intro es salto de línea.
                if (e.key === "Enter" && !e.shiftKey && window.matchMedia("(pointer: fine)").matches) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
              rows={1}
              maxLength={MAX_MESSAGE_LENGTH}
              placeholder={attachment ? "Añade un mensaje…" : `Escribe a ${character.name}…`}
              aria-label={`Mensaje para ${character.name}`}
              className="min-h-12 min-w-0 flex-1 resize-none rounded-3xl border border-line bg-cream px-4 py-3 text-base leading-snug outline-none transition placeholder:text-ink-soft/60 focus:border-brand"
            />
            {features.voiceNotes && !input.trim() && !attachment ? (
              <button
                type="button"
                disabled={busy}
                aria-label="Grabar nota de voz"
                onClick={async () => {
                  if (!canRecordVoice()) return flash("Este navegador no permite grabar audio.");
                  try {
                    clearNotice();
                    await voiceNote.start();
                  } catch {
                    flash("No se puede acceder al micrófono. Revisa los permisos del navegador.");
                  }
                }}
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand text-paper shadow-lift transition active:scale-95 disabled:bg-ink/15 disabled:text-ink-soft disabled:shadow-none"
              >
                <Icon name="voice" className="h-5 w-5" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={(!input.trim() && !attachment) || busy}
                aria-label="Enviar"
                // Enviar no cierra el teclado: el foco se queda en el cuadro de texto.
                onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand text-paper shadow-lift transition active:scale-95 disabled:bg-ink/15 disabled:text-ink-soft disabled:shadow-none"
              >
                <Icon name="send" className="h-5 w-5" />
              </button>
            )}
          </form>
          </>
          )}
        </div>
      </footer>

      {showInfo && (
        <InfoSheet
          name={character.name}
          age={character.age}
          voice={voice ? voiceSummary(voice) : null}
          portraitUrl={character.portraitUrl}
          memory={memory}
          mode={mode}
          onClose={closeInfo}
          onOpenPortrait={() => {
            setShowInfo(false);
            openPortrait();
          }}
          onDelete={() => void deletePartner()}
        />
      )}
      {videoAsk && mode === "supabase" && quote("video_5s", billing)?.mode === "insufficient" && (
        // Sin vídeos incluidos ni créditos suficientes: ventana común «Vídeos» en lugar del diálogo de pedir.
        <FeatureSheet
          view={featureView("video", billing)}
          onClose={() => setVideoAsk(null)}
          onLeave={() => saveDraft("video", videoAsk.detail)}
        />
      )}
      {featureAsk && (
        <FeatureSheet
          view={featureView(featureAsk.feature, billing, { price: featureAsk.price, balance: featureAsk.balance, reason: featureAsk.reason })}
          noCharge={featureAsk.noCharge}
          onClose={() => setFeatureAsk(null)}
          onLeave={() => featureAsk.retry && saveDraft(featureAsk.feature, featureAsk.retry.request)}
          onContinue={
            featureAsk.retry
              ? () => {
                  const r = featureAsk.retry!;
                  setFeatureAsk(null);
                  if (r.fromChat) void generateMedia(r.kind, r.request, { fromChat: true, list: messages });
                  else void requestMedia(r.kind);
                }
              : undefined
          }
        />
      )}
      {voiceSheet && voiceOffer && (
        <FeatureSheet
          view={featureView("voice", billing, { price: voiceOffer.credits || undefined })}
          writtenNote
          activation={voiceOffer.reason === "needs_activation" && !voiceOffer.autoEnabled ? { state: voiceOfferState, onActivate: () => void activateVoiceCredits() } : undefined}
          onClose={() => {
            setVoiceSheet(false);
            // Ya activadas: el aviso deja de tener sentido.
            if (voiceOfferState === "done") setVoiceOffer(null);
          }}
        />
      )}
      {videoAsk && !(mode === "supabase" && quote("video_5s", billing)?.mode === "insufficient") && (
        <VideoSheet
          name={character.name}
          detail={videoAsk.detail}
          latest={latestPhoto}
          portraitUrl={character.portraitUrl}
          quote={mode === "supabase" ? quote("video_5s", billing) : null}
          loading={mode === "supabase" && billingLoading && !billing}
          billed={mode === "supabase"}
          onClose={() => setVideoAsk(null)}
          onUnlock={() => {
            setVideoAsk(null);
            if (latestPhoto) void unlockPhoto(latestPhoto);
          }}
          onConfirm={(q) => {
            // El diálogo sigue visible un instante («Pidiendo…»): un segundo toque no cae sobre el cuadro de texto.
            setTimeout(() => setVideoAsk(null), 350);
            void requestMedia("video", q?.mode === "credits" ? { confirmCredits: true, expectedCredits: q.price } : { confirmCredits: false });
          }}
        />
      )}
      {dialog}
      {viewer && <Lightbox src={viewer.src} alt={viewer.alt} onClose={() => setViewer(null)} />}
    </div>
  );
}

function Chip({ children, icon, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon: "photo" | "video" }) {
  return (
    <button
      type="button"
      {...props}
      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-cream px-3.5 text-sm font-medium text-ink transition hover:bg-cream-2 active:scale-95 disabled:opacity-40"
    >
      <Icon name={icon} className="h-4 w-4 text-brand" />
      {children}
    </button>
  );
}

/** Grabación en curso o lista para escuchar: grabar → escuchar → enviar o descartar. */
function VoiceNotePanel({ rec, busy, onSend }: { rec: ReturnType<typeof useVoiceNote>; busy: boolean; onSend: () => void }) {
  return (
    <div className="mb-1 flex items-center gap-2 rounded-3xl border border-line bg-cream p-2" aria-live="polite">
      <button
        type="button"
        onClick={rec.discard}
        aria-label={rec.state === "recording" ? "Cancelar la grabación" : "Descartar la nota de voz"}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-cream-2"
      >
        <Icon name="close" className="h-5 w-5" />
      </button>
      {rec.state === "recording" ? (
        <>
          <span className="flex flex-1 items-center gap-2 text-sm">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-brand" />
            Grabando… <span className="tabular-nums text-ink-soft">{fmtTime(rec.seconds)} / {fmtTime(rec.maxSeconds)}</span>
          </span>
          <button
            type="button"
            onClick={rec.stop}
            aria-label="Detener la grabación"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-ink text-paper transition active:scale-95"
          >
            <Icon name="stop" className="h-5 w-5" />
          </button>
        </>
      ) : (
        rec.note && (
          <>
            <div className="min-w-0 flex-1">
              <VoiceNotePlayer src={rec.note.url} mine={false} label="tu grabación" />
            </div>
            <button
              type="button"
              onClick={onSend}
              disabled={busy}
              aria-label="Enviar la nota de voz"
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand text-paper shadow-lift transition active:scale-95 disabled:bg-ink/15 disabled:text-ink-soft disabled:shadow-none"
            >
              <Icon name="send" className="h-5 w-5" />
            </button>
          </>
        )
      )}
    </div>
  );
}

function PendingBubble({ kind }: { kind: Exclude<Pending, null> }) {
  return (
    <div className="flex justify-start animate-rise" role="status">
      <div className="flex items-center gap-2.5 rounded-3xl rounded-bl-md bg-paper px-4 py-3 text-sm text-ink-soft shadow-soft">
        {kind === "text" ? (
          <span className="flex gap-1" aria-label="Escribiendo">
            {[0, 1, 2].map((i) => (
              <span key={i} className="h-2 w-2 animate-bounce rounded-full bg-ink-soft/60" style={{ animationDelay: `${i * 120}ms` }} />
            ))}
          </span>
        ) : (
          <>
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand border-t-transparent" />
            {kind === "image" ? "Preparando su foto… (unos 20 s)" : kind === "voice" ? "Grabando un audio…" : "Preparando su vídeo…"}
          </>
        )}
      </div>
    </div>
  );
}

function Bubble({
  m,
  name,
  onOpen,
  autoPlay,
  onUnlock,
  unlocking,
  unlockText = "Desbloquear",
}: {
  m: ChatMessage;
  name: string;
  onOpen: (src: string, alt: string) => void;
  autoPlay?: boolean;
  onUnlock?: () => void;
  unlocking?: boolean;
  unlockText?: string;
}) {
  const mine = m.role === "user";
  const time = new Date(m.createdAt).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });

  // Aviso de la app (no es un mensaje de la pareja): una foto/vídeo no se pudo generar.
  if (m.role === "assistant" && m.kind === "text" && m.status === "failed") {
    return (
      <div className="flex justify-center px-2 py-1 animate-rise" role="status">
        <div className="max-w-[92%] rounded-2xl border border-gold/50 bg-gold/10 px-4 py-2.5 text-[13px] leading-relaxed text-ink">
          {/* Sin fases ni sistemas internos (UX-014): mensaje humano y, aparte, el código de soporte. */}
          <p className="whitespace-pre-wrap">{publicText(m.content)}</p>
          <p className="mt-1 text-[10px] text-ink-soft">
            Aviso de la app · {time}
            {m.notice?.ref && (
              <span className="block" data-testid="support-code">
                Código de soporte: <span className="font-mono">{m.notice.ref}</span>
              </span>
            )}
          </p>
        </div>
      </div>
    );
  }

  const alt = mine ? "Tu foto" : `Foto de ${name}`;
  const voiced = Boolean(m.audioUrl) || (m.kind === "audio" && Boolean(m.mediaUrl));
  return (
    <div className={`flex animate-rise ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[82%] overflow-hidden text-[15px] leading-relaxed sm:max-w-[70%] ${
          mine ? "rounded-3xl rounded-br-md bg-ink text-paper" : "rounded-3xl rounded-bl-md bg-paper text-ink shadow-soft"
        }`}
      >
        {m.kind === "image" && m.mediaUrl && m.locked && (
          // Vista previa difuminada generada en el servidor: el original no llega al navegador hasta desbloquearla.
          <div className="relative w-64 max-w-full">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={m.mediaUrl} alt="Foto bloqueada" className="aspect-[3/4] w-full object-cover" />
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ink/35 p-4 text-center text-paper">
              <span className="text-sm font-semibold">Foto bloqueada</span>
              <button type="button" onClick={onUnlock} disabled={unlocking} className="min-h-11 rounded-full bg-paper px-4 py-2 text-sm font-semibold text-ink disabled:opacity-60">
                {unlocking ? "Desbloqueando…" : unlockText}
              </button>
              <Link href="/planes" className="text-xs underline underline-offset-2">Ver planes</Link>
            </div>
          </div>
        )}
        {m.kind === "image" && m.mediaUrl && !m.locked && (
          <button type="button" onClick={() => onOpen(m.mediaUrl!, alt)} aria-label={`Ampliar: ${alt}`} className="block">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={m.mediaUrl} alt={mine ? "Tu foto" : "Foto"} loading="lazy" className="aspect-[3/4] w-64 max-w-full object-cover" />
          </button>
        )}
        {m.kind === "video" && m.status === "ready" && m.mediaUrl && (
          <video src={m.mediaUrl} controls playsInline preload="metadata" className="aspect-[3/4] w-64 max-w-full bg-ink object-cover" />
        )}
        {m.kind === "video" && m.status === "pending" && (
          <div className="flex aspect-[3/4] w-64 max-w-full flex-col items-center justify-center gap-3 bg-cream-2 px-6 text-center text-xs text-ink-soft">
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-brand border-t-transparent" />
            Generando su vídeo… suele tardar unos minutos. Puedes seguir conversando.
          </div>
        )}
        {m.kind === "audio" && m.mediaUrl && (
          <div className="px-3 pt-3">
            <VoiceNotePlayer src={m.mediaUrl} mine={mine} />
          </div>
        )}
        {/* Respuesta de la pareja convertida en voz: solo el reproductor; la transcripción, a petición. */}
        {m.audioUrl && (
          <div className="px-3 pt-3">
            <VoiceNotePlayer src={m.audioUrl} mine={false} label={`audio de ${name}`} autoPlay={autoPlay} />
          </div>
        )}
        <div className="px-4 py-2.5">
          {m.kind === "audio" && m.status === "pending" && <p className={`text-sm ${mine ? "text-paper/70" : "text-ink-soft"}`}>Transcribiendo…</p>}
          {/* Notas de voz (del usuario o de la pareja): la transcripción queda oculta hasta que se abre. */}
          {m.content && m.status !== "pending" && (voiced ? <Transcript text={m.content} mine={mine} /> : <p className="whitespace-pre-wrap">{m.content}</p>)}
          <p className={`mt-0.5 text-right text-[10px] ${mine ? "text-paper/60" : "text-ink-soft"}`}>{time}</p>
        </div>
      </div>
    </div>
  );
}

/** Transcripción de una nota de voz: oculta por defecto; se abre y se cierra a voluntad. */
function Transcript({ text, mine }: { text: string; mine: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`text-[12px] font-semibold underline-offset-2 hover:underline ${mine ? "text-paper/75" : "text-ink-soft"}`}
      >
        {open ? "Ocultar transcripción" : "Ver transcripción"}
      </button>
      {open && <p className="mt-1 whitespace-pre-wrap text-[14px] opacity-85">{text}</p>}
    </div>
  );
}

/**
 * Desplegable de parejas. Se monta en document.body con posición fija, encima de una capa transparente que lo cierra:
 * no queda dentro de la cabecera (con backdrop-filter) ni por encima del área desplazable del chat, donde Safari en
 * iPhone puede entregar el toque al contenedor desplazable en lugar de a la opción.
 */
function PartnerSwitcher({
  partners,
  currentId,
  canCreate,
  onPick,
  onClose,
}: {
  partners: PartnerSummary[];
  currentId: string;
  canCreate: boolean;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  // Anclada bajo el nombre (quien la abre) y nunca más alta que el espacio libre: en horizontal se desplaza por dentro.
  const [pos] = useState(() => {
    const r = document.querySelector('[aria-controls="partner-switcher"]')?.getBoundingClientRect();
    const top = Math.round((r?.bottom ?? 64) + 6);
    const left = Math.round(Math.max(12, Math.min(r?.left ?? 12, window.innerWidth - 300)));
    return { top, left, maxHeight: Math.max(160, window.innerHeight - top - 12) };
  });
  const item = "flex w-full touch-manipulation items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-cream-2";
  return createPortal(
    <>
      <button type="button" aria-label="Cerrar la lista de parejas" tabIndex={-1} onClick={onClose} className="fixed inset-0 z-40 cursor-default bg-ink/10" />
      <div
        id="partner-switcher"
        role="menu"
        aria-label="Tus parejas"
        style={{ top: pos.top, left: pos.left, maxHeight: pos.maxHeight }}
        className="fixed z-50 w-[min(18rem,calc(100vw-1.5rem))] animate-rise overflow-y-auto overscroll-contain rounded-2xl border border-line bg-paper p-2 shadow-soft"
      >
        {partners.map((p) => (
          <button
            key={p.id}
            type="button"
            role="menuitem"
            aria-current={p.id === currentId ? "true" : undefined}
            onClick={() => onPick(p.id)}
            className={`${item} ${p.id === currentId ? "bg-cream-2" : ""} ${p.active ? "" : "text-ink-soft"}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.portraitUrl} alt="" className={`h-9 w-9 rounded-full object-cover ${p.active ? "" : "opacity-60 grayscale"}`} />
            <span className={`min-w-0 flex-1 truncate ${p.active ? "font-semibold" : ""}`}>{p.name}</span>
            {!p.active && <span className="text-xs">{p.status === "selection_required" ? "Elige" : "Conservada"}</span>}
            {p.id === currentId && <Icon name="check" className="h-4 w-4 text-brand" />}
          </button>
        ))}
        <div className="mt-1 border-t border-line/70 pt-1">
          {canCreate && (
            <a role="menuitem" href="/crear" className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold hover:bg-cream-2">
              <Icon name="plus" className="h-4 w-4" /> Crear pareja
            </a>
          )}
          <a role="menuitem" href="/parejas" className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold hover:bg-cream-2">
            <Icon name="heart" className="h-4 w-4" /> Mis parejas
          </a>
        </div>
      </div>
    </>,
    document.body,
  );
}
