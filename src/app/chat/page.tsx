"use client";

import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Icon } from "@/components/kascai/icons";
import { AccountMenu } from "@/components/kascai/account-menu";
import { btn } from "@/components/kascai/ui";
import { blobToDataUrl, canRecordVoice, fmtTime, Lightbox, prepareUserPhoto, useVoiceNote, VoiceNotePlayer } from "@/components/kascai/chat/media";
import { api, ApiError, errorText, lastPartner, supportCode, uiError, type UiError, localPayload, rememberPartner, type AppFeatures, type CompanionResponse, type PartnerSummary } from "@/lib/client/api";
import { localStore } from "@/lib/client/local-store";
import { MAX_MESSAGE_LENGTH, moderateText } from "@/lib/safety/moderation";
import { identityLabel, voiceById } from "@/lib/voice/catalog";
import { voiceRequestText, wantsSpokenReply } from "@/lib/voice/intent";
import type { Character, ChatMessage, StorageMode } from "@/lib/types";
import { formatDuration, timeStatusFromJson, timeView, type TimeStatus } from "@/lib/kascai/quotas";
import { useActivityHeartbeat } from "@/lib/client/heartbeat";
import { composerHeight, composerMaxHeight, noticeQueue } from "@/lib/kascai/chat-ui";
import { InfoSheet, useChatScroll, useKeyboardViewport } from "@/components/kascai/chat/layout";
import { useConfirmSheet } from "@/components/kascai/sheet";
import { ListenOffer, LockedCard } from "@/components/kascai/chat/locked-card";
import { MEDIA_DRAFT_KEY, readDraft, type Feature } from "@/lib/kascai/feature-offer";
import { listenOfferView, offerCardView, timeCardView, timeUpgradeHelps, type CardAction } from "@/lib/kascai/locked-offer";
import { messageFor, publicText, supportCodeFrom } from "@/lib/kascai/errors";
import { classifyVideoPoll, startVideoPolling, VIDEO_POLL_TIMEOUT_MS } from "@/lib/kascai/video-poll";
import { ErrorScreen } from "@/components/kascai/error-screen";
import { creditsText, snapshotFromSummary, type BillingSnapshot } from "@/lib/kascai/credits";

type Pending = null | "text" | "image" | "video" | "voice";
/** Audio de la respuesta, decidido y generado en el servidor (una sola vez). */
type SpokenAudio = { messageId: string; status: "ok"; url?: string; base64?: string; mime?: string };
/** Aviso de la app (nunca de la pareja) cuando una nota de voz no se puede pagar y la respuesta va escrita (bloque C). */
/** Zona horaria del navegador (el servidor la valida; si no es válida, usa UTC). */
const browserTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
  } catch {
    return "";
  }
};

type Sent = { messages: ChatMessage[]; memory?: string[]; memoryCursor?: string; media?: { kind: "image" | "video"; request: string }; audio?: SpokenAudio; time?: unknown };
/** Con cuentas (Supabase configurado), el chat solo se abre con una pareja indicada (/chat?p=<id>): nunca la última. */
const ACCOUNTS = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL);


/** Pareja que pide la dirección si estamos en el chat; undefined si la dirección aún no es la del chat. */
function partnerInUrl(): string | null | undefined {
  return window.location.pathname === "/chat" ? new URLSearchParams(window.location.search).get("p") : undefined;
}

/**
 * Next 16 (Cache Components) no desmonta las páginas al navegar: las oculta con <Activity> y, al volver, muestra el
 * mismo estado. Para que nunca se vea ni un fotograma con el nombre, los mensajes o las fotos de otra pareja:
 * - al ocultarse, el chat se deja invisible (visibility) en el propio DOM;
 * - al volver a mostrarse sigue invisible hasta que la dirección confirma qué pareja se pide (puede llegar un instante
 *   después que la página): si es la misma, vuelve a verse tal cual (al instante) y se actualiza del servidor; si es
 *   otra, la vista anterior se retira sin dibujarse y se monta una nueva de cero.
 */
export default function ChatPage() {
  return (
    <Suspense fallback={<ChatSkeleton />}>
      <ChatRoute />
    </Suspense>
  );
}

function ChatRoute() {
  const urlPartner = useSearchParams().get("p");
  const [generation, setGeneration] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const viewFor = useRef<string | null>(null);
  const retiredUpTo = useRef(-1);
  const retired = useCallback(() => retiredUpTo.current >= generation, [generation]);
  const restart = useCallback(() => {
    if (retiredUpTo.current >= generation) return;
    retiredUpTo.current = generation; // sus efectos ya no cargan nada
    viewFor.current = null;
    setGeneration(generation + 1); // sigue invisible hasta que la nueva vista esté montada
  }, [generation]);
  useLayoutEffect(() => {
    const el = wrap.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      const actual = partnerInUrl();
      if (actual === undefined) return false; // la dirección todavía no es la del chat: se espera, invisible
      if (viewFor.current && actual && actual !== viewFor.current) restart();
      else if (el) el.style.visibility = "";
      return true;
    };
    const wait = () => {
      if (!settle()) timer = setTimeout(wait, 16);
    };
    wait();
    return () => {
      clearTimeout(timer);
      if (el) el.style.visibility = "hidden";
    };
  }, [generation, urlPartner, restart]);
  return (
    <div ref={wrap} className="contents" style={{ visibility: "hidden" }}>
      <ChatView key={generation} urlPartner={urlPartner} viewFor={viewFor} retired={retired} onStale={restart} />
    </div>
  );
}

type ChatViewProps = {
  /** Pareja de la dirección en este render. */
  urlPartner: string | null;
  /** Pareja que esta vista muestra o está cargando (también la conservada que se muestra bloqueada). */
  viewFor: React.RefObject<string | null>;
  /** Esta vista ya se ha retirado (se monta otra): sus efectos no cargan nada. */
  retired: () => boolean;
  /** La dirección pide otra pareja: retirar esta vista y montar una nueva. */
  onStale: () => void;
};

