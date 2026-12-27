/**
 * "Catch the promise": reads a student message in English, Hindi or Hinglish and
 * proposes a callback. Plain rules, no model, so the same words always give the
 * same answer and nothing leaves the workspace.
 *
 * It only ever proposes. A person adds, edits or dismisses the suggestion.
 */
import { DAY, HOUR, MINUTE, isOpen, istAt, istParts, minuteOfDay, nextOpen, type OfficeHours, OFFICE_HOURS } from './time.ts';

export type Suggestion =
  | {
      kind: 'callback';
      /** Null while something still has to be asked. */
      at: number | null;
      /** Offered beside the requested time, never swapped in silently. */
      alternative: number | null;
      ask: 'am_or_pm' | 'time' | 'day' | null;
      /** The two readings when the question is morning or evening. */
      options: number[];
      withWhom: string | null;
      phrase: string;
    }
  | { kind: 'no_calls'; phrase: string };

const NUMBER_WORDS: Record<string, number> = {
  ek: 1, एक: 1, do: 2, दो: 2, teen: 3, तीन: 3, char: 4, chaar: 4, चार: 4, panch: 5, paanch: 5, पांच: 5, पाँच: 5,
  chhe: 6, chhah: 6, chah: 6, छह: 6, छः: 6, saat: 7, सात: 7, aath: 8, आठ: 8, nau: 9, नौ: 9, das: 10, दस: 10,
  gyarah: 11, ग्यारह: 11, barah: 12, बारह: 12,
};

const WEEKDAYS: Array<[RegExp, number]> = [
  [/\b(sunday|sun|ravivaa?r|itvaa?r)\b|रविवार|इतवार/, 0],
  [/\b(monday|mon|somvaa?r)\b|सोमवार/, 1],
  [/\b(tuesday|tues?|mangalvaa?r)\b|मंगलवार/, 2],
  [/\b(wednesday|wed|budhvaa?r)\b|बुधवार/, 3],
  [/\b(thursday|thurs?|guruvaa?r|brihaspativaa?r|veervaa?r)\b|गुरुवार|गुरूवार/, 4],
  [/\b(friday|fri|shukra?vaa?r)\b|शुक्रवार/, 5],
  [/\b(saturday|sat|shanivaa?r)\b|शनिवार/, 6],
];

const PEOPLE: Array<[RegExp, string]> = [
  [/\b(papa|pitaji|father|dad)\b|पापा|पिताजी/, 'father'],
  [/\b(mummy|mumm?a|mother|mom|maa)\b|मम्मी|माँ|मां/, 'mother'],
  [/\bparents?\b|माता-पिता|घरवाल/, 'parents'],
  [/\b(husband|pati)\b|पति/, 'husband'],
  [/\b(wife|patni)\b|पत्नी/, 'wife'],
  [/\b(brother|bhai|bhaiya)\b|भाई|भैया/, 'brother'],
  [/\b(sister|behen|didi)\b|बहन|दीदी/, 'sister'],
];

const CONTACT_WORD = /\b(call|phone|ring|callback|call back|baat|contact|bat karna)\b|कॉल|फोन|फ़ोन|बात/;
const NO_CALLS =
  /\b(call|phone|calls)\b[^.?!\n]{0,12}\b(mat|na|nahi|nahin)\s*(kar|karna|karo|kare|kijiye|kijiyega|karen)\b|\b(do not|don'?t|dont|please stop|stop|no more|no)\s+(call|calling|calls|phoning|phone)\b|(कॉल|फोन|फ़ोन)[^।.?!\n]{0,12}(मत|ना|नहीं)\s*(कर|करना|करो|करें|कीजिए)/;
/** "mat karna abhi" and "kal mat karna" still say no. A question does not. */
const PAST =
  /\b(kiya|kiye|ki|kari|kara|hua|hui|aaya|aayi|aya|ayi|liya|mila)\s*(tha|thi|the|hai|gaya)?\b\s*($|[.,!?]|\b(tha|thi|the|par|lekin|but|aur|and)\b)|\b(called|missed|spoke|talked)\b|(किया|हुई|हुआ|आया|आई)\s*(था|थी|थे|है)?/;

const devanagariDigits = (s: string) => s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));

