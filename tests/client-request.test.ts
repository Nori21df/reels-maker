import { describe, expect, it, vi } from "vitest";
import { responseError, transportError } from "../apps/web/lib/client-request";

describe("client request errors", () => {
  it("preserves server-provided HTTP errors", () => {
    expect(responseError({ message: "Series is paused" }, "Fallback")).toBe("Series is paused");
    expect(responseError({ error: "SERIES_NOT_FOUND" }, "Fallback")).toBe("SERIES_NOT_FOUND");
  });
  it("surfaces and logs a rejected transport request", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(transportError(new TypeError("Failed to fetch"), "Could not reach the server.")).toContain("Could not reach the server.");
    expect(spy).toHaveBeenCalledWith("Client request failed", expect.any(TypeError));
    spy.mockRestore();
  });
});