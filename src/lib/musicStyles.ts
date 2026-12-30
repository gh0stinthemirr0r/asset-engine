// Style vocabulary for the music composer. Names are stored the way they read
// inside a sentence ("jazz fusion", "K-pop"), since the blend becomes text.

export const GENRE_FAMILIES: { family: string; genres: string[] }[] = [
  {
    family: "Pop",
    genres: [
      "pop", "dance pop", "synth-pop", "electropop", "indie pop", "dream pop", "bedroom pop", "art pop", "alt-pop", "dark pop", "chamber pop", "baroque pop",
      "power pop", "bubblegum pop", "teen pop", "Europop", "sophisti-pop", "hyperpop", "acoustic pop", "pop rock", "pop ballad", "power ballad",
      "adult contemporary", "K-pop", "J-pop", "C-pop", "Mandopop", "Cantopop", "city pop", "Shibuya-kei", "anime", "Vocaloid",
    ],
  },
  {
    family: "Hip-hop & rap",
    genres: [
      "hip hop", "rap", "boom bap", "old school hip hop", "golden age hip hop", "East Coast hip hop", "West Coast hip hop", "G-funk", "Southern hip hop",
      "Memphis rap", "crunk", "bounce", "hyphy", "trap", "melodic rap", "drill", "UK drill", "Brooklyn drill", "Chicago drill", "grime", "phonk", "drift phonk",
      "cloud rap", "emo rap", "rage", "plugg", "pluggnb", "jazz rap", "conscious hip hop", "abstract hip hop", "lo-fi hip hop", "chillhop", "jazz-hop",
      "horrorcore", "Latin trap", "trap soul",
    ],
  },
  {
    family: "R&B, soul & funk",
    genres: [
      "R&B", "contemporary R&B", "alternative R&B", "neo-soul", "soul", "Motown", "Northern soul", "Southern soul", "Philly soul", "quiet storm",
      "new jack swing", "doo-wop", "funk", "P-funk", "jazz funk", "go-go", "gospel", "Afro-soul", "psychedelic soul", "blue-eyed soul",
    ],
  },
  {
    family: "Disco & dance",
    genres: ["disco", "nu-disco", "Italo disco", "boogie", "Eurodance", "Eurobeat", "Hi-NRG", "dance", "electro funk", "French touch", "Balearic"],
  },
  {
    family: "House",
    genres: [
      "house", "deep house", "tech house", "progressive house", "electro house", "big room", "slap house", "future house", "tropical house", "afro house",
      "melodic house", "organic house", "acid house", "Chicago house", "French house", "lo-fi house", "garage house", "funky house", "soulful house", "microhouse",
    ],
  },
  {
    family: "Techno & trance",
    genres: [
      "techno", "minimal techno", "melodic techno", "hard techno", "Detroit techno", "dub techno", "acid techno", "industrial techno", "ambient techno",
      "trance", "progressive trance", "uplifting trance", "vocal trance", "psytrance", "Goa trance", "hard trance",
    ],
  },
  {
    family: "Bass & breaks",
    genres: [
      "drum and bass", "liquid drum and bass", "neurofunk", "jump-up", "jungle", "breakbeat", "big beat", "breakcore", "dubstep", "riddim", "brostep",
      "melodic dubstep", "future bass", "color bass", "wave", "EDM trap", "hybrid trap", "UK garage", "2-step", "speed garage", "bassline", "future garage",
      "footwork", "Jersey club", "Baltimore club", "Miami bass", "moombahton", "glitch hop", "drumstep",
    ],
  },
  {
    family: "Hard dance",
    genres: ["hardstyle", "rawstyle", "euphoric hardstyle", "hardcore", "happy hardcore", "gabber", "frenchcore", "speedcore", "UK hardcore", "hard house"],
  },
  {
    family: "Chill & ambient",
    genres: [
      "ambient", "dark ambient", "drone", "downtempo", "chillout", "chillwave", "trip hop", "lounge", "new age", "meditation", "space music",
      "IDM", "glitch", "wonky", "electronica", "folktronica", "indietronica", "ambient pop", "lo-fi", "sleep music",
    ],
  },
  {
    family: "Synth & retro",
    genres: [
      "synthwave", "retrowave", "outrun", "darksynth", "chillsynth", "vaporwave", "future funk", "chiptune", "8-bit", "dungeon synth", "darkwave",
      "coldwave", "new wave", "minimal wave", "EBM", "electro", "electroclash", "witch house", "industrial",
    ],
  },
  {
    family: "Rock",
    genres: [
      "rock", "classic rock", "hard rock", "soft rock", "yacht rock", "arena rock", "glam rock", "garage rock", "surf rock", "rockabilly", "psychedelic rock",
      "stoner rock", "desert rock", "space rock", "krautrock", "progressive rock", "art rock", "blues rock", "Southern rock", "heartland rock", "folk rock",
      "indie rock", "alternative rock", "grunge", "post-grunge", "Britpop", "shoegaze", "noise rock", "math rock", "post-rock", "slowcore", "gothic rock",
      "industrial rock", "J-rock", "visual kei",
    ],
  },
  {
    family: "Punk & emo",
    genres: [
      "punk rock", "pop punk", "skate punk", "hardcore punk", "post-punk", "garage punk", "ska punk", "Celtic punk", "emo", "Midwest emo", "screamo",
      "post-hardcore", "riot grrrl", "crust punk", "easycore",
    ],
  },
  {
    family: "Metal",
    genres: [
      "heavy metal", "thrash metal", "speed metal", "power metal", "symphonic metal", "progressive metal", "djent", "death metal", "melodic death metal",
      "black metal", "atmospheric black metal", "doom metal", "sludge metal", "stoner metal", "post-metal", "metalcore", "deathcore", "nu metal",
      "alternative metal", "industrial metal", "folk metal", "Viking metal", "gothic metal", "glam metal", "grindcore",
    ],
  },
  {
    family: "Jazz & blues",
    genres: [
      "jazz", "smooth jazz", "cool jazz", "bebop", "hard bop", "modal jazz", "free jazz", "jazz fusion", "acid jazz", "nu jazz", "Latin jazz", "gypsy jazz",
      "soul jazz", "vocal jazz", "noir jazz", "swing", "big band", "Dixieland", "ragtime", "exotica", "easy listening", "blues", "Delta blues", "Chicago blues",
      "electric blues", "Ethio-jazz",
    ],
  },
  {
    family: "Country & folk",
    genres: [
      "country", "classic country", "outlaw country", "country pop", "bro-country", "honky tonk", "Western swing", "bluegrass", "Americana", "alt-country",
      "red dirt", "country rock", "cowpunk", "folk", "indie folk", "folk pop", "contemporary folk", "singer-songwriter", "Appalachian folk", "Celtic",
      "Irish folk", "sea shanty", "freak folk", "neofolk", "anti-folk",
    ],
  },
  {
    family: "Latin & Brazil",
    genres: [
      "reggaeton", "dembow", "neoperreo", "salsa", "bachata", "merengue", "cumbia", "vallenato", "champeta", "tango", "nuevo tango", "bolero", "son cubano",
      "mambo", "cha-cha-cha", "Latin pop", "Latin rock", "corridos tumbados", "regional Mexican", "mariachi", "banda", "norteño", "ranchera", "samba",
      "bossa nova", "MPB", "baile funk", "forró", "axé", "sertanejo",
    ],
  },
  {
    family: "Caribbean & African",
    genres: [
      "reggae", "roots reggae", "dub", "dancehall", "ska", "rocksteady", "lovers rock", "soca", "calypso", "zouk", "kompa", "Afrobeats", "Afrobeat",
      "Afropop", "amapiano", "gqom", "kwaito", "highlife", "soukous", "mbalax", "Afro-Cuban",
    ],
  },
  {
    family: "World & regional",
    genres: [
      "Bollywood", "bhangra", "qawwali", "Indian classical", "Arabic pop", "raï", "Turkish pop", "Middle Eastern", "flamenco", "fado", "chanson",
      "schlager", "polka", "klezmer", "Balkan brass", "gamelan", "Andean folk", "Hawaiian", "enka", "Chinese folk", "Japanese folk", "Mongolian throat singing",
    ],
  },
  {
    family: "Cinematic & classical",
    genres: [
      "cinematic", "epic orchestral", "trailer music", "film score", "video game music", "anime soundtrack", "horror score", "orchestral", "classical",
      "baroque", "romantic orchestral", "impressionist", "minimalism", "modern classical", "neoclassical", "chamber music", "string quartet", "solo piano",
      "opera", "choral", "Gregorian chant", "a cappella", "musical theatre", "cabaret", "waltz", "march",
    ],
  },
  {
    family: "Worship & occasions",
    genres: ["Christian worship", "CCM", "hymn", "spiritual", "Christmas", "lullaby", "children's music", "nursery rhyme", "jingle", "stadium anthem", "barbershop"],
  },
];

