/* Agōn — safety.js: what to watch for in each kind of exercise, and when to stop.
   Written from: Mayo Clinic (weight-training technique, stretching), American Academy of Family Physicians,
   American Council on Exercise, Cleveland Clinic (pull-ups), Harvard Health, ACSM (stop signs), CDC/NIOSH (rhabdomyolysis). */
import { moveFor, parsePose } from './moves.js';
const N = [
  ['bsquat sumo hack dsquat pistol sissy wallsit wallball', "Keep your back straight and your knees in line with your toes.", 'your knees or lower back hurt'],
  ['lunge2 bulgarian sidelunge stepup splitjump', "Step with control and don't let your front knee fall inwards.", 'your knee hurts or gives way'],
  ['legpress legext', "Don't snap your knees straight, and keep your lower back on the pad.", 'your knees or lower back hurt'],
  ['legcurl seatcurl stcurl nordic', 'Keep your hips still and lower slowly.', 'you feel a sudden pull behind your thigh'],
  ['calf2 seatcalf', 'Move slowly and hold on to something for balance.', 'you feel a sharp pain in your calf or heel'],
  ['deadlift goodam slrdl hyper revhyper', "Keep your back flat and the weight close. Don't round your lower back.", 'your lower back hurts'],
  ['superman2', "Lift gently and look at the floor. Don't throw your head back.", 'your lower back or neck hurts'],
  ['swing', "Push from your hips. Don't squat it, and don't lean back at the top.", 'your lower back hurts'],
  ['olift highpull tire', 'Keep your back flat and only lift what you can control. Give yourself space to drop it.', 'your back, shoulder or wrist hurts'],
  ['hipthrust bridge2 donkeykick', "Lift with your glutes and don't arch your lower back at the top.", 'your lower back hurts'],
  ['abductor hipabd monster', 'Move slowly and keep your hips level.', 'you feel a pinch in your hip or groin'],
  ['bench chestpress fly pecdeck crossover svend chestpass pullover', 'Keep your shoulder blades pulled back and lower with control.', 'you feel pain at the front of your shoulder'],
  ['bench|barbell', 'Lower the bar to your chest, never your neck, with your thumbs around it. Use a spotter when it gets heavy.', 'you feel pain at the front of your shoulder'],
  ['pushup planche', "Keep your body in one straight line and don't let your hips sag.", 'your wrists or shoulders hurt'],
  ['press2 stpress pike hspu cuban', "Press straight up and don't arch your lower back.", 'you feel a pinch in your shoulder'],
  ['raise frontraise upright', "Don't swing, and don't lift your elbows above your shoulders.", 'you feel a pinch in your shoulder'],
  ['dips benchdip', "Don't sink too low. Stop when your upper arms are level with the floor.", 'the front of your shoulder hurts'],
  ['pullup muscleup invrow', "Pull your shoulder blades down and don't swing.", 'you feel a pinch in your shoulder or elbow'],
  ['hang2 hangraise captain', 'Keep your shoulders pulled down and come down gently.', 'your shoulders hurt or your grip starts to slip'],
  ['ropeclimb', 'Climb over a soft surface and save enough grip to come down slowly.', 'your grip starts to slip'],
  ['bentrow onerow reardelt', "Keep your back flat and don't jerk the weight.", 'your lower back hurts'],
  ['seatrow pulldown straightdown facepull pullapart', "Pull to the front of your body and don't lean back to cheat.", 'you feel a pinch in your shoulder'],
  ['shrug', "Go straight up and down. Don't roll your shoulders.", 'your neck hurts'],
  ['curl2 hicurl preacher concentration wristcurl', "Keep your elbows still and don't swing your back.", 'your elbow or wrist hurts'],
  ['skull pushdown ohext kickback', 'Keep your upper arms still and move slowly.', 'your elbows hurt'],
  ['extrot armcircle halo', 'Stay light, slow and pain-free.', 'you feel a pinch in your shoulder'],
  ['crunch2 situp vup cocoon bicycle toetouch heeltouch cablecrunch tuckraise', "Don't pull on your neck. Curl up slowly.", 'your neck or lower back hurts'],
  ['legraise hollow deadbug lsit', 'Keep your lower back pressed down. Bend your knees if it lifts.', 'your lower back hurts'],
  ['russian woodchop twiststand sidebend windmill getup', 'Turn slowly and keep your back tall.', 'your back hurts'],
  ['plank2 sideplank birddog rollout lever', "Keep one straight line, don't let your lower back sag, and keep breathing.", 'your lower back hurts'],
  ['jumpsquat boxjump broadjump skater hop jumprope jack shuffle', 'Land softly on bent knees, and keep them from falling inwards.', 'your knee or ankle hurts when you land'],
  ['burpee climber2 bearcrawl inchworm', "Keep your back straight. Slow down before your form breaks.", 'your wrists or lower back hurt'],
  ['run stairs walk', 'Stand tall and build up your speed slowly.', 'your knee, shin or ankle hurts'],
  ['bike rower swim boxing ropes sled slam throwup', 'Start easy and keep your back straight.', 'your back or shoulders hurt'],
  ['foamroll', "Roll slowly over muscle only, never over a joint or your lower back.", 'you feel sharp pain or numbness'],
  ['necktilt', 'Move gently and never push your head with force.', 'you feel dizzy, or tingling in your arms'],
  ['fold butterfly quadstretch hipflexor greatest childpose cobra downdog figure4 kneehug legup lietwist sidestretch chestopen crossarm tristretch seattwist calfwall hipcircle legswing toetap catcow', "Go until you feel a light pull. Don't bounce, and keep breathing.", 'the stretch hurts'],
  ['breathe', 'Breathe slowly and stay relaxed.', 'you feel dizzy'],
];
const MAP = new Map(); N.forEach(n => n[0].split(/ (?=\w)/).forEach(k => MAP.set(k, n)));
const ANY = [null, 'Move with control and use a weight you can handle.', 'you feel sharp or shooting pain'];
export const STOP_SIGNS = "Stop right away if you get chest pain, feel dizzy, or can't catch your breath.";
export const AFTER_HARD = 'Being sore for a few days is normal. Get medical help right away if the pain is far worse than you expect, a muscle is very weak or swollen, or your urine turns dark like cola. These can be signs of a rare muscle injury.';
export function safetyFor(name) {
  const id = String(moveFor(name)), p = parsePose(id), key = p ? p.key : id.split(/[|:]/)[0], bar = /\|barbell/.test(id);
  const n = (bar && MAP.get(key + '|barbell')) || MAP.get(key) || ANY;
  return { careful: n[1], stop: `Stop if ${n[2]}.`, say: `Careful. ${n[1]} Stop if ${n[2]}.` };
}
export const allNotes = () => [...N.map(n => `Careful. ${n[1]} Stop if ${n[2]}.`), STOP_SIGNS];
