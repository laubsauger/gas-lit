# GAS-LIT — Design Brief, Core Loop & Level Plan

## 1. Design Brief
- **Player promise:** Navigate dark, absurdly unsafe multi-room facilities from Entry to Exit using a fragile open flame while fluid-simulated gasoline fumes, fans, doors, and flailing coworkers turn every step into slapstick detonation roulette.
- **Target feeling:** Knife-edge tension mixed with Jackbox dark-humor slapstick—cinematic PBR firelight & fluid explosions colliding with goofy, explosively gibbable workers.
- **Primary verb:** Carry and position your spring-physics flame hand with the mouse while moving through dark rooms.
- **Secondary verbs:** Flick mouse to fan gas / flail; Left-Click to slap doors, toggle fans, shut leak valves, or shove coworkers; Right-Click to cup/shield flame (shrink light, protect from wind) or toss it; Space to trigger Sniff/Scan vapor contour pulse; E to strike a new match.
- **5–30s loop:** Scan the air → read shifting fume currents → crack a door or flip a fan to vent a pocket → hold your flame clear of puddles and boiler burps → dash into the next room.
- **1–5m arc:** Escalate across 3 distinct floorplans (Leaky Garage → Moonshine Basement → Fireworks Storage) with new hazards (pipe leaks, cycling fans, linked ducts, burping boilers, flour sacks, pressurized propane canisters) and persistent crime-scene scars from prior runs.
- **Lose, learn, restart:** Touching an explosive pocket triggers a 3-frame anticipation freeze → high-contrast comic impact flash → real fluid-driven fireball racing across connected rooms → breakable ragdoll limbs + severed flaming hand + gib burst → 1.5s slow-mo killcam + deadpan OSHA Incident Report → instant zero-latency R / click retry (or Soot Ghost sabotage in Party Chaos mode).
- **Non-goals for this slice:** Live WebRTC/WebSocket remote networking (Party Chaos mode uses local chaotic AI coworkers + Soot Ghost rules to prove the multiplayer dynamics immediately; architecture keeps player intents cleanly separable for future netplay).

## 2. Core Loop Contract
`Player carries a live match/flame through dark rooms to reach the green Exit hatch while fluid-simulated gasoline vapor, dynamic leaks, fans, and clumsy coworkers create ignition risk; success unlocks the next facility with speed/match-efficiency awards, failure triggers an over-the-top fluid detonation, comedic gore aftermath, and instant retry.`

## 3. Level Plan (3 Modular Floorplans)
1. **Sector 01 — Leaky Garage:** Teaches gas evaporation from puddles, scanning (`Space`), cracking a swinging door to vent a hallway, and toggling an exhaust fan. First threat: hissing wall pipe + puddle bottleneck.
2. **Sector 02 — Moonshine Basement:** Introduces linked air ducts (exhausting Room A dumps fumes into Room B!), rhythmic burping boiler, and explosive flour sacks disturbed by fast movement/flailing.
3. **Sector 03 — Fireworks & Propane Vault:** Multi-path gauntlet with cycling fans, pressurized propane canisters that rocket when heated, leaky pipes with shutoff valves, and high-stakes exit vestibule.
