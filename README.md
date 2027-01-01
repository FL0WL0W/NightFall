# NightFall

[Play NightFall in your browser](https://fl0wl0w.github.io/NightFall/)

A JavaScript port of the NightFall prototypes. Play solo, host a WebRTC co-op session with friends, or connect to a dedicated server. Each session supports up to 16 survivors. The browser and Node.js run the same simulation.

## Run

Use Node.js 22 or later. From this directory, run

```sh
npm ci
npm start
```

Open [localhost on port 9050](http://localhost:9050) in a desktop browser. Use **Single player** for a private world, **Host game** or **Join game** for WebRTC, or **Join dedicated server** to play on the shared Node instance. On a trusted LAN, other players can open the host's LAN address on port 9050. The default bind address is `0.0.0.0`. For a local-only game use `HOST=127.0.0.1 npm start`. Set `PORT` to change the port.

The dedicated server offers one shared world with no accounts or persistence. Leaving discards your character. The world resets when the last player leaves. This setup is intended for local play and trusted networks. For HTTPS hosting, forward HTTP and WebSocket upgrades at `/play` through the same host, preserving the Host header. The browser selects WSS on HTTPS pages.

## Connect with codes

1. The host chooses **Host game** and **Create invite**. On a shared network the host can check **Local network only** first. Copy the invite to one friend through a private channel.
2. The friend chooses **Join game**, pastes the invite and clicks **Create reply**. They copy the reply back to the host. Both players keep their windows open.
3. The host pastes the reply and clicks **Connect guest**. Once connected, the host chooses **Start game** or **Invite another**. Each guest needs a fresh invite. During play the host can use **Esc → Invite player**.
4. Use **Esc → Leave game** to disconnect. Leaving as host ends the session for everyone. There is no host migration or saving.

Codes are compressed WebRTC descriptions and usually contain hundreds of characters. Each pair belongs to one live connection. They may reveal network addresses. Share them only with trusted friends. If Copy is unavailable, select the full text and use the keyboard shortcut. For a failed handshake, exchange fresh codes.

There is no matchmaking or room directory. Pasting codes performs [WebRTC signaling](https://webrtc.org/getting-started/peer-connections). Internet mode contacts Google STUN to discover network addresses. Local network only skips that lookup. Some firewalls or NAT combinations prevent direct connections. No [TURN relay](https://webrtc.org/getting-started/turn-server) is configured. Use a reachable dedicated server in that case. Keep the host tab active to avoid browser throttling. The host controls the simulation and can modify it.

## Static hosting

Run `npm run build:pages` to create `dist/` containing the entry page, client, shared simulation and assets. Serve this directory over HTTPS or localhost. It works under a repository subpath such as `/NightFall/`. The local build leaves the site unchanged. Pushing to `main` runs the Node tests and deploys the static build to GitHub Pages through [Publish NightFall](.github/workflows/pages.yml). Single player and WebRTC both run without Node on the host site. The dedicated option appears only when the Node app serves the page. Use an HTTP server for local testing because module workers cannot load reliably from a file URL.

## Play

You start near a campfire with a Desert Eagle. Walkers arrive after a short delay. There is no friendly fire. Collect dropped ammo with the desired gun equipped. Death returns you to camp after four seconds. Menus leave the world running. The two green crosshair marks show the weapon’s actual spread at the cursor distance. They turn orange when a crate or walker intersects the barrel.

| Control | Action |
| --- | --- |
| WASD | Move |
| Mouse and left click | Aim and fire. Hold for the AK-47. The M16 fires a three-round burst. |
| F / R | Pick up nearby gear / reload |
| E | Inventory. Click an item, then a slot to swap, the same slot to equip, or outside to drop. |
| 1–9, 0 / Q | Select any of the ten slots / return to previous weapon |
| L | Tune the lighting locally while playing |
| M / Esc | Toggle sound / close a panel or open the game menu |

## Source and port choices

The archive contained several separate experiments. This combines the playable portions into a shared world.

- **C#3** supplied the 50,000-pixel-square grass map, mouse aim, movement, ten slots, walkers and nearest-hit 2,205-pixel rays. The Desert Eagle sprites, sounds and grass were extracted from the NFF files.
- **C#5** supplied the original title artwork, head, floor, rifle and pistol sounds and weapon behavior. The Colt, AK-47, M16 and shotgun use the older magazine sizes and firing patterns. Some timings, damage values and ammo replenishment were chosen for co-op.
- **C#6** supplied the Deni body parts, Clutch limb layout, lighting algorithm and the concept of per-player commands and snapshots. The original network client displayed a test square. The port replaces client-reported positions with server-simulated movement.
- The loose NightFall sprites supply the walker, camp props and several weapons. The M16 uses the M4 artwork. Missing effects reuse existing weapon sounds. The rain loop is an excerpt of the GameMaker audio.
- The repeated camp layout, starter loadout, enabled enemy spawns, co-op damage rules, pickups, respawn and browser menu complete systems that were disabled, incomplete or separate. The Windows editors, older GameMaker builds, save formats and commented experiments are outside the port.

## Simulation and networking

`shared/game.js` advances at 60 Hz. Every third tick, `shared/session.js` sends a snapshot with a monotonically increasing tick, the recipient's last processed input sequence, public actors, nearby loot and events, and private inventory. The server consumes at most one movement command per player per tick. Queues and message rates are bounded.

`client/timeline.js` predicts movement using the shared collision code. It restores the acknowledged server position and replays only pending inputs. It buffers about 100 ms of remote snapshots, interpolates position and shortest-path angle, and avoids blending across respawns. Under starvation the remote view freezes until another snapshot arrives.

### Shared shot checks

1. The browser sends aim, trigger state, sequence and the displayed server tick. The server binds identity to the session. It checks life, equipped slot, ammunition, cooldown, burst state and reload state.
2. After consuming a round, the server draws one spread sample per projectile. It rewinds eligible walkers to the nearest recorded tick, bounded to the last 250 ms and monotonic across inputs. The simulation derives each muzzle from the weapon mount, facing angle, sprite width and character scale. Long guns rest against the right shoulder. Aim compensates for the lateral offset to keep the center of the spread on the cursor. It checks the full barrel against cover and nearby walkers before testing the spread rays.
3. Both runtimes use `shared/shot.js` to find the first obstruction along every ray. Only the server changes health, kills or loot. The shooter receives the accepted pose, muzzle position, aim, weapon, spread samples and candidate positions. Other players receive just the visual result.
4. The shooter recomputes every target ID and endpoint to within 0.001 world pixels. Agreement on a hit flashes the crosshair. A mismatch logs the tick and sequence in the browser console. The server never waits for client approval.

This guards the authoritative state against invented hits, ammo, damage, position and extra fire requests. A modified client can still automate aim or influence the displayed tick inside the rewind window. The replay is a consistency check. It cannot establish that an untrusted client ran the check. Visual shot feedback waits for the server round trip. On each frame the flash and tracer start at the drawn muzzle, accounting for movement, interpolation and recoil. The endpoint and damage remain authoritative.

### Transports

- `client/local.js` connects the browser to `client/simulation-worker.js` through a separate MessagePort per player. Solo and WebRTC hosts run this worker. Guests send inputs directly to the host.
- `client/webrtc.js` keeps control messages and input commands on a reliable ordered channel to preserve clicks and inventory actions. Replaceable state snapshots use an unordered channel with zero retries. `client/lobby.js` handles invite exchange and session lifetime.
- `client/websocket.js` and `server/websocket.js` carry JSON for dedicated games.

Each adapter supplies `send(channel, message)` and `close()` to `Session.connect`, delivers decoded payloads to `receive`, then calls `disconnect` once. `shared/protocol.js` defines the channels and input validation. A future raw datagram adapter would need a session handshake, peer authentication, timeouts, packet sizing and reliable delivery of commands.

## Collision and light

`shared/collision.js` uses a circular actor body and axis-aligned crates. A contact returns the vector to **add** to separate the actor, plus the normal and depth. It handles coincident circles, embedded spawns and multiple contacts. Movement sweeps the circle against faces and rounded corners before sliding along the remaining tangent. The old C#6 circle distance rejection was commented out and the movement loop could re-enter a previously resolved obstacle. The port keeps sprite silhouettes for shadows independently of physics.

`client/renderer.js` draws the world, animated sprite mask and HUD using Canvas 2D. `client/lighting.js` uses WebGL 2 for the Clutch shadow algorithm. Two reusable render targets alternate between the unscaled and enlarged mask, doubling the exponent each pass. Four iterations give eight passes. Each colored light subtracts from the darkness buffer. The final pass darkens the scene with a small moonlight floor. The procedural radial falloff fits the original 400-pixel texture. Without WebGL 2 the game draws the unlit world.

## Verify

```sh
npm test
npx playwright-core install chromium
npm run test:browser
npm run test:peer
```

The Node tests include geometry, server rules, shot replay, interpolation and two real WebSocket peers. The browser check starts a temporary loopback server and Chromium, measures a WebGL pixel before, during and after a shadow, checks the moving muzzle against the tracer with 100 ms of simulated snapshot delay, then exercises two clients, movement, shooting, inventory, lighting controls and disconnect cleanup. The peer check serves the static build under a project subpath, exercises solo and crosshair spacing, then connects three Chromium contexts over WebRTC with local network codes. It covers lobby cancellation, movement, firing, unexpected tab closure, a mid-game invitation and host shutdown. It does not test connectivity between different internet providers.
