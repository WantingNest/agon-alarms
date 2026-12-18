# Agōn — Offline AI Workout Coach (PWA)

*Agōn (ἀγών) is ancient Greek for a contest or struggle — the ancient Olympic games were called agōnes. It's the root of "agony" and "protagonist".*

You type in the kind of workout you want and an AI running on your own device writes it. The app then runs the session hands-free: the timers start on their own, a beep counts down, and a voice calls out each exercise, its weight and its effort level. There's no server, no account and no internet needed after setup.

## Files

| File | What it does |
|---|---|
| `index.html` | App structure: Home, Schedule, command palette, session player, Profile |
| `style.css` | Obsidian/carbon interface, hairlines, tabular numerals, avatar motion system |
| `avatar.js` | 3D anatomical athlete: sculpting, lighting, muscle growth, exercise animation, workout highlights |
| `avatar-svg.js` | 2D fallback athlete + shared tier/look constants |
| `vendor/three.module.min.js` | Three.js r169 (MIT), cached offline by the service worker |
| `vendor/GLTFLoader.js`, `vendor/DRACOLoader.js`, `vendor/draco/` | Loaders for an optional `athlete.glb` (bundled for offline use) |
| `ai-engine.js` | On-device AI (WebLLM on WebGPU): model loading, strict-JSON generation, storage status |
| `manifest.json` | Install-to-home-screen details |
| `sw.js` | Service worker that caches everything for Airplane Mode |
| `icons/` | App icons |

---|---|
| `index.html` | App layout (Build, Workout, Profile screens) |
| `style.css` | Dark, high-contrast, thumb-friendly design |
| `app.js` | App logic: built-in AI, Smart Engine, calendar, XP & streaks, timers, beeps, voice, wake lock |
| `voice-coach.js` + `voices/` | Neural Voice Coach: the characters' recorded human voices, lines and gym-floor delivery |
| `avatar.js` | Your evolving SVG athlete and its exercise animations |
| `manifest.json` | Lets phones install it as an app |
| `sw.js` | Service worker that caches the app so it opens in Airplane Mode |
| `icons/` | Home-screen icons |

---

## 1. Run it on your computer

The app has to be opened from a local web server. Double-clicking `index.html` won't work, because browsers block service workers and modules on `file://` pages.

**Easiest option (Mac, or a Windows PC with Python installed):**

1. Open the Terminal app (on Windows, Command Prompt).
2. Type `cd ` with a space after it, drag the `agon` folder into the window, and press Enter.
3. Run: `python3 -m http.server 8000` (on Windows: `python -m http.server 8000`)
4. In **Chrome or Edge**, go to **http://localhost:8000**

**Without Python:** install Node.js, then run `npx serve` inside the folder and open the address it prints.

## 2. Put it on your phone

Phones need the app served over **HTTPS**. The free and easy way to do that:

1. Go to **https://app.netlify.com/drop** on your computer.
2. Drag the whole `agon` folder onto the page.
3. You get a link like `https://something.netlify.app`. Open that link on your phone.

(Cloudflare Pages works too: Workers & Pages → Create → Pages → Upload assets.)

### iPhone (Safari)
1. Open the link in **Safari**.
2. Tap **Share** → **Add to Home Screen** → **Add**.
3. Open Agōn from your home screen.
4. Offline AI needs WebGPU, which ships in Safari on **iOS 26 or later**. On iPhones, pick the lighter **Qwen 1.5B** model. Turn the ring/silent switch off, or beeps won't play.

### Android (Chrome)
1. Open the link in **Chrome**.
2. Tap **⋮** → **Add to Home screen** / **Install app**.
3. Open it from the home screen. Chrome on Android 12+ with a recent phone supports WebGPU.

## 3. The built-in AI

The AI installs itself the first time you open the app on Wi-Fi (a one-time download: about 1 GB on phones, 2 GB on computers). A banner on Home shows the progress; keep the app open until it finishes. After that it starts from your device every time, even in Airplane Mode.

- On mobile data, the app asks first (tap **Install now** on the Home banner).
- If the download is interrupted, tap **Try again**: it continues where it stopped.
- Phones get the lighter Qwen 1.5B model automatically; you can switch models under **+ → AI generated**.
- You can tap **Generate** while it's still installing; it waits and then writes your workout.

**Device needs WebGPU:** iPhone with iOS 26+, recent Android phones with Chrome, or Chrome/Edge on a computer. Without it, **Quick Build** still makes workouts instantly and fully offline.

## How Agōn works

