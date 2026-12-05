/**
 * Progressive-web-app plumbing (ROADMAP 0.4).
 *
 * Registration lives behind a few guards so the app behaves identically
 * everywhere else: no worker in dev (Vite serves modules, not a precache),
 * no worker in the single-file build (it has no `/sw.js` to fetch), and no
 * worker where the browser has no `serviceWorker` at all.
 */

/** True when a service worker should be registered in this environment. */
export function shouldRegisterWorker(env: {
  isDev: boolean;
  singleFile: boolean;
}): boolean {
  return !env.isDev && !env.singleFile;
}

export interface RegisterOptions {
  /** Vite's `import.meta.env.DEV`. */
  isDev: boolean;
  /** True for the `--mode single` portable build. */
  singleFile: boolean;
  /** Hook for tests; defaults to `navigator.serviceWorker`. */
  container?: Pick<ServiceWorkerContainer, "register"> | undefined;
}

/**
 * Register the precaching worker. Never throws: a missing worker must not
 * break the instrument. Resolves to the registration or `null`.
 */
export async function registerServiceWorker(
  options: RegisterOptions,
): Promise<ServiceWorkerRegistration | null> {
  if (!shouldRegisterWorker(options)) return null;
  const container =
    options.container ??
    (typeof navigator === "undefined" ? undefined : navigator.serviceWorker);
  if (!container) return null;
  try {
    const registration = await container.register("/sw.js", { scope: "/" });
    return registration ?? null;
  } catch {
    // Offline support is an enhancement; the app works without it.
    return null;
  }
}
