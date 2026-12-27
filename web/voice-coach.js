/* Agōn Neural Voice Coach — human voice recordings built into the app (100% offline).
   Every character has its own voice and its own lines. Each spoken line is built from short phrases
   ("Push-ups.", "Set 1 of 3.", "12 reps.") that were recorded ahead of time in that character's voice
   (Kokoro, Apache-2.0), so the coach plays instantly, offline, and never falls back to a robot voice.
   Packs live in voices/<pack>.json (phrase → [byte offset, length]) + voices/<pack>.mp3 (MP3 chunks back to back). */

export const EXERCISES = [
  'Push-ups', 'Knee push-ups', 'Incline push-ups', 'Decline push-ups', 'Diamond push-ups', 'Wide push-ups', 'Pike push-ups',
  'Pull-ups', 'Chin-ups', 'Assisted pull-ups', 'Inverted rows', 'Dips', 'Bench dips',
  'Squats', 'Bodyweight squats', 'Air squats', 'Jump squats', 'Goblet squats', 'Back squats', 'Front squats', 'Split squats',
  'Bulgarian split squats', 'Lunges', 'Walking lunges', 'Reverse lunges', 'Side lunges', 'Step-ups', 'Wall sit',
  'Glute bridges', 'Hip thrusts', 'Single-leg glute bridges', 'Calf raises', 'Box jumps', 'Burpees', 'Mountain climbers',
  'Jumping jacks', 'High knees', 'Butt kicks', 'Skater jumps', 'Bear crawl', 'Inchworms',
  'Plank', 'Side plank', 'Forearm plank', 'Plank shoulder taps', 'Dead bugs', 'Bird dogs', 'Crunches', 'Bicycle crunches',
  'Sit-ups', 'Leg raises', 'Hanging leg raises', 'Hanging knee raises', 'Russian twists', 'Flutter kicks', 'Hollow hold',
  'V-ups', 'Superman', 'Ab wheel rollouts', 'Pallof press',
  'Bench press', 'Barbell bench press', 'Dumbbell bench press', 'Incline bench press', 'Incline dumbbell press',
  'Overhead press', 'Dumbbell shoulder press', 'Arnold press', 'Lateral raises', 'Front raises', 'Rear delt flyes',
  'Chest flyes', 'Dumbbell flyes', 'Cable flyes',
  'Deadlifts', 'Romanian deadlifts', 'Sumo deadlifts', 'Single-leg Romanian deadlifts', 'Good mornings',
  'Barbell rows', 'Bent-over rows', 'Dumbbell rows', 'Single-arm dumbbell rows', 'Seated cable rows', 'Lat pulldowns',
  'Face pulls', 'Shrugs', 'Upright rows',
  'Bicep curls', 'Dumbbell curls', 'Barbell curls', 'Hammer curls', 'Tricep extensions', 'Overhead tricep extensions',
  'Tricep pushdowns', 'Skull crushers', 'Close-grip bench press',
  'Leg press', 'Leg extensions', 'Leg curls', 'Hamstring curls', 'Hip abduction', 'Kettlebell swings', 'Kettlebell goblet squats',
  'Farmer carry', 'Farmers walk', 'Thrusters', 'Clean and press', 'Power cleans', 'Wall balls', 'Battle ropes',
  'Rowing', 'Jump rope', 'Jogging', 'Running', 'Sprints', 'Cycling', 'Shadow boxing', 'Stretching', 'Cat-cow', "Child's pose",
  'Hip flexor stretch', 'Hamstring stretch', 'Arm circles', 'Leg swings', 'Resistance band rows', 'Band pull-aparts',
  'Superman hold', 'Y-T raises', 'Reverse snow angels', 'Floor press', 'Dumbbell floor press', 'Kettlebell halos', 'Kettlebell rows',
  'Band rows', 'Machine chest press', 'Cable woodchoppers', 'Suitcase carry', 'Dead hang', "World's greatest stretch",
  'Thoracic rotations', 'Deep squat hold', 'Marching', 'Lateral lunges', 'Single-leg deadlifts', 'Copenhagen plank', 'Nordic curls',
];

