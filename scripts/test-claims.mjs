import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto("http://localhost:4173/", { waitUntil: "networkidle" });
await page.waitForTimeout(9000);
const claims = await page.locator("#claims").innerText();
console.log(claims.slice(0, 800));
await browser.close();
