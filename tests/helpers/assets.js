// Routes every external host the app's pages load (tile servers and the campus logo) to
// blank responses, so tests need no internet access. The map libraries and fonts are
// served by the app itself under /vendor.

// 1x1 transparent PNG, used for anything that just needs to decode as an image.
const BLANK_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64"
);
const BLANK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>';

// Appended to the leaflet.js the app serves so every page stashes its Leaflet map on
// window.__crMap as soon as it's constructed. It runs right after Leaflet defines L and
// before any app script, so tests can always reach the map (see helpers/draw.js).
const MAP_CAPTURE_HOOK = "\nL.Map.addInitHook(function () { window.__crMap = this; });\n";

/**
 * Installs route handlers on a browser context so every external asset the app's
 * pages reference is answered with an empty stand-in (tiles, the campus logo), and the
 * map-capture hook is appended to the app's own leaflet.js.
 * @param {import('@playwright/test').BrowserContext} context
 */
async function installAssetMocks(context) {
    await context.route(/\/vendor\/leaflet\/leaflet\.js(\?.*)?$/, async (route) => {
        const response = await route.fetch();
        const body = Buffer.concat([await response.body(), Buffer.from(MAP_CAPTURE_HOOK)]);
        return route.fulfill({ response, body });
    });

    await context.route(/^https:\/\/[a-z0-9-]+\.tile\.openstreetmap\.org\//, (route) =>
        route.fulfill({ status: 200, contentType: "image/png", body: BLANK_PNG })
    );

    await context.route("https://server.arcgisonline.com/**", (route) =>
        route.fulfill({ status: 200, contentType: "image/png", body: BLANK_PNG })
    );

    await context.route("https://www.redwoods.edu/**", (route) =>
        route.fulfill({ status: 200, contentType: "image/svg+xml", body: BLANK_SVG })
    );
}

module.exports = { installAssetMocks };
