export interface PasswordStrength { score: 0 | 1 | 2 | 3; label: '弱' | '中' | '强' | '极强'; percent: number }

/** Lightweight entropy-ish strength estimate for UI feedback only. */
export function passwordStrength(pw: string): PasswordStrength {
  if (!pw) return { score: 0, label: '弱', percent: 0 };
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/\d/.test(pw)) pool += 10;
  if (/[^A-Za-z0-9]/.test(pw)) pool += 32;
  if (pw.includes('-') || pw.includes('_') || pw.includes(' ')) pool += 4;
  const bits = pw.length * Math.log2(Math.max(pool, 2));
  // Penalize obvious repetition / sequences.
  const uniqueRatio = new Set(pw).size / pw.length;
  const adjusted = bits * (0.55 + 0.45 * uniqueRatio);
  if (adjusted < 40) return { score: 0, label: '弱', percent: 25 };
  if (adjusted < 65) return { score: 1, label: '中', percent: 50 };
  if (adjusted < 95) return { score: 2, label: '强', percent: 75 };
  return { score: 3, label: '极强', percent: 100 };
}

const WORDS = (
  'apple river stone cloud forest ocean mountain silver golden copper velvet harbor meadow ' +
  'lantern compass anchor beacon breeze canyon cedar coral crystal desert ember falcon garden ' +
  'glacier harbor hazel island ivory jasmine juniper kettle lagoon lemon lilac lunar magnet ' +
  'maple marble meadow misty moss nectar noble ocean olive onyx opal orchard pebble pepper ' +
  'pine plum polar pond prairie quartz quiet quill rain raven reed ribbon ridge ripple robin ' +
  'rocky rose rowan ruby saddle sage sail salt sand sapphire scarlet sea shell shore silk ' +
  'silver sky slate snow solar sparrow spice spring spruce star stone storm stream summer ' +
  'sunset surf talon tangerine temple thistle thorn tide tiger timber topaz torch trail tulip ' +
  'tundra twilight umber valley vanilla velvet violet vista walnut wave wheat whisper willow ' +
  'winter wren yellow zephyr zinc amber apricot arctic arrow aspen atlas autumn bamboo basil ' +
  'bay berry birch blaze blossom blue bonnet breeze brick bridge brook butter cabin cactus ' +
  'camel candle canyon caramel castle cedar chalk charm cherry chestnut chill cider cinnamon ' +
  'cliff clover cobalt cocoa comet compass copper coral cosmo cotton coyote crane creek cricket ' +
  'crimson crystal cypress daisy dandelion dawn delta denim desert dew diamond dune dusk eagle ' +
  'echo elder elm ember emerald falcon fern fig finch fir flax flint flora flour fog forest ' +
  'fossil fox frost garnet gem ginger glacier glade glass glen glow goat gold goose gorge ' +
  'grain granite grape grass gravel grove harbor harvest haven hawk hazel hearth heather hedge'
).split(/\s+/).filter((w, i, a) => a.indexOf(w) === i);

export const PASSPHRASE_WORDS = WORDS;

/** Memorable passphrase: 4-6 lowercase words joined by separator, crypto-random. */
export function generatePassphrase(wordCount = 5, separator = '-'): string {
  const n = Math.min(6, Math.max(4, Math.round(wordCount) || 5));
  const rand = crypto.getRandomValues(new Uint32Array(n));
  return Array.from(rand, (r) => WORDS[r % WORDS.length]).join(separator);
}
