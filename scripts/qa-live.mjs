import { chromium } from "playwright";

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
await page.goto("https://rahaman786mys.github.io/autoresolve/", { waitUntil: "networkidle" });
await page.waitForTimeout(8000);
console.log("PROOF:\n" + (await page.locator(".proof-strip").innerText()));

const settled = page
  .locator(".market-card.is-resolved")
  .filter({ hasText: "ETH >= $1457.96" })
  .first();
console.log("CARD:\n" + (await settled.innerText()).slice(0, 220));
await settled.scrollIntoViewIfNeeded();
await settled.getByRole("button", { name: "Receipt" }).click();
await page.waitForTimeout(700);
await page.getByRole("button", { name: "Audit settlement" }).click();
await page.waitForTimeout(7000);
console.log("BADGE: " + (await page.locator(".verify-badge").innerText()));
console.log("CHECKS:\n" + (await page.locator(".audit-list").innerText()));
await page.screenshot({ path: "docs/receipt.png" });
console.log("CONSOLE ERRORS:", errors.length ? errors : "none");
await browser.close();