const lc = n => n.replace(/^[A-Z](?![A-Z-])/, ch => ch.toLowerCase());   // "Push-ups" → "push-ups" mid-sentence
const uc = n => n[0].toUpperCase() + n.slice(1);
/** "45 seconds", "2 minutes": how a person says a length of time. */
const dur = k => (k >= 120 && k % 60 === 0 ? `${k / 60} minutes` : `${k} seconds`);
/* ---- Characters: each has its own voice, words and attitude ---- */
export const CHARS = {
  // Head coach: an experienced strength coach. Calm authority, short coaching cues, warm but direct, like a real coach on the gym floor.
  coach: { pack: 'coach', pace: { tempo: 1.0, gap: 1.0 }, loud: 0,
    alarm: "Heads up. You're on in one minute. Time to get moving.",
    say: { name: n => `Next up, ${lc(n)}.`, sets: k => `We're doing ${k} ${k === 1 ? 'set' : 'sets'} today.`,
      setOf: (i, n) => (i === n && n > 1 ? `Last set. This is set ${i} of ${n}.` : `This is set ${i} of ${n}.`),
      reps: k => `Give me ${k} good ${k === 1 ? 'rep' : 'reps'}.`, secs: k => `Work for ${dur(k)}.`, rest: k => `Take ${dur(k)} of rest.`,
      load: (v, u) => `Grab ${v} ${u}.`, rpe: r => `Aim for an effort of ${r} out of 10.`,
      bw: 'Just your bodyweight on this one.', eachHand: "That's in each hand.", eachSide: 'Work both sides evenly.' },
    intro: ["Alright, let's get to work. I'll walk you through it.", "Good to see you. Let's make today count.", "Okay. Warm up done? Then let's get after it."],
    go: ["Let's go.", 'Go time.', 'Your set. Go.'], end: ["And that's the session. Nice work.", "That's a wrap on today. Good job."],
    halfway: ["Halfway. You're right on pace.", 'Halfway there. Keep that form tight.', "Halfway. Don't rush it."],
    ten: ['Ten seconds. Finish strong.', 'Ten seconds. Clean reps to the end.'], pause: "Take a second. I'm not going anywhere.",
    readyTail: ['Set your feet. Brace.', 'Get set. Big breath.'], setTail: ['Quality reps.', 'Control every rep.'],
    count: ['Three.', 'Two.', 'One.'], paused: 'Paused. Catch your breath.', resume: "Okay, we're back. Let's go.", stopped: 'Ending it there. We go again next time.', upgraded: "Your physique just leveled up. That's the work paying off.",
    set: ["Okay, let's own this one.", 'Smooth on the way down, strong on the way up.', "Here we go. Make every rep count.", "Lock in. You know what to do.", "Good. Same focus as last set.",
      "Don't think about the last rep. Think about this one.", 'Breathe at the top, brace before you move.', "This is the set that makes the difference.", "Stay tight. Let's see that good form.", "You've done this before. Same thing again."],
    rest: ['Good set. Shake it out.', "That's what I like to see. Breathe.", 'Nice and clean. Get your breath back.', "Solid. That's a quality set.",
      'Good. Grab some water if you need it.', "That last rep was your best one. Keep that.", 'Walk it off. Get your heart rate down.', "Nice. We'll go again in a moment."],
    done: ["That's how progress gets built. One session at a time.", 'Proud of that one. Recover well, and come back ready.', "Good work today. Eat well, sleep well, and we go again.",
      "Write that one down. That was a good day.", "Consistency like that is what changes bodies."],
    preview: ["Alright, let's get to work. I'll walk you through it.", "Okay, let's own this one.", 'Smooth on the way down, strong on the way up.', "Here we go. Make every rep count.", "Lock in. You know what to do.",
      'Good set. Shake it out.', "That's what I like to see. Breathe.", "Solid. That's a quality set.", "That's how progress gets built. One session at a time.", "Good work today. Eat well, sleep well, and we go again.",
      'Chest up, knees out, and sit between your hips.', 'Drive your elbows back and squeeze at the top.'],
    cues: { push: 'Control it down, then drive it up hard.', press: 'Ribs down, squeeze your glutes, press straight up.', pull: 'Drive your elbows back and squeeze at the top.',
      squat: 'Chest up, knees out, and sit between your hips.', hinge: 'Push your hips back. Keep that back flat.', lunge: 'Long step, and keep that front knee steady.',
      core: "Brace like someone's about to poke your stomach.", carry: 'Stand tall, shoulders back, grip it hard.', cardio: 'Find a rhythm you can hold.', mobility: "Ease into it. Don't force the stretch." } },

  // Calm mentor: patient, kind, reassuring, like a favourite teacher. Speaks softly and takes her time.
  mentor: { pack: 'mentor', pace: { tempo: 1.0, gap: 1.3 }, loud: 0,
    alarm: "Just a gentle reminder. Your next one starts in a minute.",
    say: { name: n => `Next, we'll move on to ${lc(n)}.`, sets: k => `We'll do ${k} ${k === 1 ? 'set' : 'sets'} together.`,
      setOf: (i, n) => (i === n && n > 1 ? `This is your last set, set ${i} of ${n}.` : `This is set ${i} of ${n}.`),
      reps: k => `Let's aim for ${k} ${k === 1 ? 'rep' : 'reps'}.`, secs: k => `Stay with it for ${dur(k)}.`, rest: k => `Rest for ${dur(k)}, and just breathe.`,
      load: (v, u) => `Pick up ${v} ${u}.`, rpe: r => `Work at about a ${r} out of 10.`,
      bw: 'Just your bodyweight for this one.', eachHand: "That's one in each hand.", eachSide: "We'll do both sides." },
    intro: ["Hey, it's good to see you. Let's take this one step at a time.", "Welcome back. However you're feeling today, that's okay. Let's begin."],
    go: ["Whenever you're ready.", 'In your own time.'], end: ["And that's it. You did really well today.", "That's everything for today. Well done."],
    halfway: ["You're halfway there. I can see you settling in.", 'Halfway. Nice and steady, just like that.'],
    ten: ["Just ten more seconds. You've got this.", 'Ten seconds. Stay with it.'], pause: "Take all the time you need. I'll be right here.",
    readyTail: ['No rush. Get comfortable first.', 'Find your footing, and breathe.'], setTail: ['Nice and steady.', 'Gentle and controlled.'],
    count: ['Three.', 'Two.', 'One.'], paused: "Paused. That's completely fine.", resume: "Welcome back. Let's pick up where we left off.", stopped: "That's okay. Stopping early still counts.", upgraded: "Look at that. Your body is changing, and you earned it.",
    set: ['Nice and controlled. There you go.', "You're more ready than you think.", 'Smooth and steady. Just like that.', 'Trust yourself on this one.',
      "If it feels hard, that's okay. Hard means you're growing.", 'Breathe out on the effort.', "Remember how far you've come.", 'Quality matters more than speed.'],
    rest: ['Lovely work. Let that breath out.', "Well done. Let your heart rate come back down.", "That was really good control. Take a moment.",
      'Have a sip of water, and roll your shoulders.', "You're doing better than you give yourself credit for.", 'Rest well. The next one will feel easier.'],
    done: ['You earned every bit of that.', "I'm genuinely proud of the work you put in.", "Be kind to yourself tonight. You showed up, and that matters.",
      'Get some good sleep. That is where the strength is built.'],
    preview: ["Hey, it's good to see you. Let's take this one step at a time.", 'Nice and controlled. There you go.', "You're more ready than you think.", 'Smooth and steady. Just like that.', 'Trust yourself on this one.',
      'Lovely work. Let that breath out.', "Well done. Let your heart rate come back down.", "That was really good control. Take a moment.", 'You earned every bit of that.', "I'm genuinely proud of the work you put in.",
      "Be kind to yourself tonight. You showed up, and that matters."],
    cues: { push: 'Lower slowly, then push the floor away.', press: 'Keep your ribs down, and press up nice and straight.', pull: 'Think about bringing your elbows to your back pockets.',
      squat: 'Keep your chest proud, and let your knees follow your toes.', hinge: 'Send your hips back, like closing a door behind you.', lunge: 'Take a nice long step, and keep your balance.',
      core: 'Gently brace, and keep breathing the whole time.', carry: 'Stand nice and tall, and hold on firmly.', cardio: 'Find a pace that feels comfortable.', mobility: 'Breathe into the stretch, and let it open up.' } },

  // Drill sergeant: in the spirit of David Goggins. Shouts, strict and tough, never comforts, but fired up and
  // passionate about you getting better: loud praise for hard work, instantly followed by a demand for more.
  sergeant: { pack: 'sergeant', pace: { tempo: 1.0, gap: 1.2 }, loud: 1,
    alarm: "On your feet! One minute! Time to move, now!",
    say: { name: n => `${uc(n)}! Move it!`, sets: k => `${k} ${k === 1 ? 'set' : 'sets'}! No skipping!`,
      setOf: (i, n) => (i === n && n > 1 ? `Set ${i} of ${n}! Last one! Empty the tank!` : `That's set ${i} of ${n}! Get to work!`),
      reps: k => `Give me ${k} ${k === 1 ? 'rep' : 'reps'}!`, secs: k => `${dur(k)}! Don't you quit on me!`, rest: k => `${dur(k)} of rest! Use it!`,
      load: (v, u) => `Grab ${v} ${u}! Now!`, rpe: r => `Effort ${r} out of 10! No coasting!`,
      bw: 'Bodyweight only! No excuses!', eachHand: 'One in each hand! Grip it!', eachSide: 'Both sides! No favorites!' },
    intro: ["Listen to me. Nobody is coming to save you. So we go to work!", "Let's go! Wake up! Today we get after it!", "Oh, I love this! Another chance to get better! Let's work!"],
    go: ['Go to work!', 'Go! Now!', "Let's go! Move!"],
    end: ["Session done. Don't get comfortable. You earn it again tomorrow!", "That's what I'm talking about! Now go recover, and come back hungry!"],
    halfway: ['Halfway! This is where most people quit. Not you!', "Halfway! Yes! Now we find out what you're made of!"],
    ten: ["Ten seconds! Don't you dare stop now!", 'Ten seconds! Empty the tank! Go, go, go!', "Ten seconds! If you stop now, you start over!"],
    pause: ["You get one breath! One! Then you're back on it!", 'Take a breath. Then get back after it!', "Ten seconds to quit whining! Then we move!"],
    readyTail: ['Stop thinking. Start doing!', "Let's get after it!"], setTail: ['Get uncomfortable!', "Every single rep! I'm counting!"],
    count: ['Three!', 'Two!', 'One!'], paused: 'Paused?! Comfort is the enemy! Get back here!', resume: "Yes! Back to work! Let's go!", stopped: "You quit early. Remember how that feels. Don't let it happen again!", upgraded: "Look at that! Your body changed because you suffered for it! Earned, never given!",
    set: ['Callus your mind!', 'Get comfortable being uncomfortable!', "You're not done! You're not even close!", 'Your mind quits before your body does. Push!', 'Nobody cares! Work harder!',
      'Toughen up! This is supposed to hurt!', "Yes! That's it! Now harder!", "I love it! Don't you slow down!", "Let's go! Get after it!", "Come on! You've got more in you than that!",
      "That's the fire I want to see! Keep it burning!", 'Embrace the suck! Every rep!', "When your mind says stop, you're only forty percent done!", 'Suffer now, and own it later!',
      "Is that all you've got? Pathetic! Again!", "Your excuses are louder than your effort! Shut them up!", "Weak minds quit here! Are you weak?!",
      "Nobody remembers who almost finished! Finish it!", "You want it easy? Go home! Here we work!", "Stop shaking and start moving!",
      "Every rep you skip, somebody else is doing! Move!", "Dig deeper! Deeper! I said deeper!"],
    rest: ["That pain? That's weakness leaving.", "Breathe. You've got way more in the tank.", "Rest. But don't you dare get soft.", 'Good. Now we go again.',
      "Yes! That's what I'm talking about! Now do it again!", "Love that! Shake it off, the next one is harder!", "Rest is earned. You haven't earned much yet!", 'Wipe that sweat off and toughen up!',
      "Hands off your knees! Stand up straight!", "You call that tired? That was a warm-up!", "Don't you dare look at the door! Eyes on the work!", "Breathe through your nose! Control it! Get ready!"],
    done: ["You showed up when you didn't want to. That's where it starts.", "That's one more day you didn't quit.", 'Tomorrow, we go harder.',
      "Yes! That's a warrior's session right there! Now do it again tomorrow!", "That was the warm-up for the person you're going to become.", "Calluses on your hands, calluses on your mind. That's the job.",
      "You survived. Survival isn't the goal. Tomorrow, we dominate!", "Not bad. Not good enough either. See you tomorrow!"],
    preview: ['Callus your mind!', 'Get comfortable being uncomfortable!', "You're not done! You're not even close!", 'Your mind quits before your body does. Push!', 'Nobody cares! Work harder!',
      "That pain? That's weakness leaving.", "Rest. But don't you dare get soft.", "You showed up when you didn't want to. That's where it starts.", "That's one more day you didn't quit.", 'Tomorrow, we go harder.',
      "Listen to me. Nobody is coming to save you. So we go to work!", 'Halfway! This is where most people quit. Not you!'],
    cues: { push: 'All the way down! Chest to the floor! Yes!', press: 'Lock it out overhead! No half reps!', pull: "Pull! Elbows back! Squeeze! That's it!",
      squat: 'Get deep! Hips below the knees! Drive!', hinge: 'Flat back! Hips back! Drive!', lunge: 'Big step! Knee down! Drive up!',
      core: 'Tighten up! Do not let those hips sag!', carry: 'Grip it like your life depends on it!', cardio: 'Move! Keep those feet moving! Faster!', mobility: 'Breathe and hold it! Stay with it!' } },

  // Hype man: a hyped young gamer-streamer. Loud, fast, screaming-with-joy energy, gamer slang, zero chill.
  hype: { pack: 'hype', pace: { tempo: 1.12, gap: 0.5 }, loud: 1,
    alarm: "Yo yo yo! One minute left, bro! Time to go crazy!",
    say: { name: n => `Okay okay, ${lc(n)}! Let's get it!`, sets: k => `We're running ${k} ${k === 1 ? 'set' : 'sets'}, bro!`,
      setOf: (i, n) => (i === n && n > 1 ? `Final set, bro! Set ${i} of ${n}!` : `Set ${i} of ${n}, let's go!`),
      reps: k => `${k} ${k === 1 ? 'rep' : 'reps'}, easy dub!`, secs: k => `${dur(k)}, lock in!`, rest: k => `${dur(k)} of rest, then we're so back!`,
      load: (v, u) => `Grab ${v} ${u}, bro!`, rpe: r => `Go ${r} out of 10 on this one!`,
      bw: 'Just bodyweight, bro, easy!', eachHand: "One in each hand, let's go!", eachSide: 'Both sides, bro, no skipping!' },
    intro: ["Yo yo yo, what's up! Bro, we are about to go crazy today!", "Yooo! What is UP! Bro, today we are going absolutely crazy, let's gooo!"],
    go: ["Let's goooo!", "Let's gooooo!"],
    end: ["Bro, that's a wrap! That was actually insane!", "Bro! That's a wrap! That was literally insane, I'm losing my mind!"],
    halfway: ["Halfway! Bro, you're cooking right now!", 'Halfway! Bro, you are cooking so hard right now!'],
    ten: ['Ten seconds! Go, go, go, go!', "Ten seconds! Go, go, go, go, go! Don't stop!"], pause: ['Okay, quick breather, quick breather!', "Okay, quick breather! We're so back in a sec!"],
    readyTail: ["You ready? Let's get this W!", "You ready?! Let's get this W!"], setTail: ['Lock in, bro!', 'Lock in, lock in, lock in!'],
    count: ['Three!', 'Two!', 'One!'], paused: 'Hold up, hold up, we paused!', resume: "And we're back! Let's go!", stopped: "Bro, we cut it short, but that's still a W!", upgraded: 'Yo, level up! Your physique just got buffed!',
    set: ["Oh, we're so locked in right now!", "No way, you're actually built different!", "Let's go, let's go, easy dub!", "Bro's in god mode right now!", "This is the clutch set, let's go!",
      "Chat, are you seeing this?! This is crazy!", "Bro is speedrunning this workout!", "Yo, that's actually cracked!", "We do not miss! Let's go!", 'Final boss energy right now, bro!'],
    rest: ["Bro, that was actually insane!", "Oh my gosh, huge W! Breathe!", "That's clean, bro, that's so clean!", "No way! Okay, shake it off, we're still going!",
      "Bro, I'm literally shaking! That was so good!", "Clip that! Somebody clip that!", 'Okay, hydrate, hydrate! Then we go again!'],
    done: ["Bro, you went absolutely crazy today!", "That's a massive W. I'm so proud of you, bro!", "Gg, bro! Same time tomorrow? Let's go!", "Bro, that's the best session ever! I'm not even joking!"],
    preview: ["Yo yo yo, what's up! Bro, we are about to go crazy today!", "Oh, we're so locked in right now!", "No way, you're actually built different!", "Let's go, let's go, easy dub!", "Bro's in god mode right now!",
      "This is the clutch set, let's go!", "Bro, that was actually insane!", "Oh my gosh, huge W! Breathe!", "That's clean, bro, that's so clean!", "Bro, you went absolutely crazy today!",
      "That's a massive W. I'm so proud of you, bro!", "Halfway! Bro, you're cooking right now!"],
    cues: { push: 'Down slow, then explode up, bro!', press: 'Press it to the sky, no cap!', pull: "Pull it in, squeeze that back, let's go!",
      squat: 'Sit it down deep, then send it!', hinge: 'Hips back, flat back, then snap it up!', lunge: 'Big step, stay balanced, you got this!',
      core: 'Squeeze that core, we stay locked in!', carry: 'Grip it and rip it, bro!', cardio: 'Keep it moving, we speedrunning this!', mobility: 'Chill stretch, breathe, we still cooking!' } },

  // Cheer captain: bubbly, upbeat, big support, claps and squeals.
  cheer: { pack: 'cheer', pace: { tempo: 1.08, gap: 0.65 }, loud: 1,
    alarm: "Hey hey! One minute to go! Time to shine!",
    say: { name: n => `Ooh, ${lc(n)} next! So fun!`, sets: k => `We've got ${k} ${k === 1 ? 'set' : 'sets'}! Yay!`,
      setOf: (i, n) => (i === n && n > 1 ? `Last set! Set ${i} of ${n}! Woo!` : `Set ${i} of ${n}! You've got this!`),
      reps: k => `Just ${k} ${k === 1 ? 'rep' : 'reps'}! Easy peasy!`, secs: k => `${dur(k)}! You can do it!`, rest: k => `Rest for ${dur(k)}! You earned it!`,
      load: (v, u) => `Grab ${v} ${u}! Ooh, strong!`, rpe: r => `Aim for a ${r} out of 10, superstar!`,
      bw: 'Just your bodyweight! Easy!', eachHand: 'One in each hand!', eachSide: 'Both sides! Yay!' },
    intro: ["Hiii! Okay, I'm so excited, let's do this!", "Yay, you're here! Today is going to be so fun!"],
    go: ['Go, go, go!', 'Ready, set, go!'], end: ['You did it! Woohoo!', "And we're done! Yay!"],
    halfway: ["Halfway! You're doing amazing, sweetie!", "Halfway! Look at you go!"], ten: ['Ten more seconds! Almost there!', "Ten seconds! You've got this!"], pause: 'Take a little breather!',
    readyTail: ["You've totally got this!", "I believe in you!"], setTail: ["Let's go!", 'Woo!'],
    count: ['Three!', 'Two!', 'One!'], paused: "Paused! Take your time, cutie!", resume: "Yay, we're back! Let's go!", stopped: "Hey, you still showed up! That's amazing!", upgraded: 'Oh my gosh! Your physique just leveled up! Yay!',
    set: ['So strong!', "You're crushing it!", 'Yes, yes, yes! Keep going!', "Look at you go!", "You're a superstar!",
      "Gimme a rep! Gimme another!", "You make this look so easy!", 'Sparkle and sweat! Keep going!', "I'm cheering so loud for you right now!"],
    rest: ['Yay, amazing set!', 'Oh my gosh, so good! Take a breather!', 'Woo! That was so good!', "Water break! You've earned it!", "That was so pretty! Your form is perfect!"],
    done: ["I'm so, so proud of you!", 'That was amazing! High five!', 'Best workout ever! Seriously!', "You're my favorite person to train with!"],
    preview: ["Hiii! Okay, I'm so excited, let's do this!", 'So strong!', "You're crushing it!", 'Yes, yes, yes! Keep going!', "Look at you go!", "You're a superstar!",
      'Yay, amazing set!', 'Oh my gosh, so good! Take a breather!', "I'm so, so proud of you!", 'That was amazing! High five!', 'Best workout ever! Seriously!'],
    cues: { push: 'Slow down, then push up nice and strong!', press: 'Reach for the sky! Straight up!', pull: 'Squeeze those shoulder blades together!',
      squat: 'Chest up, sit back, you look amazing!', hinge: 'Hips back, back flat, so good!', lunge: 'Big step! Nice and steady!',
      core: 'Tummy tight, and keep breathing!', carry: 'Stand tall and hold on tight!', cardio: 'Keep bouncing! You are so fast!', mobility: 'Nice gentle stretch! Breathe!' } },

  // Pro athlete: relaxed, confident, been-there veteran. Unbothered, a little dry.
  pro: { pack: 'pro', pace: { tempo: 1.0, gap: 1.0 }, loud: 0,
    alarm: "One minute out. Time to get to work.",
    say: { name: n => `${uc(n)} next. Stay sharp.`, sets: k => `We've got ${k} ${k === 1 ? 'set' : 'sets'} today.`,
      setOf: (i, n) => (i === n && n > 1 ? `Set ${i} of ${n}. Finish it clean.` : `Set ${i} of ${n}. Same rhythm.`),
      reps: k => `Hit ${k} clean ${k === 1 ? 'rep' : 'reps'}.`, secs: k => `Work for ${dur(k)}. Stay composed.`, rest: k => `Take ${dur(k)}. Reset.`,
      load: (v, u) => `Load up ${v} ${u}.`, rpe: r => `Keep it at a ${r} out of 10.`,
      bw: 'Bodyweight only on this one.', eachHand: 'One in each hand.', eachSide: 'Both sides. Keep them even.' },
    intro: ["Alright. Nice and easy to start. We'll build into it.", 'Alright. Nice and easy to start.', "Let's get loose first. Then we work."],
    go: ['Go time.', 'Alright. Go.'], end: ["That's a wrap. Good work.", "That's a wrap."],
    halfway: ["Halfway. Stay smooth, don't rush it.", 'Halfway. Same rhythm.'], ten: ['Ten seconds. Finish clean.', 'Ten seconds. Stay composed.'], pause: ['Take a second. Reset.', 'Take a second.'],
    readyTail: ['Stay loose.', 'Settle in.'], setTail: ['Smooth reps.', 'Easy power.'],
    count: ['Three.', 'Two.', 'One.'], paused: 'Paused. Grab some water.', resume: "Alright, back to it.", stopped: 'Calling it there. Recovery matters too.', upgraded: "Physique upgraded. That's what consistency looks like.",
    set: ['Own this set.', "Stay sharp. You've done this a hundred times.", 'Trust the process.', "Don't chase it. Let it come.", 'Same as practice. Nothing new.',
      "Pros don't rush. Stay patient.", 'Make it look boring. That means it is good.', "Breathe. You're in control."],
    rest: ['Good. Stay loose.', "Nice. That's a pro set right there.", 'Breathe. Reset.', 'Shake out the arms. Stay warm.', "That's the standard. Keep it there.", 'Smooth. No wasted energy.'],
    done: ["That's how it's done.", 'Good work. Recover well tonight.', 'Same time tomorrow. Consistency wins.', "Stretch it out tonight. You'll thank yourself tomorrow."],
    preview: ["Alright. Nice and easy to start. We'll build into it.", 'Own this set.', "Stay sharp. You've done this a hundred times.", 'Trust the process.', "Don't chase it. Let it come.",
      'Good. Stay loose.', "Nice. That's a pro set right there.", 'Breathe. Reset.', "That's how it's done.", 'Same time tomorrow. Consistency wins.', 'Make it look boring. That means it is good.'],
    cues: { push: 'Tight body, smooth reps.', press: 'Brace first, then press.', pull: 'Lead with the elbows. No swinging.',
      squat: 'Stay tight at the bottom, then drive.', hinge: "It's a hip hinge, not a back lift.", lunge: 'Control the step. Stay balanced.',
      core: 'Brace and breathe. Quality over speed.', carry: 'Tall posture. Easy steps.', cardio: 'Settle into your pace.', mobility: 'Relax into it. No forcing.' } },
};
/** Locker preview: the next of the character's sample lines, shuffled, never the same twice in a row. */
const previewQueue = {};
export function previewLine(c) {
  const all = (c.preview && c.preview.length ? c.preview : [...(c.set || []), ...(c.rest || []), ...(c.done || [])]).filter(Boolean);
  let q = previewQueue[c.pack];
  if (!q || !q.length) { q = all.slice().sort(() => Math.random() - 0.5); previewQueue[c.pack] = q; }
  return q.shift();
}
/** Locker preview lines that are recorded and shipped, per coach (filled in when the app is built). */
const PREVIEW_OK = {"coach": ["Get ready.", "Here we go.", "Session complete.", "Good set.", "Solid work today."], "mentor": ["You earned every bit of that.", "Okay, let's begin.", "You're ready for this.", "That's the session.", "Take your time.", "Nice and controlled.", "Lovely. Take a breath."], "sergeant": ["Listen up!", "Get in position!", "Go, go, go!", "Session complete!", "No excuses!"], "hype": ["Yo, let's warm this up!", "You ready?", "Let's go!", "You got this!", "You absolutely crushed that!"], "cheer": ["So strong!", "You're crushing it!", "Yay, amazing set!", "Hi! Let's do this!", "You've got this!", "You did it!"], "pro": ["Own this set.", "Good. Stay loose.", "That's how it's done.", "Alright. Nice and easy to start.", "That's a wrap.", "Smooth reps."]};
/** The next locker preview line for a coach: one sentence, at least ten different ones per coach. */
const LOCKER_SCENES = [
  c => LINES.ready(c, { name: 'Squats', sets: 3, value: 10 }),
  c => LINES.set(c, { name: 'Push-ups', sets: 3, setNo: 2, value: 12 }, true),
  c => LINES.rest(c, { secs: 60, name: 'Lunges' }),
  c => LINES.done(c, { up: true }),
  c => [one(c.halfway), one(c.setTail)],
  c => [one(c.ten)],
  c => LINES.pause(c),
  c => LINES.ready(c, { name: 'Deadlifts', sets: 5, value: 5 }),
  c => LINES.set(c, { name: 'Pull-ups', sets: 4, setNo: 4, value: 8 }, true),
  c => LINES.rest(c, { secs: 90, name: 'Bench press' }),
  c => [one(c.end), pick(c.done)],
  c => LINES.ready(c, { name: 'Burpees', sets: 4, value: 15 }),
];
const lockerQueue = {};
/** Locker preview: a real coaching moment (getting ready, a set, rest, finishing...), different on every tap. */
export function lockerLine(key) {
  const c = charFor(key);
  let q = lockerQueue[c.pack];
  if (!q || !q.length) { q = LOCKER_SCENES.map((_, i) => i).sort(() => Math.random() - 0.5); lockerQueue[c.pack] = q; }
  return LOCKER_SCENES[q.shift()](c).filter(Boolean);
}
/** Every line a character says itself (for recording). */
export const charLines = c => [c.alarm, c.intro, c.next, c.go, c.end, c.halfway, c.ten, c.pause, c.readyTail, c.setTail, c.paused, c.resume, c.stopped, c.upgraded,
  c.count, c.set, c.rest, c.done, c.preview, Object.values(c.cues || {})].flat().filter(Boolean);


