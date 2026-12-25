const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const session = require("express-session");
const PgStore = require("connect-pg-simple")(session);
const { pool } = require("./db");
const compression = require("compression");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const dotenv = require("dotenv");
const { readAllFeatures, upsertFeature, deleteFeatureById } = require("./store");
const { readAllWalkways, upsertWalkway, deleteWalkwayById } = require("./walkwayStore");
const { createBugReportsTable, insertBugReport, getAllBugReports, deleteBugReport } = require("./bugStore");


dotenv.config();

/**
 * Wraps an async route handler so rejected promises reach Express's error handling
 * instead of crashing the process (Express 4 does not catch async errors itself).
 * @param {Function} fn
 * @returns {import('express').RequestHandler}
 */
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/**
 * Serves files from a folder, caching them for a year when the URL carries a ?v=
 * version stamp and for a day otherwise, such as fonts that vendor stylesheets reference.
 * @param {string} root
 * @returns {import('express').RequestHandler}
 */
function versionedStatic(root) {
    const versioned = express.static(root, { maxAge: "1y", immutable: true });
    const unversioned = express.static(root, { maxAge: "1d" });
    return (req, res, next) => (req.query.v !== undefined ? versioned : unversioned)(req, res, next);
}

/**
 * Sends a JSON body with a weak ETag computed from it and Cache-Control: no-cache, so
 * browsers revalidate on every visit and get a 304 with no body when nothing changed.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {unknown} data
 */
function sendJsonWithEtag(req, res, data) {
    const body = JSON.stringify(data);
    const etag = 'W/"' + crypto.createHash("sha256").update(body).digest("base64url") + '"';
    res.setHeader("ETag", etag);
    res.setHeader("Cache-Control", "no-cache");
    const ifNoneMatch = req.get("If-None-Match");
    if (ifNoneMatch && ifNoneMatch.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag.slice(2))) {
        return res.status(304).end();
    }
    res.type("json").send(body);
}

/**
 * Serves only the listed files from a package folder under node_modules, plus every
 * file that the listed stylesheets reference with url(), such as images and fonts.
 * Anything else in the package is left unreachable.
 * @param {string} pkgDir folder under node_modules, e.g. "leaflet/dist"
 * @param {string[]} files paths relative to pkgDir
 * @returns {import('express').RequestHandler}
 */
function vendorStatic(pkgDir, files) {
    const root = path.join(__dirname, "node_modules", pkgDir);
    const allowed = new Set();
    for (const file of files) {
        allowed.add("/" + file);
        if (!file.endsWith(".css")) continue;
        const css = fs.readFileSync(path.join(root, file), "utf8");
        for (const [, ref] of css.matchAll(/url\(\s*['"]?([^'")#]+)['"]?\s*\)/g)) {
            allowed.add("/" + path.posix.normalize(path.posix.join(path.posix.dirname(file), ref)));
        }
    }
    const serve = versionedStatic(root);
    return (req, res, next) => (allowed.has(req.path) ? serve(req, res, next) : next());
}

/**
 * Initializes and configures the Express application.
 * @returns {import('express').Express} Configured Express app instance.
 */
