import { describe, expect, it, vi } from "vitest";
import { registerServiceWorker, shouldRegisterWorker } from "./pwa";

describe("shouldRegisterWorker", () => {
  it("registers only in a production, non-single-file build", () => {
    expect(shouldRegisterWorker({ isDev: false, singleFile: false })).toBe(true);
    expect(shouldRegisterWorker({ isDev: true, singleFile: false })).toBe(false);
    expect(shouldRegisterWorker({ isDev: false, singleFile: true })).toBe(false);
  });
});

describe("registerServiceWorker", () => {
  it("does not touch the container when it should not register", async () => {
    const register = vi.fn();
    const result = await registerServiceWorker({
      isDev: true,
      singleFile: false,
      container: { register },
    });
    expect(result).toBeNull();
    expect(register).not.toHaveBeenCalled();
  });

  it("registers /sw.js at the root scope", async () => {
    const registration = { scope: "/" } as ServiceWorkerRegistration;
    const register = vi.fn(() => Promise.resolve(registration));
    const result = await registerServiceWorker({
      isDev: false,
      singleFile: false,
      container: { register },
    });
    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/" });
    expect(result).toBe(registration);
  });

  it("returns null when the browser has no service worker support", async () => {
    const result = await registerServiceWorker({
      isDev: false,
      singleFile: false,
      container: undefined,
    });
    expect(result).toBeNull();
  });

  it("swallows registration failures (offline support is optional)", async () => {
    const register = vi.fn(() => Promise.reject(new Error("blocked")));
    const result = await registerServiceWorker({
      isDev: false,
      singleFile: false,
      container: { register },
    });
    expect(result).toBeNull();
  });
});
