const net = require("net");
const { test, expect, chromium } = require("@playwright/test");
const { resetTestDatabase } = require("./helpers/db");
const { startServer } = require("./helpers/server");
const { loginAsAdmin } = require("./helpers/actions");

const PORT = 5310;
const YEAR = "public, max-age=31536000, immutable";
const DAY = "public, max-age=86400";

let server;
let assetVersion;

test.beforeAll(async () => {
    const dbConfig = await resetTestDatabase();
    server = await startServer({ port: PORT, dbConfig });
    const html = await (await fetch(`${server.baseURL}/`)).text();
    assetVersion = html.match(/\/static\/css\/styles\.css\?v=([^"&]+)"/)[1];
});

test.afterAll(async () => {
    if (server) await server.stop();
});

/**
 * Returns the method, path and status of every request the server logged after `from`
 * characters of its output, in the order they arrived.
 * @param {number} from
 * @returns {string[]}
 */
function loggedRequestsSince(from) {
    const lines = [];
    const re = /"(\w+) (\S+) HTTP\/[\d.]+" (\d+)/g;
    let m;
    const output = server.getOutput().slice(from);
    while ((m = re.exec(output))) lines.push(`${m[1]} ${m[2]} ${m[3]}`);
    return lines;
}

/**
 * Returns a local port that nothing is listening on.
 * @returns {Promise<number>}
 */
function unusedPort() {
    return new Promise((resolve, reject) => {
        const probe = net.createServer();
        probe.once("error", reject);
        probe.listen(0, "127.0.0.1", () => {
            const { port } = probe.address();
            probe.close(() => resolve(port));
        });
    });
}

test.describe("caching of site files", () => {
    test("every /vendor URL on / and /admin carries the same ?v= as /static", async ({ context }) => {
        await loginAsAdmin(context, server.baseURL, server.adminPassword);
        for (const pagePath of ["/", "/admin"]) {
            const html = await (await context.request.get(`${server.baseURL}${pagePath}`)).text();
            const vendorUrls = [...html.matchAll(/(?:href|src)="(\/vendor\/[^"]*)"/g)].map((m) => m[1]);
            expect(vendorUrls.length).toBeGreaterThan(0);
            for (const url of vendorUrls) expect(url).toMatch(new RegExp(`\\?v=${assetVersion}$`));
        }
    });

    test("versioned /static and /vendor files are cached for a year, unversioned ones for a day", async ({ request }) => {
        const cases = [
            [`/static/css/styles.css?v=${assetVersion}`, YEAR],
            [`/vendor/leaflet/leaflet.js?v=${assetVersion}`, YEAR],
            ["/static/css/styles.css", DAY],
            ["/vendor/leaflet/leaflet.js", DAY],
            ["/vendor/lato/files/lato-latin-400-normal.woff2", DAY],
            ["/vendor/leaflet/images/layers.png", DAY]
        ];
        for (const [url, expected] of cases) {
            const res = await request.get(`${server.baseURL}${url}`);
            expect(res.status(), url).toBe(200);
            expect(res.headers()["cache-control"], url).toBe(expected);
        }
    });

    test("a second visit to / fetches no versioned file and revalidates the campus data", async () => {
        // A browser of its own, because routing requests through Playwright would turn
        // the browser's cache off. Its proxy is a local port nothing listens on, so
        // requests to the outside map hosts fail at once, while the app stays direct.
        const browser = await chromium.launch({
            proxy: { server: `http://127.0.0.1:${await unusedPort()}`, bypass: "127.0.0.1,localhost" }
        });
        try {
            const page = await browser.newPage();
            const visit = async () => {
                const walkways = page.waitForResponse((r) => r.url().endsWith("/api/walkways"));
                await page.goto(`${server.baseURL}/`);
                await walkways;
                await page.waitForTimeout(500);
            };
            await visit();

            const before = server.getOutput().length;
            await visit();

            const second = loggedRequestsSince(before);
            expect(second.filter((line) => line.includes("?v="))).toEqual([]);
            expect(second).toContain("GET /api/features 304");
            expect(second).toContain("GET /api/walkways 304");
        } finally {
            await browser.close();
        }
    });
});

test.describe("caching of campus data", () => {
    for (const endpoint of ["/api/features", "/api/walkways"]) {
        test(`${endpoint} sends an ETag and answers a repeat request with 304`, async ({ request }) => {
            const first = await request.get(`${server.baseURL}${endpoint}`);
            expect(first.status()).toBe(200);
            expect(first.headers()["cache-control"]).toBe("no-cache");
            const etag = first.headers()["etag"];
            expect(etag).toMatch(/^W\/".+"$/);

            const repeat = await request.get(`${server.baseURL}${endpoint}`, { headers: { "If-None-Match": etag } });
            expect(repeat.status()).toBe(304);
            expect(repeat.headers()["etag"]).toBe(etag);
            expect((await repeat.body()).length).toBe(0);
        });
    }

    test("right after an admin edit, /api/features answers 200 with a new ETag and the edited data", async ({ context }) => {
        await loginAsAdmin(context, server.baseURL, server.adminPassword);
        const first = await context.request.get(`${server.baseURL}/api/features`);
        const etag = first.headers()["etag"];
        const feature = (await first.json()).features.find((f) => f.properties.type === "building");
        const newName = "Renamed for the cache test";

        const save = await context.request.post(`${server.baseURL}/api/features`, {
            data: { ...feature, properties: { ...feature.properties, name: newName } }
        });
        expect(save.status()).toBe(200);

        const after = await context.request.get(`${server.baseURL}/api/features`, { headers: { "If-None-Match": etag } });
        expect(after.status()).toBe(200);
        expect(after.headers()["etag"]).toMatch(/^W\/".+"$/);
        expect(after.headers()["etag"]).not.toBe(etag);
        const edited = (await after.json()).features.find((f) => f.properties._id === feature.properties._id);
        expect(edited.properties.name).toBe(newName);
    });
});