function createApp() {
    const app = express();

    app.set("view engine", "ejs");
    app.set("views", path.join(__dirname, "views"));
    app.set("trust proxy", 1);
    app.disable("etag"); // force fresh responses

    app.locals.assetVersion = process.env.RAILWAY_GIT_COMMIT_SHA
        ? process.env.RAILWAY_GIT_COMMIT_SHA.slice(0, 8)
        : String(Date.now());

    app.use(
        helmet({
            referrerPolicy: {
                policy: "strict-origin-when-cross-origin",
            },

            contentSecurityPolicy: {
                useDefaults: true,
                directives: {
                    "default-src": ["'self'"],
                    "img-src": [
                        "'self'",
                        "data:",
                        "https://www.redwoods.edu",
                        "https://*.tile.openstreetmap.org",
                        "https://server.arcgisonline.com"
                    ],
                    "script-src": [
                        "'self'"
                    ],
                    "style-src": [
                    "'self'",
                    "'unsafe-inline'"
                    ],
                    "font-src": [
                        "'self'"
                    ],
                    "connect-src": ["'self'"],
                    "frame-src": ["'self'"]
                }
            }
        })
    );
    app.use(compression());
    app.use(morgan("combined"));
    app.use(express.json({ limit: "2mb" }));
    app.use(express.urlencoded({ extended: true }));
    // Registered before the session middleware so health checks never create a session.
    app.get("/healthz", handleHealthz);
    app.use(
        session({
            secret: process.env.SESSION_SECRET,
            resave: false,
            saveUninitialized: false,
            store: new PgStore({
                pool,
                tableName: "session",
                createTableIfMissing: true
            }),
            cookie: {
                sameSite: "lax",
                maxAge: Number(process.env.SESSION_COOKIE_MS || 1000 * 60 * 60 * 24 * 7), // default 7 days
                httpOnly: true,
                secure: process.env.COOKIE_SECURE === "false" ? false : true
            }
        })
    );
    app.use(flash);

    app.use("/static", versionedStatic(path.join(__dirname, "public")));
    app.use("/vendor/leaflet", vendorStatic("leaflet/dist", [
        "leaflet.css",
        "leaflet.js",
        "images/marker-icon-2x.png",
        "images/marker-shadow.png"
    ]));
    app.use("/vendor/leaflet-draw", vendorStatic("leaflet-draw/dist", ["leaflet.draw.css", "leaflet.draw.js"]));
    app.use("/vendor/leaflet-path-drag", vendorStatic("leaflet-path-drag/dist", ["L.Path.Drag.js"]));
    app.use("/vendor/turf", vendorStatic("@turf/turf", ["turf.min.js"]));
    app.use("/vendor/lato", vendorStatic("@fontsource/lato", ["400.css", "700.css"]));
    app.use("/vendor/merriweather", vendorStatic("@fontsource/merriweather", ["700.css"]));

    const loginLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        max: 10,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: "Too many login attempts. Please try again in 15 minutes." }
    });

    const bugLimiter = rateLimit({
        windowMs: 60 * 1000,
        max: 5,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: "Too many bug reports submitted. Please wait before trying again." }
    });

    app.get("/", handleHome);
    app.get("/admin", requireAuthPage, handleAdmin);
    app.post("/login", loginLimiter, handleLogin);
    app.post("/logout", handleLogout);

    app.get("/api/features", asyncHandler(apiGetFeatures));
    app.post("/api/features", requireAuth, asyncHandler(apiCreateOrUpdateFeature));
    app.delete("/api/features/:id", requireAuth, asyncHandler(apiDeleteFeature));

    app.get("/api/walkways", asyncHandler(async (req, res) => {
        const features = await readAllWalkways();
        sendJsonWithEtag(req, res, { type: "FeatureCollection", features });
    }));
    app.post("/api/walkways", requireAuth, asyncHandler(async (req, res) => {
        const saved = await upsertWalkway(req.body);
        res.json(saved);
    }));
    app.delete("/api/walkways/:id", requireAuth, asyncHandler(async (req, res) => {
        await deleteWalkwayById(req.params.id);
        res.json({ ok: true });
    }));

    app.post("/api/bugs", bugLimiter, asyncHandler(async (req, res) => {
        const { description, zoom, lat, lng } = req.body;
        if (!description || typeof description !== "string" || description.trim().length === 0 || description.length > 1000) {
            return res.status(400).json({ error: "Description must be between 1 and 1000 characters." });
        }
        const report = await insertBugReport({ description: description.trim(), zoom, lat, lng });
        await notifyDiscord(report);
        res.json({ ok: true });
    }));

    app.get("/api/bugs", requireAuth, asyncHandler(async (_req, res) => {
        const reports = await getAllBugReports();
        res.json(reports);
    }));

    app.delete("/api/bugs/:id", requireAuth, asyncHandler(async (req, res) => {
        await deleteBugReport(req.params.id);
        res.json({ ok: true });
    }));

    app.use(handleNotFound);
    app.use(handleError);

    return app;
}

/**
 * Reports whether the server can reach the database, for uptime checks.
 * @param {import('express').Request} _req
 * @param {import('express').Response} res
 */