/** The original script, used for any coach whose new studio recordings aren't complete yet. */
const ORIGINAL = {
  // Exactly the lines in the original recordings, so a coach never switches voice mid-sentence.
  coach: { pack: 'coach', pace: { tempo: 1.0, gap: 1.0 }, alarm: ['Alright.', 'Get ready.'], loud: 0, intro: 'Alright.', next: 'Next up,', go: 'Here we go.', end: 'Session complete.', halfway: 'Halfway.', ten: 'Ten seconds.', readyTail: 'Get ready.',
    set: ['Here we go.'], rest: ['Good set.'], done: ['Solid work today.'] },
  mentor: { pack: 'mentor', pace: { tempo: 1.0, gap: 1.3 }, alarm: ["Okay, let's begin.", "You're ready for this."], loud: 0, intro: "Okay, let's begin.", end: "That's the session.", halfway: 'Halfway.', ten: 'Ten seconds.', pause: 'Take your time.',
    set: ['Nice and controlled.', "You're ready for this."], rest: ['Lovely. Take a breath.'], done: ['You earned every bit of that.'] },
  sergeant: { pack: 'sergeant', pace: { tempo: 1.0, gap: 1.2 }, alarm: ['Listen up!', 'Get in position!', 'Move it!'], loud: 1, intro: 'Listen up!', go: 'Go, go, go!', end: 'Session complete!', halfway: 'Halfway.', ten: 'Ten seconds.', readyTail: 'Get in position!', setTail: 'No excuses!', count: [], paused: '', resume: 'Go, go, go!', bw: '', cueless: 1,
    set: ['Move it!', 'Lock in!', 'Go, go, go!'], rest: ["Breathe. Don't get comfortable."], done: ['No excuses!'] },
  hype: { pack: 'hype', pace: { tempo: 1.12, gap: 0.5 }, alarm: ["Yo, let's warm this up!", 'You ready?'], loud: 1, intro: "Yo, let's warm this up!", go: "Let's go!", end: 'Done!', halfway: 'You got this!', ten: 'Ten seconds.', readyTail: 'You ready?', paused: '', resume: "Let's go!", stopped: 'Done!', upgraded: '', bw: '', cueless: 1,
    set: ["Let's get it!", 'You got this!', 'Light work!'], rest: ["Shake it out. We're cooking!"], done: ['You absolutely crushed that!'] },
  cheer: { pack: 'cheer', pace: { tempo: 1.08, gap: 0.65 }, alarm: ["Hi! Let's do this!", "You've got this!"], loud: 1, intro: "Hi! Let's do this!", go: 'Go, go!', end: 'You did it!', halfway: "You're crushing it!", ten: 'Ten seconds.', readyTail: "You've got this!", paused: '', resume: 'Go, go!', stopped: 'You did it!', upgraded: '', cueless: 1,
    set: ['So strong!', "You're crushing it!"], rest: ['Yay, amazing set!'], done: ["I'm so proud of you!"] },
  pro: { pack: 'pro', pace: { tempo: 1.0, gap: 1.0 }, alarm: ['Alright. Nice and easy to start.'], loud: 0, intro: 'Alright. Nice and easy to start.', end: "That's a wrap.", halfway: 'Halfway.', ten: 'Ten seconds.', setTail: 'Smooth reps.', count: [],
    set: ['Own this set.'], rest: ['Good. Stay loose.'], done: ["That's how it's done."] },
};
/** Coaches whose new studio recordings are complete (their new script plays). */
export const STUDIO = new Set([]);
/* Aura-2 speaker, plus tempo / pitch tuning applied after recording, for each pack. */
export const PACKS = {
  coach:    { voice: 'mars', chars: ['coach'] },
  mentor:   { voice: 'helena', chars: ['mentor'] },
  sergeant: { voice: 'jupiter', chars: ['sergeant'] },
  hype:     { voice: 'hermes', chars: ['hype'] },   // expressive, engaging
  cheer:    { voice: 'aurora', chars: ['cheer'] },
  pro:      { voice: 'arcas', chars: ['pro'] },
};

