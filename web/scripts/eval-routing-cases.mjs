/**
 * Labelled routing prompts.
 *
 * These are the eval set for scaffold selection. Three rules kept them honest:
 *
 * 1. **Write prompts the way users write them.** No prompt here contains the
 *    scaffold's own keywords as a giveaway. "roll a ball around and knock stuff
 *    over" is in the set precisely because the old regex scored zero on it.
 *
 * 2. **`accept` is for genuine judgement calls, not for hiding failures.** If
 *    two scaffolds are both defensible for a prompt, both are listed — grading
 *    a defensible answer as wrong makes the number meaningless. If a pair shows
 *    up in `accept` repeatedly, that is evidence the two scaffolds should merge.
 *
 * 3. **Negative cases matter as much as positive ones.** A router that sends
 *    every mention of "game" to a game scaffold breaks "landing page for my
 *    game studio", so those live here too.
 */

/**
 * @typedef {Object} RoutingCase
 * @property {string} prompt
 * @property {string} expect            the best answer
 * @property {string[]} [accept]        other defensible answers
 * @property {string} [why]             what this case is testing
 */

/** @type {RoutingCase[]} */
export const ROUTING_CASES = [
  // ── games: phrasing without genre keywords ──────────────────────────────
  {
    prompt: 'roll a ball around and knock stuff over',
    expect: 'scaffold-3d-physics',
    why: 'the phrasing the old regex scored zero on — no genre word at all',
  },
  {
    prompt: 'I want to swing a wrecking ball into stacks of crates and watch them tumble',
    expect: 'scaffold-3d-physics',
    why: 'weight and momentum described, never named',
  },
  {
    prompt: 'a game about dominoes falling over in slow motion',
    expect: 'scaffold-3d-physics',
  },
  {
    prompt: 'a blocky world where I can dig tunnels and stack cubes to build a house',
    expect: 'scaffold-3d-voxel',
    why: 'Minecraft described without the word Minecraft',
  },
  {
    prompt: 'minecraft but underwater',
    expect: 'scaffold-3d-voxel',
  },
  {
    prompt: 'run and jump across platforms collecting coins, side view',
    expect: 'scaffold-2d-platformer',
  },
  {
    prompt: 'a mario style game with wall jumps',
    expect: 'scaffold-2d-platformer',
  },
  {
    prompt: 'fly a ship through an asteroid belt and blast rocks',
    expect: 'scaffold-3d-space',
  },
  {
    prompt: 'dodge traffic on a motorway at high speed',
    expect: 'scaffold-3d-drive',
  },
  {
    prompt: 'sprint forward forever, switching lanes to avoid obstacles',
    expect: 'scaffold-3d-runner',
  },
  {
    prompt: 'shoot waves of enemies from a first-person view',
    expect: 'scaffold-3d-fps',
  },
  {
    prompt: 'guide a character through floating islands, seen from behind',
    expect: 'scaffold-3d-tps',
    accept: ['scaffold-3d-arena'],
    why: 'third-person vs arena is the boundary flagged as questionable',
  },
  {
    prompt: 'collect glowing orbs in a closed arena while things chase you',
    expect: 'scaffold-3d-arena',
    accept: ['scaffold-3d-tps'],
    why: 'the same boundary from the other side',
  },
  {
    prompt: 'bullet hell shooter with a boss at the end of each wave',
    expect: 'scaffold-2d-shooter',
  },
  {
    prompt: 'a top-down game where a snake grows as it eats',
    expect: 'scaffold-game',
  },
  {
    prompt: 'tetris but the blocks are hexagons',
    expect: 'scaffold-game',
  },
  {
    prompt: 'a memory matching card game for kids',
    expect: 'scaffold-game',
  },

  // ── games where the user names a framework: genre still wins ────────────
  {
    prompt: 'build a snake game in plain javascript',
    expect: 'scaffold-game',
    why: 'a game skeleton beats a vanilla framework mention',
  },

  // ── apps: must NOT be routed to a game ──────────────────────────────────
  {
    prompt: 'a landing page for my indie game studio',
    expect: 'scaffold-vanilla',
    why: 'mentions games; is a website',
  },
  {
    prompt: 'a portfolio site showing the games I have made',
    expect: 'scaffold-vanilla',
  },
  {
    prompt: 'an admin dashboard with charts and a data table',
    expect: 'scaffold-vanilla',
    accept: ['scaffold-next', 'scaffold-react'],
  },
  {
    prompt: 'a tip calculator',
    expect: 'scaffold-vanilla-minimal',
    accept: ['scaffold-vanilla'],
  },
  {
    prompt: 'a customer support assistant that answers questions about our docs',
    expect: 'scaffold-next',
    accept: ['scaffold-vanilla'],
    why: 'a conversational product needs a server route for the model call; the chatbot scaffold is retired',
  },
  {
    prompt: 'a blog built with Next.js',
    expect: 'scaffold-next',
    why: 'explicit framework, no game intent',
  },
  {
    prompt: 'a todo app in React',
    expect: 'scaffold-react',
  },
  {
    prompt: 'a dashboard using Svelte',
    expect: 'scaffold-vanilla',
    accept: ['scaffold-react'],
    why: 'no Svelte scaffold exists; the catalog points Svelte requests at vanilla',
  },
  {
    prompt: 'a leaderboard website for our office ping pong league',
    expect: 'scaffold-vanilla',
    why: 'competitive, but a site — not a playable thing',
  },

  // ── 3D coverage, added so the confusion list means something ────────────
  //
  // Six 3D skeletons had exactly one labelled prompt each and scaffold-3d-
  // terrain had none at all, so the suite could not distinguish "the router
  // separates these reliably" from "the router was asked once and got lucky".
  // A confusion matrix built on n=1 cannot support deleting a scaffold, which
  // is what the routing suite exists to inform.
  //
  // The pairs these probe, deliberately: arena/tps (does a visible steered
  // character decide it?), fps/tps (whose eyes?), terrain/arena (is the ground
  // the subject or the floor?), terrain/voxel (is the world editable?),
  // drive/physics (arcade feel or simulation?), runner/arena (who chooses the
  // direction?).
  {
    prompt: 'wander across endless sand dunes looking for a radio tower before dark',
    expect: 'scaffold-3d-terrain',
    why: 'terrain had zero cases; the landscape is the content here',
  },
  {
    prompt: 'trek across a frozen wasteland and reach the research station alive',
    expect: 'scaffold-3d-terrain',
  },
  {
    prompt: 'explore the surface of an alien planet and map its landmarks',
    expect: 'scaffold-3d-terrain',
    accept: ['scaffold-3d-voxel'],
    why: 'genuinely ambiguous: an alien surface could be editable blocks',
  },
  {
    prompt: 'steer a little robot around a walled courtyard picking up batteries',
    expect: 'scaffold-3d-arena',
    why: 'bounded, no chase camera implied — the arena/tps boundary case',
  },
  {
    prompt: 'a hero you run around behind, jumping between ledges over a drop',
    expect: 'scaffold-3d-tps',
    why: 'visible character plus chase camera — the other side of that boundary',
  },
  {
    prompt: 'hold off waves of robots that come at you down a corridor, seen down your own gun',
    expect: 'scaffold-3d-fps',
    why: 'first person stated by viewpoint, never by acronym',
  },
  {
    prompt: 'race down a canyon road overtaking rivals before the timer runs out',
    expect: 'scaffold-3d-drive',
  },
  {
    prompt: 'a car that has to be parked by feathering the throttle, weight shifting as it rolls',
    expect: 'scaffold-3d-physics',
    accept: ['scaffold-3d-drive'],
    why: 'simulation feel is the mechanic, not the road — drive/physics boundary',
  },
  {
    prompt: 'you never stop moving forward and have to hop over things in your path',
    expect: 'scaffold-3d-runner',
    why: 'auto-forward stated as a rule, not as a genre',
  },
  {
    prompt: 'shoot down waves of fighters while flying between drifting rocks',
    expect: 'scaffold-3d-space',
  },
  {
    prompt: 'a top-down screen where you clear all the dots before the ghosts reach you',
    expect: 'scaffold-game',
    why: 'negative control for 3D: top-down does not mean 3D',
  },
  {
    prompt: 'flat side view, your ship climbs the screen while everything rains fire down at you',
    expect: 'scaffold-2d-shooter',
    why: 'a vertical shmup described by what happens on screen',
  },
  {
    prompt: 'a landing page for my indie game studio with a trailer and a mailing list',
    expect: 'scaffold-vanilla',
    why: 'negative control: mentions games, is a website',
  },
];
