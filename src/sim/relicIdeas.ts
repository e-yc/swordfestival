/**
 * Fifty relics on trial. Each is worn somewhere on the fighter and is meant to change what a
 * fight looks like, not to nudge a number: every one fires something you can see.
 *
 * These are designs with pictures and models. None is wired into the fight yet; the ones that
 * pass review move into mods.ts with their effect written in duel.ts.
 */
export type WornOn = 'head' | 'face' | 'neck' | 'back' | 'shoulder' | 'arm' | 'belt' | 'feet';

export interface RelicIdea {
  id: string;
  name: string;
  on: WornOn;
  /** What it does, as the player would be told. */
  text: string;
  /** What you see when it fires. */
  cue: string;
  /** From the pass over Smash's items: modelled, not yet drawn as a picture. */
  fresh?: boolean;
}

export const RELIC_IDEAS: RelicIdea[] = [
  // On the head
  { id: 'lightningrod', name: 'Lightning Rod', on: 'head', text: 'Every few seconds lightning strikes your helmet. It does you no harm and arcs to the opponent if they are close.', cue: 'A bolt from the sky onto your head, then a jagged arc across to them.' },
  { id: 'halo', name: "Saint's Halo", on: 'head', text: 'Every twelve seconds the next blow that would land is turned aside.', cue: 'The halo flares and a gold bubble bursts where the blow lands; the halo goes dim until it is ready again.' },
  { id: 'jester', name: "Jester's Cap", on: 'head', text: 'Each dodge leaves a jack-in-the-box where you stood. It springs when the opponent comes near.', cue: 'A striped box, then a boxing clown on a spring and a burst of confetti.' },
  { id: 'minerlamp', name: "Miner's Lamp", on: 'head', text: 'A cone of light shines where you look. An opponent caught in it is dazzled: they turn slowly and their aim drifts.', cue: 'A yellow beam sweeping the ground ahead of you; stars circle a dazzled head.' },
  { id: 'antlers', name: 'Stag Antlers', on: 'head', text: 'Run in a straight line for a moment and you lower your head and charge. The charge tosses whoever it meets.', cue: 'Dust streaks, head down, and the opponent flung overhead.' },
  { id: 'propeller', name: 'Propeller Cap', on: 'head', text: 'Knocked into the air, you hover instead of falling, then dive back down on the opponent.', cue: 'The propeller spins up, you hang in the air, then drop like a stone with a ring of dust.' },
  { id: 'volcano', name: 'Volcano Hat', on: 'head', text: 'Every few seconds your hat erupts, lobbing three lava bombs that leave burning pools.', cue: 'A puff of smoke, three glowing arcs, three pools of fire on the ground.' },
  { id: 'raincloud', name: 'Pet Raincloud', on: 'head', text: 'A small cloud drifts from you to the opponent and rains on them. They are slowed in the puddle, and now and then it strikes them with lightning.', cue: 'A grey cloud following them about, rain, a spreading puddle, a small bolt.' },
  { id: 'squid', name: 'Inkpot Squid', on: 'head', text: 'Hit hard, the squid squirts ink in the attacker\'s face. Blinded, their next attacks swing wide.', cue: 'A black splat over their head and swings going the wrong way.' },
  { id: 'discoball', name: 'Mirror Ball', on: 'head', text: 'Every ten seconds the ball spins and throws beams of coloured light round the arena. Each beam stings what it sweeps over.', cue: 'Six coloured beams wheeling round you for two seconds.' },
  { id: 'teapot', name: 'Whistling Kettle', on: 'head', text: 'Every blow you take builds steam. When it boils you burst out in a scalding ring and dash forward.', cue: 'Puffs of steam growing with each hit, a whistle, then a white ring and a streak.' },
  // Over the face
  { id: 'gorgon', name: 'Gorgon Mask', on: 'face', text: 'An opponent who faces you up close for a full second turns to stone for a moment.', cue: 'Their body goes grey and still, then cracks apart in chips.' },
  { id: 'plaguebeak', name: 'Plague Beak', on: 'face', text: 'You breathe out a trail of green cloud as you move. It lingers, and it sickens the opponent who walks through it.', cue: 'A winding green fog behind you; green bubbles rising off a sickened fighter.' },
  { id: 'cyclops', name: 'Cyclops Lens', on: 'face', text: 'Every seven seconds the lens sweeps a thin red beam across the ground in front of you.', cue: 'A red line cutting an arc and a scorched trail where it passed.' },
  { id: 'dragonsnout', name: 'Dragon Snout', on: 'face', text: 'After you land a heavy blow, you breathe a cone of fire.', cue: 'A fan of flame from your face, close and wide.' },
  { id: 'bubblepipe', name: 'Bubble Pipe', on: 'face', text: 'You blow slow bubbles that drift across the arena. An opponent who touches one is caught and floats up, helpless.', cue: 'Big wobbling bubbles; a fighter turning over inside one as it rises.' },
  // Round the neck and on the chest
  { id: 'tuningfork', name: 'Tuning Fork', on: 'neck', text: 'Your fourth hit in a row rings the fork. Rings of sound spread from the opponent and shake them each time one passes.', cue: 'Three widening rings, one after the other, and a shudder at each.' },
  { id: 'hourglass', name: 'Hourglass Pendant', on: 'neck', text: 'The first time you fall below half health, time runs back: you return to where you stood three seconds ago, with the health you had then. Once.', cue: 'A trail of blue after-images running backwards to where you were.' },
  { id: 'voodoo', name: 'Voodoo Doll', on: 'belt', text: 'A third of every blow you take is paid back to the opponent a moment later.', cue: 'A purple thread between you that pulses, then a pin-prick flash on them.' },
  { id: 'pocketwatch', name: 'Stopped Watch', on: 'neck', text: 'Every fifteen seconds the opponent is frozen in time for a moment. You are not.', cue: 'A clock face over the arena, the opponent grey and mid-step, their effects hanging in the air.' },
  { id: 'musicbox', name: 'Music Box', on: 'belt', text: 'Every twelve seconds the box plays. An opponent in earshot cannot help but dance for a moment.', cue: 'Notes drifting out and the opponent hopping from foot to foot.' },
  { id: 'mirrorbadge', name: 'Mirror Badge', on: 'neck', fresh: true, text: 'The next thing thrown at you bounces straight back at whoever threw it. Ready again after four seconds.', cue: 'The badge flashes, the wave turns round in a white snap, and the badge goes dull while it recovers.' },
  { id: 'bandolier', name: 'Bomb Bandolier', on: 'neck', text: 'Every dodge drops a lit bomb where you were.', cue: 'A round bomb with a sparking fuse, then a blast.' },
  // On the back
  { id: 'beehive', name: 'Beehive Pack', on: 'back', text: 'When you are struck, bees pour out and chase the one who struck you, stinging as they go, then fly home.', cue: 'A yellow swarm streaming across the arena and back.' },
  { id: 'anchor', name: 'Anchor', on: 'back', text: 'You cannot be juggled for long: after two hits in the air you drop anchor and slam straight down, shaking the ground.', cue: 'The anchor falls on its chain, you follow it down, a heavy ring on landing.' },
  { id: 'warfan', name: 'Great Fan', on: 'back', text: 'Each heavy swing sends a gust that blows the opponent far across the arena.', cue: 'White wind streaks and leaves, and a fighter skidding backwards.' },
  { id: 'turtleshell', name: 'Turtle Shell', on: 'back', fresh: true, text: 'Only a blow from straight ahead can hurt you directly: blows to your sides and back glance off the shell. Arts and ultimates still go through. The shell cracks after turning aside 30 damage and breaks at 60.', cue: 'A clang and sparks off the shell; cracks spreading across it; green shards flying when it breaks.' },
  { id: 'turtleshell_cracked', name: 'Turtle Shell, cracked', on: 'back', fresh: true, text: 'The same shell once it has turned aside half of what it can take.', cue: 'Dark cracks across the dome and one side plate broken short.' },
  { id: 'sentry', name: 'Clockwork Sentry', on: 'back', fresh: true, text: 'Every 14 seconds you set a toy soldier down where you stand. It fires four rockets at the opponent, then winds down. Any hit knocks it over.', cue: 'The key turning on your back, the toy planted with a clank, small rockets in arcs.' },
  { id: 'cometlance', name: 'Comet Lance', on: 'back', fresh: true, text: 'Every orb you take lights one segment. With all three lit, the lance fires a single shot across the whole arena. Being thrown knocks a segment dark.', cue: 'Segments lighting gold on your back, a warning line, then a streak of light the length of the stage.' },
  { id: 'rockets', name: 'Festival Rockets', on: 'back', text: 'When the opponent is far off, the rockets light and carry you across the arena into them.', cue: 'A trail of sparks and smoke the length of the arena, ending in a burst of fireworks.' },
  { id: 'teslacoil', name: 'Tesla Coil', on: 'back', text: 'For four seconds in every ten, anything near you is struck by arcs twice a second.', cue: 'Blue arcs jumping from your back; the coil dark and ticking while it rests.' },
  { id: 'monkey', name: 'Cymbal Monkey', on: 'back', text: 'When your combo reaches four hits, the monkey claps its cymbals and everything near you is stunned.', cue: 'A brass crash, a ring of gold, stars round the opponent\'s head.' },
  { id: 'batcape', name: 'Bat Cloak', on: 'back', text: 'Hit while badly hurt, you burst into bats and come together somewhere else, untouched.', cue: 'A cloud of bats scattering, then gathering behind the opponent.' },
  { id: 'flag', name: "Archer's Flag", on: 'back', text: 'Every twenty seconds you plant a flag. A volley of arrows falls on that ground a moment later, and again whenever the opponent steps into it.', cue: 'A banner in the ground, shadows of arrows, then the arrows.' },
  { id: 'starcape', name: 'Star-Chart Cape', on: 'back', text: 'Every ten seconds a falling star lands where the opponent is standing.', cue: 'A shadow growing on the ground for a second, then a streak from the sky and a crater.' },
  { id: 'scorpiontail', name: 'Scorpion Tail', on: 'back', text: 'The tail strikes on its own at an opponent who gets behind or beside you, and its sting poisons.', cue: 'The tail whipping over your shoulder; purple bubbles on the stung fighter.' },
  // On the shoulder
  { id: 'cannon', name: 'Shoulder Cannon', on: 'shoulder', text: 'Every five seconds the cannon fires a ball the way you are facing. It knocks back whatever it hits, and you a little too.', cue: 'A flash and smoke at your shoulder, a black ball in an arc, a blast.' },
  { id: 'parrot', name: 'Heckling Parrot', on: 'shoulder', text: 'Every nine seconds the parrot flies at the opponent and breaks whatever they were doing.', cue: 'A green streak, a flurry of feathers round their head, a wind-up cut short.' },
  { id: 'imp', name: 'Clinging Imp', on: 'shoulder', fresh: true, text: 'Your fourth hit throws the imp onto the opponent\'s head. It drains them and feeds you until they land a hit on you.', cue: 'The imp leaping across, clamped on their head with its legs kicking, a red thread running back to you.' },
  { id: 'luckycat', name: 'Lucky Cat', on: 'shoulder', text: 'Your hits knock coins out of the opponent. Every eighth coin brings a giant gold coin down on their head.', cue: 'Coins scattering with each hit, then a coin the size of a cartwheel falling from the sky.' },
  { id: 'pufferfish', name: 'Pufferfish', on: 'shoulder', text: 'Caught in a combo, you puff up into a ball of spikes, breaking it and throwing the attacker off.', cue: 'Your body swelling round and spiked for a moment, the opponent bounced away.' },
  // On the arm
  { id: 'springglove', name: 'Spring Glove', on: 'arm', text: 'When the opponent closes in while you are recovering, a boxing glove fires out on a spring and punches them away.', cue: 'A red glove on a long spring, and the opponent sent flying.' },
  { id: 'yoyo', name: 'Wrecking Yo-yo', on: 'arm', text: 'After the last blow of a combo, the yo-yo flies out and comes back, striking on the way out and on the way in.', cue: 'A spinning disc on a string, out to full reach and snapping home.' },
  { id: 'portalbangles', name: 'Portal Bangles', on: 'arm', text: 'Your dodge becomes a step through a door: you vanish and come out behind the opponent.', cue: 'An orange ring where you were, a blue ring where you arrive.' },
  { id: 'catapult', name: 'Catapult Gauntlet', on: 'arm', text: 'Your throws fling the opponent the whole width of the arena. They bounce off the far edge.', cue: 'A fighter crossing the screen in a flat arc and rebounding.' },
  // At the belt
  { id: 'orrery', name: 'Orrery Belt', on: 'belt', text: 'Three small planets circle your waist. Each bumps an opponent it touches, and each stops one thing thrown at you before it must reform.', cue: 'Three coloured balls in orbit, popping and returning.' },
  { id: 'balloons', name: 'Balloon Bundle', on: 'belt', text: 'Three balloons. Each one takes a launch for you: it pops, and you stay on the ground.', cue: 'Balloons bobbing above your hip; a pop and a puff of confetti each time one saves you.' },
  { id: 'squirebell', name: "Squire's Bell", on: 'belt', fresh: true, text: 'Every 16 seconds the bell rings and a half-size squire runs in to fight beside you for 8 seconds. It can be knocked out.', cue: 'A bright ring from your hip and a small fighter in your colours dropping in with a wooden sword.' },
  { id: 'irondraught', name: 'Iron Draught', on: 'belt', fresh: true, text: 'A blow that would throw you turns you to iron instead. For 4 seconds you cannot be thrown or staggered and take half damage, but you are slow and cannot dodge.', cue: 'Your whole body goes polished grey with a clang and sparks come off every hit.' },
  { id: 'soullantern', name: 'Soul Lantern', on: 'belt', text: 'Every hit you land frees a wisp that circles you. At five, they all fly at the opponent together.', cue: 'Pale blue wisps gathering round you, then a volley.' },
  { id: 'matryoshka', name: 'Nesting Doll', on: 'belt', text: 'At half health and again at a quarter, you leave a painted doll behind. The opponent cannot help attacking it first.', cue: 'A doll standing where you were, smaller each time, breaking open when struck.' },
  // On the legs and feet
  { id: 'ballchain', name: 'Ball and Chain', on: 'feet', text: 'An iron ball drags behind you. Turn sharply and it swings round, striking whatever it sweeps.', cue: 'A black ball on a chain trailing you and whipping round in an arc.' },
  { id: 'springshoes', name: 'Spring Shoes', on: 'feet', text: 'Your dodge is a high hop. Where you land, the ground jumps.', cue: 'A tall arc over an attack and a ring of dust on landing.' },
  { id: 'iceskates', name: 'Ice Skates', on: 'feet', text: 'You leave a trail of ice. You glide on it; the opponent slides and cannot stop or turn.', cue: 'White ribbons across the ground and a fighter skidding past their mark.' },
  { id: 'oilcan', name: 'Oil Can', on: 'belt', text: 'Each dodge leaves a slick of oil. The opponent slips in it, and any fire sets it alight.', cue: 'Black pools; a fighter\'s feet going out from under them; a pool catching fire.' },
  { id: 'spider', name: 'Spider Brooch', on: 'neck', text: 'Where you are knocked down, a web is left. The opponent who steps in it is stuck fast for a moment.', cue: 'A white web on the ground and a fighter straining against threads.' },
];
