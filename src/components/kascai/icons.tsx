import type { Feature } from "@/lib/kascai/content";

type IconName = Feature["icon"] | "check" | "minus" | "play" | "plus" | "back" | "send" | "image" | "close" | "info" | "pause" | "stop" | "alert" | "user" | "logout" | "chevron-down" | "lock" | "audio" | "edit" | "trash";

const paths: Record<IconName, string> = {
  memory: "M12 3a6 6 0 0 0-6 6c0 2.2 1.2 3.6 2.2 4.6.6.6.8 1.3.8 2.1V17h6v-1.3c0-.8.2-1.5.8-2.1 1-1 2.2-2.4 2.2-4.6a6 6 0 0 0-6-6Zm-3 17h6m-5 0a2 2 0 0 0 4 0",
  photo: "M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-9Zm0 7 4.5-4 4 3.5 2.5-2 5 4.5M15.5 9.5h.01",
  voice: "M12 4a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V7a3 3 0 0 0-3-3Zm-6 8a6 6 0 0 0 12 0m-6 6v3",
  // Onda de sonido (distinta del micrófono de grabar).
  audio: "M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2",
  video: "M4 8a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8Zm12 2.5 4-2.5v8l-4-2.5",
  heart: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z",
  shield: "M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3Zm-3 9 2 2 4-4",
  check: "m5 12.5 4.5 4.5L19 7.5",
  lock: "M7 11V8a5 5 0 0 1 10 0v3M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Zm6 4v2",
  minus: "M6 12h12",
  play: "M8 5.5v13l11-6.5-11-6.5Z",
  plus: "M12 5v14M5 12h14",
  back: "m15 18-6-6 6-6",
  "chevron-down": "m6 9 6 6 6-6",
  send: "M4.5 19.5 20 12 4.5 4.5l2.3 7.5-2.3 7.5ZM6.8 12H13",
  image: "M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-9Zm0 7 4.5-4 4 3.5 2.5-2 5 4.5M15.5 9.5h.01",
  close: "M6 6l12 12M18 6 6 18",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-5v-4m0-4h.01",
  pause: "M8 5v14M16 5v14",
  stop: "M7 7h10v10H7z",
  alert: "M12 9v4m0 4h.01M10.3 3.9 2.6 17.2A2 2 0 0 0 4.3 20h15.4a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0Z",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0",
  logout: "M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10",
  edit: "M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4ZM13.5 6.5l4 4",
  trash: "M4 7h16M9 7V4.5h6V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5",
};

export function Icon({ name, className = "h-5 w-5" }: { name: IconName; className?: string }) {
  const filled = name === "play" || name === "stop";
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill={filled ? "currentColor" : "none"} stroke={filled ? "none" : "currentColor"} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
