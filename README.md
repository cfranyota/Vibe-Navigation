# Nightdrive Nav

A Tesla-style 3D navigation prototype built on Mapbox GL JS v3 (Standard style, night lighting) with a three.js chase-cam car.

**[Download the Android app (APK)](https://github.com/cfranyota/Vibe-Navigation/releases/latest/download/VibeNavigation.apk)**: always the newest build. Open it on an Android device to install; after that the app keeps itself up to date.

**[Open the web app](https://cfranyota.github.io/Vibe-Navigation/)**: runs in the browser on an iPhone, Android phone or computer, with nothing to install. On an iPhone, tap Share → **Add to Home Screen** and it opens full screen like an app. The web app has everything except three things only the Android app can do: connect to a comma device (browsers block the comma's plain-http stream from a secure page), download offline maps, and keep GPS running with the screen off.

## Screenshots

![Driving with a comma device: openpilot's lane lines glow while it steers, the path takes your speed's colour, the car it follows has a cyan ring and radar cars in the next lanes show beside it](docs/screenshots/openpilot.jpg)

*With a comma device: openpilot's lane lines glow while it's steering, the path shows your speed (red when stopped, green at 35 mph), the car it's following gets a cyan ring, and radar cars in the next lanes show beside it.*

| | |
|:---:|:---:|
| ![Where are you going?](docs/screenshots/home.jpg) | ![Route preview with an alternate route](docs/screenshots/route-preview.jpg) |
| **Where are you going?** Search, or tap a recent place | **Route preview** with drive times and alternates |
| ![Driving at night with lane guidance](docs/screenshots/driving-night.jpg) | ![Climbing Telegraph Hill at dusk](docs/screenshots/hills-dusk.jpg) |
| **Street view at night** with lane guidance, signals and traffic | **3D hills** at dusk, Telegraph Hill |
| ![Driving in daylight](docs/screenshots/driving-day.jpg) | ![Settings](docs/screenshots/settings.jpg) |
| **Day lighting** and the next turn | **Settings**: lighting, weather, routes, map |
| ![Choosing your car](docs/screenshots/car-picker.jpg) | |
| **Pick your car** and its colour | |

## Run

```bash
npm install && npm run vendor
python3 -m http.server 8765 --bind 127.0.0.1
```

`npm run vendor` copies Mapbox GL, three.js and Capacitor into `vendor/`, so the page loads no code from a CDN.

Open http://localhost:8765 and paste a Mapbox public token (`pk.…`). It is saved in localStorage.
You can also pass it once as `?token=pk.…`.

What you need to supply:

- **A Mapbox public token** (required). The default public scopes are enough: it's used for map tiles, Directions with live traffic, Search, Isochrone and the traffic tiles.
- **Nothing for weather.** Open-Meteo needs no key. Set Weather to Clear to stop the requests.
- **A comma device running `tools/openpilot_bridge.py`** (optional). Without it, all traffic is simulated.

Run the tests with `npm test` (Node 18 or newer).

## Navigating

The app asks for your location on start. Type where you're going in **Where are you going?** (Enter takes the top match), pick a quick place, or long-press the map to drop a pin. The route first shows from high up with its time, distance and any alternates; tap **Go** (or press Enter) and the camera flies down behind the car into the street view and navigation starts. **Cancel** drops the preview. Once you're under way, the app follows your GPS. GPS gives a position about once a second, so in between the car keeps moving at your speed (openpilot's wheel speed when a comma is connected) and each new fix only nudges it, which keeps the motion smooth instead of lurching every second. **Simulate** on the trip card previews the drive along the route; **Live GPS** goes back to following you. Drag the card anywhere on the screen (by its title or the grip at its top; double-tap the grip to put it back), and tap the eye at its corner to hide it; the crossed-out eye left in its place brings it back.

- **Drive-time map**: zoom out while you're not driving a route (or while previewing one) and everywhere within 10 miles of you is coloured by how long it takes to drive there right now, with live traffic: pinkish red for 0–10 minutes, through purple, to blue for the farthest places (about 50 minutes). It refreshes every 10 minutes and as you move, needs internet, and can be turned off in Settings. Grey gaps are places with no roads, like parks.
- **Voice guidance**: spoken turn prompts from Mapbox. Mute with the speaker button or `V`.
- **Lane guidance**: lane arrows under the turn banner as a turn gets close, plus a "Then" icon when two turns come back to back.
- **Live traffic**: routes and arrival times use current traffic. The route line turns amber or red where it's slow, the trip card shows the delay versus a typical day, and slow roads across the city are drawn on the map. Turn that off in Settings.
- **Other routes**: tap the pin button on the trip card to see alternates with their times; tap one to switch.
- **Stops and search along the route**: the Charging, Gas, Food, Coffee and Parking buttons search ahead along your route during a trip (or nearby otherwise). **Add stop** routes you through a place before your destination. Up to 8 stops.
- **Home and Work**: set them in Settings, or right-click or long-press the map and choose Save as Home/Work. They show first in the quick picks.
- **Speed warning**: the speed and limit sign turn red when you're about 5 mph (8 km/h) over.
- **Share ETA** from the trip card's ⋯ menu.
- **Settings** (gear): units, lighting (Auto follows the sun), avoid tolls, highways or ferries, traffic on the map, animated traffic cars, keep the screen on while navigating.

To change destination mid-trip, click the destination name or press `/`. If location is blocked, trips start from a demo spot in downtown San Francisco and play as a simulated drive.

## Your car

Settings → **Your car** → **Change** opens the car picker: a turntable preview (drag to spin it), 25 lookalikes of popular cars, and 13 paint colours.

| Lookalike of | Style |
| --- | --- |
| Tesla Model Y, Model 3, Model S, Model X, Cybertruck | Electric crossover, sedan, liftback, SUV, wedge truck |
| Toyota Prius, Corolla, Camry, RAV4 | Hybrid liftback, compact sedan, midsize sedan, compact SUV |
| Honda Civic, Accord | Sport compact, fastback sedan |
| Hyundai Sonata (and its twin, the Kia K5), Elantra, Ioniq 5 | Light-bar sedan, wedge sedan, electric hatch |
| Subaru Outback, Forester, Crosstrek | Lifted wagon, upright SUV, lifted hatchback |
| Ford F-150 | Full-size pickup |
| Dodge Charger | Muscle sedan |
| Ferrari 458 / F8, Ferrari Roma | Mid-engine supercar, grand tourer |
| Highlander / Telluride, Sienna / Odyssey, Wrangler / Bronco, Corvette / 911 | Three-row SUV, minivan, off-roader, sports car |

They're lookalikes built to each car's real dimensions and tuned against reference photos, not replicas: no badges or logos. Signature details include the Model Y's front light bar, the Prius's fog-lamp blades and L-shaped tail lamps, Toyota's trapezoid grilles, the Civic's decklid wing, the Accord's chrome-barred grille, the Elantra's H-shaped rear light bar, the Ioniq 5's pixel lamps and black panel, the F-150's C-clamp lamps and running boards, the Charger's hood scoop and widebody, the Ferrari's round tail lamps and triple exhaust, and the Corvette's black roof, wing and quad exhaust. Each body is lofted from about 150 cross-sections with real wheel-arch openings, glass, pillars, door shut lines, mirrors, lamps that wrap the body, turn signals, and wheels with profiled tyres, spoked rims, brake discs and calipers.

**Your own model:** **Import** takes a `.glb` (or a self-contained `.gltf`, including Draco or meshopt compression). It's stood upright, turned to point down the road, scaled to car size and saved on the device. If it drives backwards, tap **Turn around**. Imported wheels don't turn.

## Traffic

Traffic uses the same models. Each time a car comes back into view it's a different model in a different colour, picked roughly in proportion to what's on US roads (lots of RAV4s, F-150s and Camrys, the odd Ferrari), with the shade of each paint varied a little.

Traffic follows the rules of the road:

- **Lanes.** Freeways, ramps, divided highways and one-way streets carry traffic in your direction only, across several lanes. Oncoming cars appear only on two-way roads, on the other side of the centre line.
- **Keep right except to pass.** Slower cars use the right lane; cars pass on the left, then move back right.
- **Signals and lane changes.** Cars signal before changing lanes and only move into a gap. They don't change lanes near lights or junctions, and they merge early where a lane ends.
- **Turns.** Cars turn right only from the right lane and left only from the left lane. Left turns yield to oncoming traffic.
- **Where your route turns, traffic doesn't have to.** At each junction where the route leaves the road, cars in the turning lane may follow you round the corner. Cars in other lanes carry straight on down the road they're on (or turn the other way from the lane on that side). Oncoming cars crossing the junction wait while you're in it.
- **Speed and lights.** Nobody exceeds the speed limit. Cars stop for red lights and keep a safe following distance.
- **Stop and yield signs.** Where Directions marks a stop sign on your approach, cars heading your way (and your car in a simulated drive) come to a full stop at the line, wait a moment, then go. At a yield sign they slow right down.

### How busy traffic is

How many cars there are, how close they follow and how fast they go comes from Mapbox's live traffic data (`traffic-density.js`):

- The route is requested with `congestion_numeric`, `congestion` and `speed` annotations (live traffic, `driving-traffic` profile). Every 2 seconds the app averages the congestion over the next ~400 m of road. Where the route has no data, it reads the `mapbox-traffic-v1` tiles the map already shows around the car.
- Light traffic: a few cars, ~95 m apart in each lane, at the speed limit. Heavy or stopped traffic: many cars, about 10 m apart nose to nose, following closer and crawling. Each stretch of road gets its own speed, blended over ~120 m so cars slow down into a jam instead of jumping.
- Mapbox's average speed includes time spent waiting at lights, which the simulation already models, so it only fine-tunes the congestion level.
- With no data at all it falls back to light traffic, like before.

Tunables are in `DENSITY` at the top of `traffic-density.js` (spacing in free flow and in a jam, following gaps, the stretch of road covered, the no-data default) and in `QUALITY` in `quality.js` (most cars on screen per preset).

### comma / openpilot

The traffic simulation is kept separate from real perception (`perception.js`). If you drive with a comma device, the app can show what openpilot actually sees:

1. Put the comma and the phone or tablet running the app on the same Wi-Fi with internet. A phone hotspot works for both.
2. On the comma, turn on SSH (Settings → Network → Advanced → Enable SSH) and add your GitHub username under SSH Keys. Then SSH in from a computer, or from the phone with Termux.
3. Paste this on the comma. It downloads the bridge to `/data`, starts it, and makes it start by itself whenever the comma boots, then prints the comma's IP address:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/cfranyota/Vibe-Navigation/main/tools/install_bridge.sh | bash
   ```

   Auto-start adds one line to `/data/continue.sh` (the script that launches openpilot). It runs in the background 20 seconds after boot, so even if the bridge fails, openpilot starts as before. The original is backed up to `/data/continue.sh.vibe-backup`. Reinstalling openpilot removes the line; paste the command again. To uninstall, add `-s -- --remove` after `bash`.
4. In the app: Settings → **comma / openpilot** → **Connect**, and type the comma's IP address (also on the comma under Settings → Network → Advanced). Just the address, like `192.168.43.1`; the app adds the port and path.

The bridge reads openpilot's `radarState`, `modelV2` and `carState` and streams them at 10 Hz on port 8089, using only Python's standard library and openpilot's own `cereal`. It only reads; it never changes how openpilot drives. Its log is `/data/vibe_bridge.log`; every 10 seconds it notes what openpilot reports (lead car from the radar and from the camera, lane-line confidence), to see why something isn't shown. If the radar has no lead car but openpilot's camera clearly sees one, the bridge sends the camera's.

While the stream is live, up to two lead cars openpilot tracks are drawn as silver sedans with a cyan ring, at the distance and lateral offset it reports, and no simulated car is placed in your lane ahead. Other cars the radar sees in the lanes beside yours (openpilot's `radarTracks`, called `liveTracks` in older versions; up to 6, two lanes each side) are drawn as silver sedans without the ring. A radar object only counts as a car once it has been seen moving, so parked cars, poles and signs stay off the screen while a car that stopped next to you at a light stays on it. Lanes are measured from openpilot's planned path, so on curves a car far ahead in your own lane isn't mistaken for one beside you. The Prius's radar looks forward, so cars level with your doors or behind you don't show. Simulated cars still fill the other lanes and oncoming traffic. The status column shows "openpilot · 60 ft". If the stream pauses for 3 seconds, simulated traffic fills in quietly; after 5 seconds without data the app says the signal is lost. Between its updates (10 a second) the lines stay pinned to the road and the cars it tracks keep moving at their reported speed, so nothing steps. It reconnects by itself, and starts a fresh connection after 8 seconds of silence (a comma that drops off the network can leave the old one hanging). openpilot's lane lines are drawn on the road in cyan and the road edges in soft red, out to about 100 m, fading with openpilot's confidence and following hills; cars are drawn over them. While openpilot is steering (lane keeping, `carControl.latActive`) the lane lines glow brighter, and go back to plain when it lets go. The path openpilot plans to drive (`modelV2.position`) is drawn from your front bumper to the car ahead, or 4 car lengths when there's none. While openpilot controls your speed (`carControl.longActive`) the path takes your speed's colour, red when stopped through orange and yellow to green at 35 mph and faster; otherwise it's a faint white. While navigating, the route line is the path, so openpilot's path shows on top of it only while it controls your speed. Settings → comma / openpilot → **Show its lane lines on the road** turns them off. They come from the car's camera, so they show where the real lanes are even where the map's road is off by a GPS error. To try it without a comma: `python3 tools/openpilot_bridge.py --demo` on any computer, then connect to that computer's IP address.

The bridge speaks plain HTTP on the local network, so the Android app allows cleartext and mixed content for it.

Your car does the same in a simulated drive. It cruises in the right lane (a middle lane on big freeways) and moves over well before each exit or turn, with the blinker on. The blue route line shows which lane it will use.

One-way city streets are recognised where the route turns onto them; a one-way street the route starts on may still show oncoming cars.

## Streets

- **The road you're on** is drawn from the same lane model the cars drive on, so every car stays inside a painted lane: asphalt, dashed lane lines, a double yellow centre line on two-way roads, edge lines, curbs and sidewalks in town, and shoulders and concrete barriers on freeways and bridges. Signals get stop lines and crosswalks for both directions. The curb and sidewalk open up where side streets join.
- **Every other street** around you is drawn the same way from the map's road data, sized by the kind of road: sidewalks, curbs, asphalt, a double yellow centre line on two-way main roads, white edge lines on major roads and freeways, and dashed lane lines on multi-lane roads. It shows from street level up to about zoom 14 (online and with downloaded maps); tunnels are left out.
- **Smooth turns.** The route is smoothed before anyone drives it: corners at intersections become tight arcs and long sweeping curves lose the kinks from the map data, so cars steer through turns instead of pivoting.
- **Greenery.** Parks, lawns, gardens, woods, cemeteries and golf courses from the map data are tinted green and planted with bushes and grass tufts near the route (online and with downloaded maps), kept off the road and sidewalks.
- **Trees are switched off for now**, both the app's street trees and Mapbox's own 3D trees. The tree models are still in `scenery.js` for a later redesign: set `SHOW_TREES` to `true` there and `show3dTrees` in `app.js` to bring them back.
- **Lane arrows** are painted in each lane before junctions, from the lane data Directions gives for your approach (left, straight, right, slight and sharp turns, U-turns, and combinations), two per lane where there's room. Where the road has fewer lanes than Directions lists (a left-turn pocket on a two-way street), the leftmost lane gets the pocket's arrow too.
- **Stop lines** at stop signs, **yield teeth** at yield signs, and **railroad crossing** markings (stop line and an X in each lane) at real grade crossings. Tram and cable car tracks crossing at junctions get no railroad markings. Stop and yield signs stand on the right-hand curb.
- **Medians.** Divided roads are mapped as two one-way roads with the same name. Where the other half runs the opposite way just left of yours, the gap between them is drawn as a planted median with curbs (online map data).
- **Crosswalks** are painted as zebra stripes wherever the map has a pedestrian crossing, and **bridges** get low parapet walls, on every street around you.
- **Traffic lights** stand at every intersection the route marks as signalled, with working red, amber and green lights. In a simulated drive your car and traffic stop for red and go on green; a long red changes after a few seconds so the preview keeps moving. With live GPS the next light follows how you drive: slow down to stop for it and it turns amber, then red; drive up to it at speed, or pull away from it, and it turns green. Traffic around you obeys it too. (The app can't know the real signal timing, so it mirrors you instead.)

## Look and feel

- **Chase camera.** The camera aims a little down the road, so it swings into a bend just before the car does, and follows on a smooth spring instead of a lag. At speed it pulls back (about 1.5× further at 60 mph) to show more road. In a turn it slides toward the inside of the bend, so the car drifts toward the outside of the screen, like a game camera. Mapbox's camera can't roll, so there is no tilted horizon; that also keeps the view steady for glancing.
- **Hills.** Settings → **3D hills** (on by default, online map). Mapbox Standard's terrain normally flattens out when you zoom in to street level; with this on, the ground keeps its full height at every zoom. Roads, markings and the route line drape over it, cars sit on the road and tilt with the slope (measured under the front and rear axles), and trees, traffic lights, signs and plants stand on the ground. The elevation data is bare ground, not bridge decks, so at overpasses and tunnel portals the road can dip; car tilt is capped at 20° so nothing flips. Downloaded maps have no elevation data and stay flat.
- **Time of day.** Lighting follows the sun at your position (Settings → Lighting → Auto), or pick Night, Dusk or Day.
- **Weather.** Settings → **Weather**: Live uses [Open-Meteo](https://open-meteo.com) (free, no key) with your position rounded to about 1 km, once every 10 minutes. Rain and snow fall on the map (Mapbox's rain and snow effects) and roads look wet: darker asphalt, and at night headlights and tail lights reflect on the road, brighter when cars brake. Roads stay wet for 40 minutes after rain stops. Clear, Rain and Snow force a look.
- **Glanceable at speed.** Falling rain and snow fade out between about 18 and 36 mph and are off above that; wet roads stay. Rain and snow never darken the edges of the screen and keep the middle clear.
- **Graphics quality.** Settings → **Graphics**: Low, Medium, High, or Auto. Presets cap the frame rate (30 / 45 / 60 fps), the traffic (6 / 11 / 16 cars), the share of bushes, grass and trees, rain and snow, wet-road reflections, and the render resolution (applies the next time the app starts). Auto starts at Medium, watches the median frame time, steps down after about 18 seconds of slow frames (which also catches a phone that's heating up) and back up after 30 seconds of fast ones, and drops to Low on battery below 20%.

## Offline maps

Settings → **Downloaded states** → **Manage** downloads whole US states (OpenStreetMap data from the daily Protomaps build) for use without internet. **Map data** chooses Auto (downloaded maps when there's no connection), Online or Downloaded.

Downloads run in the background: they keep going with the screen off or another app open, show progress in a notification with a Cancel button, survive a dropped connection (they wait and pick up where they left off), and resume after the app is closed or the tablet restarts. Android 13 and later asks once to allow the notification; downloads work either way.

## Android app

The app is wrapped with Capacitor 7 in `android/`. The web files are copied into it by `npm run sync`.

**Build the APK**

```bash
export PATH="$HOME/.local/node/bin:$PATH" JAVA_HOME="$HOME/.local/jdk21" ANDROID_HOME="$HOME/Library/Android/sdk"
npm run apk
```

The result is `NightdriveNav-debug.apk` in the project folder. (Gradle builds into `~/.cache/nightdrive-nav-build`, outside iCloud Drive, whose sync otherwise leaves duplicate files that break the build.) That is a debug build, which any Android device will install from a file once "Install unknown apps" is allowed for the app that opens it.

**Install on a tablet over USB** (Developer options → USB debugging on):

```bash
~/Library/Android/sdk/platform-tools/adb install -r NightdriveNav-debug.apk
```

**What the Android build adds**

- Location permission; Android asks the first time the app uses GPS.
- Native plugins, used in place of browser features the WebView lacks: `@capacitor-community/text-to-speech` (voice guidance), `@capacitor-community/keep-awake` (screen on while navigating), `@capacitor/share` (share ETA), `@capacitor/app` (back button closes panels; with nothing open it sends the app to the background instead of quitting).
- Full-screen dark theme with the system bars hidden (swipe from an edge to show them), a dark launch screen and a navigation-arrow icon.
- Mapbox token: entered once on first launch and kept in the app's storage. If the token has URL restrictions, allow `https://localhost`, which is the app's origin.

**Toolchain on this Mac:** Node.js 26 in `~/.local/node`, Temurin Java 21 in `~/.local/jdk21`, and the existing Android SDK (platform 35). Homebrew no longer has prebuilt packages for Intel Macs, so these came from nodejs.org and adoptium.net.

To debug the app on a device, open `chrome://inspect` in desktop Chrome while it's connected.

## Updates

The Android app updates itself from this repository's GitHub releases. Every push to `main` runs `.github/workflows/release.yml`, which builds the APK and publishes it as release `build-N` (N is the number of commits, which is also the app's version code).

The app checks for a newer release when it starts, every four hours and when you come back to it. With **Settings → Install updates automatically** on (the default) it downloads the new build and installs it, but not during a drive: it waits until the trip ends. **Check for updates** in the same section checks right away and shows the build you're on.

- The first update shows Android's own **Update** screen (and, once, a switch to allow installs from this app). After that, updates install without a tap on Android 12 and later, and the app reopens on the new version.
- Releases must be signed with the same key as the installed app. The workflow uses the `DEBUG_KEYSTORE_B64` repository secret, the base64 of the `debug.keystore` the tablet's copy was built with. A build signed with any other key won't install over it.

## Controls

| Input | Action |
| --- | --- |
| One-finger drag / mouse drag | Move around the map freely (Recenter brings the camera back to the car) |
| Pinch / scroll | Zoom, from street level out to about 20 miles across |
| Two-finger twist | Turn the view (around the car, or anywhere in the free map) |
| Two fingers up/down | Tilt the camera |
| Right-drag / Ctrl-drag | Turn and tilt with a mouse |
| Double-click, R | Recenter behind the car |
| C | Cycle camera: Chase, High, Orbit |
| M | Free map mode (normal Mapbox pan/rotate) |
| L | Lighting: night, dusk, dawn, day |
| Space | Pause/resume the drive |
| Arrows / WASD | Orbit and tilt |
| / | Search for a destination |
| V | Mute or unmute voice guidance |
| Right-click / long-press map | Drop a pin: route here (preview, then Go), add as a stop, save as Home/Work, or place the car here |
| Enter (previewing a route) | Go |

## Files

- `index.html`: layout and HUD markup
- `styles.css`: dashboard styling
- `app.js`: map, routing (Directions API), search (Search Box API), driving simulation, traffic, camera
- `vehicles.js`: the car catalogue, the procedural body and wheel generator, the picker's turntable preview, and `.glb` import
- `scenery.js`: trees, traffic lights, bushes and grass along the route
- `drivetime.js`: the drive-time colour map (Mapbox Isochrone API, live traffic)
- `updater.js`: checks GitHub for a newer build and installs it (native side: `android/.../update/`)
- `roads.js`: the drawn road: asphalt, lane markings, lane arrows, stop lines, medians, curbs, sidewalks, barriers, crosswalks
- `lanes.js`: the lane model (lane counts, positions, our lane plan) and the arrows, signs and medians, from Directions and map data
- `traffic-density.js`: live traffic → how many simulated cars, how far apart, how fast
- `perception.js`: openpilot telemetry (lead cars, lane lines), kept separate from the simulation
- `weather.js`: live weather (Open-Meteo) for rain, snow and wet roads
- `quality.js`: graphics presets and automatic quality
- `tools/openpilot_bridge.py`: runs on the comma device and streams openpilot's view to the app
- `test/`: tests for the lane model, road geometry, traffic density, telemetry parsing and auto quality (`npm test`)
- `offline.js`: US state list and the map style used for downloaded maps
- `android/app/src/main/java/com/nightdrive/nav/offline/`: the state downloader (background service, resumable downloads) and the local tile server
- `icon.svg`: app icon (the Android icon is the vector `android/app/src/main/res/drawable/ic_launcher_fg.xml`)
- `scripts/build.mjs`: copies libraries into `vendor/` and assembles `www/` for Capacitor
- `capacitor.config.json`, `android/`: the Android app project
