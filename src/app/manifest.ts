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
    icons: [{ src: "/favicon.ico", sizes: "any", type: "image/x-icon" }],
  };
}