async function handleHealthz(_req, res) {
    res.setHeader("Cache-Control", "no-store");
    let timer;
    try {
        await Promise.race([
            pool.query("SELECT 1"),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error("Health check timed out")), 3000);
            })
        ]);
        res.json({ ok: true });
    } catch (err) {
        console.error("Health check failed:", err.message);
        res.status(503).json({ ok: false });
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Renders the public map view.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
function handleHome(req, res) {
    res.setHeader("Cache-Control", "no-store");
    const messages = { success: req.flash("success"), error: req.flash("error") };
    res.render("map", { isAdmin: !!req.session.isAdmin, messages });
}

/**
 * Renders the admin editor view.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
function handleAdmin(req, res) {
    res.setHeader("Cache-Control", "no-store");
    const messages = { success: req.flash("success"), error: req.flash("error") };
    res.render("admin", { isAdmin: !!req.session.isAdmin, messages });
}

/**
 * Authenticates a user using a shared admin password.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
function handleLogin(req, res) {
    const { password } = req.body;
    if (process.env.ADMIN_PASSWORD === password) {
        req.session.regenerate((err) => {
            if (err) {
                console.error("Session regenerate failed", err);
                req.flash("error", "Login failed. Please try again.");
                return res.redirect("/");
            }
            req.session.isAdmin = true;
            req.session.save((saveErr) => {
                if (saveErr) {
                    console.error("Session save failed", saveErr);
                    req.flash("error", "Login failed. Please try again.");
                    return res.redirect("/");
                }
                req.flash("success", "Logged in.");
                res.redirect("/admin");
            });
        });
    } else {
        req.flash("error", "Invalid password.");
        res.redirect("/");
    }
}

/**
 * Logs out the current session.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
function handleLogout(req, res) {
    req.session.isAdmin = false;
    req.flash("success", "Logged out.");
    res.redirect("/");
}

/**
 * Express middleware that adds req.flash for one-time messages kept in the session.
 * req.flash(type, message) stores a message; req.flash(type) returns and clears the
 * stored messages of that type. Reading never touches the session when there are no
 * messages, so a visit without any doesn't create or save a session.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function flash(req, res, next) {
    req.flash = (type, message) => {
        if (message !== undefined) {
            const stored = req.session.flash || (req.session.flash = {});
            (stored[type] = stored[type] || []).push(message);
            return stored[type].length;
        }
        const stored = req.session.flash;
        if (!stored || !stored[type]) return [];
        const messages = stored[type];
        delete stored[type];
        if (Object.keys(stored).length === 0) delete req.session.flash;
        return messages;
    };
    next();
}

/**
 * Express middleware that ensures the user is authenticated.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function requireAuth(req, res, next) {
    if (req.session?.isAdmin) return next();
    return res.status(401).json({ error: "Unauthorized" });
}

/**
 * Express middleware that ensures the user is authenticated before rendering
 * an HTML page. Unlike requireAuth, redirects to the home page with a flash
 * message instead of returning JSON.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
function requireAuthPage(req, res, next) {
    if (req.session?.isAdmin) return next();
    req.flash("error", "Please log in.");
    return res.redirect("/");
}

/**
 * Returns all stored GeoJSON features.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
async function apiGetFeatures(req, res) {
    const features = await readAllFeatures();
    sendJsonWithEtag(req, res, { type: "FeatureCollection", features });
}

/**
 * Creates or updates a GeoJSON feature.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
async function apiCreateOrUpdateFeature(req, res) {
    const feature = req.body;
    const saved = await upsertFeature(feature);
    res.json(saved);
}

/**
 * Deletes a feature by id.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
async function apiDeleteFeature(req, res) {
    await deleteFeatureById(req.params.id);
    res.json({ ok: true });
}

/**
 * Handles 404 responses.
 * @param {import('express').Request} _req
 * @param {import('express').Response} res
 */

async function notifyDiscord(report) {
    const url = process.env.DISCORD_WEBHOOK_URL;
    if (!url) return;
    const body = {
        embeds: [{
            title: "🐛 New Bug Report",
            color: 0x8e001c,
            fields: [
                { name: "Description", value: report.description || "No description" },
                { name: "Location", value: `Lat: ${report.lat}, Lng: ${report.lng}`, inline: true },
                { name: "Zoom", value: String(report.zoom), inline: true },
                { name: "Time", value: new Date(report.reported_at).toLocaleString() }
            ]
        }]
    };
    try {
        await fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body)
        });
    } catch (err) {
        console.error("Discord webhook error:", err);
    }
}
function handleNotFound(_req, res) {
    res.status(404).render("404", { isAdmin: false, messages: {} });
}

/**
 * Global error handler.
 * @param {Error} err
 * @param {import('express').Request} _req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} _next
 */
function handleError(err, _req, res, _next) {
    console.error(err);
    res.status(500).json({ error: "Internal Server Error" });
}

/**
 * Verifies required secrets are set, exiting the process with a clear
 * message if any are missing. Must run before the server starts listening.
 */
function ensureRequiredSecrets() {
    for (const name of ["ADMIN_PASSWORD", "SESSION_SECRET"]) {
        if (!process.env[name]) {
            console.error(`Missing required environment variable: ${name}. Set it before starting the server.`);
            process.exit(1);
        }
    }
}

ensureRequiredSecrets();

const port = process.env.PORT || 5000;
createBugReportsTable()
    .then(() => createApp().listen(port, () => {
        console.log(`CR WebApp listening on http://localhost:${port}`);
    }))
    .catch(err => {
        console.error("Failed to initialize database:", err);
        process.exit(1);
    });
