import type { CategoryId } from "./schemas";

export interface OfficialRefLink {
  label: string;
  org: string;
  url: string;
}

export interface CategoryMeta {
  id: CategoryId;
  name: string;
  short: string;
  icon: string;
  color: string;
  mat: string;
  mark: string;
  checkTip: string;
  officialRefs: OfficialRefLink[];
}

const REF_KECO_MARK: OfficialRefLink = {
  label: "분리배출표시제도 안내",
  org: "한국환경공단",
  url: "https://www.keco.or.kr/web/lay1/S1T183C1049/contents.do",
};
const REF_WASTEGUIDE: OfficialRefLink = {
  label: "분리의정석 관리지침",
  org: "분리의정석",
  url: "https://www.wasteguide.or.kr/front/bbsList.do?bbsId=BBS_0003",
};
const REF_KECO_LIFE: OfficialRefLink = {
  label: "생활폐기물 분리배출 안내",
  org: "한국환경공단",
  url: "https://www.re.or.kr/hows/hmpg/lvlhWsteOcrn.do?menuId=H020300",
};
const REF_EASYLAW: OfficialRefLink = {
  label: "재활용·분리수거 생활법령",
  org: "법제처 찾기쉬운 생활법령",
  url: "https://easylaw.go.kr/CSP/CnpClsMainBtr.laf?ccfNo=1&cciNo=2&cnpClsNo=2&csmSeq=1452&popMenu=ov",
};
const REF_E_CYCLE: OfficialRefLink = {
  label: "폐가전 무상방문수거 예약",
  org: "e순환거버넌스 (1599-0903)",
  url: "https://www.15990903.or.kr/portal/cnts/information.do",
};
const REF_MED: OfficialRefLink = {
  label: "폐의약품 올바른 수거 안내",
  org: "대한민국 정책브리핑",
  url: "https://www.korea.kr/news/policyNewsView.do?newsId=148936375",
};

