import type { Page } from "playwright-core";
import type { BrowserScreenshot } from "./browser-types";

export const DESKTOP_VIEWPORT = { width: 1440, height: 900 };
export const MOBILE_VIEWPORT = { width: 390, height: 844 };
const MAX_SCREENSHOT_BYTES = 200_000;

export async function createScreenshotCapture(page: Page) {
  const session = await page.context().newCDPSession(page).catch(() => null);
  return async (maxBytes = MAX_SCREENSHOT_BYTES): Promise<BrowserScreenshot | undefined> => {
    const viewport = page.viewportSize();
    if (!session || !viewport) return;
    const deadline = AbortSignal.timeout(1_500);
    const encode = async () => {
      for (const quality of [70, 40, 15]) {
        if (deadline.aborted) return;
        const { data } = await session.send("Page.captureScreenshot", { format: "webp", quality });
        if (Buffer.byteLength(data, "base64") <= maxBytes) return { ...viewport, data };
      }
    };
    let onDeadline: () => void;
    const expire = new Promise<undefined>((resolve) => {
      onDeadline = () => resolve(undefined);
      deadline.addEventListener("abort", onDeadline, { once: true });
    });
    return Promise.race([encode().catch(() => undefined), expire])
      .finally(() => deadline.removeEventListener("abort", onDeadline));
  };
}