export const POPULAR_GENRES = ["pop", "hip hop", "lo-fi hip hop", "synthwave", "phonk", "house", "cinematic", "indie rock", "R&B", "Afrobeats", "jazz", "ambient"];

/** Every catalog genre, for search. */
export const ALL_GENRES = GENRE_FAMILIES.flatMap((f) => f.genres);

export const INSTRUMENTS = [
  "piano", "Rhodes", "Hammond organ", "synth pads", "analog synth bass", "arpeggiated synths", "acoustic guitar", "clean electric guitar", "distorted guitar",
  "bass guitar", "upright bass", "live drums", "808s", "breakbeat drums", "drum machine", "strings", "violin", "cello", "brass section", "saxophone", "trumpet",
  "flute", "harp", "choir", "marimba", "vibraphone", "bells", "music box", "sitar", "koto", "steel drums", "accordion", "banjo", "harmonica", "taiko drums",
];

export const MOODS = [
  "uplifting", "euphoric", "nostalgic", "melancholic", "bittersweet", "dreamy", "romantic", "hopeful", "peaceful", "chill", "groovy", "playful",
  "energetic", "aggressive", "dark", "tense", "mysterious", "haunting", "epic", "triumphant",
];

export const PRODUCTION = [
  "lo-fi", "polished", "live recording", "analog warmth", "tape saturation", "vinyl crackle", "lush reverb", "dry and intimate", "wide stereo", "minimal",
  "heavy bass", "punchy drums", "70s", "80s", "90s", "2000s", "modern",
];

