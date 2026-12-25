const { test, expect, devices } = require("@playwright/test");
const { resetTestDatabase } = require("./helpers/db");
const { startServer } = require("./helpers/server");
const { installAssetMocks } = require("./helpers/assets");
const { gotoPublic } = require("./helpers/actions");

const PORT = 5308;
let server;

test.beforeAll(async () => {
    const dbConfig = await resetTestDatabase();
    server = await startServer({ port: PORT, dbConfig });
});

test.afterAll(async () => {
    if (server) await server.stop();
});

/** A public-page context with a phone's viewport, touch and user agent, in Chromium. */
async function newPhonePage(browser, deviceName) {
    // eslint-disable-next-line no-unused-vars
    const { defaultBrowserType, ...device } = devices[deviceName];
    const context = await browser.newContext(device);
    await installAssetMocks(context);
    const page = await context.newPage();
    await gotoPublic(page, server.baseURL);
    await page.waitForTimeout(1200);
    return { context, page };
}

async function expectNoHorizontalScroll(page) {
    const { scrollWidth, innerWidth } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth
    }));
    expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
}

const SEARCH_CONTROLS = ["#mobile-from-input", "#mobile-to-input", "#mobile-go-btn", "#mobile-clear-btn"];

for (const deviceName of ["iPhone 13", "Pixel 7"]) {
    test.describe(`public map on ${deviceName}`, () => {
        test("has no horizontal scrolling, and the route search fits the screen with 44px controls", async ({ browser }) => {
            const { context, page } = await newPhonePage(browser, deviceName);
            const viewport = page.viewportSize();

            await expectNoHorizontalScroll(page);

            for (const selector of SEARCH_CONTROLS) {
                const box = await page.locator(selector).boundingBox();
                expect(box, `${selector} is shown`).not.toBeNull();
                expect(box.x, `${selector} left edge`).toBeGreaterThanOrEqual(0);
                expect(box.y, `${selector} top edge`).toBeGreaterThanOrEqual(0);
                expect(box.x + box.width, `${selector} right edge`).toBeLessThanOrEqual(viewport.width);
                expect(box.y + box.height, `${selector} bottom edge`).toBeLessThanOrEqual(viewport.height);
                expect(box.height, `${selector} height`).toBeGreaterThanOrEqual(44);
            }

            for (const selector of ["#utility-toggle", ".leaflet-control-zoom-in", ".leaflet-control-zoom-out"]) {
                const box = await page.locator(selector).boundingBox();
                expect(box.width, `${selector} width`).toBeGreaterThanOrEqual(44);
                expect(box.height, `${selector} height`).toBeGreaterThanOrEqual(44);
            }

            // Anything under 16px makes iOS Safari zoom the page in when the input is focused.
            for (const selector of ["#mobile-from-input", "#mobile-to-input"]) {
                const fontSize = await page.locator(selector).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
                expect(fontSize, `${selector} font size`).toBeGreaterThanOrEqual(16);
            }

            await context.close();
        });

        test("a route from Humanities to Theater shows its distance and leaves most of the map, and the route, visible", async ({ browser }) => {
            const { context, page } = await newPhonePage(browser, deviceName);
            const viewport = page.viewportSize();

            await page.fill("#mobile-from-input", "Humanities");
            await page.fill("#mobile-to-input", "Theater");
            await page.click("#mobile-go-btn");
            await expect(page.locator("#route-distance-label")).toHaveText("Distance: 294 m");
            await page.waitForTimeout(600); // let the directions sheet finish sliding

            await expectNoHorizontalScroll(page);

            // The directions sheet covers less than half of the map.
            const mapBox = await page.locator("#map").boundingBox();
            const sheetTop = await page.locator("#route-sidebar").evaluate((el) => el.getBoundingClientRect().top);
            const mapBottom = Math.min(mapBox.y + mapBox.height, viewport.height);
            const covered = Math.max(0, mapBottom - sheetTop);
            expect(covered / (mapBottom - mapBox.y)).toBeLessThan(0.5);

            // The whole route sits in the map left between the search card and the sheet.
            const cardBottom = await page.locator("#mobile-search-overlay").evaluate((el) => el.getBoundingClientRect().bottom);
            const route = await page.evaluate(() => {
                const map = window.__crMap;
                let line = null;
                map.eachLayer((layer) => {
                    if (layer instanceof L.Polyline && layer.options.dashArray === "8,5") line = layer;
                });
                if (!line) return null;
                const b = line.getBounds();
                const rect = map.getContainer().getBoundingClientRect();
                const nw = map.latLngToContainerPoint(b.getNorthWest());
                const se = map.latLngToContainerPoint(b.getSouthEast());
                return { left: rect.left + nw.x, top: rect.top + nw.y, right: rect.left + se.x, bottom: rect.top + se.y };
            });
            expect(route, "route line is drawn").not.toBeNull();
            expect(route.top).toBeGreaterThanOrEqual(cardBottom);
            expect(route.bottom).toBeLessThanOrEqual(sheetTop);
            expect(route.left).toBeGreaterThanOrEqual(0);
            expect(route.right).toBeLessThanOrEqual(viewport.width);

            await context.close();
        });
    });
}