**Home.** Your anatomical athlete stands on a lit platform, with readouts around it for Strength Tier, Strength Index, sessions, level ring, streak and total volume. Four regions are tracked: **Upper push**, **Upper pull**, **Core** and **Lower body**. As each region climbs through Novice → Trained → Athletic → Strong → Elite → Legend, the matching muscles visibly thicken and gain definition. At high tiers, cyan fibre lines appear.

**The + command palette**
1. **Instant AI session**: pick muscle groups, a duration from 15 to 90 minutes, and an intensity from RPE 6 to 10.
2. **Architect fresh week**: a periodized 7-day plan. Each muscle group rotates through heavy, moderate and light days, and you can add active-recovery mobility sessions on rest days. Everything lands on the schedule.
3. **Custom detailed directive**: write exact constraints, e.g. "Heavy upper pull + grip endurance, 45 mins, 90s rest on compounds, 45s on accessories".

Sessions come from the on-device AI when it's running, and otherwise from the instant **Smart Rule Engine**.

**Schedule.** A Google Calendar-style Day/Week grid from 05:00 to 23:00, with a current-time line and colour-coded blocks. Tap a block to adjust loads and rests inline, reschedule it, edit it or launch it. Tap an empty slot to create a session at that time.

**Your athlete.** A studio-lit, physically based 3D athlete (Three.js; every library file is bundled in `vendor/`, so it works fully offline). It's a sleek, minimal mannequin (smooth faceless head, simple hands and sneakers, softly blended muscles) in a clean, friendly, smooth style with six colourful outfit sets (Sunset, Ocean, Citrus, Berry, Sky, Classic) that colour the shirt, pants, sneakers, stripes and logo. It looks like an everyday athletic person: six skin tones, natural hair, soft skin shading with a gentle sheen, and a fitted T-shirt with training pants (the male athlete can also go shirtless or wear shorts). The muscle definition stays natural rather than bodybuilder-like.

**The athlete model.** The athlete is a real, rigged human mesh: `models/athlete-male.glb` and `models/athlete-female.glb`, built from the MakeHuman base mesh, skeleton and skin weights. Those assets are released under CC0 (public domain), so they're free to use in a commercial app with no attribution required (credit: the MakeHuman Community). You can choose natural or fantasy skin colours (or any colour), hair style and colour (buzz, crop, curls, ponytail, bun, long), brows, stubble or a beard, accessories (caps, beanie, headband, glasses, sunglasses, sport shades, headphones, earbuds, gold chain, smartwatch, sweatbands, lifting gloves, lifting belt, knee sleeves) in your choice of colour, and outfit colours, shirt and pants in the Avatar studio (the hanger button, top-left). Hair, brows and beards are generated on the model's own head at load time, and muscle separations are baked from the model's muscular shape target, so they deepen as you get stronger and leaner. If a model can't load, the app falls back to its built-in sculpted figure.

**Your profile.** On first launch you set up your profile: age, sex, height, weight and any physical condition or disability (knee, back or shoulder pain, wheelchair user, limited arm use, heart or lung condition, pregnancy, or other). Then you enter a fitness baseline: push-ups, squats, plank, jog time, and optionally pull-ups, best lifts, a 100 m sprint and resting heart rate. Agōn calculates your BMI, estimated body fat, training level and strength, stamina and speed scores, shapes your 3D athlete's build from them, leaves out movements that don't suit your conditions, caps effort where needed, and uses your best lifts for starting weights. Edit it any time in Profile. This isn't medical advice.

**Using your own 3D model (athlete.glb).** Put a rigged human model named `athlete.glb` next to `index.html` and the app uses it instead of the built-in body. Draco-compressed files work. It takes over everything: the workout animations, muscle growth, shorts, tendons and highlights. A free way to get one:
1. Go to mixamo.com (free Adobe account), pick a muscular character (for example "Y Bot" or any athletic character) and download it as **FBX, T-pose, without animation**.
2. Open it in Blender (free): File → Import → FBX, then File → Export → glTF 2.0, choose **glTF Binary (.glb)**, tick **Compression** for a smaller file, and name it `athlete.glb`.
3. Drop it into the app folder and upload to Netlify as usual.
Mixamo, Unreal, Unity and Blender/Rigify bone names are recognised automatically (Hips, Spine, Arm, ForeArm, UpLeg, Leg…). The model should be Y-up and face forward (+Z), which is the glTF standard. If the file is missing or can't be used, the app quietly falls back to the built-in athlete: one seamless sculpted surface with skin weights, so it bends smoothly at every joint. It's built once (a few seconds, in the background) and then cached on the device. Phones without WebGL 2 get a 2D version.

**Logo.** A weight plate drawn as an almost-closed progress ring, with an ember centre: strength and progress in one mark, with no letters.


