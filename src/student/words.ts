import type { Language } from '../shared/domain.ts';
import { clockTime, dayName, istParts } from '../shared/time.ts';

/** Every sentence a student can see, in both languages, side by side. */
const TEXT = {
  // Enquiry form
  title: ['Talk to a counsellor', 'काउंसलर से बात करें'],
  intro: ['Tell us what you want to study. A counsellor will help you compare universities, fees and exams. It is free.', 'बताइए आप क्या पढ़ना चाहते हैं। काउंसलर आपको यूनिवर्सिटी, फीस और परीक्षा की तुलना करने में मदद करेंगे। यह मुफ़्त है।'],
  introDesk: ['Welcome. Fill this in and a counsellor will come to you.', 'आपका स्वागत है। यह फ़ॉर्म भरें, काउंसलर आपके पास आएँगे।'],
  name: ['Full name', 'पूरा नाम'],
  mobile: ['Mobile number', 'मोबाइल नंबर'],
  mobileHint: ['Counsellors never see it. They reach you through the system.', 'काउंसलर इसे कभी नहीं देखते। वे सिस्टम के ज़रिए आपसे संपर्क करते हैं।'],
  course: ['Course', 'कोर्स'],
  chooseCourse: ['Choose a course', 'कोर्स चुनें'],
  after12: ['After 12th', '12वीं के बाद'],
  afterGrad: ['After graduation', 'ग्रेजुएशन के बाद'],
  unsure: ['Not sure yet', 'अभी तय नहीं'],
  university: ['University', 'यूनिवर्सिटी'],
  optional: ['optional', 'वैकल्पिक'],
  helpDecide: ['Help me decide', 'चुनने में मदद करें'],
  speak: ['Which language should we speak?', 'हम किस भाषा में बात करें?'],
  who: ['Who is filling this in?', 'यह फ़ॉर्म कौन भर रहा है?'],
  self: ['I am the student, 18 or older', 'मैं स्टूडेंट हूँ, 18 या उससे ज़्यादा'],
  guardian: ['I am a parent or guardian', 'मैं माता-पिता या अभिभावक हूँ'],
  under18: ['If the student is under 18, a parent or guardian should fill this in.', 'स्टूडेंट 18 से कम है तो माता-पिता या अभिभावक यह फ़ॉर्म भरें।'],
  send: ['Ask for help', 'मदद माँगें'],
  sending: ['Sending', 'भेज रहे हैं'],
  sample: ['Test page. Please use a made-up name and number.', 'यह टेस्ट पेज है। कृपया नकली नाम और नंबर डालें।'],
  fill: ['Fill it in for me', 'मेरे लिए भर दें'],
  thanksDesk: ['Thank you. Please take a seat, a counsellor will call your name.', 'धन्यवाद। कृपया बैठिए, काउंसलर आपका नाम पुकारेंगे।'],
  nextVisitor: ['Next visitor', 'अगले विज़िटर'],
  check: ['Please check the marked fields.', 'कृपया निशान वाली जगहें देखें।'],
  needName: ['Enter your full name.', 'अपना पूरा नाम लिखें।'],
  needMobile: ['Enter a 10-digit Indian mobile number.', '10 अंकों का भारतीय मोबाइल नंबर लिखें।'],
  needCourse: ['Choose a course, or “Not sure yet”.', 'कोर्स चुनें, या “अभी तय नहीं”।'],
  needWho: ['Choose one.', 'एक चुनें।'],
  needConsent: ['Tick this so a counsellor may contact you.', 'काउंसलर संपर्क कर सकें, इसके लिए यहाँ टिक करें।'],
  // Chat
  chat: ['Chat', 'चैट'],
  choices: ['My choices', 'मेरी पसंद'],
  phone: ['Sample phone', 'सैंपल फ़ोन'],
  finding: ['Finding your counsellor', 'काउंसलर ढूँढ रहे हैं'],
  askMore: ['We may only write where you wrote to us. How else may we reach you?', 'हम सिर्फ़ वहीं लिख सकते हैं जहाँ आपने हमें लिखा। और कैसे संपर्क करें?'],
  withYou: ['{name} is helping you', 'काउंसलर: {name}'],
  shut: ['The office opens {when}', 'ऑफ़िस {when} खुलेगा'],
  and: ['and', 'और'],
  new: ['New', 'नया'],
  next: ['What happens next', 'आगे क्या होगा'],
  next1: ['A counsellor replies here in office hours: Monday to Saturday, 10 am to 6 pm.', 'काउंसलर ऑफ़िस के समय में यहीं जवाब देंगे: सोमवार से शनिवार, सुबह 10 से शाम 6 बजे।'],
  next2: ['You decide how we contact you, and can change it any time.', 'हम आपसे कैसे संपर्क करें, यह आप तय करते हैं और कभी भी बदल सकते हैं।'],
  next3: ['Your details go to a university only if you say yes.', 'आपकी जानकारी यूनिवर्सिटी को तभी जाएगी जब आप हाँ कहेंगे।'],
  hello: ['Thanks, {name}. Your enquiry is with us, and you can write here any time.', 'धन्यवाद {name}। आपकी पूछताछ हमें मिल गई है। यहाँ कभी भी लिखें।'],
  welcomeBack: ['Hello {name}. This is your private page. Messages from now on appear here.', 'नमस्ते {name}। यह आपका निजी पेज है। अब से मैसेज यहाँ दिखेंगे।'],
  starters: ['Tap one to start', 'शुरू करने के लिए एक चुनें'],
  start1: ['Please call me tomorrow at 5 pm', 'कल शाम 5 बजे कॉल कीजिए'],
  start2: ['How much is the full fee?', 'पूरी फीस कितनी है?'],
  start3: ['Can I pay in parts?', 'क्या फीस किस्तों में दे सकते हैं?'],
  start4: ['Which documents do I need?', 'कौन से दस्तावेज़ चाहिए?'],
  write: ['Write a message', 'मैसेज लिखें'],
  sendMessage: ['Send', 'भेजें'],
  hiddenNumber: ['Your number was hidden from the counsellor. To change your contact, use My choices.', 'आपका नंबर काउंसलर से छिपा दिया गया। संपर्क बदलने के लिए “मेरी पसंद” देखें।'],
  offline: ['No connection. Your message is still here.', 'कनेक्शन नहीं है। आपका मैसेज यहीं है।'],
  trouble: ['Something went wrong. Please try again.', 'कुछ गड़बड़ हुई। कृपया फिर कोशिश करें।'],
  loadAgain: ['Load the page again', 'पेज फिर से लोड करें'],
  want: ['I want this one', 'मुझे यह चाहिए'],
  yourPick: ['Your choice. Your counsellor will help you apply.', 'आपकी पसंद। आवेदन में काउंसलर मदद करेंगे।'],
  iWant: ['I want {uni}', 'मुझे {uni} चाहिए'],
  fee: ['Fee for the full programme', 'पूरे प्रोग्राम की फीस'],
  sessionWord: ['Session', 'सेशन'],
  checkedOn: ['Approval record checked', 'मान्यता की जाँच'],
  notChecked: ['Approval not checked yet. Ask your counsellor.', 'मान्यता की जाँच बाकी है। काउंसलर से पूछें।'],
  missedCall: ['Missed call from {name}', 'मिस्ड कॉल: {name}'],
  // Choices
  mayContact: ['How may we contact you?', 'हम आपसे कैसे संपर्क करें?'],
  mayContactNote: ['Changes work at once, even for messages already scheduled.', 'बदलाव तुरंत लागू होता है, पहले से तय मैसेज पर भी।'],
  call: ['Calls', 'कॉल'],
  whatsapp: ['WhatsApp', 'WhatsApp'],
  sms: ['SMS', 'SMS'],
  email: ['Email', 'ईमेल'],
  on: ['On', 'चालू'],
  off: ['Off', 'बंद'],
  sharing: ['Sharing with universities', 'यूनिवर्सिटी के साथ जानकारी'],
  sharingNone: ['Nobody has asked to share your details. Nothing is sent to a university unless you agree here.', 'किसी ने आपकी जानकारी साझा करने के लिए नहीं पूछा है। यहाँ सहमति दिए बिना यूनिवर्सिटी को कुछ नहीं भेजा जाता।'],
  mayWeShare: ['May we share these with {uni}?', 'क्या हम यह {uni} को भेज सकते हैं?'],
  agree: ['Yes, share', 'हाँ, भेजें'],
  decline: ['No', 'नहीं'],
  agreed: ['You agreed to share', 'आपने सहमति दी'],
  declined: ['You said no. Nothing is shared.', 'आपने मना किया। कुछ नहीं भेजा जाएगा।'],
  withdrawn: ['You took this back. Nothing more is shared.', 'आपने सहमति वापस ली। अब कुछ नहीं भेजा जाएगा।'],
  withdrawnAfter: ['You took this back. The counsellor will tell the university, which already has the details.', 'आपने सहमति वापस ली। यूनिवर्सिटी के पास जानकारी पहुँच चुकी है, काउंसलर उन्हें बताएँगे।'],
  takeBack: ['Take back permission', 'सहमति वापस लें'],
  allowAgain: ['Allow it', 'अनुमति दें'],
  sharedOn: ['Shared on', 'भेजा गया'],
  yourDetails: ['Your contact details', 'आपकी संपर्क जानकारी'],
  detailsNote: ['Shown to nobody at the office in full.', 'ऑफ़िस में किसी को पूरा नहीं दिखता।'],
  addEmail: ['Add an email', 'ईमेल जोड़ें'],
  changeEmail: ['Change email', 'ईमेल बदलें'],
  save: ['Save', 'सेव करें'],
  offeredNew: ['You typed {what} in the chat. Should we use it from now on?', 'आपने चैट में {what} लिखा था। क्या अब से इसे इस्तेमाल करें?'],
  useNew: ['Yes, use it', 'हाँ, इस्तेमाल करें'],
  keepOld: ['No, keep the old one', 'नहीं, पुराना रखें'],
  leave: ['Close my private page', 'मेरा निजी पेज बंद करें'],
  leaveNote: ['Do this on a shared phone or computer.', 'साझा फ़ोन या कंप्यूटर पर ऐसा ज़रूर करें।'],
  left: ['Your private page is closed', 'आपका निजी पेज बंद हो गया'],
  leftNote: ['Ask your counsellor for a new link when you want to come back.', 'दोबारा आने के लिए काउंसलर से नया लिंक माँगें।'],
  erase: ['Delete my details', 'मेरी जानकारी हटाएँ'],
  eraseNote: ['Removes your name, number, email and every message from our records.', 'आपका नाम, नंबर, ईमेल और सभी मैसेज हमारे रिकॉर्ड से हट जाएँगे।'],
  eraseSure: ['Delete everything for good?', 'सब कुछ हमेशा के लिए हटाएँ?'],
  eraseSureNote: ['Your counsellor can no longer help you with an application. This can’t be undone. Backups keep a copy for up to 30 days.', 'इसके बाद काउंसलर आपकी मदद नहीं कर पाएँगे। इसे वापस नहीं लाया जा सकता। बैकअप में 30 दिन तक एक कॉपी रहती है।'],
  eraseYes: ['Yes, delete everything', 'हाँ, सब हटाएँ'],
  eraseNo: ['Keep my details', 'मेरी जानकारी रहने दें'],
  erased: ['Your details are deleted', 'आपकी जानकारी हटा दी गई है'],
  erasedNote: ['Your name, number, email and messages are gone from our records. If you need help again, just send a new enquiry.', 'आपका नाम, नंबर, ईमेल और मैसेज हमारे रिकॉर्ड से हट गए हैं। फिर मदद चाहिए तो नई पूछताछ भेजें।'],
  erasedUni: ['{uni} already has your details. Please ask them directly to delete theirs.', '{uni} के पास आपकी जानकारी पहले से है। उसे हटाने के लिए सीधे उनसे कहें।'],
  newEnquiry: ['Send a new enquiry', 'नई पूछताछ भेजें'],
  // Calls
  calling: ['{name} is calling', '{name} का कॉल'],
  office: ['EduCRM office', 'EduCRM ऑफ़िस'],
  simulatedCall: ['Simulated phone call', 'टेस्ट के लिए नकली कॉल'],
  videoCall: ['Video call', 'वीडियो कॉल'],
  directCall: ['This test call connects the two browsers directly, so the office can see your internet address.', 'यह टेस्ट कॉल दोनों ब्राउज़र को सीधे जोड़ती है, इसलिए ऑफ़िस आपका इंटरनेट पता देख सकता है।'],
  noCamera: ['Your camera is missing, blocked or used by another app. {name} can hear you, not see you.', 'आपका कैमरा नहीं है, बंद है या कोई और ऐप उसे इस्तेमाल कर रहा है। {name} तक आपकी आवाज़ पहुँचेगी, तस्वीर नहीं।'],
  theirCamera: ['{name} has no camera on. You can hear each other.', '{name} का कैमरा चालू नहीं है। आप एक-दूसरे को सुन सकते हैं।'],
  micBlocked: ['The microphone is blocked. Allow it for this page, then answer again.', 'माइक्रोफ़ोन बंद है। इस पेज के लिए उसे चालू करें, फिर दोबारा उठाएँ।'],
  micMissing: ['No microphone was found on this device.', 'इस डिवाइस पर माइक्रोफ़ोन नहीं मिला।'],
  micBusy: ['Another app is using the microphone. Close it, then answer again.', 'कोई और ऐप माइक्रोफ़ोन इस्तेमाल कर रहा है। उसे बंद करें, फिर दोबारा उठाएँ।'],
  voiceCall: ['Voice call', 'वॉइस कॉल'],
  answer: ['Answer', 'उठाएँ'],
  reject: ['Decline', 'काटें'],
  connecting: ['Connecting', 'जोड़ रहे हैं'],
  endCall: ['End call', 'कॉल खत्म करें'],
  mute: ['Mute', 'म्यूट'],
  unmute: ['Unmute', 'अनम्यूट'],
  // Links
  opening: ['Opening your private page', 'आपका निजी पेज खुल रहा है'],
  linkUsed: ['This link has already been used', 'यह लिंक इस्तेमाल हो चुका है'],
  linkUsedNote: ['It works once, so nobody else can open your conversation. Ask your counsellor for a new one.', 'यह सिर्फ़ एक बार खुलता है, ताकि कोई और आपकी बातचीत न देख सके। काउंसलर से नया लिंक माँगें।'],
  ended: ['This page has ended', 'यह पेज खत्म हो गया है'],
  // Says nothing about an earlier record, in case the number belongs to somebody else.
  onPhone: ['Carry on from your phone', 'अब अपने फ़ोन से आगे बढ़ें'],
  onPhoneNote: ['For your safety this page has closed. Open the private link on your phone. If you have none, ask your counsellor for one.', 'आपकी सुरक्षा के लिए यह पेज बंद हो गया है। अपने फ़ोन पर आया निजी लिंक खोलें। लिंक न मिले तो काउंसलर से माँगें।'],
} as const;
export type Word = keyof typeof TEXT;
export type Say = (word: Word, fill?: Record<string, string>) => string;