export const CATS: Record<CategoryId, CategoryMeta> = {
  vinyl: {
    id: "vinyl", name: "비닐류", short: "비닐", icon: "🛍️", color: "#7b61a8", mat: "비닐(PE/PP)",
    mark: "비닐류(LDPE·PP·OTHER)", checkTip: "내용물 비우고 흩날리지 않게 투명 봉투에 모아 배출",
    officialRefs: [REF_WASTEGUIDE, REF_KECO_MARK],
  },
  pet: {
    id: "pet", name: "투명 페트병", short: "투명페트", icon: "🧴", color: "#2e7bb5", mat: "PET",
    mark: "무색 투명 페트(PET)", checkTip: "내용물 비우기 → 라벨 제거 → 찌그러뜨려 뚜껑 닫기",
    officialRefs: [REF_WASTEGUIDE, REF_KECO_MARK],
  },
  plastic: {
    id: "plastic", name: "플라스틱류", short: "플라스틱", icon: "🥡", color: "#4c9bd1", mat: "플라스틱(PP/PS)",
    mark: "플라스틱(PE·PP·PS·OTHER)", checkTip: "부착 상표·이물질 제거 후 깨끗이 헹궈 배출",
    officialRefs: [REF_WASTEGUIDE, REF_KECO_MARK],
  },
  paper: {
    id: "paper", name: "종이류", short: "종이", icon: "📦", color: "#1F8A4C", mat: "종이",
    mark: "종이", checkTip: "테이프·운송장·스프링 제거 후 젖지 않게 펼쳐서 배출",
    officialRefs: [REF_WASTEGUIDE, REF_KECO_LIFE],
  },
  carton: {
    id: "carton", name: "종이팩(우유팩)", short: "종이팩", icon: "🥛", color: "#6aa84f", mat: "종이팩",
    mark: "종이팩(살균팩·멸균팩)", checkTip: "일반 종이류와 섞지 말고 헹궈 펼친 뒤 전용 수거함으로",
    officialRefs: [REF_WASTEGUIDE, REF_KECO_MARK],
  },
  can: {
    id: "can", name: "캔·고철류", short: "캔·고철", icon: "🥫", color: "#6b7f8c", mat: "금속",
    mark: "캔류(철·알루미늄)", checkTip: "내용물 비우고 헹군 뒤 플라스틱 뚜껑 분리, 부탄가스는 가스 완전 제거",
    officialRefs: [REF_WASTEGUIDE, REF_KECO_MARK],
  },
  glass: {
    id: "glass", name: "유리병", short: "유리병", icon: "🍾", color: "#3a9d9d", mat: "유리",
    mark: "유리", checkTip: "뚜껑 분리 후 헹궈 배출 (깨진 유리·거울·도자기는 종량제)",
    officialRefs: [REF_WASTEGUIDE, REF_KECO_MARK],
  },
  styro: {
    id: "styro", name: "스티로폼", short: "스티로폼", icon: "⬜", color: "#97a8b4", mat: "발포폴리스티렌",
    mark: "플라스틱(EPS)", checkTip: "테이프·송장 제거 후 깨끗한 흰색 완충재만 배출 (유색·오염은 종량제)",
    officialRefs: [REF_WASTEGUIDE, REF_KECO_LIFE],
  },
  general: {
    id: "general", name: "일반쓰레기(종량제)", short: "종량제", icon: "🗑️", color: "#C8372D", mat: "혼합·오염",
    mark: "재활용 불가 · 종량제 봉투", checkTip: "오염이 안 빠지거나 복합재질·뼈·영수증·보냉상자는 종량제 봉투로",
    officialRefs: [REF_KECO_LIFE, REF_EASYLAW],
  },
  food: {
    id: "food", name: "음식물쓰레기", short: "음식물", icon: "🍚", color: "#8A5600", mat: "유기물",
    mark: "음식물 전용봉투·종량기", checkTip: "물기 제거 후 이물질·딱딱한 뼈·껍데기 제외하고 배출",
    officialRefs: [REF_KECO_LIFE, REF_EASYLAW],
  },
  special: {
    id: "special", name: "전용수거함", short: "전용함", icon: "🔋", color: "#b5651d", mat: "유해·특수",
    mark: "폐건전지·형광등·폐의약품 전용함", checkTip: "종량제에 섞지 말고 주민센터·아파트 전용함 또는 약국 수거함 이용",
    officialRefs: [REF_MED, REF_KECO_LIFE],
  },
  bulky: {
    id: "bulky", name: "대형폐기물", short: "대형", icon: "🛋️", color: "#8a3b6b", mat: "대형 혼합",
    mark: "지자체 대형폐기물 신고 / 폐가전 무상수거", checkTip: "대형 가전은 무상방문수거(1599-0903) 우선 확인, 가구는 지자체 신고",
    officialRefs: [REF_E_CYCLE, REF_EASYLAW],
  },
};

export const CAT_LIST: CategoryMeta[] = Object.values(CATS);
export const RECYCLABLE_DIRTY: CategoryId[] = ["vinyl", "plastic", "paper", "styro"];
export const HOLD_T = 0.6;

export interface KBEntry {
  k: string[];
  item: string;
  cat: CategoryId;
  steps: string[];
  why: string;
  caution: string;
  tricky?: boolean;
}

