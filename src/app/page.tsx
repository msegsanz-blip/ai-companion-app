import { LandingPage } from "./landing";

/** Portada para visitantes (con sesión, el proxy sirve /inicio-con-sesion; ver src/app/landing.tsx). */
export default function Landing() {
  return <LandingPage signedIn={false} />;
}
