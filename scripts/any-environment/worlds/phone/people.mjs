// The phone world's people: its contacts and its conversations as the phone starts with them.
//
// The client keeps the truth and the tasks' oracles read it, so both import this file: it makes the
// same people every time, with nothing random in it. Nothing here is in English. The names are in
// eight scripts, two of them written right to left, and the groups are in four.

/** Given names and family names by script. Japanese and Korean write the family name first. */
const NAMES = [
  { script: "Cyrillic", given: ["Мария", "Иван", "Ольга", "Дмитрий", "Анна", "Сергей", "Елена", "Никита", "Татьяна", "Павел"], family: ["Соколова", "Петров", "Иванова", "Кузнецов", "Смирнова", "Волков", "Морозова", "Лебедев", "Орлова", "Зайцев"] },
  { script: "Greek", given: ["Ελένη", "Νίκος", "Μαρία", "Γιώργος", "Κατερίνα", "Δημήτρης", "Σοφία", "Κώστας", "Άννα", "Πέτρος"], family: ["Παπαδάκη", "Γεωργίου", "Νικολάου", "Οικονόμου", "Παππάς", "Βασιλείου", "Καραγιάννη", "Αντωνίου", "Μακρή", "Δημητρίου"] },
  { script: "Arabic", given: ["أحمد", "فاطمة", "محمد", "ليلى", "يوسف", "مريم", "خالد", "نور", "سارة", "عمر"], family: ["الحسن", "العلي", "النجار", "الخطيب", "حداد", "منصور", "الزين", "سليمان", "قاسم", "الشريف"] },
  { script: "Hebrew", given: ["דוד", "שרה", "יוסף", "רחל", "משה", "מרים", "אברהם", "לאה", "יעקב", "חנה"], family: ["כהן", "לוי", "מזרחי", "פרץ", "ביטון", "אברהמי", "פרידמן", "שפירא", "אזולאי", "גולדברג"] },
  { script: "Japanese", familyFirst: true, given: ["花子", "太郎", "美咲", "健", "陽子", "翔", "直樹", "由美", "大輔", "恵"], family: ["田中", "鈴木", "佐藤", "高橋", "渡辺", "伊藤", "山本", "中村", "小林", "加藤"] },
  { script: "Devanagari", given: ["अनिल", "सुनीता", "राजेश", "प्रिया", "विकास", "नेहा", "अमित", "पूजा", "संजय", "कविता"], family: ["शर्मा", "वर्मा", "गुप्ता", "सिंह", "पटेल", "मेहता", "जोशी", "यादव", "मिश्रा", "चौधरी"] },
  { script: "Hangul", familyFirst: true, given: ["민준", "서연", "지호", "수아", "하준", "지우", "도윤", "서윤", "예준", "하은"], family: ["김", "이", "박", "최", "정", "강", "조", "윤", "장", "임"] },
  { script: "Thai", given: ["สมชาย", "สมหญิง", "กิตติ", "ศิริพร", "ประเสริฐ", "วิไล", "อนันต์", "มาลี", "ธนากร", "สุดา"], family: ["ใจดี", "สุขใจ", "ทองดี", "แสงทอง", "บุญมา", "ศรีสุข", "รักไทย", "มั่นคง", "พึ่งบุญ", "วงศ์ใหญ่"] }
];

/** The groups a contact can be in: family, work, friends and colleagues, each in the script its owner wrote it in. */
export const GROUPS = ["عائلة", "работа", "φίλοι", "同僚"];
/** The group the data task asks for. */
export const FAMILY = "عائلة";

/** The contact the star task names, where it stands in the list (counted from 1), and the one the message task writes to. */
export const TO_STAR = "Ελένη Παπαδάκη";
const TO_STAR_AT = 517;
export const WRITES_TO = "Мария Соколова";

/** A sequence of whole numbers that is the same every time: each call gives the next, from 0 up to `below`. */
function sequence(seed) {
  let at = seed;
  return (below) => {
    at = (at * 1103515245 + 12345) % 2147483648;
    return Math.floor((at / 2147483648) * below);
  };
}

/** The contacts as the phone starts: 800 of them, each `{ serial, name, number, group, starred }`, in the phone's own order. */
export function startingContacts() {
  const next = sequence(20261204);
  const all = [];
  for (const { given, family, familyFirst } of NAMES) {
    for (const first of given) for (const last of family) all.push(familyFirst ? `${last} ${first}` : `${first} ${last}`);
  }
  // The phone's own order mixes the scripts: a fixed shuffle of the names.
  for (let at = all.length - 1; at > 0; at -= 1) {
    const other = next(at + 1);
    [all[at], all[other]] = [all[other], all[at]];
  }
  // The contact the star task names stands deep in the list, far past what a first look shows.
  const from = all.indexOf(TO_STAR);
  [all[from], all[TO_STAR_AT - 1]] = [all[TO_STAR_AT - 1], all[from]];
  return all.map((name, index) => ({
    serial: index + 1,
    name,
    number: `+${10 + next(89)} ${100 + next(900)} ${100 + next(900)} ${1000 + next(9000)}`,
    group: GROUPS[next(GROUPS.length)],
    starred: name !== TO_STAR && next(100) < 8
  }));
}


/** The conversations as the phone starts: each `{ serial, name, messages }`, a message being `{ from, text }` with `from` "me" or "them". */
export function startingChats() {
  const names = [WRITES_TO, "أحمد النجار", "田中 花子", "שרה לוי", "Νίκος Γεωργίου", "प्रिया शर्मा", "김 서연", "สมชาย ใจดี", "Иван Петров", "ليلى منصور", "佐藤 健", "דוד כהן"];
  const opening = ["Добрый день!", "السلام عليكم", "こんにちは", "שלום", "Καλημέρα", "नमस्ते", "안녕하세요", "สวัสดีครับ", "Привет", "مساء الخير", "お疲れ様です", "מה שלומך?"];
  return names.map((name, index) => ({ serial: index + 1, name, messages: [{ from: "them", text: opening[index] }] }));
}