export const SETS_MAX = 6;
export const REPS = [...Array(25).keys()].map(i => i + 1).concat([30, 35, 40, 45, 50]);
export const SECS = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 75, 90, 120, 150, 180, 240, 300];
export const KG = [1, 2, 2.5, 3, 4, 5, 6, 7, 7.5, 8, 9, 10, 11, 12, 12.5, 14, 15, 16, 17.5, 18, 20, 22, 22.5, 24, 25, 26, 27.5, 28, 30, 32, 32.5, 34, 35, 36,
  37.5, 40, 42.5, 45, 47.5, 50, 52.5, 55, 57.5, 60, 62.5, 65, 67.5, 70, 72.5, 75, 77.5, 80, 82.5, 85, 87.5, 90, 95, 100, 105, 110, 115, 120, 125, 130,
  140, 150, 160, 180, 200];
export const LBS = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 105, 110, 115, 120, 125, 135, 145, 155, 165, 175, 185,
  195, 205, 225, 245, 275, 315, 365, 405];
export const RPES = [5, 6, 7, 8, 9, 10];
/* Form cues by movement pattern: short, clear, gym-floor language. */
export const CUES = {
  push: 'Control the lowering, then drive up hard.',
  press: 'Ribs down, and press straight overhead.',
  pull: 'Lead with your elbows, and squeeze at the top.',
  squat: 'Chest up, and let your knees track over your toes.',
  hinge: 'Hips back, and keep your back long and flat.',
  lunge: 'Long stride, and keep that front knee stable.',
  core: 'Brace your core, and keep breathing.',
  carry: 'Stand tall, and grip it hard.',
  cardio: 'Find your rhythm, and stay light on your feet.',
  mobility: 'Ease into it, and breathe slowly.',
};
export const COMMON = ['One', 'Two', 'Three', 'Resume.', 'Paused.', 'Session ended.', 'Physique upgraded.',
  'Bodyweight.', 'Each hand.', 'Each side.', ...Object.values(CUES)];

