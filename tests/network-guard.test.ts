import { describe, expect, it, vi } from "vitest";
import { allowedBrowserAsset, createBrowserNetworkGuard, findBlockedDependency } from "../src/lib/audit/network-guard";
import { isPublicAddress } from "../src/lib/audit/public-page";

const asset = new URL("https://unpkg.com/aos@2.3.1/dist/aos.js");
const publicIp = { address: "93.184.216.34", family: 4 };
const signal = new AbortController().signal;

describe("fixed CDN resource guard", () => {
  it("accepts the pinned script URL and rejects other origins, methods, types, ports and query strings", () => {
    expect(allowedBrowserAsset(asset, "GET", "script")).toBeDefined();
    expect(allowedBrowserAsset(asset, "GET", "xhr")).toBeUndefined();
    expect(allowedBrowserAsset(asset, "POST", "script")).toBeUndefined();
    for (const address of [
      "https://example.com/aos@2.3.1/dist/aos.js", "https://unpkg.com:8443/aos@2.3.1/dist/aos.js",
      "https://unpkg.com/aos@2.3.1/dist/aos.js?other=1", "https://unpkg.com/aos@latest/dist/aos.js",
    ]) {
      expect(allowedBrowserAsset(new URL(address), "GET", "script")).toBeUndefined();
    }
  });

  it("blocks reserved, private, mapped and local addresses at the validated connection boundary", () => {
    for (const address of [
      "0.0.0.1", "10.0.0.1", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1",
      "192.168.0.1", "198.18.0.1", "224.0.0.1", "240.0.0.1", "::1", "::ffff:127.0.0.1", "fc00::1", "fe80::1",
    ]) expect(isPublicAddress(address)).toBe(false);
  });

  it("rejects a private DNS answer before reading any asset", async () => {
    const read = vi.fn();
    const load = createBrowserNetworkGuard(async () => ({ address: "127.0.0.1", family: 4 }), read);
    await expect(load(asset, "script", signal)).rejects.toThrow("address_unavailable");
    expect(read).not.toHaveBeenCalled();
  });

  it("never follows a redirect from a static CDN asset", async () => {
    const read = vi.fn(async () => ({ status: 302, headers: { location: "http://127.0.0.1/" }, body: Buffer.alloc(0) }));
    const load = createBrowserNetworkGuard(async () => publicIp, read);
    await expect(load(asset, "script", signal)).rejects.toThrow("redirect_scope");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("rejects bytes that do not match the pinned version", async () => {
    const load = createBrowserNetworkGuard(async () => publicIp, async () => ({
      status: 200, headers: {}, body: Buffer.from("unexpected"),
    }));
    await expect(load(asset, "script", signal)).rejects.toThrow("asset_integrity");
  });

  it("ties the AOS error to its blocked script and leaves unrelated errors unclassified", () => {
    const requests = [{ reason: "outside_origin" as const, address: asset.href, method: "GET", type: "script" }];
    const issue = { kind: "javascript" as const, address: "https://example.com/", detail: "AOS is not defined · /:2:4" };
    expect(findBlockedDependency(issue, requests)).toBe(asset.href);
    expect(findBlockedDependency({ ...issue, detail: "Something else" }, requests)).toBeUndefined();
  });
});