export const KB: KBEntry[] = [
  {
    k: ["커피 봉지", "과자 봉지", "라면 봉지", "과자", "커피", "봉지", "비닐봉투", "택배봉투", "뽁뽁이", "에어캡", "양파망"],
    item: "과자·커피 포장 비닐",
    cat: "vinyl",
    steps: ["내용물과 부스러기를 털어내요", "라벨·스티커·송장은 붙어 있어도 괜찮아요", "다른 비닐과 함께 투명 봉투에 모아 배출해요"],
    why: "은박이 섞인 커피·과자 봉지도 비닐류로 분리배출할 수 있어요.",
    caution: "양념·기름이 씻어도 안 지워지면 일반쓰레기예요.",
  },
  {
    k: ["랩", "비닐장갑", "고무장갑", "식탁보", "오염된 비닐", "기름 비닐", "양념"],
    item: "오염된 비닐·랩·고무장갑",
    cat: "general",
    steps: ["헹궈도 이물질이 안 지워지면 재활용 불가", "종량제 봉투에 담아 버려요"],
    why: "이물질이 남은 랩·비닐 식탁보·고무장갑은 재활용 비대상 품목이에요.",
    caution: "살짝 헹궈서 깨끗해지면 비닐류로 버릴 수 있어요.",
    tricky: true,
  },
  {
    k: ["페트병", "생수", "음료병", "생수병", "투명 페트병"],
    item: "투명 페트병",
    cat: "pet",
    steps: ["내용물을 비우고 헹궈요", "라벨을 떼요", "찌그러뜨린 뒤 뚜껑을 닫아요", "투명 페트병 전용 칸에 버려요"],
    why: "무색 투명 페트병은 고품질 재활용을 위해 일반 플라스틱과 따로 모아요.",
    caution: "색깔 있는 페트병은 일반 플라스틱류로 버려요.",
  },
  {
    k: ["배달", "용기", "컵라면", "도시락", "플라스틱 용기", "소스"],
    item: "배달 플라스틱 용기",
    cat: "plastic",
    steps: ["남은 음식은 음식물쓰레기로", "물·세제로 헹궈 기름기를 빼요", "말려서 플라스틱류로 배출해요"],
    why: "깨끗한 플라스틱 용기는 재활용돼요.",
    caution: "빨간 양념 착색이 안 빠지면 일반쓰레기로 버려요.",
  },
  {
    k: ["우유팩", "종이팩", "두유팩", "멸균팩"],
    item: "우유팩(종이팩)",
    cat: "carton",
    steps: ["헹궈요", "펼쳐서 말려요", "일반 종이와 섞지 말고 종이팩만 따로 모아요"],
    why: "종이팩은 고급 펄프라 화장지로 재활용돼요.",
    caution: "폐지와 섞이면 선별이 어려워요.",
    tricky: true,
  },
  {
    k: ["보냉", "보냉상자", "은박 상자", "알루미늄 상자", "택배 보냉상자"],
    item: "보냉용 택배상자(은박·비닐 안감)",
    cat: "general",
    steps: ["안감이 종이와 분리되지 않으면 재활용 불가", "종량제 봉투에 넣어 버려요"],
    why: "알루미늄·비닐 안감이 붙은 보냉 상자는 재활용이 안 돼요.",
    caution: "안의 아이스팩은 따로 분리하세요.",
    tricky: true,
  },
  {
    k: ["택배상자", "택배 상자", "박스", "상자", "골판지"],
    item: "골판지 택배상자",
    cat: "paper",
    steps: ["테이프·송장을 떼요", "납작하게 펼쳐요", "종이류로 묶어서 배출해요"],
    why: "일반 골판지는 종이류예요.",
    caution: "젖거나 기름 묻은 종이는 일반쓰레기예요.",
  },
  {
    k: ["영수증", "감열지", "코팅 종이", "전단지 코팅"],
    item: "영수증(감열지)",
    cat: "general",
    steps: ["종이류에 넣지 말아요", "종량제 봉투에 버려요"],
    why: "영수증은 감열지 혼합 재질이라 종이 재활용이 안 돼요.",
    caution: "개인정보가 적혀 있다면 찢어서 버려요.",
    tricky: true,
  },
  {
    k: ["스티로폼", "깨진 스티로폼", "컬러 스티로폼", "과일 스티로폼"],
    item: "스티로폼",
    cat: "styro",
    steps: ["테이프·라벨을 떼요", "흰색·깨끗한 것만 스티로폼으로", "깨졌거나 색·코팅이 있으면 종량제 봉투로"],
    why: "깨끗한 흰 스티로폼 상자는 재활용, 깨지거나 유색은 일반쓰레기예요.",
    caution: "과일을 감싼 유색 그물형 스티로폼은 일반쓰레기예요.",
  },
  {
    k: ["아이스팩", "젤 아이스팩"],
    item: "아이스팩",
    cat: "special",
    steps: ["물이 든 아이스팩: 물은 버리고 겉비닐은 비닐류로", "젤 아이스팩: 아이스팩 전용 수거함으로", "수거함이 없으면 일반쓰레기 또는 재사용"],
    why: "젤 아이스팩은 고흡수성 수지라 하수구에 버리면 안 돼요.",
    caution: "하수구에 버리지 마세요.",
    tricky: true,
  },
  {
    k: ["건전지", "배터리", "형광등", "약", "폐의약품"],
    item: "건전지·형광등·폐의약품",
    cat: "special",
    steps: ["일반쓰레기에 절대 넣지 말아요", "건전지·형광등은 전용 수거함, 의약품은 약국·보건소 수거함으로"],
    why: "유해물질이 있어 따로 처리해요.",
    caution: "배터리 단자는 테이프로 감싸면 더 안전해요.",
  },
  {
    k: ["캔", "맥주캔", "맥주 캔", "참치캔", "통조림"],
    item: "금속 캔",
    cat: "can",
    steps: ["내용물 비우고 헹궈요", "가능하면 납작하게", "캔류로 배출해요"],
    why: "금속 캔은 재활용 가치가 높아요.",
    caution: "부탄가스는 가스를 완전히 빼고 배출해요.",
  },
  {
    k: ["소주병", "맥주병", "유리병", "와인병"],
    item: "유리병",
    cat: "glass",
    steps: ["뚜껑을 분리해요", "헹궈서 병류로 배출해요"],
    why: "유리병은 여러 번 재활용돼요.",
    caution: "깨진 유리·거울·도자기는 신문지에 싸서 종량제 봉투로.",
  },
  {
    k: ["치킨뼈", "생선뼈", "뼈", "조개", "계란껍질", "씨앗"],
    item: "뼈·껍데기류",
    cat: "general",
    steps: ["음식물이 아니에요", "종량제 봉투로 버려요"],
    why: "딱딱한 뼈·껍데기는 사료·퇴비화가 안 돼 일반쓰레기예요.",
    caution: "음식물쓰레기와 헷갈리기 쉬워요.",
    tricky: true,
  },
  {
    k: ["음식물", "남은 음식", "밥"],
    item: "음식물",
    cat: "food",
    steps: ["물기를 최대한 빼요", "비닐·이쑤시개 등 이물질 제거", "음식물 전용봉투나 종량기에"],
    why: "음식물은 사료·퇴비로 다시 쓰여요.",
    caution: "소량이거나 많이 오염된 음식물은 일반쓰레기로 나갈 수 있어요.",
  },
  {
    k: ["매트리스", "의자", "책상", "소파", "냉장고", "세탁기"],
    item: "대형폐기물",
    cat: "bulky",
    steps: ["대형폐기물 신고", "수수료 납부 후 필증 부착", "신고한 날짜·장소에 배출"],
    why: "부피가 큰 물건은 따로 신고해 배출해요.",
    caution: "대형 가전은 무상방문수거 서비스를 먼저 확인하세요.",
  },
];

