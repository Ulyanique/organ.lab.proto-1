/**
 * Lighthouse CI configuration (ROADMAP 0.4) — performance and accessibility
 * budgets for the production build, checked by `scripts/lighthouse-check.mjs`.
 *
 * Only locally-served assertions make sense for this app: it is a desktop
 * instrument with no SEO surface (no crawler will ever index a patch editor),
 * and the "best practices" audits include Chrome-version noise. So the gate
 * is performance + accessibility + a few concrete metric budgets.
 *
 * Runs on Desktop preset: the app is a desktop-first tool and the mobile
 * preset's simulated throttling would measure a phone nobody uses it on.
 */
module.exports = {
  ci: {
    collect: {
      // URLs are supplied by the runner (a local static server on dist/).
      numberOfRuns: 1,
      settings: {
        preset: "desktop",
        // Keep the report small and the run fast; the gate is the scores.
        onlyCategories: ["performance", "accessibility"],
        // The engine starts on a click, so a short quiet window is fine.
        maxWaitForLoad: 20000,
        throttlingMethod: "simulate",
        skipAudits: [
          // Not applicable: no manifest-driven install prompt in an audit
          // context and no SEO/offline-indexing expectations here.
          "canonical",
          "is-crawlable",
          "robots-txt",
          "service-worker",
        ],
      },
    },
    assert: {
      assertions: {
        "categories:performance": ["error", { minScore: 0.85 }],
        "categories:accessibility": ["error", { minScore: 0.95 }],
        // Dense instrument: at 1:1 the parameter controls are 11-15 px tall
        // by design. They live inside a zoomable canvas where node scale is
        // compensated when zoomed out, and every control has a label. Kept
        // visible as a warning instead of being silently dropped.
        "target-size": ["warn", {}],
        "first-contentful-paint": ["warn", { maxNumericValue: 2000 }],
        "largest-contentful-paint": ["warn", { maxNumericValue: 2500 }],
        "total-blocking-time": ["error", { maxNumericValue: 300 }],
        "cumulative-layout-shift": ["error", { maxNumericValue: 0.1 }],
      },
    },
    upload: {
      target: "filesystem",
      outputDir: "artifacts/lighthouse",
    },
  },
};
