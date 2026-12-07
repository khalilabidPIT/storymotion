/**
 * StoryMotion API request handler, independent of how it is started (tests use it on
 * an ephemeral port with an in-memory store; storymotion-api.cjs listens on 3019).
 */
const { createAuth } = require("./auth/index.cjs");
const { createRouter, sendJson } = require("./router.cjs");
const { authRoutes } = require("./routes/auth.cjs");
const { adminRoutes } = require("./routes/admin.cjs");
const { aiRoutes } = require("./routes/ai.cjs");
const { deckRoutes } = require("./routes/decks.cjs");
const { templateRoutes } = require("./routes/templates.cjs");
const { createTemplatesService } = require("./templates/service.cjs");
const { createBrowserPool } = require("./templates/capture.cjs");
const { createSlideRenderer } = require("./slide-render/index.cjs");

/**
 * `templatesImpl` (tests) replaces parts of the templates service: { readers, ai, capture,
 * browser } — see server/templates/service.cjs.
 */
function createApp({ config, store, provider, thumbnailer, aiImpl, templatesImpl = {} }) {
  const auth = createAuth({ config, store, provider });
  // Pictures of PowerPoint slides for "keep original" (007); tests inject one through aiImpl.renderer.
  const slideRenderer = (aiImpl && aiImpl.renderer) || createSlideRenderer(config.slideRender || { renderer: "none" });
  const templates = createTemplatesService({
    store,
    now: config.now || Date.now,
    browser: templatesImpl.browser !== undefined ? templatesImpl.browser : createBrowserPool(),
    ...(templatesImpl.readers ? { readers: templatesImpl.readers } : {}),
    ...(templatesImpl.ai ? { ai: templatesImpl.ai } : {}),
    ...(templatesImpl.capture ? { capture: templatesImpl.capture } : {}),
    // 012: layout libraries are built with the slide renderer and the LLM boundary, on upload.
    layouts: templatesImpl.layouts || { renderer: slideRenderer, runText: require("./rich-deck.cjs").runClaudeText, auto: true },
  });
  const router = createRouter({
    auth,
    config,
    routes: [
      // Reveals nothing about the machine or its users.
      { method: "GET", path: "/api/health", access: "public", handler: ({ res }) => sendJson(res, 200, { ok: true }) },
      ...authRoutes({ auth, provider, config }),
      ...adminRoutes({ store, auth, config }),
      ...deckRoutes({ store, config, ...(thumbnailer ? { thumbnailer } : {}) }),
      ...templateRoutes({ templates }),
      ...aiRoutes({ store, config, templates, renderer: slideRenderer, ...(aiImpl ? { impl: aiImpl } : {}) }),
    ],
  });
  return { handler: (req, res) => router.handle(req, res), routes: router.routes, auth, templates, slideRenderer };
}

module.exports = { createApp };