interface Clock {
  hour: number;
  minute: number;
  meridiem: 'am' | 'pm' | null;
  /** True for "after 6" and "6 ke baad". */
  after: boolean;
  text: string;
  index: number;
}

function readClock(t: string): Clock | null {
  const words = Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join('|');
  const spoken = new RegExp(
    `(?<![a-z\\d])(?:(saa?dh?e|साढ़े|साढे|sava|sawa|सवा|paune|पौने)\\s+)?(\\d{1,2}|${words})(?:[:.](\\d{2}))?\\s*(baje|bje|baj[ae]y?|बजे|o'?clock)`,
    'u',
  ).exec(t);
  const numeric = /(?:^|[^\d:.])(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)(?![a-z])/.exec(t);
  const afterEnglish = /\b(?:after|at|by|around)\s+(\d{1,2})(?:[:.](\d{2}))?(?!\s*(?:\d|%|min|hour|day|week|month|year|lakh|k\b|th|st|nd|rd))/.exec(t);
  const afterHindi = /(\d{1,2})(?:[:.](\d{2}))?\s*(?:baje\s*)?(?:ke\s*baad|के\s*बाद)/.exec(t);

  const build = (h: number, m: number, meridiem: Clock['meridiem'], text: string, index: number): Clock | null =>
    h >= 0 && h <= 23 && m >= 0 && m < 60 ? { hour: h, minute: m, meridiem, after: /after|baad|बाद/.test(t.slice(Math.max(0, index - 8), index + text.length + 10)), text, index } : null;

  if (numeric) return build(Number(numeric[1]), Number(numeric[2] ?? 0), numeric[3]!.startsWith('a') ? 'am' : 'pm', numeric[0].trim(), numeric.index);
  if (spoken) {
    const base = NUMBER_WORDS[spoken[2]!] ?? Number(spoken[2]);
    let total = base * 60 + Number(spoken[3] ?? 0);
    if (spoken[1]) total += /saa?dh?e|साढ/.test(spoken[1]) ? 30 : /sa[vw]a|सवा/.test(spoken[1]) ? 15 : -15;
    return build(Math.floor(total / 60), total % 60, null, spoken[0].trim(), spoken.index);
  }
  if (afterHindi) return build(Number(afterHindi[1]), Number(afterHindi[2] ?? 0), null, afterHindi[0].trim(), afterHindi.index);
  if (afterEnglish) return build(Number(afterEnglish[1]), Number(afterEnglish[2] ?? 0), null, afterEnglish[0].trim(), afterEnglish.index);
  return null;
}

function readPeriod(t: string): 'morning' | 'afternoon' | 'evening' | 'night' | null {
  if (/\b(subah|subha|morning)\b|सुबह/.test(t)) return 'morning';
  if (/\b(dopahar|dopeher|dupahar|afternoon|noon)\b|दोपहर/.test(t)) return 'afternoon';
  if (/\b(shaam|sham|evening)\b|शाम/.test(t)) return 'evening';
  if (/\b(raat|night)\b|रात/.test(t)) return 'night';
  return null;
}

/** Whole days from the message date, or null when no day is named. */
function readDay(t: string, sent: number): number | null {
  if (/\b(parson?|day after tomorrow)\b|परसों/.test(t)) return 2;
  if (/\b(kal|tomorrow|tmrw?|tomm?orow)\b|कल/.test(t)) return 1;
  if (/\b(aaj|today|abhi|tonight)\b|आज|अभी/.test(t)) return 0;
  const today = istParts(sent).weekday;
  for (const [pattern, day] of WEEKDAYS) {
    if (pattern.test(t)) {
      const ahead = (day - today + 7) % 7;
      return ahead === 0 ? 7 : ahead;
    }
  }
  return null;
}

/** The sentence that holds the request, so a person can check the reading. */
function sentenceAround(original: string, index: number): string {
  const before = Math.max(original.lastIndexOf('.', index - 1), original.lastIndexOf('!', index - 1), original.lastIndexOf('?', index - 1), original.lastIndexOf('\n', index - 1), original.lastIndexOf('।', index - 1));
  const rest = original.slice(index);
  const stop = rest.search(/[!?\n।]|\.(?!\d)/);
  const text = original.slice(before + 1, stop === -1 ? undefined : index + stop).trim();
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}

