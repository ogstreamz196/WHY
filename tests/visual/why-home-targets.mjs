import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

const output = "why-home-accessibility-results";
const browser = await chromium.launch({ headless: true });
await mkdir(output, { recursive: true });
const summary = [];
try {
  for (const [width, height] of [[390, 844], [844, 390], [1440, 900]]) {
    const ctx = await browser.newContext({
      viewport: { width, height },
      hasTouch: width < 1440,
      deviceScaleFactor: 1,
      serviceWorkers: "block",
    });
    const blocked = [];
    await ctx.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === "127.0.0.1" && ["19875", "19876"].includes(url.port)) {
        return route.continue();
      }
      if (["data:", "blob:"].includes(url.protocol)) return route.continue();
      blocked.push(url.origin);
      return route.abort();
    });
    await ctx.routeWebSocket("**/*", (socket) => {
      const url = new URL(socket.url());
      if (url.hostname === "127.0.0.1" && url.port === "19875") socket.connectToServer();
      else socket.close();
    });
    const page = await ctx.newPage();
    const errors = [];
    const consoleErrors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    await page.goto("http://127.0.0.1:19875/", {
      waitUntil: "domcontentloaded", timeout: 120_000,
    });
    const shuffle = page.getByRole("button", { name: "Shuffle for 3 new questions" });
    const ask = page.getByRole("button", { name: "Ask", exact: true });
    const suggestion = page.getByRole("button", { name: "Why is the ocean salty?" });
    const input = page.getByRole("textbox", { name: "Type your own why question" });
    await shuffle.waitFor({ timeout: 120_000 });
    await suggestion.waitFor();
    // Preserve a diagnostic view even if a measured target fails.
    await page.screenshot({ path: output + "/" + width + "x" + height + "-before-checks.png", fullPage: true, animations: "disabled" });
    const measures = {};
    async function check(label, locator, required = true) {
      if (!(await locator.count()) || !(await locator.first().isVisible())) {
        assert(!required, "Missing " + label);
        return;
      }
      const d = await locator.first().evaluate((el) => ({
        width: el.offsetWidth,
        height: el.offsetHeight,
      }));
      assert(d.width >= 44 && d.height >= 44, label + " " + JSON.stringify(d));
      measures[label] = d;
    }
    await check("shuffle", shuffle);
    await check("ask", ask);
    await check("suggestion", suggestion);
    await check("input", input);
    await check("mute", page.getByRole("button", { name: "Mute sound effects" }));
    await check("vibration", page.getByRole("button", { name: "Disable vibration" }), false);
    await check("signup", page.getByRole("button", { name: "Sign up", exact: true }));
    await check("category arrow", page.getByRole("button", { name: "Scroll categories right" }), false);
    await check("settings", page.getByRole("link", { name: "Settings", exact: true }), false);
    const left = page.locator('button[aria-label="Scroll categories left"]');
    if (await left.count()) {
      assert(!(await left.isVisible()) || await left.evaluate(
        (el) => getComputedStyle(el).visibility === "hidden",
      ), "Hidden left arrow must not remain keyboard-visible");
    }
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    assert(overflow <= 1, "Document overflow: " + overflow);
    const stem = output + "/" + width + "x" + height;
    await page.screenshot({ path: stem + "-home.png", fullPage: true, animations: "disabled" });

    // Use the real Tab path, not a synthetic click, before pressing Enter.
    let reached = false;
    for (let i = 0; i < 90; i++) {
      await page.keyboard.press("Tab");
      if (await suggestion.evaluate((el) => document.activeElement === el)) {
        reached = true;
        break;
      }
    }
    assert(reached, "Suggestion was not keyboard-reachable");
    const focus = await suggestion.evaluate((el) => ({
      focus: el.matches(":focus-visible"),
      outline: getComputedStyle(el).outlineStyle,
      shadow: getComputedStyle(el).boxShadow,
    }));
    assert(focus.focus && (focus.outline !== "none" || focus.shadow !== "none"));
    // A visible focus ring is not enough if fixed navigation covers the control.
    const focusGeometry = await suggestion.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const bottomNav = Array.from(document.querySelectorAll('nav[aria-label="Primary"]'))
        .map((nav) => ({ rect: nav.getBoundingClientRect(), style: getComputedStyle(nav) }))
        .find((nav) => nav.style.position === "fixed" && nav.rect.width > innerWidth / 2 &&
          nav.rect.height > 0 && Math.abs(nav.rect.bottom - innerHeight) <= 2);
      return { top: rect.top, bottom: rect.bottom, safeBottom: bottomNav?.rect.top ?? innerHeight };
    });
    assert(focusGeometry.top >= 0 && focusGeometry.bottom <= focusGeometry.safeBottom - 2,
      "Focused suggestion clipped or covered by navigation: " + JSON.stringify(focusGeometry));
    await page.screenshot({ path: stem + "-keyboard.png", animations: "disabled" });
    await page.keyboard.press("Enter");
    assert.equal(await input.inputValue(), "Why is the ocean salty?");
    assert(await ask.isEnabled());
    // Never submit the Ask form, sign up or contact an external AI provider.
    await input.fill("");
    await shuffle.waitFor();
    const choices = page.getByRole("list", { name: "Questions to choose from" });
    const previous = await choices.locator("h2").allTextContents();
    await shuffle.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction((oldQuestions) => {
      const next = Array.from(document.querySelectorAll('[aria-label="Questions to choose from"] h2'))
        .map((node) => node.textContent);
      return next.length === 3 && next.some((question) => !oldQuestions.includes(question));
    }, previous);
    await shuffle.waitFor();
    assert.equal(await choices.locator("button").count(), 3);

    assert.deepEqual(errors, [], "Uncaught page errors");
    const unexpectedConsole = consoleErrors.filter((error) =>
      !(blocked.length > 0 && /^Failed to load resource: net::ERR_FAILED$/.test(error))
    );
    assert.deepEqual(unexpectedConsole, [], "Unexpected console errors");
    summary.push({ width, height, overflow, measures, focus, focusGeometry, blockedOrigins: [...new Set(blocked)], errors });
    console.log("WHY HOME VERIFIED", JSON.stringify(summary.at(-1)));
    await ctx.close();
  }
} finally {
  await browser.close();
  await writeFile(output + "/summary.json", JSON.stringify(summary, null, 2));
}