export const UNBOXING_PRESET = [
  { id: "ub-box", label: "골판지 택배상자", query: "택배상자", hint: "테이프·송장 제거 후 펼치기" },
  { id: "ub-tape", label: "박스 테이프·운송장", query: "오염된 비닐", hint: "종량제 봉투(개인정보 가리기)" },
  { id: "ub-bubble", label: "뽁뽁이(에어캡)", query: "뽁뽁이", hint: "깨끗하면 비닐류" },
  { id: "ub-ice", label: "젤 아이스팩", query: "젤 아이스팩", hint: "하수구 금지 · 전용함/종량제" },
  { id: "ub-cooler", label: "은박 보냉상자", query: "택배 보냉상자", hint: "안감 분리 불가 시 종량제" },
  { id: "ub-styro", label: "흰색 스티로폼 박스", query: "스티로폼", hint: "테이프 떼고 깨끗한 것만" },
];

export interface ItemPart {
  part: string;
  category: CategoryId;
  note: string;
}

export interface CompositePartRule {
  keywords: string[];
  categories?: CategoryId[];
  title: string;
  parts: ItemPart[];
}

export const PART_BREAKDOWNS: CompositePartRule[] = [
  {
    keywords: ["페트병", "생수", "음료병", "투명페트"],
    categories: ["pet"],
    title: "투명 페트병 부품별 분리",
    parts: [
      { part: "투명 몸통", category: "pet", note: "비우고 헹궈 찌그러뜨리기" },
      { part: "비닐 라벨", category: "vinyl", note: "떼어서 비닐류로" },
      { part: "뚜껑·고리", category: "pet", note: "찌그러뜨린 뒤 닫아서 함께 배출 가능" },
    ],
  },
  {
    keywords: ["택배상자", "택배", "박스", "골판지"],
    categories: ["paper"],
    title: "택배 상자 부품별 분리",
    parts: [
      { part: "골판지 상자", category: "paper", note: "납작하게 펼쳐 종이류로" },
      { part: "테이프·운송장", category: "general", note: "개인정보 가리고 종량제" },
      { part: "완충 뽁뽁이", category: "vinyl", note: "깨끗하면 비닐류" },
    ],
  },
  {
    keywords: ["보냉", "보냉상자", "은박상자"],
    title: "보냉 택배상자 부품별 분리",
    parts: [
      { part: "은박·비닐 합지 상자", category: "general", note: "분리 불가 시 종량제" },
      { part: "젤 아이스팩", category: "special", note: "하수구 금지 · 전용함 또는 종량제" },
      { part: "물 아이스팩 겉비닐", category: "vinyl", note: "물 비우고 비닐류" },
    ],
  },
  {
    keywords: ["배달", "용기", "도시락", "컵라면"],
    categories: ["plastic"],
    title: "배달·포장 용기 부품별 분리",
    parts: [
      { part: "남은 국물·음식", category: "food", note: "먼저 비우기(뼈·껍질은 종량제)" },
      { part: "깨끗이 헹군 용기·뚜껑", category: "plastic", note: "양념 착색 남으면 종량제" },
      { part: "비닐 실링·소스봉지", category: "vinyl", note: "기름·양념 안 빠지면 종량제" },
    ],
  },
  {
    keywords: ["유리병", "소주병", "맥주병", "와인병"],
    categories: ["glass"],
    title: "유리병 부품별 분리",
    parts: [
      { part: "유리 몸통", category: "glass", note: "헹궈서 유리병류(깨지면 종량제)" },
      { part: "금속·플라스틱 뚜껑", category: "can", note: "재질에 맞춰 캔·플라스틱으로 분리" },
    ],
  },
  {
    keywords: ["펌프", "샴푸", "세제", "화장품"],
    title: "펌프·복합 용기 부품별 분리",
    parts: [
      { part: "플라스틱 몸통", category: "plastic", note: "헹궈서 플라스틱류" },
      { part: "금속 스프링 펌프", category: "general", note: "분해 불가 복합재질 → 종량제" },
    ],
  },
  {
    keywords: ["우유팩", "종이팩", "멸균팩", "두유팩"],
    categories: ["carton"],
    title: "종이팩 부품별 분리",
    parts: [
      { part: "종이팩 몸통", category: "carton", note: "헹궈 펼쳐 말려 일반 종이와 분리" },
      { part: "플라스틱 마개·빨대", category: "general", note: "작은 빨대·마개는 분리 후 종량제/플라스틱" },
    ],
  },
];