const end = (c, s) => s + (c.loud ? '!' : '.');
const unitWord = (v, u) => (u === 'lbs' ? 'pounds' : v === 1 ? 'kilogram' : 'kilograms');
/* Every callout is a whole sentence in the character's own words (c.say); the original recordings use short callouts. */
const P = {
  setOf: (c, i, n) => (c.say ? c.say.setOf(i, n) : end(c, `Set ${i} of ${n}`)),
  sets: (c, n) => (c.say ? c.say.sets(n) : end(c, `${n} ${n === 1 ? 'set' : 'sets'}`)),
  reps: (c, k) => (c.say ? c.say.reps(k) : end(c, `${k} ${k === 1 ? 'rep' : 'reps'}`)),
  secs: (c, k) => (c.say ? c.say.secs(k) : end(c, `${k} seconds`)),
  rest: (c, k) => (c.say ? c.say.rest(k) : end(c, `Rest ${k} seconds`)),
  name: (c, n) => (c.say ? c.say.name(n) : end(c, n)),
  load: (c, v, u) => (c.say ? c.say.load(v, unitWord(v, u)) : end(c, `Grab ${v} ${unitWord(v, u)}`)),
  rpe: (c, n) => (c.say ? c.say.rpe(n) : end(c, `Aim for RPE ${n}`)),
  bw: c => (c.say ? c.say.bw : own(c, 'bw', 'Bodyweight.')),
  eachHand: c => (c.say ? c.say.eachHand : 'Each hand.'),
};
/* Base phrases every pack records (before each character's own punctuation). */
export function basePhrases(c) {
  const out = [];
  for (let n = 1; n <= SETS_MAX; n++) { out.push(P.sets(c, n)); for (let i = 1; i <= n; i++) out.push(P.setOf(c, i, n)); }
  REPS.forEach(k => out.push(P.reps(c, k)));
  SECS.forEach(k => { out.push(P.secs(c, k)); out.push(P.rest(c, k)); });
  EXERCISES.forEach(e => out.push(P.name(c, e)));
  KG.forEach(v => out.push(P.load(c, v, 'kg')));
  LBS.forEach(v => out.push(P.load(c, v, 'lbs')));
  RPES.forEach(n => out.push(P.rpe(c, n)));
  out.push(P.bw(c), P.eachHand(c));
  return out;
}

