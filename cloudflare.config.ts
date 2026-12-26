import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./server/pocket-island-worker.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "bloodbath",
    compatibilityDate: "2026-12-01",
    entrypoint,
    workersDev: false,
    domains: ["bloodbath.saml.dev"],
    assets: {
      runWorkerFirst: ["/api/*"],
    },
    exports: {
      PocketIslandRoom: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      ISLAND_ROOM: bindings.durableObject({
        worker: "bloodbath",
        exportName: "PocketIslandRoom",
      }),
      ASSETS: bindings.assets(),
    },
  },
});
