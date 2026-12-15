import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Kascai · Tu pareja virtual con IA",
  description:
    "Crea tu pareja virtual en un minuto: describe cómo es, conoce su voz y conversa con texto, fotos, vídeos y notas de voz. Solo para mayores de 18 años.",
  robots: { index: false, follow: false },
  // «apple-mobile-web-app-title»: nombre bajo el icono en la pantalla de inicio de iOS (sin él usa el título de la
  // página). Se pone a mano y no con appleWebApp, que añade «mobile-web-app-capable» y haría que iOS abriera la app
  // fuera de Safari, con otra sesión; así se abre en el navegador, como indica el manifiesto (display «browser»).
  other: { rating: "adult", RATING: "RTA-5042-1996-1400-1577-RTA", "apple-mobile-web-app-title": "Kascai" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Chrome Android: el teclado reduce el área del diseño en lugar de taparla (fase 3 UX: chat).
  interactiveWidget: "resizes-content",
  themeColor: "#f8f4ee",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`${inter.variable} h-full antialiased`}>
      <body className="min-h-dvh font-sans">{children}</body>
    </html>
  );
}