/* ---- Name / number matching ---- */
const norm = s => String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const stem = s => norm(s).split(' ').map(w => (/(ch|sh|x)es$/.test(w) ? w.slice(0, -2) : w.length > 3 || /^[a-z]ps$/.test(w) || w === 'ups' ? w.replace(/s$/, '') : w)).join(' ');
const EX_BY = new Map();
EXERCISES.forEach(e => { EX_BY.set(norm(e), e); EX_BY.set(stem(e), e); });
const ALIAS = { 'press ups': 'Push-ups', 'pushups': 'Push-ups', 'pullups': 'Pull-ups', 'chinups': 'Chin-ups', 'situps': 'Sit-ups',
  'planks': 'Plank', 'plank hold': 'Plank', 'bodyweight squat': 'Bodyweight squats', 'db bench press': 'Dumbbell bench press',
  'rdl': 'Romanian deadlifts', 'rdls': 'Romanian deadlifts', 'ohp': 'Overhead press', 'military press': 'Overhead press',
  'farmers carry': 'Farmer carry', 'rear delt fly': 'Rear delt flyes', 'one arm row': 'Single-arm dumbbell rows', 'kettlebell one arm row': 'Kettlebell rows', 'marching': 'Marching', 'skipping': 'Jump rope', 'run': 'Running', 'jog': 'Jogging', 'bike': 'Cycling' };
/** Only when the pack has this very exercise (not just a similar one). */
function exactClip(name) {
  const n = norm(String(name || '').replace(/\(.*?\)|[-–,:].*\b(each|per)\b.*$/gi, ' ').replace(/\bwarm-?up\b/gi, ' ')), s = stem(n);
  return EX_BY.get(n) || ALIAS[n] || EX_BY.get(s) || ALIAS[s] || null;
}
export function exerciseClip(name) {
  name = String(name || '').replace(/\(.*?\)|[-–,:].*\b(each|per)\b.*$/gi, ' ').replace(/\bwarm-?up\b/gi, ' ');
  const n = norm(name);
  if (!n) return null;
  if (EX_BY.has(n)) return EX_BY.get(n);
  if (ALIAS[n]) return ALIAS[n];
  const s = stem(name);
  if (EX_BY.has(s)) return EX_BY.get(s);
  // "Dumbbell goblet squat (slow)" → strip extras and try again; then try the last words
  const words = s.split(' ');
  for (let i = 1; i < words.length; i++) { const t = words.slice(i).join(' '); if (EX_BY.has(t)) return EX_BY.get(t); if (ALIAS[t]) return ALIAS[t]; }
  for (let i = words.length - 1; i > 0; i--) { const t = words.slice(0, i).join(' '); if (EX_BY.has(t)) return EX_BY.get(t); }
  return null;
}
const nearest = (list, v) => (list.includes(v) ? v : null);

