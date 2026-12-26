# BLASTGRID — WebGL2 Multiplayer Bomberman

A fast-paced 2D square-tile Bomberman arena game built with **TypeScript**, a custom **WebGL2 multi-pass shader renderer** (dynamic 2D point lighting, procedural volumetric fire/plasma blasts, radial shockwaves, bloom, GPU instanced particles), procedural **Web Audio**, and **zero-config P2P WebRTC multiplayer** designed to deploy straight onto **Vercel** with no backend database or API keys.

## Features
- **Instant Friend Invite Links (Zero-Config on Vercel)**: Click **Play vs Friend Online**, copy the generated `/?room=XXXXXX` link, and send it to a friend. Connects directly browser-to-browser via WebRTC DataChannels (with redundant MQTT + Nostr signaling relays and an automatic same-browser fast path for local tab testing).
- **Classic Tile-Grid Bomberman Mechanics**:
  - Symmetric 13×11 grid with indestructible pillars, wooden crates, and 2-hit armored stone crates.
  - Corner-assist sliding around pillars, bomb pass-through grace, domino chain reactions, and Sudden Death shrinking steel walls.
- **6 Explosive Power-Ups**:
  - **+1 Bomb** — Place more simultaneous bombs (up to 8).
  - **Larger Blast** — Extend explosion reach along rows & columns (up to 9 tiles).
  - **Power Flame (Stronger Blast)** — Superheated violet plasma blast that one-shots armored crates and pierces right through soft crates!
  - **Turbo Fuse (Faster Blast)** — Shortens bomb fuse time and snaps blast waves faster.
  - **Swift Boots** — Faster movement across tiles.
  - **Bomb Kick** — Walk into a bomb to slide it down a corridor.
- **3 Game Modes & 3 Arenas**:
  - **Online 1v1** (Send Link + 1-click Instant Rematch)
  - **Solo vs AI Bot** (Chill / Sharp / Ruthless tactical AI)
  - **Local 2-Player** (Same keyboard: `WASD + Space` vs `Arrows + Enter`)
  - Arenas: **Classic Grid**, **Iron Fortress**, **Hyper Blitz**

## Local Development
```bash
npm install
npm run dev
```

## Run Tests & Production Build
```bash
npm test
npm run build
```

## Deploy to Vercel (Free, Zero Config)
### Option 1: Vercel CLI
```bash
npx vercel
```
Follow the prompts — Vercel automatically detects Vite and `vercel.json`. Share your live `https://<your-app>.vercel.app` link and send room links to friends!

### Option 2: GitHub + Vercel Dashboard
1. Push this folder to a GitHub repository.
2. Import the repository at [vercel.com/new](https://vercel.com/new).
3. Click **Deploy** (Build Command: `npm run build`, Output Directory: `dist`).
