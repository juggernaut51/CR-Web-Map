const { test, expect, devices } = require("@playwright/test");
const AxeBuilder = require("@axe-core/playwright").default;
const { resetTestDatabase } = require("./helpers/db");
const { startServer } = require("./helpers/server");
const { installAssetMocks } = require("./helpers/assets");
const { loginAsAdmin } = require("./helpers/actions");

const PORT = 5309;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
let server;

test.beforeAll(async () => {
    const dbConfig = await resetTestDatabase();
    server = await startServer({ port: PORT, dbConfig });
});

test.afterAll(async () => {
    if (server) await server.stop();
});

// eslint-disable-next-line no-unused-vars
const { defaultBrowserType, ...IPHONE_13 } = devices["iPhone 13"];
const LAYOUTS = {
    desktop: { viewport: { width: 1280, height: 800 } },
    phone: IPHONE_13
};

/**
 * Runs axe on the page and returns its serious and critical violations.
 * Leaflet's stylesheet gives map tiles `mix-blend-mode: plus-lighter`, a blend mode axe
 * cannot compute, which makes its whole color-contrast check error out on every page.
 * The tiles are blank stand-ins in tests, so they're set back to the normal blend mode
 * first; nothing is excluded from the scan.
 */
async function seriousViolations(page) {
    await page.evaluate(() => {
        document.querySelectorAll("img.leaflet-tile").forEach((img) => img.style.setProperty("mix-blend-mode", "normal"));
    });
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    return results.violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

/** Scans the four page states in one layout, recording violations under "<layout>: <state>". */
async function scanPageStates(browser, layout, found) {
    const context = await browser.newContext(LAYOUTS[layout]);
    await installAssetMocks(context);
    const page = await context.newPage();

    const welcome = page.locator("#welcome-modal-scrim");
    await page.goto(server.baseURL + "/");
    await expect(welcome).toHaveClass(/\bopen\b/);
    await expect(welcome).toHaveCSS("opacity", "1");
    found[`${layout}: welcome card`] = await seriousViolations(page);

    await page.locator("#welcome-got-it").click();
    await expect(welcome).not.toHaveClass(/\bopen\b/);
    await expect(welcome).toHaveCSS("opacity", "0");
    found[`${layout}: welcome card dismissed`] = await seriousViolations(page);

    if (layout === "phone") {
        await page.fill("#mobile-from-input", "Humanities");
        await page.fill("#mobile-to-input", "Theater");
        await page.click("#mobile-go-btn");
    } else {
        await page.fill("#route-start-search", "Humanities");
        await page.fill("#route-end-search", "Theater");
        await page.click("#route-end-btn");
    }
    await expect(page.locator("#route-distance-label")).toHaveText("Distance: 294 m");
    await page.waitForTimeout(600);
    found[`${layout}: Humanities to Theater route`] = await seriousViolations(page);

    await loginAsAdmin(context, server.baseURL, server.adminPassword);
    await page.goto(server.baseURL + "/admin");
    await page.waitForTimeout(1200);
    found[`${layout}: admin, logged in`] = await seriousViolations(page);

    await context.close();
}

test("no serious or critical axe violations on the map and admin pages, on desktop and phone", async ({ browser }) => {
    const found = {};
    for (const layout of Object.keys(LAYOUTS)) {
        await scanPageStates(browser, layout, found);
    }
    const expected = {};
    for (const key of Object.keys(found)) expected[key] = [];
    expect(found).toEqual(expected);
});

test("a route can be planned with only Tab, typing and Enter, and its distance is announced", async ({ browser }) => {
    const context = await browser.newContext(LAYOUTS.desktop);
    await installAssetMocks(context);
    const page = await context.newPage();
    await page.goto(server.baseURL + "/");

    const dialog = page.getByRole("dialog", { name: "CR Campus Map" });
    await expect(dialog).toBeVisible();
    await expect(page.locator("#welcome-got-it")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();

    const focusedId = () => page.evaluate(() => document.activeElement && document.activeElement.id);
    for (let i = 0; i < 30 && (await focusedId()) !== "route-start-search"; i++) {
        await page.keyboard.press("Tab");
    }
    await expect(page.locator("#route-start-search")).toBeFocused();
    await page.keyboard.type("Humanities");
    await page.keyboard.press("Tab");
    await expect(page.locator("#route-end-search")).toBeFocused();
    await page.keyboard.type("Theater");
    await page.keyboard.press("Enter");

    const liveRegion = page.locator('[aria-live="polite"]').filter({ hasText: "Distance:" });
    await expect(liveRegion).toContainText("Distance: 294 m");
    await context.close();
});
