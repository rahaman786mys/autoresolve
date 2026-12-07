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

const market = page.locator(".market-card:not(.is-resolved)").filter({ hasText: "BTC >=" }).first();
await market.getByRole("button", { name: "Buy YES" }).click();
await page.waitForFunction(
  () => {
    const b = document.querySelector(".btn-trade");
    return b && !b.disabled && /buy/i.test(b.textContent || "");
  },
  null,
  { timeout: 20000 },
);
await page.waitForTimeout(1200);
await page.screenshot({ path: "docs/trade.png" });
await page.locator(".drawer .icon-btn").click();
await page.waitForTimeout(400);

const settled = page.locator(".market-card.is-resolved").filter({ hasText: "ETH >= $1457.96" });
await settled.scrollIntoViewIfNeeded();
await settled.getByRole("button", { name: "Receipt" }).click();
await page.waitForTimeout(900);
await page.getByRole("button", { name: "Audit settlement" }).click();
await page.waitForTimeout(6000);
await page.screenshot({ path: "docs/receipt.png" });
await page.locator(".receipt .icon-btn").click();
await page.waitForTimeout(400);

await page.locator("#hedge").scrollIntoViewIfNeeded();
await page.waitForTimeout(900);
await page.screenshot({ path: "docs/hedge.png" });
await browser.close();
console.log("shots done");
