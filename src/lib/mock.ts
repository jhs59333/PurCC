// Editorial persona & lifestyle data for PurCC
import girl1 from "@/assets/girl1.jpg";
import girl2 from "@/assets/girl2.jpg";
import girl3 from "@/assets/girl3.jpg";
import girl4 from "@/assets/girl4.jpg";
import girl5 from "@/assets/girl5.jpg";
import girl6 from "@/assets/girl6.jpg";
import girl7 from "@/assets/girl7.jpg";
import girl8 from "@/assets/girl8.jpg";

export type Person = {
  id: string;
  name: string;
  age: number;
  city: string;
  mbti: string;
  bio: string;
  warmth: number; // 0-100
  tags: string[];
  prompt: { q: string; a: string };
  avatar: string;
  photo: string;
  photos?: string[];
  photoCaptions?: string[];
  role?: string;
  distanceKm?: number;
  zodiac?: string;
  lookingFor?: string;
  secondPrompt?: { q: string; a: string };
  voiceIntroSec?: number;
  replyRate?: number;
  color: string;
  verified: boolean;
  trust: number; // 0-100
};

const PHOTOS = [girl1, girl2, girl3, girl4, girl5, girl6, girl7, girl8];

export const PRESET_AVATARS = PHOTOS.slice(0, 6);

export const ALL_TAGS = [
  "咖啡控", "旅行", "電影", "攝影", "健身", "閱讀", "音樂", "美食",
  "登山", "桌遊", "插畫", "寵物", "瑜珈", "酒吧", "看展", "自駕",
];

export const CITIES = ["台北", "東京", "首爾", "紐約", "倫敦", "巴黎", "曼谷", "新加坡", "柏林"];

export const ALL_MBTI = [
  "INFJ", "INFP", "ENFJ", "ENFP",
  "INTJ", "INTP", "ENTJ", "ENTP",
  "ISFJ", "ISFP", "ESFJ", "ESFP",
  "ISTJ", "ISTP", "ESTJ", "ESTP",
];

const palette = [
  "from-violet-400 to-fuchsia-400",
  "from-pink-400 to-rose-400",
  "from-indigo-400 to-purple-400",
  "from-amber-300 to-pink-400",
  "from-emerald-300 to-cyan-400",
  "from-sky-400 to-violet-400",
];
const avatars = ["🌸", "🦊", "🌙", "☕️", "🎨", "🍓", "🪐", "🐱", "🍃", "🎧", "🌊", "🍷"];

const names = ["小雨", "Aiden", "檸檬", "Mika", "星野", "Luca", "可可", "Yuki", "River", "桃子", "Noah", "Nova"];
const mbtis = ["INFJ", "ENFP", "INTP", "ESFJ", "ISFP", "ENTJ", "INFP", "ESTP"];
const roles = [
  "產品設計師",
  "獨立攝影師",
  "咖啡烘焙師",
  "空間建築師",
  "前端工程師",
  "音樂製作人",
  "品牌企劃",
  "插畫藝術家",
  "雜誌編輯",
  "瑜珈指導師",
  "數位遊牧者",
  "策展人",
];
const zodiacs = [
  "雙魚座", "射手座", "水瓶座", "天秤座",
  "巨蟹座", "雙子座", "金牛座", "天蠍座",
  "處女座", "牡羊座", "摩羯座", "獅子座",
];
const lookingFors = [
  "尋找深度靈魂對話",
  "一起探店與看展",
  "週末戶外散步夥伴",
  "認真認識長久夥伴",
];
const bios = [
  "最近想學陶藝，喜歡搜集城市裡光影剛剛好的咖啡角落",
  "愛貓人士、咖啡因依賴，週末常帶底片機去巷弄散步",
  "週末爬山週間追劇，偶爾在黑膠酒吧點一杯接骨木氣泡",
  "正在環島中，收集各地海風與剛出爐的麵包香氣",
  "設計師 / 業餘攝影，對所有溫柔又古怪的靈魂充滿好奇",
];
const prompts = [
  { q: "我最不擅長的事", a: "假裝自己有在運動" },
  { q: "週末的完美畫面", a: "咖啡 + 一本書 + 雨聲" },
  { q: "最近迷上的事", a: "陶藝課，但我做的杯子全部歪掉" },
  { q: "想一起做的事", a: "深夜便利店、無目的散步" },
  { q: "不可妥協的小事", a: "一定要先洗手再吃飯" },
];
const secondPrompts = [
  { q: "最近單曲循環的歌", a: "落日飛車 + 下雨天的 Lo-fi" },
  { q: "手機裡最多哪類照片", a: "夕陽雲朵跟路邊遇到的貓" },
  { q: "什麼瞬間會讓你心跳漏拍", a: "發現對方剛好也懂你的冷笑話" },
  { q: "理想中的深夜食堂", a: "巷口關東煮配一杯熱柚子茶" },
];
const captionSets = [
  ["大稻埕午後手沖", "松菸展覽散步", "陽明山看夜景"],
  ["街角底片掃描", "城市天台微風", "深夜唱片行"],
  ["雨天落地窗邊", "美術館建築光影", "週末市集戰利品"],
  ["海邊公路夕陽", "深夜書桌燈光", "早晨烘焙香氣"],
];