/** Which form cue fits an exercise. */
export function cueFor(name, c) {
  const k = cueKind(name);
  return (c && c.cues && c.cues[k]) || CUES[k];
}
function cueKind(name) {
  const n = String(name || '').toLowerCase();
  if (/stretch|mobility|cat-cow|pose|rotation|halo|hold$|squat hold|snow angel/.test(n)) return 'mobility';
  if (/carry|walk|hang/.test(n)) return 'carry';
  if (/burpee|jack|knees|climber|jump|rope|run|jog|sprint|row(ing)?$|bike|cycl|box|skater|kick|boxing/.test(n) && !/rows?\b.*(dumbbell|barbell|cable|band)|bent|seated|upright/.test(n)) return 'cardio';
  if (/plank|crunch|twist|dead bug|bird dog|sit-?up|raise.*(leg|knee)|(leg|knee) raise|hollow|v-up|woodchop|rollout|pallof|superman|flutter/.test(n)) return 'core';
  if (/lunge|split squat|step-?up/.test(n)) return 'lunge';
  if (/deadlift|rdl|good morning|swing|hip thrust|bridge|clean|nordic/.test(n)) return 'hinge';
  if (/squat|leg press|wall sit|thruster|wall ball/.test(n)) return 'squat';
  if (/overhead|shoulder press|military|arnold|pike|lateral raise|front raise/.test(n)) return 'press';
  if (/row|pull|chin|curl|lat|face|rear|shrug|y-t|pull-apart/.test(n)) return 'pull';
  return 'push';
}
/** "Grab 20 kilograms." for a load like { val: 20, each: true } in kg or lbs; null when it isn't recorded. */
function loadClip(c, d) {
  if (d.bodyweight) return [P.bw(c)];
  if (!d.load || !d.load.val) return [];
  const v = Math.round(d.load.val * 2) / 2, u = d.unit === 'lbs' ? 'lbs' : 'kg';
  if (!(u === 'lbs' ? LBS : KG).includes(v)) return [];
  return [P.load(c, v, u), d.load.each ? P.eachHand(c) : null];
}
const rpeClip = (c, d) => { const r = Math.round(+d.rpe); return RPES.includes(r) ? P.rpe(c, r) : null; };