export function getPartBreakdown(text: string, cat?: CategoryId | null): CompositePartRule | null {
  const norm = text.replace(/\s/g, "");
  for (const rule of PART_BREAKDOWNS) {
    if (rule.keywords.some((k) => norm.includes(k))) return rule;
  }
  if (cat) {
    const byCat = PART_BREAKDOWNS.find((r) => r.categories?.includes(cat));
    if (byCat) return byCat;
  }
  return null;
}

export interface MarkQuickChip {
  id: string;
  label: string;
  category: CategoryId;
  hardToRecycle?: boolean;
  hint: string;
}

export const MARK_QUICK_CHIPS: MarkQuickChip[] = [
  { id: "mark-pet", label: "무색페트", category: "pet", hint: "라벨 떼고 찌그러뜨려 뚜껑 닫기" },
  { id: "mark-plastic", label: "플라스틱(PP·PE·PS)", category: "plastic", hint: "깨끗이 헹궈 배출" },
  { id: "mark-vinyl", label: "비닐류", category: "vinyl", hint: "투명 봉투에 모아 배출" },
  { id: "mark-paper", label: "종이", category: "paper", hint: "테이프·송장 제거 후 펼치기" },
  { id: "mark-carton", label: "종이팩·멸균팩", category: "carton", hint: "일반 종이와 따로 배출" },
  { id: "mark-can", label: "캔류(철·알루미늄)", category: "can", hint: "비우고 헹궈 배출" },
  { id: "mark-glass", label: "유리", category: "glass", hint: "뚜껑 분리 후 배출" },
  { id: "mark-styro", label: "스티로폼(EPS)", category: "styro", hint: "깨끗한 흰색만" },
  { id: "mark-hard", label: "재활용 어려움", category: "general", hardToRecycle: true, hint: "복합재질·분리 불가 시 종량제" },
];

