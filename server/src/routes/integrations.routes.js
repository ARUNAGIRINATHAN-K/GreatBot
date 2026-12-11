import express from "express";
import { requireAuth } from "../middleware/auth.js";
import {
    checkIntegrationHealth,
    disconnectIntegration,
    handleOAuthCallback,
    listUserIntegrations,
    startIntegrationConnect,
} from "../modules/integrations/integrationService.js";
import { recordActivity } from "../modules/activity/activityService.js";

const router = express.Router();

function getRequestOrigin(req) {
    const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "http").split(",")[0].trim();
    const host = String(req.headers["x-forwarded-host"] || req.get("host") || "").split(",")[0].trim();
    return host ? `${proto}://${host}` : "";
}

// OAuth callback endpoint (validated via single-use state token)
router.get("/:provider/callback", async (req, res) => {
    try {
        const originUrl = getRequestOrigin(req);
        await handleOAuthCallback({
            provider: req.params.provider,
            code: String(req.query.code || ""),
            state: String(req.query.state || ""),
            originUrl,
        });
        return res.redirect("/integrations?connected=1");
    } catch (err) {
        return res.redirect(`/integrations?error=${encodeURIComponent(err.message)}`);
    }
});

router.use(requireAuth);

router.get("/", async (req, res, next) => {
    try {
        const integrations = await listUserIntegrations(req.user.id);
        return res.json({ integrations });
    } catch (err) {
        return next(err);
    }
});

router.post("/:provider/connect", async (req, res, next) => {
    try {
        const originUrl = getRequestOrigin(req);
        const result = await startIntegrationConnect({
            userId: req.user.id,
            provider: req.params.provider,
            payload: req.body || {},
            originUrl,
        });
        await recordActivity({
            userId: req.user.id,
            eventType: "integration.connect_requested",
            description: `Initiated connection for ${req.params.provider} (${result.mode})`,
        });
        return res.json(result);
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
});

router.post("/:provider/test", async (req, res, next) => {
    try {
        const health = await checkIntegrationHealth(req.user.id, req.params.provider);
        return res.json({ health });
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
});

router.delete("/:provider", async (req, res, next) => {
    try {
        const integration = await disconnectIntegration(req.user.id, req.params.provider);
        await recordActivity({
            userId: req.user.id,
            eventType: "integration.disconnected",
            severity: "warning",
            description: `Disconnected integration "${req.params.provider}"`,
        });
        return res.json({ integration });
    } catch (err) {
        return res.status(400).json({ error: err.message });
    }
});

export default router;
