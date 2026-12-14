import type { Metadata } from "next";
import { LandingPage } from "../landing";

/**
 * Portada para usuarios con sesión: la misma que «/» con la cabecera de usuario. No se enlaza: el proxy la sirve en
 * lugar de «/» cuando hay cookie de sesión (la dirección sigue siendo «/»). No se indexa y su canónica es «/».
 */
export const metadata: Metadata = { robots: { index: false, follow: true }, alternates: { canonical: "/" } };

export default function LandingSignedIn() {
  return <LandingPage signedIn />;
}
