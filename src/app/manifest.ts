import type { MetadataRoute } from "next";

/**
 * Acceso directo instalado (pantalla de inicio): siempre abre «Mis parejas», no la página en la que se instaló (p. ej.
 * un chat concreto). Sin sesión, el proxy lleva a la verificación de edad o a /acceder; sin parejas, /parejas lleva a
 * /crear. «browser» mantiene el navegador habitual (mismas cookies y sesión) en lugar de una ventana aparte.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Kascai",
    short_name: "Kascai",
    description: "Tu pareja virtual con IA. Solo para mayores de 18 años.",
    id: "/",
    start_url: "/parejas",
    scope: "/",
    display: "browser",
    background_color: "#f8f4ee",
    theme_color: "#f8f4ee",
    // Isotipo de Kascai (scripts/generate-app-icons.mjs, desde assets/brand/Kascai_isotipo.webp). «any»: transparente;
    // «maskable»: fondo blanco con el isotipo dentro de la zona segura, para los lanzadores de Android que recortan
    // el icono con su forma. iOS usa src/app/apple-icon.png (apple-touch-icon, 180 × 180, fondo blanco).
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