function ChatView({ urlPartner, viewFor, retired, onStale }: ChatViewProps) {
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
  const [unlocking, setUnlocking] = useState<string | null>(null);
  // Tarjetas (0030) que se están desbloqueando y su último error, por id de mensaje. El ref impide una segunda petición
  // por una doble pulsación antes de que React pinte el estado «Preparando…» (el servidor también lo impide).
  const [offerBusy, setOfferBusy] = useState<Record<string, true>>({});
  const [offerError, setOfferError] = useState<Record<string, string>>({});
  const offerInFlight = useRef(new Set<string>());
  // Aviso de poco tiempo: discreto y se puede cerrar (no vuelve a salir en esta pestaña).
  const [timeLowClosed, setTimeLowClosed] = useState(false);
  const [buyingHour, setBuyingHour] = useState(false);
  const [hourError, setHourError] = useState<string | null>(null);
  const hourKey = useRef<string | null>(null);
  // Fase 4 UX: diálogos propios (sin window.confirm) y estado de facturación del servidor (precios, saldo, cuota).
  const { confirm: askConfirm, dialog } = useConfirmSheet();
  const [billing, setBilling] = useState<BillingSnapshot | null>(null);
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
      if (wanted) viewFor.current = wanted;
      // Solo la navegación vigente puede tocar la dirección, navegar o cambiar el estado: esta carga sigue siendo la
      // última de esta vista, la vista no se ha retirado y la persona sigue en el chat de la pareja pedida. Si ha
      // salido (a «Mis parejas», a crear…) o ha elegido otra, la respuesta se descarta entera; al volver a esta
      // pareja la vista se carga de nuevo.
      const current = () => {
        if (seq !== loadSeq.current || retired()) return false;
        const here = partnerInUrl();
        return here !== undefined && (!wanted || !here || here === wanted);
      };
      try {
        let res: CompanionResponse;
        try {
          res = await api<CompanionResponse>(`/api/companion?${wanted ? `partner=${encodeURIComponent(wanted)}&` : ""}tz=${encodeURIComponent(browserTimeZone())}`);
        } catch (e) {
          if (!current()) return;
          // Con cuenta: enlace a una pareja que no existe o no es suya → «Mis parejas» (nunca otra conversación).
          if (ACCOUNTS && wanted && e instanceof ApiError && e.code === "partner_not_found") return router.replace("/parejas");
          // Modo local: pareja recordada que ya no existe (eliminada): se carga la que proponga el servidor.
          if (wanted && e instanceof ApiError && e.code === "partner_not_found") res = await api<CompanionResponse>("/api/companion");
          else throw e;
        }
        if (!current()) return;
        viewFor.current = res.state?.character.id ?? res.partnerId ?? viewFor.current;
        setLoadError(null);
        if (res.features) setFeatures(res.features);
        setTime(timeStatusFromJson(res.time));
        if (res.mode === "local") {
          const state = await localStore.load();
          if (!current()) return;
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
        if (current()) setLoadError(uiError(e, "No se pudo cargar la conversación."));
      } finally {
        if (seq === loadSeq.current) setSwitching(false);
      }
    },
    [router, viewFor, retired],
  );

  // Cargar pareja, historial y memoria persistentes (Supabase o IndexedDB).
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("p");
    if (retired()) return; // esta vista se sustituye por una nueva (ChatRoute): ella carga
    // Vuelve a mostrarse con otra pareja en la dirección: nunca se carga encima, se monta una vista nueva.
    if (viewFor.current && fromUrl && fromUrl !== viewFor.current) return onStale();
    // Con cuenta: «/chat» sin pareja (acceso, sesión recuperada, app reabierta o un enlace antiguo) lleva a «Mis
    // parejas»; no se recupera la última conversación. Recargar un chat abierto conserva ?p= y sigue en ese chat.
    if (ACCOUNTS && !fromUrl) {
      router.replace("/parejas");
      return;
    }
    // load solo actualiza el estado después de la respuesta del servidor (asíncrono), no durante el efecto.
    void load(fromUrl ?? (ACCOUNTS ? null : lastPartner()));
  }, [load, router, retired, onStale, viewFor]);

  /** Precios, saldo y cuota del plan (solo con cuenta). Se consulta al abrir, al volver a la pestaña y tras cada gasto. */
  const refreshBilling = useCallback(async () => {
    try {
      const snap = snapshotFromSummary(await api<unknown>("/api/billing/summary"));
      setBilling(snap);
      return snap;
    } catch {
      return null; // sin estado: la interfaz no muestra precios y el servidor sigue pidiendo confirmación
    }
  }, []);
  // Con cuentas (sabido al compilar) se pide a la vez que la conversación, sin esperar a que llegue.
  const withAccount = ACCOUNTS || mode === "supabase";
  useEffect(() => {
    if (!withAccount || retired()) return;
    // refreshBilling solo actualiza el estado tras la respuesta del servidor (asíncrono).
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
  }, [withAccount, refreshBilling, retired]);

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
  // Pie estable mientras se escribe (Safari en iPhone): con el cuadro enfocado, cualquier cambio visible en el botón
  // redondo de al lado (icono, color, fondo, sombra) o en el propio cuadro descoloca el cursor (diagnóstico en iPhone,
  // rondas 3b–7). Por eso, mientras el cuadro tiene el foco, lo que se VE en la fila de escritura (qué botón, atenuado o
  // no, alto del cuadro) solo se actualiza cuando la persona escribe; al salir del cuadro se pone al día. Lo que los
  // botones HACEN sigue siempre el estado real (enviar, grabar, bloqueo mientras se responde).
  const [composerFocused, setComposerFocused] = useState(false);
  const [composerShown, setComposerShown] = useState({ input: "", busy: false });
  // El alto del cuadro solo se recalcula con el cuadro enfocado si el cambio lo hizo la persona al escribir.
  const userEdited = useRef(false);
  /** El cuadro se acaba de vaciar por código al enviar: recupera su alto de una línea aunque tenga el foco. */
  const composerEmptied = useRef(false);
  // Accesos rápidos (foto, audio, vídeo): cerrojo síncrono. El estado «ocupado» de React se aplica un instante después
  // del toque; con esto, dos toques casi simultáneos nunca lanzan dos peticiones.
  const quickBusy = useRef(false);
  // Al salir del cuadro, los accesos rápidos vuelven con un pequeño retraso: si aparecieran en el acto, el pie crecería
  // justo durante el toque y el botón pulsado (p. ej. el de un aviso) se movería bajo el dedo.
  const typingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(typingTimer.current), []);
  const closeInfo = useCallback(() => setShowInfo(false), []);

  // Campo de texto que crece con el contenido (≈ 4 líneas en pantallas bajas, 5–6 en el resto) y luego se desplaza.
  // Enfocado, solo cambia de alto cuando cambia su contenido: al escribir, al devolverle un texto que no se pudo enviar
  // y al vaciarlo tras enviar (vuelve en el acto a una línea, sin soltar el foco ni cerrar el teclado). El resto de la
  // fila (Enviar/Micrófono) sigue congelada mientras tiene el foco. Antes de pintar, para que no se vea un fotograma
  // con el cuadro vacío y todavía alto.
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    const edited = userEdited.current || composerEmptied.current;
    userEdited.current = false;
    composerEmptied.current = false;
    if (composerFocused && !edited) return;
    const cap = composerMaxHeight(window.innerHeight);
    const cs = getComputedStyle(el);
    el.style.height = "auto";
    const size = composerHeight(el.scrollHeight, parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth), cap);
    el.style.height = `${size.height}px`;
    el.style.overflowY = size.scroll ? "auto" : "hidden";
  }, [input, keyboard, composerFocused]);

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
    viewFor.current = id;
    // La dirección pasa a la elegida al instante (recargar abre esa pareja; la vista no se toma por obsoleta).
    if (ACCOUNTS) window.history.replaceState(null, "", `/chat?p=${encodeURIComponent(id)}`);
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
    setOfferBusy({});
    setOfferError({});
    setViewer(null);
    setShowInfo(false);
    setLoadError(null);
    return load(id);
  }

  // La dirección ya pide otra pareja: no se dibuja nada de la que había mientras se sustituye la vista (ChatRoute).
  if (urlPartner && viewFor.current && urlPartner !== viewFor.current) return <ChatSkeleton />;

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
    return <ChatSkeleton />;
  }

  const busy = pending !== null;
  // Fila de escritura: lo que se ve (con el cuadro enfocado, congelado hasta la siguiente tecla; ver composerShown).
  const shownInput = composerFocused ? composerShown.input : input;
  const shownBusy = composerFocused ? composerShown.busy : busy;
  const shownRole: "voice" | "send" = features.voiceNotes && !shownInput.trim() && !attachment ? "voice" : "send";
  const liveEmpty = !input.trim() && !attachment;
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
   * «Añadir 1 hora · 2 créditos»: el toque es la confirmación (sin segundo diálogo). El servidor comprueba el coste
   * exacto mostrado y el saldo, y cobra una sola vez (clave idempotente: una doble pulsación no cobra dos veces).
   */
  async function buyHour(price: number) {
    if (buyingHour) return;
    setBuyingHour(true);
    setHourError(null);
    hourKey.current ??= crypto.randomUUID();
    try {
      const r = await api<{ time?: unknown }>("/api/chat/hour", { body: { idempotencyKey: hourKey.current, confirmCredits: true, expectedCredits: price } });
      hourKey.current = null;
      updateTime(r.time);
      setTimeLowClosed(false);
      textRef.current?.focus();
    } catch (err) {
      if (err instanceof ApiError) updateTime(err.data.time);
      // Respuesta del servidor (no se ha cobrado): la siguiente pulsación es otra operación. Sin respuesta: misma clave.
      if (err instanceof ApiError && err.status > 0) hourKey.current = null;
      setHourError(err instanceof ApiError && err.status === 402 ? err.message : "No se ha podido añadir el tiempo. No se ha cobrado nada; inténtalo de nuevo.");
    } finally {
      setBuyingHour(false);
      void refreshBilling();
    }
  }

  /**
   * Envía lo escrito. `quick` (acceso «Pedir audio»): envía en su lugar ese texto ya preparado y, si falla, devuelve al
   * cuadro solo lo que la persona había escrito (`restore`).
   */
  async function sendMessage(quick?: { text: string; restore: string; check: string }) {
    const text = quick ? quick.text : input.trim();
    const image = quick ? null : attachment;
    if ((!text && !image) || busy || !character) return;
    const mod = moderateText(quick ? quick.check : text);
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
    if (input) composerEmptied.current = true;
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
      restoreInput(quick ? quick.restore : text);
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
    if (res.messages.some((m) => m.offer)) void refreshBilling();

    // El mensaje pedía una foto o un vídeo: se genera directamente en el chat.
    if (res.media) await generateMedia(res.media.kind, res.media.request, { fromChat: true, list });
  }

  /**
   * Devuelve al cuadro un texto que no se pudo enviar. El contenido del cuadro cambia de todos modos (como al escribir),
   * así que la fila se pone al día también con el cuadro enfocado: se ve Enviar y el cuadro recupera su alto.
   */
  function restoreInput(text: string) {
    userEdited.current = true;
    setInput(text);
    setComposerShown({ input: text, busy: false });
  }

  /**
   * Acceso rápido «Pedir audio»: un mensaje que pide una nota de voz por la vía normal de la conversación (el servidor
   * decide y cobra como con cualquier petición de audio escrita). Lo escrito en el cuadro va como detalle.
   */
  async function requestVoice() {
    if (quickBusy.current || busy || !character || attachment) return;
    quickBusy.current = true;
    try {
      const detail = input.trim();
      await sendMessage({ text: voiceRequestText(detail), restore: detail, check: detail });
    } finally {
      quickBusy.current = false;
    }
  }

  /** Accesos rápidos «Pedir foto / vídeo» (el texto escrito se usa como detalle). */
  async function requestMedia(kind: "image" | "video") {
    if (quickBusy.current || busy || !character || attachment) return;
    const detail = input.trim();
    const mod = moderateText(detail, { media: true });
    if (!mod.allowed) return flash(mod.reason);
    quickBusy.current = true;
    try {
      clearNotice();
      if (input) composerEmptied.current = true;
      setInput("");
      // Con la prestación incluida se genera directamente; sin ella, el servidor guarda una tarjeta bloqueada (sin coste).
      const ok = await generateMedia(kind, detail, { fromChat: false, list: messages });
      if (!ok) restoreInput(detail);
    } finally {
      quickBusy.current = false;
    }
  }

  async function generateMedia(
    kind: "image" | "video",
    request: string,
    opts: { fromChat: boolean; list: ChatMessage[] },
  ): Promise<boolean> {
    setPending(kind);
    const pid = character!.id;
    // Una clave por petición: un reintento por un corte de red no genera (ni cobra) dos veces.
    const idempotencyKey = crypto.randomUUID();
    try {
      const res = await api<Sent>(kind === "image" ? "/api/chat/photo" : "/api/chat/video", {
        body: {
          ...payload(true, opts.list, kind === "video"),
          request,
          fromChat: opts.fromChat,
          idempotencyKey,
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
      // Tarjeta bloqueada: la petición se conserva en la tarjeta, no en el cuadro de texto.
      return true;
    } catch (e) {
      const data = e instanceof ApiError ? e.data : {};
      if (e instanceof ApiError && e.status === 402) {
        if (data.code === "payment_required") setPaywall(e.message);
        else flash(e.message);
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
    if (res.messages.some((m) => m.offer)) void refreshBilling();
    if (res.media) await generateMedia(res.media.kind, res.media.request, { fromChat: true, list });
  }

  /**
   * Respuesta hablada que ha generado el servidor: se adjunta al mensaje (que conserva su texto). No se reproduce sola:
   * solo suena cuando el usuario pulsa Play. Si falló, solo queda el texto con un aviso discreto.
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
    return list.map((m) => (m.id === audio.messageId ? { ...m, audioUrl } : m));
  }

  /**
   * Foto de prueba difuminada anterior al rediseño (media_items.locked): un toque la desbloquea con el coste exacto
   * mostrado (o la cuota del plan). Tras pagar se muestra exactamente la imagen original; nunca se cobra dos veces.
   */
  async function unlockPhoto(m: ChatMessage, price: number) {
    if (!m.mediaItemId || unlocking) return;
    setUnlocking(m.id);
    try {
      const r = await api<{ url: string }>("/api/media/unlock", { body: { mediaItemId: m.mediaItemId, confirm: true, expectedCredits: price } });
      setMessages((list) => list.map((x) => (x.id === m.id ? { ...x, locked: false, mediaUrl: r.url } : x)));
    } catch (e) {
      setOfferError((o) => ({ ...o, [m.id]: errorText(e, "No se ha podido desbloquear la foto. No se ha cobrado nada.") }));
    } finally {
      setUnlocking(null);
      void refreshBilling();
    }
  }

  /**
   * Toque en una tarjeta (0030): «Desbloquear» / «Recibir» / «Escuchar en voz» es la confirmación (sin segundo diálogo).
   * El servidor usa primero lo incluido en el plan y, si no, el coste exacto que mostraba el botón; genera el contenido y
   * sustituye la tarjeta EN EL MISMO MENSAJE. Si algo falla, no se cobra nada y la tarjeta permite reintentarlo.
   */
  async function unlockOffer(m: ChatMessage, price: number) {
    const offer = m.offer;
    if (!offer || !character || offerInFlight.current.has(offer.id)) return;
    offerInFlight.current.add(offer.id);
    setOfferBusy((b) => ({ ...b, [m.id]: true }));
    setOfferError((o) => omit(o, m.id));
    const pid = character.id;
    try {
      if (offer.kind === "audio") {
        // La tarjeta de audio se sustituye por el reproductor EN EL MISMO MENSAJE (texto y audio llegan juntos al entregar).
        const r = await api<{ audio?: SpokenAudio; messages?: ChatMessage[] }>("/api/chat/voice/listen", { body: { partnerId: pid, offerId: offer.id, expectedCredits: price } });
        const next = r.messages?.find((x) => x.id === m.id);
        const url = r.audio?.url ?? next?.audioUrl;
        if (partnerRef.current === pid && url) {
          if (next) replaceMessage(m.id, { ...next, audioUrl: url, offer: undefined });
          else setMessages((list) => list.map((x) => (x.id === m.id ? { ...x, audioUrl: url, offer: undefined } : x)));
        }
      } else {
        const r = await api<Sent>(offer.kind === "photo" ? "/api/chat/photo" : "/api/chat/video", { body: { ...payload(), offerId: offer.id, expectedCredits: price } });
        const next = r.messages.find((x) => x.id === m.id);
        if (partnerRef.current === pid && next) replaceMessage(m.id, next);
      }
    } catch (e) {
      const what = offer.kind === "photo" ? "la foto" : offer.kind === "video_5s" ? "el vídeo" : "el audio";
      const text =
        e instanceof ApiError && e.status === 409 && e.code === "in_progress"
          ? `Ya se está preparando ${what}.`
          : e instanceof ApiError && (e.status === 402 || e.status === 404 || e.status === 422)
            ? e.message
            : `No se ha podido preparar ${what}. No se ha cobrado nada; inténtalo de nuevo.`;
      if (partnerRef.current === pid) setOfferError((o) => ({ ...o, [m.id]: publicText(text) }));
    } finally {
      offerInFlight.current.delete(offer.id);
      setOfferBusy((b) => omit(b, m.id));
      void refreshBilling();
    }
  }

  /** «Ver planes» / «Comprar créditos» desde el chat: se recuerda la pareja para volver a la misma conversación. */
  function leaveTo(action: Exclude<CardAction, "unlock">, feature: Feature | "time") {
    if (character) {
      try {
        sessionStorage.setItem(MEDIA_DRAFT_KEY, JSON.stringify({ partnerId: character.id, feature: feature === "time" ? "photo" : feature, text: input.trim(), at: Date.now() }));
      } catch {}
    }
    router.push(action === "plans" ? "/planes#cambiar-plan" : "/planes#creditos-h");
  }

  function offerAction(m: ChatMessage, action: CardAction, price: number) {
    if (action === "unlock") return void unlockOffer(m, price);
    leaveTo(action, m.offer?.kind === "audio" ? "voice" : m.offer?.kind === "video_5s" ? "video" : "photo");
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

  // Foto difuminada anterior al rediseño: cuota del plan o créditos (precio visible antes de pulsar).
  const legacyPrice = billing?.prices.photo ?? 1;
  const legacyIncluded = Boolean(billing?.plan && billing.plan.photos - (billing.plan.used.photo ?? 0) > 0);
  // Tiempo agotado: «Añadir 1 hora» con créditos y «Ver planes» solo si otro plan da más tiempo.
  const timeCard =
    timeInfo?.exhausted && time
      ? timeCardView({
          trial: time.state === "trial",
          balance: billing ? billing.available : null,
          hourPrice: billing?.prices.chat_hour ?? null,
          upgrade: time.state !== "plan" || timeUpgradeHelps(billing?.plans, { id: time.planId, includedTotal: time.includedTotal }),
        })
      : null;
  const status =
    pending === "text" ? "escribiendo…" : pending === "voice" ? "grabando un audio…" : pending === "image" ? "preparando una foto…" : pending === "video" ? "preparando un vídeo…" : "IA · disponible";
  // Un solo aviso visible a la vez (error > pago > oferta de voz > contador de prueba); los demás esperan su turno.
  const notices = noticeQueue({
    error: Boolean(notice),
    paywall: Boolean(paywall),
    voice: false,
    trial: Boolean(timeInfo?.low) && !timeLowClosed,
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
      // Con el teclado de iPhone, el chat se coloca con `top` (posición real) y nunca con `transform`: Safari no vuelve a
      // dibujar el cursor de un campo enfocado cuando se desplaza con transform un contenedor suyo, y el cursor se
      // quedaba en la posición anterior, por encima del cuadro de texto.
      style={keyboard ? { height: keyboard.height, top: keyboard.top } : undefined}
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
                onClick={() => !(busy || switching) && setSwitcher((v) => !v)}
                {...locked(busy || switching)}
                aria-label={`${character.name}. Cambiar de pareja`}
                aria-haspopup="menu"
                aria-expanded={switcher}
                aria-controls="partner-switcher"
                title={busy ? "Espera a que termine la respuesta para cambiar de pareja" : "Cambiar de pareja"}
                className="flex min-h-11 min-w-0 max-w-full touch-manipulation items-center gap-2.5 rounded-2xl py-1 pl-1 pr-2 text-left transition hover:bg-cream-2 aria-disabled:cursor-default aria-disabled:hover:bg-transparent"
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
              onUnlock={m.locked ? () => void unlockPhoto(m, legacyIncluded ? 0 : legacyPrice) : undefined}
              unlocking={unlocking === m.id}
              unlockText={legacyIncluded ? "Desbloquear · incluida en tu plan" : `Desbloquear · ${creditsText(legacyPrice)}`}
              error={offerError[m.id]}
              card={
                m.status === "locked" && m.offer ? (
                  <LockedCard
                    kind={m.offer.kind}
                    portraitUrl={character.portraitUrl}
                    view={offerCardView(m.offer.kind, character.name, billing)}
                    busy={Boolean(offerBusy[m.id]) || m.offer.status === "processing"}
                    // Foto o vídeo: el motivo de un fallo anterior va en el contenido. Audio: nunca (el texto no llega al navegador).
                    error={offerError[m.id] ?? (m.offer.kind === "audio" ? null : m.content || null)}
                    onAction={(a, price) => offerAction(m, a, price)}
                  />
                ) : undefined
              }
              listen={
                // Sin el resumen de facturación aún no se sabe si un plan ayuda: no se muestra nada (nunca «Comprar créditos» por defecto).
                // Compatibilidad: mensajes anteriores a las tarjetas de audio (texto ya visible) con «Escuchar en voz».
                m.offer?.kind === "audio" && m.status !== "locked" && !m.audioUrl && mode === "supabase" && billing ? (
                  <ListenOffer view={listenOfferView(character.name, billing)} busy={Boolean(offerBusy[m.id])} error={offerError[m.id]} onAction={(a, price) => offerAction(m, a, price)} />
                ) : undefined
              }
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
          {notices.top === "trial" && timeInfo && (
            // Aviso discreto (≈10 % restante) que se puede cerrar; el detalle está en «Planes y créditos».
            <p data-notice="trial" data-testid="time-counter" role="status" className="mb-1.5 flex items-center gap-2 pl-1 text-[13px] text-ink-soft">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" aria-hidden />
              <span className="flex-1">
                {timeInfo.lowText} <span className="text-ink-soft/70">· {formatDuration(timeInfo.remaining)}</span>
              </span>
              {more}
              <button type="button" data-testid="time-low-close" onClick={() => setTimeLowClosed(true)} aria-label="Cerrar el aviso" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-cream-2">
                <Icon name="close" className="h-3.5 w-3.5" />
              </button>
            </p>
          )}

          {timeCard && voiceNote.state === "idle" ? (
            <div data-testid="time-ended" className="rounded-3xl border border-brand/30 bg-brand-soft/60 p-4 [@media(max-height:500px)]:p-3">
              <p className="font-semibold text-ink">{timeCard.title}</p>
              <p className="mt-1 text-sm leading-snug text-ink-soft">
                {timeCard.body} Vuestra conversación se guarda{time?.state === "plan" && time.periodEnd ? ` y el tiempo del plan se renueva el ${new Date(time.periodEnd).toLocaleDateString("es-ES", { day: "numeric", month: "long" })}` : ""}.
              </p>
              {hourError && (
                <p data-testid="hour-error" role="alert" className="mt-2 text-sm text-brand-deep">
                  {hourError}
                </p>
              )}
              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                {timeCard.primary && (
                  <button
                    type="button"
                    data-testid={timeCard.primary.action === "unlock" ? "buy-hour" : "time-primary"}
                    data-action={timeCard.primary.action}
                    disabled={buyingHour}
                    onClick={() => (timeCard.primary!.action === "unlock" ? void buyHour(timeCard.hourPrice!) : leaveTo(timeCard.primary!.action as "plans" | "buy", "time"))}
                    className={`${btn.base} ${btn.brand} ${btn.size.md} w-full sm:w-auto`}
                  >
                    {buyingHour ? "Añadiendo…" : timeCard.primary.label}
                  </button>
                )}
                {timeCard.secondary && (
                  <button
                    type="button"
                    data-testid="time-secondary"
                    data-action={timeCard.secondary.action}
                    disabled={buyingHour}
                    onClick={() => leaveTo(timeCard.secondary!.action as "plans" | "buy", "time")}
                    className={`${btn.base} ${btn.ghost} ${btn.size.md} w-full sm:w-auto`}
                  >
                    {timeCard.secondary.label}
                  </button>
                )}
                {billing && <span className="text-xs text-ink-soft sm:ml-auto">Tienes {creditsText(billing.available)}</span>}
              </div>
            </div>
          ) : voiceNote.state !== "idle" ? (
            <VoiceNotePanel rec={voiceNote} busy={busy} onSend={() => void sendVoiceNote()} />
          ) : (
          <>
          {/* Accesos rápidos: ocultos mientras se escribe en táctil (vuelven al cerrar el teclado) y, en horizontal con
              poca altura, pasan a iconos dentro de la fila del compositor. */}
          {/* Una sola fila centrada en cualquier ancho (sin segunda fila ni desplazamiento): las etiquetas completas
              («Pedir foto · Pedir audio · Pedir vídeo») se acortan a «Foto · Audio · Vídeo» solo si no caben; el
              nombre accesible siempre es el completo. */}
          {!attachment && !typing && (
            <div data-chips className="@container mb-2 [@media(max-height:500px)]:hidden">
              <div className="flex justify-center gap-1.5 @min-[25rem]:gap-2">
                <Chip onClick={() => requestMedia("image")} {...locked(busy)} icon="photo" label="Pedir foto" short="Foto" />
                {features.voiceNotes && <Chip onClick={() => void requestVoice()} {...locked(busy)} icon="audio" label="Pedir audio" short="Audio" />}
                <Chip onClick={() => requestMedia("video")} {...locked(busy)} icon="video" label="Pedir vídeo" short="Vídeo" />
              </div>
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
                  onClick={() => !busy && fileRef.current?.click()}
                  {...locked(busy)}
                  aria-label="Adjuntar una foto"
                  className="flex h-12 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft transition hover:bg-cream-2 aria-disabled:opacity-40 sm:w-12"
                >
                  <Icon name="image" className="h-6 w-6" />
                </button>
              </>
            )}
            {!attachment && (
              <span className="hidden shrink-0 [@media(max-height:500px)]:flex">
                <button type="button" onClick={() => requestMedia("image")} {...locked(busy)} aria-label="Pedir foto" className="flex h-12 w-11 items-center justify-center rounded-full text-brand hover:bg-cream-2 aria-disabled:opacity-40">
                  <Icon name="photo" className="h-5 w-5" />
                </button>
                {features.voiceNotes && (
                  <button type="button" onClick={() => void requestVoice()} {...locked(busy)} aria-label="Pedir audio" className="flex h-12 w-11 items-center justify-center rounded-full text-brand hover:bg-cream-2 aria-disabled:opacity-40">
                    <Icon name="audio" className="h-5 w-5" />
                  </button>
                )}
                <button type="button" onClick={() => requestMedia("video")} {...locked(busy)} aria-label="Pedir vídeo" className="flex h-12 w-11 items-center justify-center rounded-full text-brand hover:bg-cream-2 aria-disabled:opacity-40">
                  <Icon name="video" className="h-5 w-5" />
                </button>
              </span>
            )}
            <textarea
              ref={textRef}
              value={input}
              onChange={(e) => {
                // Escribir es el momento seguro para actualizar la fila (lo que se escribe ya recoloca el cursor).
                userEdited.current = true;
                setInput(e.target.value);
                setComposerShown({ input: e.target.value, busy });
              }}
              onFocus={() => {
                // Al recibir el foco no cambia nada visible: se congela lo que ya se veía.
                setComposerShown({ input, busy });
                // Solo en táctil (teclado virtual); en escritorio la fila se comporta como siempre.
                setComposerFocused(window.matchMedia("(pointer: coarse)").matches);
                clearTimeout(typingTimer.current);
                setTyping(window.matchMedia("(pointer: coarse)").matches);
              }}
              onBlur={() => {
                setComposerFocused(false);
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
            {/* Micrófono y Enviar: dos botones independientes en el mismo hueco (uno visible). Así React nunca
                transforma uno en otro, y con el cuadro enfocado el visible no cambia de aspecto (ver composerShown). */}
            <span className="grid shrink-0 *:[grid-area:1/1]">
              {features.voiceNotes && (
                <button
                  type="button"
                  {...locked(busy)}
                  {...roundLook(shownBusy)}
                  {...hiddenUnless(shownRole === "voice")}
                  aria-label="Grabar nota de voz"
                  onClick={async () => {
                    if (busy || !liveEmpty) return;
                    if (!canRecordVoice()) return flash("Este navegador no permite grabar audio.");
                    try {
                      clearNotice();
                      await voiceNote.start();
                    } catch {
                      flash("No se puede acceder al micrófono. Revisa los permisos del navegador.");
                    }
                  }}
                  className="flex h-12 w-12 items-center justify-center rounded-full bg-brand text-paper shadow-lift transition active:scale-95 aria-disabled:active:scale-100 data-dim:bg-ink/15 data-dim:text-ink-soft data-dim:shadow-none data-hidden:invisible"
                >
                  <Icon name="voice" className="h-5 w-5" />
                </button>
              )}
              <button
                type="submit"
                {...locked(liveEmpty || busy)}
                {...roundLook((!shownInput.trim() && !attachment) || shownBusy)}
                {...hiddenUnless(shownRole === "send")}
                aria-label="Enviar"
                onClick={(e) => {
                  // Bloqueado: no envía (sendMessage también lo comprueba). Si tras enviar sigue a la vista «Enviar» con el
                  // cuadro vacío, tocarlo (sin respuesta en curso) pone la fila al día y aparece el micrófono (la persona está mirando
                  // el botón).
                  if (liveEmpty || busy) e.preventDefault();
                  if (liveEmpty && !busy && composerFocused) setComposerShown({ input, busy });
                }}
                // Enviar no cierra el teclado: el foco se queda en el cuadro de texto.
                onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}
                className="flex h-12 w-12 items-center justify-center rounded-full bg-brand text-paper shadow-lift transition active:scale-95 aria-disabled:active:scale-100 data-dim:bg-ink/15 data-dim:text-ink-soft data-dim:shadow-none data-hidden:invisible"
              >
                <Icon name="send" className="h-5 w-5" />
              </button>
            </span>
          </form>
          </>
          )}
        </div>
      </footer>

      {showInfo && (
        <InfoSheet
          partnerId={character.id}
          name={character.name}
          age={character.age}
          identity={identityLabel(character.identity)}
          voice={voice?.label ?? null}
          appearance={character.appearance}
          portraitUrl={character.portraitUrl}
          mode={mode}
          onClose={closeInfo}
          onOpenPortrait={() => {
            setShowInfo(false);
            openPortrait();
          }}
          onDelete={() => void deletePartner()}
        />
      )}
      {dialog}
      {viewer && <Lightbox src={viewer.src} alt={viewer.alt} onClose={() => setViewer(null)} />}
    </div>
  );
}

/** Copia de un registro sin una clave. */
function omit<T>(record: Record<string, T>, key: string): Record<string, T> {
  const next = { ...record };
  delete next[key];
  return next;
}

/**
 * Botones que se bloquean mientras la pareja responde (`busy`). Se marcan con `aria-disabled` y cada acción lo
 * comprueba, en lugar de cambiar el atributo `disabled`: en Safari (iPhone), activar o desactivar con `disabled` un
 * botón mientras se escribe saca el cursor del cuadro de texto (probado en un iPhone real, ronda 3b del 2026-12-28:
 * solo fallaban las pruebas que cambiaban `disabled`). Mismo aspecto y mismo bloqueo; los lectores de pantalla siguen
 * anunciándolos como no disponibles. Si el botón ya tiene su propio onPointerDown/onMouseDown, debe ir después.
 */
function locked(off: boolean) {
  // Como un botón `disabled`: tocarlo mientras está bloqueado no le da el foco (el teclado sigue abierto).
  const keepFocus = off ? (e: React.SyntheticEvent) => e.preventDefault() : undefined;
  return { "aria-disabled": off || undefined, onPointerDown: keepFocus, onMouseDown: keepFocus } as const;
}

/**
 * Aspecto atenuado del botón redondo junto al cuadro (micrófono/enviar), separado del bloqueo (`locked`): con el cuadro
 * enfocado sigue lo que se ve (composerShown), no el estado real, para no cambiar de aspecto junto al cursor.
 */
function roundLook(dim: boolean) {
  return { "data-dim": dim || undefined } as const;
}

/** El botón del hueco compartido que no toca: no se ve, no ocupa sitio aparte, no se puede pulsar ni enfocar. */
function hiddenUnless(shown: boolean) {
  return shown ? {} : ({ inert: true, "aria-hidden": true, "data-hidden": true } as const);
}

/**
 * Acceso rápido multimedia. Mide su sitio con el contenedor de la fila (no con la pantalla), así funciona igual en
 * cualquier dispositivo: etiqueta corta en filas muy estrechas (< 344 px), completa algo más compacta hasta 400 px y
 * completa con el tamaño normal a partir de ahí. Nombre accesible: siempre el completo.
 */
function Chip({ icon, label, short, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon: "photo" | "audio" | "video"; label: string; short: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      {...props}
      className="inline-flex h-9 min-w-0 shrink items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-cream px-3 text-sm font-medium text-ink transition hover:bg-cream-2 active:scale-95 aria-disabled:opacity-40 aria-disabled:active:scale-100 @min-[21.5rem]:gap-1 @min-[21.5rem]:px-2.5 @min-[21.5rem]:text-[13px] @min-[25rem]:gap-1.5 @min-[25rem]:px-3.5 @min-[25rem]:text-sm"
    >
      <Icon name={icon} className="h-4 w-4 shrink-0 text-brand" />
      <span className="@min-[21.5rem]:hidden">{short}</span>
      <span className="hidden @min-[21.5rem]:inline">{label}</span>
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
      <div className="flex items-center gap-2.5 rounded-3xl rounded-bl-md bg-bubble-partner px-4 py-3 text-sm text-bubble-partner-time shadow-soft">
        {kind === "text" ? (
          <span className="flex gap-1" aria-label="Escribiendo">
            {[0, 1, 2].map((i) => (
              <span key={i} className="h-2 w-2 animate-bounce rounded-full bg-bubble-partner-time/80" style={{ animationDelay: `${i * 120}ms` }} />
            ))}
          </span>
        ) : (
          <>
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-bubble-partner-text border-t-transparent" />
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
  onUnlock,
  unlocking,
  unlockText = "Desbloquear",
  error,
  card,
  listen,
}: {
  m: ChatMessage;
  name: string;
  onOpen: (src: string, alt: string) => void;
  onUnlock?: () => void;
  unlocking?: boolean;
  unlockText?: string;
  error?: string;
  /** Tarjeta bloqueada (0030): ocupa el lugar del contenido hasta que se desbloquea. */
  card?: React.ReactNode;
  /** «Escuchar en voz» bajo el texto de la pareja (0030). */
  listen?: React.ReactNode;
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

  if (m.status === "locked") {
    return (
      <div data-mid={m.id} className="flex animate-rise justify-start">
        <div className="max-w-[82%] overflow-hidden rounded-3xl rounded-bl-md bg-bubble-partner text-bubble-partner-text shadow-soft sm:max-w-[70%]">
          {card}
          <p className="px-4 py-1.5 text-right text-[10px] text-bubble-partner-time">{time}</p>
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
          mine
            ? "rounded-3xl rounded-br-md border border-bubble-user-line bg-bubble-user text-bubble-user-text"
            : "rounded-3xl rounded-bl-md bg-bubble-partner text-bubble-partner-text shadow-soft"
        }`}
      >
        {m.kind === "image" && m.mediaUrl && m.locked && (
          // Vista previa difuminada generada en el servidor: el original no llega al navegador hasta desbloquearla.
          <div className="relative w-64 max-w-full">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={m.mediaUrl} alt="Foto bloqueada" className="aspect-[3/4] w-full object-cover" />
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ink/35 p-4 text-center text-paper">
              <span className="flex items-center gap-1.5 text-sm font-semibold">
                <Icon name="lock" className="h-4 w-4" />
                Foto bloqueada
              </span>
              <button type="button" onClick={onUnlock} disabled={unlocking} className="min-h-11 rounded-full bg-paper px-4 py-2 text-sm font-semibold text-ink disabled:opacity-60">
                {unlocking ? "Desbloqueando…" : unlockText}
              </button>
              {error && <span className="text-xs">{error}</span>}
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
            Preparando tu vídeo… suele tardar unos minutos. Puedes seguir conversando.
          </div>
        )}
        {m.kind === "audio" && m.mediaUrl && (
          <div className="px-3 pt-3">
            <VoiceNotePlayer src={m.mediaUrl} mine={mine} tone="light" />
          </div>
        )}
        {/* Respuesta de la pareja convertida en voz: solo el reproductor; la transcripción, a petición. */}
        {m.audioUrl && (
          <div className="px-3 pt-3">
            <VoiceNotePlayer src={m.audioUrl} mine={false} tone="light" label={`audio de ${name}`} />
          </div>
        )}
        <div className="px-4 py-2.5">
          {m.kind === "audio" && m.status === "pending" && <p className={`text-sm ${mine ? "text-bubble-user-time" : "text-bubble-partner-time"}`}>Transcribiendo…</p>}
          {/* Notas de voz (del usuario o de la pareja): la transcripción queda oculta hasta que se abre. */}
          {m.content && m.status !== "pending" && (voiced ? <Transcript text={m.content} mine={mine} /> : <p className="whitespace-pre-wrap">{m.content}</p>)}
          {listen}
          <p className={`mt-0.5 text-right text-[10px] ${mine ? "text-bubble-user-time" : "text-bubble-partner-time"}`}>{time}</p>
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
        className={`text-[12px] font-semibold underline-offset-2 hover:underline ${mine ? "text-bubble-user-time" : "text-bubble-partner-time"}`}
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

/**
 * Mientras llega la conversación: la misma estructura del chat (cabecera, zona de mensajes y pie) sin ningún dato de
 * ninguna pareja, para que la pantalla no salte al aparecer el contenido.
 */
function ChatSkeleton() {
  return (
    <div data-chat-root aria-busy="true" className="fixed inset-x-0 top-0 flex h-dvh flex-col bg-cream text-ink">
      <header className="z-20 shrink-0 border-b border-line/80 bg-paper/90 pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-16 max-w-3xl items-center gap-2.5 px-1.5 sm:px-4 [@media(max-height:500px)]:h-14">
          <Link href="/parejas" aria-label="Mis parejas" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-cream-2">
            <Icon name="back" />
          </Link>
          <span className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-cream-2" />
          <span className="h-4 w-28 animate-pulse rounded-full bg-cream-2" />
        </div>
      </header>
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <span role="status" aria-label="Cargando la conversación" className="h-6 w-6 animate-spin rounded-full border-2 border-brand/70 border-t-transparent" />
      </div>
      <div className="shrink-0 border-t border-line/80 bg-paper/90 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
        <div className="mx-auto h-12 max-w-3xl rounded-3xl border border-line bg-paper" />
      </div>
    </div>
  );
}