/**
 * 쉼표·줄바꿈·'이랑/랑/하고/및' 등으로 묶어 입력한 여러 품목 텍스트를 분리한다.
 */
export function parseMultiItemQuery(raw: string): string[] {
  const cleaned = raw.trim();
  if (!cleaned) return [];
  const parts = cleaned
    .split(/(?:,|\/|\n|\+|·|(?:\s+(?:그리고|및|하고)\s+)|(?:이랑|하고)\s+)/g)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  return parts.length >= 2 ? parts.slice(0, 10) : [cleaned];
}

export interface BundleItemInput {
  id: string;
  label: string;
  category: CategoryId | null;
  baseCategory?: CategoryId | null;
  contaminated?: boolean;
  compositeLocked?: boolean;
  mark?: string | null;
  stainSuspected?: boolean;
}

export interface BundleBinGroup {
  category: CategoryId;
  meta: CategoryMeta;
  items: BundleItemInput[];
  needsRinse: boolean;
  needsDisassemble: boolean;
  attentionNote: string | null;
}

export interface BundleSortingPlan {
  totalCount: number;
  assignedCount: number;
  unassignedItems: BundleItemInput[];
  groups: BundleBinGroup[];
  prepOrder: Array<{ step: string; detail: string; items: string[] }>;
  exceptions: Array<{ id: string; label: string; reason: string; targetCat: CategoryId | null }>;
}

const RINSE_CATS: CategoryId[] = ["pet", "plastic", "carton", "can", "glass", "food"];
const DISASSEMBLE_CATS: CategoryId[] = ["paper", "pet", "styro", "glass", "carton"];

