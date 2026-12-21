/** Cálculo de safe_mode por uso (sin dependencias, para poder probarlo aislado). Ver la explicación en config.ts. */
type SafeModeEnv = { [key: string]: string | undefined };

export const photoSafeModeFor = (env: SafeModeEnv) => (env.VENICE_PHOTO_SAFE_MODE ?? env.VENICE_SAFE_MODE) !== "false";

export const portraitSafeModeFor = (env: SafeModeEnv) =>
  env.VERCEL_ENV === "production" ? env.VENICE_SAFE_MODE !== "false" : photoSafeModeFor(env);