export function readPromise(message: string, sentAt: number, hours: OfficeHours = OFFICE_HOURS): Suggestion | null {
  const original = devanagariDigits(message);
  const t = original.toLowerCase();
  if (t.length > 2000) return null;

  const refusal = NO_CALLS.exec(t);
  // "Kal call mat karna, parso karna" moves the call. It does not refuse calls.
  if (refusal && readDay(t.slice(0, refusal.index), sentAt) === null && readDay(t, sentAt) === null) {
    return { kind: 'no_calls', phrase: sentenceAround(original, refusal.index) };
  }

  const contact = CONTACT_WORD.exec(t);
  if (!contact) return null;

  const relative = /\b(\d{1,2}|half|aadhe|ek|do|teen|a|an)\s*(minutes?|mins?|hours?|hrs?|ghante?|ghanta|din|days?)\s*(baad|mein|me|later|ke baad)?\b|(\d{1,2})\s*(मिनट|घंटे|घंटा)/.exec(t);
  const day = readDay(refusal ? t.slice(refusal.index + refusal[0].length) || t : t, sentAt);
  const clock = readClock(t);
  const period = readPeriod(t);
  if (PAST.test(t) && !clock && !period) return null;
  if (PAST.test(t) && /\b(tha|thi|the|called|missed|spoke|talked)\b|था|थी/.test(t) && !/\b(karna|karo|kijiye|karein|karen|please|can you|could you|will you)\b|करना|करें|कीजिए/.test(t)) return null;

  const withWhom = PEOPLE.find(([p]) => p.test(t))?.[1] ?? null;
  const phrase = sentenceAround(original, clock?.index ?? contact.index);
  const finish = (at: number): Suggestion => ({
    kind: 'callback',
    at,
    alternative: isOpen(at, hours) ? null : nextOpen(at, hours),
    ask: null,
    options: [],
    withWhom,
    phrase,
  });

  if (relative && !clock && /baad|mein|\bme\b|later|\bin\b|मिनट|घंट/.test(t)) {
    const word = relative[1] ?? relative[4] ?? '1';
    const amount = word === 'half' || word === 'aadhe' ? 0.5 : word === 'a' || word === 'an' ? 1 : (NUMBER_WORDS[word] ?? Number(word));
    const unit = relative[2] ?? relative[5] ?? '';
    const size = /^m|मिनट/.test(unit) ? MINUTE : /^h|gh|घंट/.test(unit) ? HOUR : DAY;
    if (amount > 0) return finish(sentAt + amount * size);
  }

  if (!clock && day === null && !period) return null;

  if (!clock) {
    return { kind: 'callback', at: null, alternative: null, ask: 'time', options: [], withWhom, phrase };
  }

  let { hour } = clock;
  const { minute, meridiem } = clock;
  if (meridiem === 'pm' && hour < 12) hour += 12;
  else if (meridiem === 'am' && hour === 12) hour = 0;
  else if (!meridiem && hour <= 12) {
    if (period === 'morning') hour = hour === 12 ? 0 : hour;
    else if (period === 'afternoon' || period === 'evening') hour = hour === 12 ? 12 : hour + 12;
    else if (period === 'night') hour = hour === 12 ? 24 : hour < 6 ? hour : hour + 12;
    else if (hour >= 5 && hour <= 9) {
      // "5 baje" is a real question. Office workers do say it for early mornings.
      const offset = day ?? 0;
      const options = [istAt(sentAt, offset, hour * 60 + minute), istAt(sentAt, offset, (hour + 12) * 60 + minute)].map((o) => (day === null && o < sentAt ? o + DAY : o));
      return { kind: 'callback', at: null, alternative: null, ask: 'am_or_pm', options, withWhom, phrase };
    } else if (hour >= 1 && hour <= 4) hour += 12; // nobody asks for a 3 am call; still shown for confirmation
  }

  const wanted = hour * 60 + minute;
  const offset = day ?? (wanted > minuteOfDay(sentAt) ? 0 : 1);
  return finish(istAt(sentAt, offset, wanted));
}
