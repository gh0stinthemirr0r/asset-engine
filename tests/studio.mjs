// Integration test using the production frontend and the in-memory preview.
// Run npm run build first. No weights, account credentials or desktop state are required.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { preview } from "vite";

const server = await preview({
  preview: { host: "127.0.0.1", port: 0, open: false, strictPort: false },
});
const errors = [];
let browser;
try {
  browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  const btn = (name) => page.getByRole("button", { name, exact: true }).first();
  const click = (name) => btn(name).click();
  const prompt = page.locator("#prompt");
  const title = (name) => page.getByTitle(name, { exact: true }).first();
  const next = async (name) => {
    await click(name);
    await page.locator(".studio-tools [aria-pressed=true]").filter({ hasText: name }).waitFor();
    assert.equal(await page.locator(".work-canvas").count(), 1);
    assert.equal(await prompt.count(), 1);
  };
  await page.goto("http://127.0.0.1:" + server.httpServer.address().port, { waitUntil: "networkidle" });
  await page.locator(".sample-art").waitFor();
  assert.equal(await page.locator(".sample-strip img").count(), 7);
  await page.locator(".sample-strip img").evaluateAll(async (elements) => Promise.all(elements.map((e) => e.decode())));
  const original = await prompt.inputValue();
  await page.locator(".sample-strip button").nth(2).click();
  assert.notEqual(await prompt.inputValue(), original);
  await page.locator(".sample-strip button").first().click();
  await page.locator(".vram-switch").click();
  await click("8 GB");
  await page.locator(".memory-meter").filter({ hasText: "6.8 GB" }).waitFor();
  await page.locator(".vram-switch").click();
  await click("24 GB");
  await page.locator(".memory-meter").filter({ hasText: "14.8 GB" }).waitFor();
  await title("Save or load a settings preset").click();
  await page.getByLabel("Preset name").fill("Landscape");
  await title("Save preset").click();
  await page.keyboard.press("Escape");
  await click("1:1");
  await title("Save or load a settings preset").click();
  await click("Landscape");
  assert.equal(await btn("16:9").getAttribute("aria-pressed"), "true");
  console.log("PASS · Image examples, profile limits and parameter presets");

  await next("Voice");
  const speaker = page.getByLabel("Speaker", { exact: true });
  await speaker.selectOption("Bella");
  await prompt.fill("Narration draft");
  await next("Sound FX");
  await prompt.fill("Rain on the roof");
  await next("Video");
  await prompt.fill("Tracking shot");
  await next("Music");
  await click("Song builder");
  await btn("Randomize song").waitFor();
  await click("Track");
  await next("Image");
  assert.equal(await prompt.inputValue(), original);
  await next("Sound FX");
  assert.equal(await prompt.inputValue(), "Rain on the roof");
  await next("Voice");
  assert.equal(await speaker.inputValue(), "Bella");
  assert.equal(await prompt.inputValue(), "Narration draft");
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await speaker.inputValue(), "Bella");
  await next("Video");
  assert.equal(await prompt.inputValue(), "Tracking shot");
  await next("Image");
  console.log("PASS · Five channels, song editor and reload-safe drafts");

  await click("Variations");
  const values = page.getByLabel("Variation values");
  await values.fill("3,3");
  await page.locator(".test-variants [role=alert]").waitFor();
  assert(await btn("Queue variations").isDisabled());
  await values.fill("3,6");
  await click("Queue variations");
  await page.locator(".sample-strip button").nth(8).waitFor();
  await click("Library");
  await title("Select two items to compare, or select several to export").waitFor();
  await page.keyboard.press("Control+a");
  await click("Compare");
  await page.getByRole("radio", { name: "Wipe" }).click();
  await page.getByLabel("Image wipe position").press("ArrowRight");
  assert.equal(await page.getByLabel("Image wipe position").inputValue(), "51");
  await click("Recall result B");
  await page.locator(".studio").waitFor();
  const recalled = await page.getByLabel("Seed", { exact: true }).inputValue();
  assert.match(recalled, /^\d+$/);
  await click("Queue");
  await click("Recall");
  await page.locator(".studio").waitFor();
  assert.equal(await page.getByLabel("Seed", { exact: true }).inputValue(), recalled);
  console.log("PASS · Variation validation, shared seeds, result wipe, queue and Library recall");

  await page.keyboard.press("Control+k");
  const search = page.locator(".commands input");
  await search.fill("Kokoro");
  await search.press("Enter");
  await page.locator(".studio[data-channel=voice]").waitFor();
  await page.locator(".render-button").click();
  await page.locator(".track-stage audio").waitFor({ state: "attached" });
  await page.waitForFunction(() => document.querySelector(".track-stage audio")?.duration > 0);
  await click("Models");
  await page.locator(".mc-search input").fill("Bella");
  await page.getByText("Kokoro 82M", { exact: true }).first().waitFor();
  await page.locator(".mc-heading button").last().click();
  await page.getByText("Hugging Face", { exact: false }).first().waitFor();
  await click("Studio");
  await next("Image");
  for (const [width, height] of [
    [1280, 768],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    const box = await page.locator(".render-button").boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width + 1 && box.y + box.height <= height + 1);
  }
  assert.deepEqual(errors, []);
  console.log("PASS · Commands, seekable audio preview, model search, settings and responsive layouts");
} finally {
  await browser?.close();
  await server.close();
}