export const VOCALS = [
  "female vocals", "male vocals", "duet", "choir", "harmonies", "breathy", "powerful", "raspy", "soulful", "falsetto", "whispered", "rap", "spoken word", "auto-tuned",
];

/** Blend colors, strongest genre first. */
export const BLEND_COLORS = ["var(--pink)", "var(--accent)", "var(--cyan)", "var(--warn)", "var(--ok)"];

export const MAX_GENRES = 5;
export const MAX_TAGS = 8;

export interface GenreWeight {
  name: string;
  weight: number;
}

export function cap(s: string) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** Whole percentages that sum to exactly 100 (largest remainder). */
function toPercent(raw: number[]): number[] {
  const total = raw.reduce((a, b) => a + b, 0);
  const exact = total > 0 ? raw.map((r) => (r * 100) / total) : raw.map(() => 100 / Math.max(1, raw.length));
  const out = exact.map(Math.floor);
  let short = 100 - out.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => [e - Math.floor(e), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (short <= 0) break;
    out[i] += 1;
    short -= 1;
  }
  return out;
}

/** Set one genre's share and spread the rest across the others in proportion. */
export function setShare(genres: GenreWeight[], index: number, value: number): GenreWeight[] {
  if (genres.length < 2) return genres.map((g) => ({ ...g, weight: 100 }));
  const v = Math.max(5, Math.min(100 - 5 * (genres.length - 1), Math.round(value)));
  const others = genres.filter((_, i) => i !== index);
  const rest = toPercent(others.map((g) => Math.max(g.weight, 0.0001))).map((p) => (p * (100 - v)) / 100);
  const raw = genres.map((_, i) => (i === index ? v : rest[i < index ? i : i - 1]));
  // Never round a genre away entirely; the backend drops 0% entries.
  const pct = toPercent(raw.map((r, i) => (i === index ? r : Math.max(r, 1))));
  return genres.map((g, i) => ({ ...g, weight: pct[i] }));
}

export function addGenre(genres: GenreWeight[], name: string): GenreWeight[] {
  if (genres.some((g) => g.name.toLowerCase() === name.toLowerCase()) || genres.length >= MAX_GENRES) return genres;
  const next = [...genres, { name, weight: 0 }];
  return genres.length === 0 ? [{ name, weight: 100 }] : setShare(next, next.length - 1, 100 / next.length);
}

export function removeGenre(genres: GenreWeight[], index: number): GenreWeight[] {
  const next = genres.filter((_, i) => i !== index);
  const pct = toPercent(next.map((g) => g.weight));
  return next.map((g, i) => ({ ...g, weight: pct[i] }));
}

/** Mirrors the backend's reading of the blend, for labels next to sliders. */
export function emphasis(weight: number, isLead: boolean): string {
  if (isLead) return weight >= 60 ? "Primary" : "Lead";
  if (weight >= 35) return "Strong";
  if (weight >= 15) return "Influence";
  return "Touch";
}
