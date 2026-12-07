import { chromium } from "playwright";
import fs from "node:fs";
const secret = JSON.parse(fs.readFileSync("builder.json", "utf8"));
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await context.addInitScript((s) => localStorage.setItem("autoresolve_burner_v1", JSON.stringify(s)), secret);
const page = await context.newPage();
await page.goto("https://rahaman786mys.github.io/autoresolve/", { waitUntil: "networkidle" });
await page.waitForTimeout(8000);
await page.screenshot({ path: "docs/hero.png" });

await page.locator("#markets").scrollIntoViewIfNeeded();
await page.waitForTimeout(1000);
await page.screenshot({ path: "docs/markets.png" });

const market = page.locator(".market-card").filter({ hasText: "BTC >=" }).first();
await market.getByRole("button", { name: "Buy YES" }).click();
await page.waitForTimeout(3800);
await page.screenshot({ path: "docs/trade.png" });
await page.locator(".drawer .icon-btn").click();
await page.waitForTimeout(400);

const settled = page.locator(".market-card.is-resolved").filter({ hasText: "SOL >= $61.27" });
await settled.scrollIntoViewIfNeeded();
await settled.locator(".market-actions .btn").last().click();
await page.waitForTimeout(900);
await page.locator(".receipt-actions .btn").first().click();
await page.waitForTimeout(5000);
await page.screenshot({ path: "docs/receipt.png" });
await page.locator(".receipt .icon-btn").click();
await page.waitForTimeout(400);

await page.locator("#hedge").scrollIntoViewIfNeeded();
await page.waitForTimeout(900);
await page.screenshot({ path: "docs/hedge.png" });
await browser.close();
console.log("shots done");
