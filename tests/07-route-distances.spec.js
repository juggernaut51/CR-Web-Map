// Pins the walking distance between every ordered pair of buildings in the seed data.
//
// The page works out each route the same way a search does: a building's entrances (or
// its center of mass when it has none), snapped to the walkways within 150 m, inserted
// into a copy of the walkway graph, then the shortest path between the two sets of points.
// Distances are compared with tests/route-distances.json; a pair with no route is null.
//
// When routing changes on purpose, rewrite the stored file and review its diff:
//   UPDATE_ROUTE_DISTANCES=1 npx playwright test tests/07-route-distances.spec.js
const fs = require("fs");
const path = require("path");
const { test, expect } = require("@playwright/test");
const { resetTestDatabase } = require("./helpers/db");
const { startServer } = require("./helpers/server");
const { installAssetMocks } = require("./helpers/assets");
const { gotoPublic } = require("./helpers/actions");

const PORT = 5307;
const EXPECTED_FILE = path.join(__dirname, "route-distances.json");
const TOLERANCE_METERS = 1;
let server;

test.beforeAll(async () => {
    const dbConfig = await resetTestDatabase();
    server = await startServer({ port: PORT, dbConfig });
});

test.afterAll(async () => {
    if (server) await server.stop();
});

/** Computes { from: { to: metres|null } } for every ordered pair of buildings, inside the page. */
async function computeRouteDistances(page) {
    return page.evaluate(async () => {
        const CR = window.CR;
        const map = window.__crMap;
        const MAX_SNAP_METERS = 150;
        const features = window.featuresFc.features;
        const walkwaysFc = await (await fetch("/api/walkways")).json();
        const items = walkwaysFc.features.concat(features);

        // Candidate points for a building, picked as the search does
        function resolveBuilding(f) {
            const p = f.properties || {};
            const targetId = p.buildingId || p._id || f.id;
            const entrances = items.filter((x) => x.properties && x.properties.type === "entrance" && (x.properties.buildingId || "") === targetId);
            if (entrances.length) return entrances.map((e) => e.geometry.coordinates);
            if (f.geometry.type === "Polygon" || f.geometry.type === "MultiPolygon") {
                return [turf.centerOfMass(f).geometry.coordinates];
            }
            if (f.geometry.type === "Point") return [f.geometry.coordinates];
            return [];
        }

        const buildings = features
            .filter((f) => f.properties && f.properties.type === "building")
            .map((f) => ({
                name: f.properties.name,
                options: resolveBuilding(f)
                    .map((c) => CR.snapToWalkways(map, walkwaysFc, c, MAX_SNAP_METERS))
                    .filter(Boolean)
                    .map((s) => s.coord)
            }))
            .sort((a, b) => a.name.localeCompare(b.name));

        const baseGraph = CR.buildWalkwayGraph(map, walkwaysFc);
        const result = {};
        buildings.forEach((from) => {
            result[from.name] = {};
            buildings.forEach((to) => {
                if (to === from) return;
                const graph = CR.cloneGraph(baseGraph);
                const insert = (options) => options
                    .map((c) => CR.insertPointIntoGraph(map, graph, c, MAX_SNAP_METERS))
                    .filter(Boolean)
                    .map((info) => info.nodeIndex);
                const starts = insert(from.options);
                const ends = insert(to.options);
                const route = starts.length && ends.length ? CR.dijkstraShortestPath(graph, starts, ends) : null;
                result[from.name][to.name] = route ? Math.round(route.distanceKm * 10000) / 10 : null;
            });
        });
        return result;
    });
}

/** Lists every pair that is missing, extra, gained or lost a route, or moved by more than the tolerance. */
function diffDistances(expected, actual) {
    const lines = [];
    const fromNames = new Set([...Object.keys(expected), ...Object.keys(actual)]);
    [...fromNames].sort().forEach((from) => {
        const exp = expected[from] || {};
        const act = actual[from] || {};
        const toNames = new Set([...Object.keys(exp), ...Object.keys(act)]);
        [...toNames].sort().forEach((to) => {
            const pair = `${from} -> ${to}`;
            if (!(to in act)) lines.push(`${pair}: missing (expected ${exp[to]})`);
            else if (!(to in exp)) lines.push(`${pair}: extra (got ${act[to]})`);
            else if (exp[to] === null && act[to] !== null) lines.push(`${pair}: gained a route (got ${act[to]} m)`);
            else if (exp[to] !== null && act[to] === null) lines.push(`${pair}: lost its route (expected ${exp[to]} m)`);
            else if (exp[to] !== null && Math.abs(exp[to] - act[to]) > TOLERANCE_METERS) {
                lines.push(`${pair}: expected ${exp[to]} m, got ${act[to]} m`);
            }
        });
    });
    return lines;
}

test("every building-to-building route distance matches the stored values", async ({ browser }) => {
    const context = await browser.newContext();
    await installAssetMocks(context);
    const page = await context.newPage();
    await gotoPublic(page, server.baseURL);
    await page.waitForFunction(() => window.__crMap && window.featuresFc && window.CR && window.CR.dijkstraShortestPath);

    const actual = await computeRouteDistances(page);
    await context.close();

    if (process.env.UPDATE_ROUTE_DISTANCES) {
        fs.writeFileSync(EXPECTED_FILE, JSON.stringify(actual, null, 2) + "\n");
    }

    const expected = JSON.parse(fs.readFileSync(EXPECTED_FILE, "utf8"));
    const pairCount = Object.values(expected).reduce((n, row) => n + Object.keys(row).length, 0);
    expect(pairCount).toBe(650);

    const differences = diffDistances(expected, actual);
    expect(differences, `Route distances changed:\n${differences.join("\n")}\n`).toEqual([]);
});
