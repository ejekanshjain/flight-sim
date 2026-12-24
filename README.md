# Flight Simulator

A flight simulator that runs in your browser. Fly sixteen real aircraft, from a Cessna to the Space Shuttle and a Black Hawk helicopter, over nine islands with twelve airports.

**Play it live: [flight-sim-ten-blue.vercel.app](https://flight-sim-ten-blue.vercel.app/)**

No download or sign-in. Fly with a keyboard, a PS5 or Xbox controller, or touch sticks on a phone or tablet held sideways.

A friend has built a VR version of the game. Play it at [flight-sim-vr.vercel.app](https://flight-sim-vr.vercel.app/), and find its source at [jkugsiya/flight-sim-vr](https://github.com/jkugsiya/flight-sim-vr).

## What You Can Do

- **Fly free:** pick an aircraft and an airport, or let the random button pick both, then start cold at the stand, lined up on the runway, or already in the air. Add a destination for a flight plan the autopilot can follow.
- **Land where you like:** the menu warns when a runway is shorter than your aircraft needs, but the choice is yours.
- **Refuel anywhere:** every airport has fuel trucks by its stands. Stop beside one with the parking brake set, and the tanks fill in about 20 seconds.
- **Fly over living cities:** five cities with their own look, skyscraper downtowns, traffic in the streets, and red beacons on the tall towers at night.
- **Build a career:** climb from Student Pilot through twelve ranks to Spacecraft Commander, with a checkride for each, and a logbook of your flight time and landings.
- **Go to space:** launch Falcon 9 by hand, chase the space station down and dock Crew Dragon, then splash down near the islands, or land the booster on a barge.
- **Take on missions:** 39 missions in eight groups, from step-by-step tutorials to dogfights, sea rescues, and a tower demolition.
- **Set the conditions:** calm, light, or strong wind. Clear, cloudy, rain, fog, or storm weather. Morning, noon, evening, or night. In free flight they move on from there: a full day passes in 48 minutes, the weather changes every few minutes, and the wind shifts. You can hold the time and the weather still in **Settings**.
- **Look around:** drag the mouse to circle the aircraft or turn your head in the cockpit, and lock the view on the runway for the turn onto final.
- **Take pictures:** photo mode freezes the flight, hides the panels, and gives you a free camera.

## The Aircraft

| Aircraft                  | Kind                  |
| ------------------------- | --------------------- |
| Cessna 172S Skyhawk       | Light trainer         |
| P-51D Mustang             | Piston fighter        |
| ATR 72-600                | Regional turboprop    |
| Airbus A321neo            | Narrow-body airliner  |
| Boeing 737 MAX 8          | Narrow-body airliner  |
| Boeing 787-9 Dreamliner   | Wide-body airliner    |
| Airbus A350               | Wide-body airliner    |
| Boeing 777-9              | Wide-body airliner    |
| Airbus BelugaXL           | Oversize freighter    |
| Antonov An-225 Mriya      | Super-heavy freighter |
| Concorde                  | Supersonic airliner   |
| F-22 Raptor               | Air combat fighter    |
| F-35A Lightning II        | Stealth fighter       |
| B-2 Spirit                | Stealth bomber        |
| Space Shuttle Orbiter     | Unpowered glider      |
| Sikorsky UH-60 Black Hawk | Helicopter            |

Passenger airliners, Concorde included, fly in the colours of 14 airlines: Air France, Air India, American, British Airways, Delta, Emirates, IndiGo, KLM, Lufthansa, Qantas, Qatar Airways, Singapore Airlines, Swiss, and United. Each flight gets one at random, or pick one under **Airline** in the menu and every airliner you fly wears it. Other traffic gets random airlines on each visit.

Each aircraft has its own engines, weight, speeds, and handling. Every one has a cockpit view and a chase view.

## Missions

| Group      | Missions | What you do                                                                                      |
| ---------- | -------- | ------------------------------------------------------------------------------------------------ |
| Tutorial   | 5        | Learn the controls, takeoff, landing, airliner startup, and the autopilot                        |
| Speed Run  | 4        | Race through rings against the clock, and down a city avenue on your side between towers         |
| Airline    | 3        | Fly passengers or an oversize cargo gate to gate on a flight plan                                |
| Challenge  | 11       | Land after engine fires, hydraulic failures, fuel leaks, storms, and fog                         |
| Bombing    | 4        | Drop bombs on a range and on targets from the B-2                                                |
| Strike     | 3        | Fire missiles and fly low under the radar                                                        |
| Air Combat | 5        | Dogfight, intercept, and escort a bomber against enemy fighters                                  |
| Helicopter | 4        | Land on a hospital roof, winch sailors off a boat, demolish a tower, and autorotate to a landing |

Each mission has a briefing and numbered steps, and earns up to 3 stars:

- **1 star:** complete every step.
- **1 star:** fly clean, with no mission warning and no stall warning above 100 ft.
- **1 star:** touch down at under half the hardest rate the mission allows, or finish with a third of the time limit to spare. A mission with neither test gives this star for a clean flight too.

Your best stars are kept in the browser.

## Career

The Career tab arranges the same 39 missions and the 7 spaceflights into ranks. A rank's flights open together, in any order. Its last flight is the checkride, which opens once the others are passed. Passing it earns the rank.

| Track      | Ranks                            | Aircraft                    |
| ---------- | -------------------------------- | --------------------------- |
| Licences   | Private Pilot, Commercial Pilot  | Cessna, P-51, A321neo       |
| Airline    | First Officer, Airline Captain   | 737, A321neo, 787, BelugaXL |
| Fighter    | Fighter Pilot, Strike Pilot, Ace | F-22, F-35                  |
| Bomber     | Bomber Pilot                     | B-2                         |
| Helicopter | Rescue Pilot                     | Black Hawk                  |
| Test Pilot | Test Pilot                       | Concorde, Space Shuttle     |
| Astronaut  | Astronaut, Spacecraft Commander  | Falcon 9, Crew Dragon       |

Commercial Pilot opens the Airline, Fighter, Bomber, and Helicopter tracks. Fighter Pilot opens Test Pilot, and Test Pilot opens the Astronaut track, flown in the Space tab's flights. Missions passed anywhere count toward the career, and every aircraft stays open in Free Flight.

## Space

The Space tab goes from the launch pad to the space station and home again. The planet is scaled down for play: 800 km in radius instead of Earth's 6,371, with the same gravity at the surface and the same air. The islands sit on its equator. The station circles 150 km up at about 2.6 km/s, once every 39 minutes.

| Flight            | What you do                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------- |
| Launch to Orbit   | Fly Falcon 9 by hand from Launch Complex 1 to an orbit with its low point above 100 km   |
| Full Mission      | Launch, chase the station down, and dock: the whole flight in one                        |
| Chase the Station | Start in a low orbit 25° behind the station, and follow the planner's burns up to it     |
| Station Approach  | Close in from 200 m out, off line and turned away, and dock                              |
| Final Approach    | Line up from 25 m and dock                                                               |
| Return Home       | Drop the trunk, burn retrograde, ride out re-entry, and splash down by the recovery ship |
| Booster Landing   | Bring a falling first stage down on the landing barge with one engine that cannot hover  |

### Launch

Falcon 9 carries real dry masses and Crew Dragon, but only as much propellant as the smaller planet needs. It lifts off at 1.5 times its weight. The first stage burns about 110 s; the second stage, lit after separation, burns in two parts: along its path until the high point of the orbit reaches 125 km, then again at that high point to raise the low point above 100 km.

A pitch guide on the display and in the view shows the angle to fly. Push the rocket through the thickest air too hard, over 45 kPa, or turn it across the airflow there, and it breaks up. The dropped stages fall on their own.

### The Chase and Docking

After Dragon separates, the planner works out each burn: round the orbit out, wait for the window, transfer up to the station's height, and match its orbit, arriving 1 km ahead. Point along the burn with 1, speed time up with the period key, and hold B to burn until the figure reaches zero. A close-in cue then brings Dragon to 200 m out on the port's line.

Near the station, Dragon's motion follows real orbital mechanics, so the orbit bends your path: drift up and you climb and fall behind; drift down and you pull ahead. The port captures Dragon at under 0.3 m/s, within 0.3 m of centre, and within 5° of straight. Faster or further off and the rings bounce apart. Over 0.6 m/s, or anywhere on the station but the port, ends the flight.

### Coming Home

The trunk must go before re-entry, and the heat shield must lead into the air. The planner times the deorbit burn and predicts the splashdown point as you burn: stop when it reaches the recovery ship. The drogue parachutes open at 5.5 km and the four mains at 2 km, in stages, for a splashdown at about 7 m/s.

The booster falls engines first. Its grid fins steer it while it falls: tilt the nose the way to go. Its single engine lifts more than the booster weighs even at its lowest throttle, so the landing burn must end just as the legs touch: under 6 m/s down and 3 m/s sideways, on the barge.

### Space Controls

| Key           | Does                                                                  | Controller                     |
| ------------- | --------------------------------------------------------------------- | ------------------------------ |
| W, S          | Throttle up, down; Dragon forward, back                               | R2, L2 (RT, LT)                |
| Z, X          | Full throttle, cut the engine                                         |                                |
| A, D, R, F    | Dragon slides left, right, up, down                                   | Left stick                     |
| ↑, ↓, ←, →    | Nose down, up, left, right                                            | Right stick                    |
| Q, E          | Roll left, right                                                      | L1, R1 (LB, RB)                |
| B             | Dragon's burn along the nose                                          | □ (X)                          |
| Space         | Next stage, drop the trunk, or open the parachutes                    | Create (View)                  |
| 1, 2, 3, 4    | Point along the planned burn, prograde, retrograde, or at the station | D-pad ↑, touchpad, D-pad ↓, R3 |
| T             | Rotation hold on or off                                               | ✕ (A)                          |
| G             | Booster legs down or up                                               | L3                             |
| Comma, period | Slow down or speed up time, up to 256 times                           | D-pad ←, →                     |
| Shift         | Fine control while held                                               | ○ (B) held                     |
| C             | Chase, docking, or ground camera                                      | △ (Y)                          |

On a touch screen the right stick turns the vehicle. The left stick slides Dragon, or works a rocket's throttle and roll, with buttons for the rest. A docking earns up to 3 stars, and so does each other flight, for doing it well.

## Flight Model

The simulator works out the forces on the aircraft many times a second, in all six directions of motion. Wings lift and stall, engines spool up and burn fuel, and landing gear compresses on touchdown. Wind and gusts push the aircraft around, and cloud, rain, and storms are bumpy.

The Black Hawk uses its own rotor model. It covers rotor speed, the ground cushion, extra lift as you pick up speed, and autorotation with the engines out. A stability system like the real helicopter's levels it and holds a hover when you let go of the keys.

The cockpit has working gauges, an autopilot with heading, navigation, level change, and vertical speed modes, approaches to every runway, with ILS at the larger airports, and ground proximity warnings.

## Controls

These are the main keys. The menu lists every control under **Controls**.

| Keys         | Plane                                                              | Helicopter                             |
| ------------ | ------------------------------------------------------------------ | -------------------------------------- |
| Arrow keys   | Pitch and roll                                                     | Tilt to fly forward, back, or sideways |
| W and S      | Throttle                                                           | Climb and descend                      |
| A and D      | Rudder                                                             | Turn on the spot                       |
| Q and E      | Trim                                                               | Set a speed to hold, down to a hover   |
| O, U, I      | Battery, fuel pumps, engines                                       | Battery, fuel pumps, engines           |
| F and V      | Flaps                                                              |                                        |
| G            | Landing gear                                                       |                                        |
| Z            | Autopilot                                                          | Autopilot                              |
| T            | Let the autopilot fly the approach                                 |                                        |
| C            | Chase or cockpit view                                              | Chase or cockpit view                  |
| Mouse drag   | Look around: circle the aircraft, or turn your head in the cockpit | Look around                            |
| Mouse wheel  | Zoom the view                                                      | Zoom the view                          |
| Double-click | Look ahead again                                                   | Look ahead again                       |
| /            | Keep the view on the runway                                        | Keep the view on the runway            |
| M            | Enlarge or hide the map                                            | Enlarge or hide the map                |
| Esc          | Pause                                                              | Pause                                  |

### PS5 and Xbox Controllers

Plug in or pair a DualSense or an Xbox controller, then press any button. They work in desktop and mobile browsers, and the touch controls hide while one is connected. Every step, hint, and help page then names that controller's buttons. Other controllers with the Xbox layout work too and show Xbox names. To pick the controls yourself, set **Controls** under **Settings**.

The sticks work like a drone controller. Hold Create (View on Xbox) to give the other buttons a second action:

| PS5      | Xbox    | Does                                                   | With Create or View held              |
| -------- | ------- | ------------------------------------------------------ | ------------------------------------- |
| L stick  | L stick | Throttle and rudder. In the helicopter, climb and turn |                                       |
| R stick  | R stick | Pitch and roll                                         |                                       |
| ✕        | A       | Fire                                                   | Reverse thrust                        |
| ○        | B       | Wheel brakes while held. In a fight, drop flares       | Parking brake                         |
| □        | X       | Landing gear                                           | Airbrake                              |
| △        | Y       | Chase or cockpit view                                  | Keep the view on the runway           |
| L1       | LB      | Flaps up                                               | Landing lights                        |
| R1       | RB      | Flaps down                                             | Pick the next approach                |
| L2       | LT      | Trim nose down                                         | Dump fuel                             |
| R2       | RT      | Trim nose up                                           | Let the autopilot fly the approach    |
| L3       | LS      | Start every engine                                     | Autothrottle                          |
| R3       | RS      | Autopilot                                              | Fly the flight plan                   |
| D-pad    | D-pad   | Look around while held                                 | Engines 1 to 4: left, up, right, down |
| Touchpad | Share   | Enlarge or hide the map                                | Level change                          |
| Create   | View    | Tap to open the bombsight                              |                                       |
| Options  | Menu    | Pause                                                  | Enlarge or hide the map               |

An Xbox controller has no touchpad, so View and Menu together work the map. Only Series controllers have a Share button, and some browsers don't report it, so level change may need the keyboard on Xbox.

An engine's button shuts it down, and on a burning engine that is already off it fires the extinguisher.

In the menus, the D-pad or left stick moves the highlight, ✕ selects, ○ goes back, and the right stick scrolls. Left and right change a highlighted list.

In Chrome and Edge the controller rumbles near a stall, with the afterburner lit, on touchdown, and in a crash.

### Touch Screens

Hold the phone or tablet sideways. The left stick works the throttle and rudder, and the right stick pitch and roll. Buttons beside the sticks change with the flight: **Start** switches on the battery, fuel pumps, and engines in one press. Drag anywhere else to look around. On phones, **Panel** shows the full instrument panel, and **Full Screen** hides the browser bars where the browser allows it.

## Run It Locally

You need [Bun](https://bun.sh/). Install the dependencies, then start the development server:

```sh
bun install
bun run dev
```

Vite prints a local address. Open it in your browser.

Other scripts:

```sh
bun run test       # flight model, mission, and orbit tests
bun run typecheck  # TypeScript check
bun run check      # Biome lint and format
bun run build      # production build into dist/
```

## How It Is Built

- **React 19** and **TypeScript** for the menus and the instrument panel.
- **three.js** with **React Three Fiber** for the 3D world, drawn from code with no model files.
- **Vite** for development and builds, and **Tailwind CSS** for styling.
- **Bun** for packages and tests, and **Biome** for linting and formatting.

The source is in six folders:

| Folder      | Contents                                                      |
| ----------- | ------------------------------------------------------------- |
| `src/sim`   | The flight model and every aircraft's data                    |
| `src/world` | The islands, airports, approaches, scenery, and weather       |
| `src/space` | The orbit, the space station, and Crew Dragon's flight        |
| `src/game`  | The pilot's controls, autopilot, missions, sound, and effects |
| `src/scene` | The 3D world, aircraft models, and camera                     |
| `src/ui`    | The menu, the instrument panel, the map, and mission cards    |

The live site deploys to [Vercel](https://vercel.com/).