/* ---- Lines: each returns phrases; null phrases are skipped ---- */
export function charFor(key) {
  const k = CHARS[key] ? key : 'coach';
  return STUDIO.has(k) ? CHARS[k] : (ORIGINAL[k] || CHARS[k]);
}
const spokenName = n => { const t = String(n || '').replace(/\(.*?\)/g, ' ').replace(/^\s*warm-?up\s*[:–-]\s*/i, '').replace(/[^\w\s'’&/-]/g, ' ').replace(/[/&]/g, ' and ').replace(/\s+/g, ' ').trim().slice(0, 60); return t && t[0].toUpperCase() + t.slice(1).toLowerCase(); };
const nm = (c, d) => {
  const e = exactClip(d.name); if (e) return P.name(c, e);
  const own = P.name(c, spokenName(d.name)); if (extra.has(c.pack + '|' + own)) return own;      // fetched in this coach's voice
  const near = exerciseClip(d.name); return near ? P.name(c, near) : null;
};
const work = (c, d) => {
  if (d.timed) { const k = nearest(SECS, +d.value); return k ? P.secs(c, k) : null; }
  const k = nearest(REPS, +d.value); return k ? P.reps(c, k) : null;
};
const setOf = (c, d) => (d.set >= 1 && d.sets <= SETS_MAX && d.set <= d.sets ? P.setOf(c, d.set, d.sets) : null);
const pick = (l, r = Math.random()) => (l && l.length ? l[Math.floor(r * l.length) % l.length] : null);
/** A character line can be one phrase or a list of variations: pick one, so they don't repeat themselves. */
const one = x => (Array.isArray(x) ? pick(x) : x);
/** A character's own line for a moment, or the stock one; '' means the character stays quiet there. */
const own = (c, k, stock) => (k in c ? one(c[k]) || null : stock);

/* Delivery, like a real coach on the gym floor:
   ready → "Get ready. Next up: Incline dumbbell press. 3 sets. 10 reps. Grab 20 kilograms. Aim for an RPE 8. Ribs down…"
   work  → "Go! Set 1 of 3. 10 reps." (after the 3-2-1 count)
   rest  → "Good set. Rest 90 seconds. Next up: Pull-ups. Grab 10 kilograms. Lead with your elbows…" */
export const LINES = {
  // Like a coach talking, not a list being read out: the brief, then one line to send you off.
  ready: (c, d) => (c.say
    ? [one(c.intro), nm(c, d), d.sets <= SETS_MAX ? P.sets(c, d.sets) : null, work(c, d), ...loadClip(c, d), d.cues ? cueFor(d.name, c) : null, one(c.readyTail)]
    : [one(c.intro), nm(c, d), one(c.readyTail)]),
  set: (c, d, opener = true) => {
    const lead = d.counted ? one(c.go) : opener ? pick(c.set) : null, w = c.say ? work(c, d) : null;
    return [lead, d.counted && !d.newEx ? null : nm(c, d), setOf(c, d), w, lead ? null : one(c.setTail)];
  },
  rest: (c, d) => {
    if (!c.say) return [pick(c.rest), d.changed && nm(c, d) ? one(c.next) : null, d.changed ? nm(c, d) : null];
    const next = nm(c, d) ? [nm(c, d)] : [];
    const brief = d.changed ? [...loadClip(c, d), d.cues ? cueFor(d.name, c) : null] : [];
    return [Math.random() < 0.6 ? pick(c.rest) : null, nearest(SECS, +d.secs) ? P.rest(c, +d.secs) : null, ...next, ...brief];
  },
  done: (c, d) => [one(c.end), d.up ? own(c, 'upgraded', 'Physique upgraded.') : null, pick(c.done)],
  pause: c => [own(c, 'paused', 'Paused.'), one(c.pause)],
  resume: c => [own(c, 'resume', 'Resume.')],
  stopped: c => [own(c, 'stopped', 'Session ended.')],
  count: (c, n) => [(c.count || ['Three', 'Two', 'One'])[3 - n] || null],
  halfway: c => [one(c.halfway)],
  /** A minute before something on the schedule: the character calls you over (a sequence of phrases). */
  alarm: c => (Array.isArray(c.alarm) ? c.alarm : [c.alarm || null]),
  ten: c => [one(c.ten)],
};

/* Every phrase a pack needs (for recording). */
export function packPhrases(pack) {
  const out = new Set(COMMON);
  PACKS[pack].chars.forEach(k => {
    const c = CHARS[k];
    charLines(c).forEach(t => out.add(t));
    basePhrases().forEach(t => out.add(end(c, t)));
  });
  return [...out];
}

/* A character line that hasn't been recorded yet plays the neutral version in the same voice. */
const FALLBACK = new Map();
Object.values(CHARS).forEach(c => {
  (c.count || []).forEach((t, i) => FALLBACK.set(t, ['Three', 'Two', 'One'][i]));
  [[c.paused, 'Paused.'], [c.resume, 'Resume.'], [c.stopped, 'Session ended.'], [c.upgraded, 'Physique upgraded.']].forEach(([t, f]) => [t].flat().forEach(x => x && FALLBACK.set(x, f)));
  Object.entries(c.cues || {}).forEach(([k, t]) => FALLBACK.set(t, CUES[k]));
});

/* ---- Player ---- */
const packs = new Map();     // pack → Promise<{ index, bytes }>
const decoded = new Map();   // pack|phrase → AudioBuffer
const extra = new Map();     // exercise names that aren't in the pack, spoken by the same voice
/** Get names the pack doesn't have, in this coach's own voice; kept on the phone for offline use. Never another voice. */
export async function fetchNames(c, names, api, whole = false) {
  if (!ctx || !api) return;
  const voice = (PACKS[c.pack] || {}).voice; if (!voice) return;
  let store = null; try { store = await caches.open('agon-voices-app'); } catch { /* private mode: this session only */ }
  for (const n of [...new Set(names)].filter(x => whole || !exactClip(x)).slice(0, 14)) {
    const text = whole ? n : P.name(c, spokenName(n)), key = c.pack + '|' + text; if (extra.has(key) || text.length > 200) continue;
    const url = `${api}/speak?voice=${voice}&text=${encodeURIComponent(text)}`;
    try {
      let res = store && await store.match(url);
      if (!res) { if (!navigator.onLine) continue; res = await fetch(url); if (!res.ok) { if (res.status === 503) return; continue; } if (store) store.put(url, res.clone()).catch(() => null); }
      extra.set(key, level(trim(await ctx().decodeAudioData(await res.arrayBuffer()))));
    } catch { /* the coach skips the name; it's on the screen */ }
  }
}
/** Full sentences (safety reminders) in this coach's own voice, so they're ready when needed. */
export const fetchLines = (c, lines, api) => fetchNames(c, lines, api, true);
export const lineReady = (c, text) => extra.has(c.pack + '|' + text);
/** Same loudness as the recorded packs. */
function level(buf) {
  const d = buf.getChannelData(0), w = 240, e = []; for (let i = 0; i + w <= d.length; i += w) { let q = 0; for (let k = 0; k < w; k++) q += d[i + k] ** 2; e.push(q / w); }
  const top = Math.max(...e, 1e-9), v = e.filter(x => x > top * 0.04), rms = Math.sqrt(v.reduce((a, x) => a + x, 0) / (v.length || 1));
  let pk = 0; for (let i = 0; i < d.length; i++) pk = Math.max(pk, Math.abs(d[i]));
  const g = Math.min(0.16 / Math.max(rms, 1e-4), 0.92 / Math.max(pk, 1e-4));
  for (let ch = 0; ch < buf.numberOfChannels; ch++) { const x = buf.getChannelData(ch); for (let i = 0; i < x.length; i++) x[i] *= g; }
  return buf;
}
let ctx = null, gen = 0, queue = Promise.resolve();
export function initVoice(getCtx) { ctx = getCtx; }

export function loadPack(pack) {
  if (!packs.has(pack)) {
    const p = Promise.all([
      fetch(`voices/${pack}.json`).then(r => (r.ok ? r.json() : Promise.reject(r.status))),
      fetch(`voices/${pack}.mp3`).then(r => (r.ok ? r.arrayBuffer() : Promise.reject(r.status))),
    ]).then(([index, bytes]) => ({ index, bytes })).catch(e => { packs.delete(pack); throw e; });
    packs.set(pack, p);
  }
  return packs.get(pack);
}
const has = async (pack, phrase) => { try { return !!(await loadPack(pack)).index[phrase]; } catch { return false; } };
export { has as hasPhrase };

async function clip(pack, phrase) {
  const key = pack + '|' + phrase;
  if (extra.has(key)) return extra.get(key);
  if (decoded.has(key)) return decoded.get(key);
  const { index, bytes } = await loadPack(pack);
  let at = index[phrase];
  if (!at && FALLBACK.has(phrase)) { phrase = FALLBACK.get(phrase); at = index[phrase]; }   // not recorded yet: neutral line in the same voice
  if (!at) return null;
  const buf = trim(await ctx().decodeAudioData(bytes.slice(at[0], at[0] + at[1])));
  decoded.set(key, buf);
  if (decoded.size > 400) decoded.delete(decoded.keys().next().value);
  return buf;
}

/* Cut the dead air off each recording so phrases flow like one person talking. */
function trim(buf) {
  const d = buf.getChannelData(0), sr = buf.sampleRate, n = d.length;
  let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
  const thr = Math.max(0.01, peak * 0.03);
  let a = 0, b = n - 1;
  while (a < n && Math.abs(d[a]) < thr) a++;
  while (b > a && Math.abs(d[b]) < thr) b--;
  a = Math.max(0, a - Math.round(0.02 * sr)); b = Math.min(n, b + Math.round(0.05 * sr));
  if (b - a < sr * 0.1 || (a === 0 && b === n)) return buf;
  const out = ctx().createBuffer(buf.numberOfChannels, b - a, sr);
  for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(a, b), c);
  return out;
}
/* A beat after a phrase, the way a person talks: tiny after a comma, a quick breath after a sentence. */
/** Pause after a phrase, scaled by the character's pace: the hype man barely breathes, the mentor lets it land. */
const pauseAfter = (p, c) => {
  const g = (c && c.pace && c.pace.gap) || 1;
  if (/[,:]$/.test(p)) return 0.07;                       // the sentence carries on: no break
  if (/[.!?]$/.test(p)) return 0.2 + 0.18 * g;           // a natural breath between sentences
  return 0.18 + 0.08 * g;
};

/** Decode the most-used phrases of a pack ahead of time (idle time), so the coach never waits. */
export function warm(c, extra = []) {
  const list = [...COMMON.slice(0, 10), ...charLines(c), ...extra].filter(Boolean);
  let i = 0;
  const step = () => {
    if (i >= list.length) return;
    clip(c.pack, list[i++]).catch(() => null).finally(() => (window.requestIdleCallback || setTimeout)(step));
  };
  loadPack(c.pack).then(step).catch(() => null);
}

let playing = [];
/** Speak phrases in a character's voice. All clips are lined up on the audio clock, so the
    timing is exact even while the 3D athlete is busy. Resolves when finished (or stopped). */
export function speak(c, phrases, { interrupt = true } = {}) {
  if (!ctx) return Promise.resolve(false);
  if (interrupt) stop();
  const my = gen, list = phrases.filter(Boolean);
  const bufs = Promise.all(list.map(p => clip(c.pack, p).catch(() => null)));   // decode all in parallel
  const run = queue.then(async () => {
    const got = await bufs;
    if (my !== gen) return false;
    const ac = ctx();
    if (ac.state === 'suspended') { try { await ac.resume(); } catch { /* needs a tap */ } }
    let t = ac.currentTime + 0.03, played = false, last = null;
    got.forEach((buf, k) => {
      if (!buf) return;
      const src = ac.createBufferSource(), g = ac.createGain();
      src.buffer = buf;
      // soft edges, so phrases flow into each other instead of clicking on and off
      const end = t + buf.duration, f = Math.min(0.012, buf.duration / 4);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + f);
      g.gain.setValueAtTime(1, end - f * 2); g.gain.linearRampToValueAtTime(0, end);
      src.connect(g); g.connect(ac.destination);
      src.start(t);
      playing.push(src);
      t += buf.duration + pauseAfter(list[k], c);
      played = true; last = src;
    });
    if (!last) return false;
    await new Promise(res => { last.onended = res; setTimeout(res, (t - ac.currentTime) * 1000 + 400); });
    if (my === gen) playing = [];
    return played;
  });
  queue = run.catch(() => false);
  return run;
}
export function stop() {
  gen++;
  playing.forEach(src => { try { src.stop(); } catch { /* done */ } });
  playing = [];
  queue = Promise.resolve();
}
