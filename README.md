# BLOODBATH

![BLOODBATH](./web/og-card.png)

A Pocket God–inspired 3D island sandbox powered by [Blood](https://blood-lang.org) compiled to WebAssembly.

**Play live:** https://bloodbath.saml.dev

## What's inside

- **10,000-agent Blood Wasm simulation** (`sim/src/sim.blood`): Compiles down to a ~37 KB raw / 13 KB gzipped `.wasm` binary that steps all 10,000 villagers, terrain deformation, ballistic physics, fires, freezes, tornadoes, and elemental combos in under 1 ms per tick.
- **Zero-dependency WebGL2 3D renderer** (`web/js/`): Instanced 3D islanders, procedural low-poly props, terrain shader with persistent crimson splatter stains, and 3D VFX for meteors, lightning, ice spires, wildfires, and tornadoes.
- **Procedural WebAudio synth** (`web/js/audio/battle-audio.js`): Pure Web Audio API sound effects with voice budgeting and mobile Safari playback support.
- **Cloudflare Workers + SQLite Durable Object** (`server/pocket-island-worker.ts`): Global Top-10 speedrun leaderboard and optional token-gated private metrics.

## Powers & Combos

Tap the island to unleash **Party**, **Zap**, **Meteor**, **Freeze**, **Tornado**, and **Fire**, and mix powers to trigger elemental combos (Firenado, Thunder Tornado, Blizzardnado, Volcano Eruption, Ice Shatter, Electric Tiki Rave, and Steam Quench).

## Run locally

```bash
bun run server/crowd-server.ts
```

Open `http://localhost:3456`.

## Rebuild the Blood Wasm binary

Requires the [Blood](https://github.com/anomalyco/blood) compiler:

```bash
npm run build:wasm
```

## Deploy to Cloudflare

Update `cloudflare.config.ts` with your own worker name / domain, install dev dependencies, and deploy with the Cloudflare CLI:

```bash
bun install
cf deploy
```

To enable the private `/api/metrics` endpoint, attach a `METRICS_TOKEN` secret to your Worker:

```bash
cf workers secrets update METRICS_TOKEN --worker bloodbath --type secret_text --text "$(openssl rand -hex 24)"
```

## License

MIT
