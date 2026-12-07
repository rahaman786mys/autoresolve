import { chromium } from "playwright";
import fs from "node:fs";

const secret = JSON.parse(fs.readFileSync("builder.json", "utf8"));
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  recordVideo: { dir: "docs/video", size: { width: 1280, height: 800 } },
});
await context.addInitScript((s) => {
  localStorage.setItem("autoresolve_burner_v1", JSON.stringify(s));
}, secret);
const page = await context.newPage();
page.on("console", (m) => console.log("[page]", m.type(), m.text().slice(0, 160)));
page.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 200)));

await page.goto("https://rahaman786mys.github.io/autoresolve/", { waitUntil: "networkidle" });
await page.waitForTimeout(6500);
await page.waitForTimeout(1500);

await page.locator("#markets").scrollIntoViewIfNeeded();
await page.waitForTimeout(1400);

const market = page.locator(".market-card").filter({ has: page.getByRole("button", { name: "Buy YES" }) }).first();
if ((await market.count()) !== 1) {
  console.log("market cards:", await page.locator(".market-card").allTextContents());
  throw new Error("target market not found");
}
await market.getByRole("button", { name: "Buy YES" }).click();
await page.waitForTimeout(1000);
await page.locator(".btn-trade").click();
await page.waitForTimeout(6500);

await page.locator("#portfolio").scrollIntoViewIfNeeded();
await page.waitForTimeout(1600);
await page.locator("#claims").scrollIntoViewIfNeeded();
await page.waitForTimeout(1800);

const settled = page.locator(".market-card.is-resolved").filter({ hasText: "SOL >= $61.27" });
await settled.scrollIntoViewIfNeeded();
await page.waitForTimeout(800);
await settled.locator(".market-actions .btn").last().click();
await page.waitForTimeout(1300);
await page.locator(".receipt-actions .btn").first().click();
await page.waitForTimeout(2600);
await page.locator(".receipt .icon-btn").click();
await page.waitForTimeout(500);

await page.locator("#hedge").scrollIntoViewIfNeeded();
await page.waitForTimeout(2400);
await page.locator("#top").scrollIntoViewIfNeeded();
await page.waitForTimeout(1600);

const video = page.video();
await page.close();
await context.close();
await browser.close();
const path = await video.path();
console.log("VIDEO", path, fs.statSync(path).size);
