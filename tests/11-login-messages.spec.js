const { test, expect } = require("@playwright/test");
const { Pool } = require("pg");
const { resetTestDatabase, TEST_DB_NAME } = require("./helpers/db");
const { startServer } = require("./helpers/server");

const PORT = 5311;

let server;
let db;

test.beforeAll(async () => {
    const dbConfig = await resetTestDatabase();
    server = await startServer({ port: PORT, dbConfig });
    db = new Pool({ ...dbConfig, database: TEST_DB_NAME });
});

test.afterAll(async () => {
    if (db) await db.end();
    if (server) await server.stop();
});

/**
 * Counts the rows in the session table, which the store creates on its first write.
 * @returns {Promise<number>}
 */
async function sessionRowCount() {
    const { rows } = await db.query("SELECT to_regclass('public.session') AS t");
    if (!rows[0].t) return 0;
    return Number((await db.query("SELECT count(*) FROM session")).rows[0].count);
}

/**
 * Returns the text of every message badge on a page.
 * @param {import('@playwright/test').APIResponse} res
 * @returns {Promise<string[]>}
 */
async function badges(res) {
    const html = await res.text();
    return [...html.matchAll(/<span class="badge[^"]*">([^<]*)<\/span>/g)].map((m) => m[1]);
}

test.describe("visits without messages", () => {
    test("a first visit to / sets no cookie and stores no session", async ({ playwright }) => {
        const before = await sessionRowCount();
        for (let i = 0; i < 5; i++) {
            const client = await playwright.request.newContext();
            const res = await client.get(`${server.baseURL}/`);
            expect(res.status()).toBe(200);
            expect(res.headers()["set-cookie"]).toBeUndefined();
            await client.dispose();
        }
        expect(await sessionRowCount()).toBe(before);
    });
});

test.describe("one-time messages", () => {
    test("opening /admin logged out shows \"Please log in.\" once", async ({ request }) => {
        const admin = await request.get(`${server.baseURL}/admin`, { maxRedirects: 0 });
        expect(admin.status()).toBe(302);
        expect(admin.headers()["location"]).toBe("/");

        expect(await badges(await request.get(`${server.baseURL}/`))).toEqual(["Please log in."]);
        expect(await badges(await request.get(`${server.baseURL}/`))).toEqual([]);
    });

    test("a wrong password shows \"Invalid password.\" once", async ({ request }) => {
        const login = await request.post(`${server.baseURL}/login`, { form: { password: "wrong" }, maxRedirects: 0 });
        expect(login.status()).toBe(302);
        expect(login.headers()["location"]).toBe("/");

        expect(await badges(await request.get(`${server.baseURL}/`))).toEqual(["Invalid password."]);
        expect(await badges(await request.get(`${server.baseURL}/`))).toEqual([]);
    });

    test("logging in shows \"Logged in.\" once and logging out shows \"Logged out.\" once", async ({ request }) => {
        const login = await request.post(`${server.baseURL}/login`, {
            form: { password: server.adminPassword },
            maxRedirects: 0
        });
        expect(login.status()).toBe(302);
        expect(login.headers()["location"]).toBe("/admin");

        expect(await badges(await request.get(`${server.baseURL}/admin`))).toEqual(["Logged in."]);
        expect(await badges(await request.get(`${server.baseURL}/admin`))).toEqual([]);

        const logout = await request.post(`${server.baseURL}/logout`, { maxRedirects: 0 });
        expect(logout.status()).toBe(302);
        expect(logout.headers()["location"]).toBe("/");

        expect(await badges(await request.get(`${server.baseURL}/`))).toEqual(["Logged out."]);
        expect(await badges(await request.get(`${server.baseURL}/`))).toEqual([]);
        expect((await request.get(`${server.baseURL}/admin`, { maxRedirects: 0 })).status()).toBe(302);
    });

    test("a login whose session can't be renewed shows \"Login failed. Please try again.\" once", async ({ request, playwright }) => {
        // Another client's failed login makes sure the store has created its table.
        const other = await playwright.request.newContext();
        await other.post(`${server.baseURL}/login`, { form: { password: "wrong" }, maxRedirects: 0 });
        await other.dispose();

        // Make the store's delete fail, so renewing the session at login fails while
        // the new session that carries the message can still be saved.
        await db.query(`
            CREATE FUNCTION refuse_session_delete() RETURNS trigger LANGUAGE plpgsql AS
            $$ BEGIN RAISE EXCEPTION 'session delete refused'; END $$;
            CREATE TRIGGER refuse_session_delete BEFORE DELETE ON session
            FOR EACH STATEMENT EXECUTE FUNCTION refuse_session_delete();
        `);
        try {
            const login = await request.post(`${server.baseURL}/login`, {
                form: { password: server.adminPassword },
                maxRedirects: 0
            });
            expect(login.status()).toBe(302);
            expect(login.headers()["location"]).toBe("/");
        } finally {
            await db.query("DROP TRIGGER refuse_session_delete ON session; DROP FUNCTION refuse_session_delete();");
        }

        expect(await badges(await request.get(`${server.baseURL}/`))).toEqual(["Login failed. Please try again."]);
        expect(await badges(await request.get(`${server.baseURL}/`))).toEqual([]);
        expect((await request.get(`${server.baseURL}/admin`, { maxRedirects: 0 })).status()).toBe(302);
    });
});
