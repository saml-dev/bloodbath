import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// Copies the Pocket Island 3D static site verbatim into Cloudflare Workers Static Assets
// (.cloudflare/output/v1/workers/default/assets) so all static files are served FREE at the edge.
function copyWebAssets() {
  return {
    name: "copy-web-static-assets",
    apply: "build" as const,
    closeBundle() {
      const root = process.cwd();
      const webDir = resolve(root, "web");
      const assetsDir = resolve(root, ".cloudflare/output/v1/workers/default/assets");
      rmSync(assetsDir, { recursive: true, force: true });
      mkdirSync(assetsDir, { recursive: true });

      const entries = [
        "index.html",
        "favicon.svg",
        "favicon-32.png",
        "favicon.ico",
        "apple-touch-icon.png",
        "og-card.png",
        "civ.wasm",
        "styles/game.css",
        "js/app-3d.js",
        "js/wasm-battle-bridge.js",
        "js/engine",
        "js/models", // Recursive, including js/models/volcano-model.js
        "js/vfx",
        "js/audio/battle-audio.js",
        "js/ui",
        "sfx",
      ];
      for (const rel of entries) {
        cpSync(resolve(webDir, rel), resolve(assetsDir, rel), { recursive: true });
      }

      // Clean edge caching & security headers (static assets are served free without invoking the Worker)
      writeFileSync(
        resolve(assetsDir, "_headers"),
        [
          "/*",
          "  X-Content-Type-Options: nosniff",
          "  X-Frame-Options: DENY",
          "  Referrer-Policy: strict-origin-when-cross-origin",
          "  Permissions-Policy: camera=(), microphone=(), geolocation=()",
          "  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; media-src 'self' data:; connect-src 'self' https://cloudflareinsights.com; frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
          "/index.html",
          "  Cache-Control: no-cache",
          "/",
          "  Cache-Control: no-cache",
          "/civ.wasm",
          "  Content-Type: application/wasm",
          "  Cache-Control: public, max-age=300",
          "/js/*",
          "  Cache-Control: public, max-age=300",
          "/styles/*",
          "  Cache-Control: public, max-age=300",
          "/sfx/*",
          "  Cache-Control: public, max-age=86400",
          "",
        ].join("\n"),
      );
    },
  };
}

export default defineConfig({
  publicDir: false,
  plugins: [cloudflare(), copyWebAssets()],
});