## Using the workout player

- Your avatar performs each exercise next to the timer (press, pull, squat, hinge, core, cardio) and breathes during rest.
- For weighted sets, use **− / +** to log the weight you actually lift. Agōn remembers it for next time, and heavier weights earn more XP.
- **Every phase advances by itself.** Rep sets run for reps × your tempo (Profile → seconds per rep) plus 5 s set-up. Tap **Set complete** to finish one early.
- The voice coach counts 3-2-1 into each set, with bell-like chimes.
- **Finish** (tap twice) ends the session and opens the post-session summary: volume, XP, level-ups, region gains and records. If a tier went up, you'll see the athlete's physique change.

- **Timed sets and rests run automatically.** You never have to reset a timer.
- **Rep sets:** tap the big **✓ Set Done** button when you finish. Rest then starts on its own.
- ⏮ / ⏸ / ⏭ go back, pause and skip. During rest, **+15s** adds more rest time.
- **☀ Screen awake** keeps the screen from turning off (Wake Lock API).
- On a computer, the keyboard works too: Space = pause, Enter = set done, ← / → = back / skip.
- **Straight sets vs Circuit:** before you start, choose whether to finish every set of one exercise before moving on, or rotate through all the exercises each round.

## Updating the app

After you edit any file, change `VERSION` at the top of `sw.js` (for example to `agon-v4`) so phones pick up the new version. Downloaded AI models are kept.

## Good to know

- Speech and timers can pause while the phone is locked. That's why the Wake Lock toggle exists.
- The first AI load after opening the app takes 10–40 seconds while the model loads into the GPU.
- iPhone voices: Settings → Accessibility → Spoken Content → Voices lets you download better ones.


## Sign-in (Clerk)

Agōn can ask people to sign in once with Clerk and then remembers them on that device (it also opens offline for a remembered user).
To switch it on, open `auth-config.js` and paste your Clerk **publishable key** (Clerk Dashboard → Configure → API keys, starts with `pk_test_` or `pk_live_`). It is not a secret.
With no key, Agōn works without sign-in. In both cases people can set a username and a profile picture in Profile.
To let Clerk store real usernames, switch on **Username** in Clerk Dashboard → Configure → User & authentication; otherwise the name is kept as a display name on the account.


## Coach voices

Each coach character (Head coach, Calm mentor, Drill sergeant, Hype man, Cheer captain, Zen guide and Pro athlete) has its own human AI voice, its own lines (intro, go word, halfway and ten-second calls, set and rest lines, sign-off) and its own icon.

The voices are recorded into the app (`voices/` folder): Deepgram Aura-2 voices recorded losslessly (24 kHz WAV) through the agon-voice Cloudflare Worker (its /build page records every phrase), then tuned per character and compressed once (the drill sergeant deeper, the hype man faster and brighter, the zen guide slower and softer) with the same loudness. They play instantly, work offline and need no download, account or server.

Each line is built from short recorded phrases ("Push-ups." "Set 1 of 3." "12 reps.") in the character's voice. The app knows about 130 common exercise names; an exercise outside that list is shown on screen and the coach skips its name.

The phone's built-in robot voice is never used.

To change lines, edit `voice-coach.js`, update the phrase list the Worker serves, open the Worker's /build page, and run the downloaded agon-voices.bin through the tuning script (`server/procaura.py`).

## Coach Lab (offline sports-science coach)

Open it from the Home screen or the + menu. Everything works in Airplane Mode.

- **Fuel:** daily calories (Mifflin–St Jeor resting burn, plus today's planned training), protein, carbs, fat and water for your goal (build muscle, get stronger, lean cut, endurance). It also gives meal timing, and whole-food pre- and post-workout ideas for everything, vegetarian or vegan diets. It never sets a deficit for under-18s or in pregnancy.
- **Recover:** readiness score and per-region fatigue from your last 14 days of logged sessions. It also covers rest between sets for your goal, deload timing, sleep, and a mobility routine for your most tired muscles that you can start as a guided session.
- **Exercises:** ranked best exercises for any muscle with your saved equipment. Each comes with the biomechanical reason, a joint-safe set-up and a sets/reps/rest/RPE prescription. Moves that can aggravate a condition in your profile are flagged and ranked lower.
- **Ask:** coach chat. With the on-device AI installed, answers stream from it, grounded in your profile, equipment, targets and recent training. Without it, the built-in sports-science engine answers instantly.

The logic lives in `ai-engine.js` (`nutritionPlan`, `recoveryPlan`, `bestExercises`, `answerQuestion`, `chatStream`).
