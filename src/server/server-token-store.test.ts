import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServerTokenStore } from "./server-token-store.js";

const request = {
  clientId: "c",
  codeChallenge: "x",
  codeChallengeMethod: "S256" as const,
  redirectUri: "http://localhost/cb",
  scope: undefined,
};
const grant = {
  clientId: "c",
  quireAccessToken: "a",
  quireRefreshToken: "r",
  scope: undefined,
};

describe("ServerTokenStore expiry", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const fill = (
    store: ServerTokenStore
  ): Record<"state" | "code" | "access" | "refresh", string> => ({
    state: store.storePendingRequest(request),
    code: store.storeAuthCode({ ...request, ...grant }),
    access: store.storeAccessToken(grant).accessToken,
    refresh: store.storeRefreshToken({ ...grant, quireRefreshToken: "r" }),
  });

  it.each(["lookup", "cleanup"])(
    "drops everything once it expires (%s)",
    (how) => {
      const store = new ServerTokenStore();
      const keys = fill(store);
      store.cleanup();
      expect(store.getAccessToken(keys.access)).toBeDefined();
      vi.advanceTimersByTime(31 * 24 * 60 * 60 * 1000);
      if (how === "cleanup") store.cleanup();
      expect(store.consumePendingRequest(keys.state)).toBeUndefined();
      expect(store.consumeAuthCode(keys.code)).toBeUndefined();
      expect(store.getAccessToken(keys.access)).toBeUndefined();
      expect(store.getRefreshToken(keys.refresh)).toBeUndefined();
    }
  );
});