export function buildBundleSortingPlan(items: BundleItemInput[]): BundleSortingPlan {
  const unassignedItems: BundleItemInput[] = [];
  const byCat = new Map<CategoryId, BundleItemInput[]>();
  const exceptions: BundleSortingPlan["exceptions"] = [];

  for (const it of items) {
    let effCat = it.category;
    if (it.compositeLocked && effCat && effCat !== "special" && effCat !== "bulky") {
      exceptions.push({
        id: it.id,
        label: it.label,
        reason: "복합재질·분리 불가로 종량제 배출로 전환했어요",
        targetCat: "general",
      });
      effCat = "general";
    } else if (it.contaminated && effCat && RECYCLABLE_DIRTY.includes(effCat)) {
      exceptions.push({
        id: it.id,
        label: it.label,
        reason: `기름·양념 오염으로 ${CATS[effCat].short} 대신 종량제로 전환했어요`,
        targetCat: "general",
      });
      effCat = "general";
    } else if (effCat === "special" || effCat === "bulky") {
      exceptions.push({
        id: it.id,
        label: it.label,
        reason: effCat === "special" ? "일반·재활용 통에 섞지 말고 전용수거함으로 분리하세요" : "지자체 신고 또는 폐가전 무상수거 대상이에요",
        targetCat: effCat,
      });
    } else if (!effCat) {
      unassignedItems.push(it);
      if (it.stainSuspected) {
        exceptions.push({
          id: it.id,
          label: it.label,
          reason: "얼룩 단서가 보여요. 헹궈도 안 지워지면 종량제로 골라 주세요",
          targetCat: null,
        });
      }
      continue;
    }

    const list = byCat.get(effCat) ?? [];
    list.push({ ...it, category: effCat });
    byCat.set(effCat, list);
  }

  const order: CategoryId[] = [
    "food", "pet", "plastic", "vinyl", "paper", "carton", "can", "glass", "styro", "general", "special", "bulky",
  ];

  const groups: BundleBinGroup[] = [];
  for (const cat of order) {
    const list = byCat.get(cat);
    if (!list || list.length === 0) continue;
    const needsRinse = RINSE_CATS.includes(cat);
    const needsDisassemble =
      DISASSEMBLE_CATS.includes(cat) || list.some((i) => getPartBreakdown(i.label, cat) !== null);
    let attentionNote: string | null = null;
    if (cat === "special") attentionNote = "일반 쓰레기와 절대 섞지 말고 전용수거함·약국으로 배출";
    else if (cat === "carton") attentionNote = "일반 종이류와 따로 묶어 종이팩 전용함에 배출";
    else if (cat === "general" && list.some((i) => i.contaminated || i.compositeLocked)) {
      attentionNote = "오염·복합재질로 전환된 품목이 포함돼 있어요";
    }
    groups.push({
      category: cat,
      meta: CATS[cat],
      items: list,
      needsRinse,
      needsDisassemble,
      attentionNote,
    });
  }

  const rinseItems = groups.filter((g) => g.needsRinse).flatMap((g) => g.items.map((i) => i.label));
  const disItems = groups.filter((g) => g.needsDisassemble).flatMap((g) => g.items.map((i) => i.label));
  const prepOrder: BundleSortingPlan["prepOrder"] = [];
  if (rinseItems.length > 0) {
    prepOrder.push({
      step: "1. 비우고 헹구기",
      detail: "음식물·음료를 먼저 비우고 물로 헹궈 주세요 (안 지워지면 종량제 체크)",
      items: rinseItems,
    });
  }
  if (disItems.length > 0) {
    prepOrder.push({
      step: "2. 테이프·라벨·부품 떼기",
      detail: "송장·테이프·비닐 라벨·뚜껑을 분리하고 납작하게 펼쳐 주세요",
      items: disItems,
    });
  }
  if (groups.length > 0) {
    prepOrder.push({
      step: `${prepOrder.length + 1}. 수거함 ${groups.length}곳으로 나누어 배출`,
      detail: groups.map((g) => `${g.meta.short}(${g.items.length})`).join(" · "),
      items: groups.map((g) => `${g.meta.icon} ${g.meta.name} ${g.items.length}개`),
    });
  }

  return {
    totalCount: items.length,
    assignedCount: items.length - unassignedItems.length,
    unassignedItems,
    groups,
    prepOrder,
    exceptions,
  };
}

