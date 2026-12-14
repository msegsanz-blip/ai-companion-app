import { publicOffer } from "@/lib/server/offer";
import PlansPage from "./plans-client";

/**
 * /planes es pública: cualquier visitante ve los tres planes, sus prestaciones y los packs de créditos sin registrarse
 * (catálogo de lectura pública, el mismo de la landing). Con sesión, la página carga además la cuenta (plan actual,
 * consumo, saldo). El registro solo se pide al pulsar para activar o contratar.
 */
export default async function Planes() {
  const offer = await publicOffer();
  return <PlansPage offer={offer} />;
}