export const speak = (language: Language): Say => (word, fill = {}) =>
  Object.entries(fill).reduce((s, [k, v]) => s.replace(`{${k}}`, v), TEXT[word][language === 'hi' ? 1 : 0] as string);

const HI_DAY: Record<string, string> = { Today: 'आज', Tomorrow: 'कल', Yesterday: 'कल' };
const hiDate = new Intl.DateTimeFormat('hi-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });
/** "Yesterday" or "कल", "Mon 28 Dec" or "सोम, 28 दिस॰". */
export function dayIn(language: Language, at: number, now: number): string {
  const day = dayName(at, now);
  return language === 'hi' ? (HI_DAY[day] ?? hiDate.format(at)) : day;
}
/** Inside a sentence: "tomorrow at 10:00 am" or "कल सुबह 10:00 बजे". */
export function whenIn(language: Language, at: number, now: number): string {
  const day = dayIn(language, at, now);
  if (language === 'en') return `${/^(Today|Tomorrow|Yesterday)$/.test(day) ? day.toLowerCase() : day} at ${clockTime(at)}`;
  const hour = istParts(at).hour;
  return `${day} ${hour < 12 ? 'सुबह' : hour < 16 ? 'दोपहर' : hour < 20 ? 'शाम' : 'रात'} ${clockTime(at).replace(/ [ap]m$/, '')} बजे`;
}

/** Used until we know which language the student chose. */
export const browserLanguage: Language = navigator.language.startsWith('hi') ? 'hi' : 'en';

const FIELD_HI: Record<string, string> = { name: 'पूरा नाम', mobile: 'मोबाइल नंबर', email: 'ईमेल', programme: 'प्रोग्राम (सेशन सहित)', qualification: 'सबसे ऊँची पढ़ाई' };
export const fieldName = (language: Language, id: string, english: string) => (language === 'hi' ? (FIELD_HI[id] ?? english) : english);
