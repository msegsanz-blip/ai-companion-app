import type { Metadata, Viewport } from "next";
import { Fraunces, Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
// Solo para la zona de la app con el aspecto anterior (se retirará al rediseñarla).
const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Kascai · Tu pareja virtual con IA",
  description:
    "Crea tu pareja virtual en un minuto: describe cómo es, conoce su voz y conversa con texto, fotos, vídeos y notas de voz. Solo para mayores de 18 años.",
  robots: { index: false, follow: false },
  other: { rating: "adult", RATING: "RTA-5042-1996-1400-1577-RTA" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#f8f4ee",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`${inter.variable} ${fraunces.variable} h-full antialiased`}>
      <body className="min-h-dvh font-sans">{children}</body>
    </html>
  );
}
