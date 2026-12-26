/**
 * Leaderboard display-name sanitizer & appropriateness filter.
 * Zero external dependencies — used identically by Cloudflare Workers and local Bun server.
 */

const LEET_MAP: Record<string, string> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "6": "g",
  "7": "t",
  "8": "b",
  "9": "g",
  "@": "a",
  "$": "s",
  "!": "i",
  "+": "t",
};

// Unambiguous profanity, slurs, hate speech, explicit terms, and severe abuse substrings
const BLOCKED_SUBSTRINGS = [
  "fuck", "fuk", "fck", "phuck", "shit", "shyt", "bitch", "biatch", "cunt",
  "nigger", "nigga", "nigr", "faggot", "fagot", "dyke", "tranny", "retard",
  "chink", "spic", "kike", "wetback", "beaner", "gook", "coon", "raghead",
  "towelhead", "zipperhead", "cracker", "honky", "nazi", "hitler", "holocaust",
  "swastika", "heilhitler", "whitepower", "whitemaster", "klux",
  "whore", "slut", "skank", "twat", "wanker", "wank", "bollocks", "bellend",
  "dickhead", "cocksuck", "motherfuck", "bullshit", "horseshit", "dipshit",
  "asshole", "arsehole", "jackass", "dumbass", "bastard", "pussy", "dildo",
  "vibrator", "penis", "vagina", "clitoris", "clit", "scrotum", "testicle",
  "blowjob", "handjob", "rimjob", "footjob", "cumshot", "creampie", "bukkake",
  "gangbang", "threesome", "orgasm", "ejaculat", "masturbat", "jackoff",
  "jerkoff", "pornhub", "xvideos", "xhamster", "onlyfans", "hentai", "porn",
  "titties", "boobies", "boobs", "nipple", "jizz", "semen", "sperm", "erection",
  "boner", "fellatio", "cunnilingus", "bdsm", "fetish", "sodomy", "anal",
  "rape", "rapist", "molest", "pedophil", "pedo", "incest", "bestiality",
  "zoophil", "necrophil", "suicide", "killurself", "killyourself", "hangyourself",
  "slityour", "schoolshoot", "terrorist", "jihad", "alqaeda",
];

// Short / ambiguous terms checked on word boundaries to avoid false positives (e.g. "Cassie")
const BLOCKED_WORDS = new Set([
  "ass", "arse", "cum", "tit", "tits", "fag", "fags", "hoe", "hoes",
  "sex", "sexy", "xxx", "kys", "kkk", "isis", "meth", "coke", "heroin",
  "cocaine", "weed", "piss", "turd", "crap", "cock", "cocks", "dick", "dicks",
  "milf", "dilf", "thot", "nude", "nudes", "boob", "horny", "prick", "schlong",
  "anus", "pube", "pubes", "smut", "stfu", "gtfo", "lmao",
  "admin", "administrator", "moderator", "mod", "system", "official", "staff",
]);

function normalizeForCheck(raw: string): { compact: string; collapsed: string; words: string[] } {
  const ascii = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u200B-\u200F\uFEFF]/g, "")
    .toLowerCase();

  let leet = "";
  for (const ch of ascii) {
    leet += LEET_MAP[ch] ?? ch;
  }

  const words = leet
    .split(/[^a-z]+/)
    .filter(Boolean)
    .map((w) => w.replace(/(.)\1{2,}/g, "$1"));

  const compact = leet.replace(/[^a-z]/g, "");
  // Collapse 2+ repeated letters ("fuuuuck" -> "fuck", "shiiit" -> "shit")
  const collapsed = compact.replace(/(.)\1+/g, "$1");
  return { compact, collapsed, words };
}

export interface NameCheckResult {
  ok: boolean;
  name: string;
  error?: string;
}

export function validatePlayerName(raw: unknown): NameCheckResult {
  if (typeof raw !== "string") {
    return { ok: false, name: "", error: "Please enter a name." };
  }

  const cleaned = raw
    .normalize("NFKC")
    .replace(/[\u200B-\u200F\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length < 2) {
    return { ok: false, name: "", error: "Name must be at least 2 characters." };
  }
  if (cleaned.length > 16) {
    return { ok: false, name: "", error: "Name must be 16 characters or fewer." };
  }
  if (!/^[A-Za-z0-9 _-]+$/.test(cleaned)) {
    return { ok: false, name: "", error: "Use letters, numbers, spaces, - or _ only." };
  }
  if ((cleaned.match(/[A-Za-z0-9]/g) || []).length < 2) {
    return { ok: false, name: "", error: "Include at least 2 letters or numbers." };
  }

  const { compact, collapsed, words } = normalizeForCheck(cleaned);

  for (const w of words) {
    if (BLOCKED_WORDS.has(w)) {
      return { ok: false, name: "", error: "Please choose a different name." };
    }
    const wSingle = w.replace(/(.)\1+/g, "$1");
    if (BLOCKED_WORDS.has(wSingle)) {
      return { ok: false, name: "", error: "Please choose a different name." };
    }
  }

  for (const bad of BLOCKED_SUBSTRINGS) {
    const badSingle = bad.replace(/(.)\1+/g, "$1");
    if (compact.includes(bad) || collapsed.includes(badSingle)) {
      return { ok: false, name: "", error: "Please choose a different name." };
    }
  }

  return { ok: true, name: cleaned };
}