export const PEOPLE: Person[] = Array.from({ length: 12 }).map((_, i) => {
  const mainPhoto = PHOTOS[i % PHOTOS.length];
  const slide2 = PHOTOS[(i + 2) % PHOTOS.length];
  const slide3 = PHOTOS[(i + 5) % PHOTOS.length];
  return {
    id: `p${i}`,
    name: names[i % names.length],
    age: 22 + ((i * 3) % 12),
    city: CITIES[i % CITIES.length],
    mbti: mbtis[i % mbtis.length],
    bio: bios[i % bios.length],
    warmth: 65 + ((i * 7) % 35),
    tags: [ALL_TAGS[i % 16], ALL_TAGS[(i + 3) % 16], ALL_TAGS[(i + 7) % 16], ALL_TAGS[(i + 11) % 16]],
    prompt: prompts[i % prompts.length],
    secondPrompt: secondPrompts[i % secondPrompts.length],
    avatar: avatars[i % avatars.length],
    photo: mainPhoto,
    photos: [mainPhoto, slide2, slide3],
    photoCaptions: captionSets[i % captionSets.length],
    role: roles[i % roles.length],
    distanceKm: Number((1.2 + ((i * 1.3) % 7.5)).toFixed(1)),
    zodiac: zodiacs[i % zodiacs.length],
    lookingFor: lookingFors[i % lookingFors.length],
    voiceIntroSec: 8 + (i % 7),
    replyRate: 86 + ((i * 3) % 12),
    color: palette[i % palette.length],
    verified: i % 7 !== 0,
    trust: 70 + ((i * 5) % 30),
  };
});

export const ME = {
  name: "我",
  age: 25,
  mbti: "INFJ",
  city: "台北",
  warmth: 82,
  trust: 91,
  tags: ["咖啡控", "旅行", "攝影", "音樂", "看展"],
  bio: "白天設計師，晚上躺平愛好者。",
  matches: 23,
  replyRate: 87,
  rating: 4.8,
  wallet: { name: "MetaMask", address: "0x71C9···4E2A" },
  plan: "Free" as "Free" | "Basic" | "Premium",
};

export const POSTS = [
  { id: "po1", author: "小雨", avatar: "🌸", time: "2h", text: "今天的雲很像棉花糖，誰跟我一起吃下午茶 🍰", likes: 24, comments: 6, liked: false },
  { id: "po2", author: "Aiden", avatar: "🦊", time: "5h", text: "新買的相機到了！週末有人想當麻豆嗎 📷", likes: 58, comments: 12, liked: true },
  { id: "po3", author: "檸檬", avatar: "🍓", time: "1d", text: "獨自旅行的第七天，東京很冷但便利商店很暖。", likes: 102, comments: 21, liked: false },
  { id: "po4", author: "星野", avatar: "🌙", time: "2d", text: "今天的 playlist：lofi + 雨聲，誰要連線一起寫 code", likes: 41, comments: 8, liked: false },
];

export const POST_IMAGES: Record<string, string> = {
  po1: girl1,
  po2: girl2,
  po3: girl3,
  po4: girl5,
  po_me_1: girl6,
};

export const POST_LOCATIONS: Record<string, string> = {
  po1: "大安區 · 興波咖啡",
  po2: "松菸文創園區",
  po3: "東京 · 下北澤",
  po4: "信義區 · 深夜書房",
  po_me_1: "台北 · 大稻埕",
};

export const NOTIFICATIONS = [
  { id: "n1", type: "match", text: "你和小雨配對成功！", time: "剛剛", read: false },
  { id: "n2", type: "message", text: "Aiden 傳了訊息給你", time: "10 分鐘前", read: false },
  { id: "n3", type: "super", text: "檸檬給了你 Super Like ⭐", time: "1 小時前", read: false },
  { id: "n4", type: "topic", text: "今日話題：你最理想的週末？", time: "3 小時前", read: true },
];