export function matchKB(text: string): { entry: KBEntry | null; key: string; len: number; norm: string } {
  const norm = text.replace(/\s/g, "");
  let entry: KBEntry | null = null;
  let key = "";
  let len = 0;
  for (const e of KB) {
    for (const k of e.k) {
      const kk = k.replace(/\s/g, "");
      if (norm.includes(kk) && kk.length > len) {
        entry = e;
        key = k;
        len = kk.length;
      }
    }
  }
  return { entry, key, len, norm };
}

export function guideFor(cat: CategoryId): KBEntry {
  return KB.find((e) => e.cat === cat) || KB[0];
}

export interface RegionalRuleRecord {
  id: string;
  sido: string;
  sigungu: string;
  placeType: string;
  exhaustPlace: string;
  lifeDay: string;
  lifeStart: string;
  lifeEnd: string;
  lifeMethod: string;
  recycleDay: string;
  recycleStart: string;
  recycleEnd: string;
  recycleMethod: string;
  foodDay: string;
  foodMethod: string;
  noCollectDay: string;
  refDate: string;
  dept: string;
  tel: string;
  areaCount: number;
  singleHouseholds?: number | null;
  totalHouseholds?: number | null;
  singleHouseholdRatio?: number | null;
}

export interface MergedRegionalGuide {
  layer: "national" | "sigungu" | "home";
  badgeText: string;
  freshness: "official_guide" | "public_needs_confirm" | "user_confirmed";
  scheduleLine: string;
  placeLine: string;
  sourceNote: string;
}

export function mergeRegionalRule(
  cat: CategoryId | null,
  publicRule: RegionalRuleRecord | null,
  homeSchedule: {
    regionId: string;
    recycleDays: string[];
    recycleTime: string;
    generalDays: string[];
    buildingNote: string;
    confirmedAt: number;
  } | null
): MergedRegionalGuide {
  const isRecycle = cat ? !["general", "food", "special", "bulky"].includes(cat) : true;
  if (homeSchedule && (!publicRule || homeSchedule.regionId === publicRule.id)) {
    const days = isRecycle ? homeSchedule.recycleDays : homeSchedule.generalDays;
    const confirmedDate = new Date(homeSchedule.confirmedAt).toISOString().slice(0, 10);
    return {
      layer: "home",
      badgeText: `우리 집 확인 규칙 (${homeSchedule.regionId})`,
      freshness: "user_confirmed",
      scheduleLine: `${days.length ? days.join("·") : "매일"} ${homeSchedule.recycleTime || "지정 시간"}`,
      placeLine: homeSchedule.buildingNote || "우리 집 분리수거장",
      sourceNote: `사용자 확인 완료 (${confirmedDate}) · 3층 건물/우리 집 우선 적용`,
    };
  }
  if (publicRule) {
    const days = isRecycle ? publicRule.recycleDay : cat === "food" ? publicRule.foodDay : publicRule.lifeDay;
    const start = isRecycle ? publicRule.recycleStart : publicRule.lifeStart;
    const end = isRecycle ? publicRule.recycleEnd : publicRule.lifeEnd;
    return {
      layer: "sigungu",
      badgeText: `${publicRule.id} 공공 참고`,
      freshness: "public_needs_confirm",
      scheduleLine: `${days ? days.replace(/\+/g, "·") : "요일 미기재"} ${start && end ? `${start}~${end}` : ""}`.trim(),
      placeLine: [publicRule.placeType, publicRule.exhaustPlace].filter(Boolean).join(" · ") || "지자체 안내 확인",
      sourceNote: `표준데이터 기준일 ${publicRule.refDate || "미상"} (2020-10 이전 자료 — 우리 집 일정 확인 권장)`,
    };
  }
  return {
    layer: "national",
    badgeText: "전국 공통 지침",
    freshness: "official_guide",
    scheduleLine: "동네·건물별 배출 요일을 동네 탭에서 설정해 보세요",
    placeLine: "환경부 재활용품 분리배출 가이드라인",
    sourceNote: "1층 전국 공통 기준 (지역 설정 시 시군구·우리 집 규칙이 덮어씌워집니다)",
  };
}
