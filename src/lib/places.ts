export type Tags = Record<string, string>;
export type Place = { type: string; id: number; lat: number; lng: number; tags: Tags };
export type Pos = { lat: number; lng: number; label: string; isDefault: boolean };

export const DEFAULT_ADDRESS = "서울특별시 송파구 위례송파로 80";
// 위의 주소를 OpenStreetMap 에서 조회한 좌표(고정값). 위치를 못 받을 때 바로 쓴다.
export const DEFAULT_POS: Pos = { lat: 37.4849329, lng: 127.1420922, label: DEFAULT_ADDRESS, isDefault: true };


// 지도 태그(cuisine)와 가게 이름 속 단어로 함께 판단한다. 한 가게가 여러 종류에 들어갈 수 있다.
const RULES: Record<string, { cuisine?: RegExp; name?: RegExp; amenity?: string[] }> = {
  한식: { cuisine: /korean|bunsik|kimbap/, name: /한식|백반|찌개|국밥|갈비|삼겹|족발|보쌈|냉면|칼국수|비빔밥|한정식|순두부|곰탕|설렁탕|감자탕|부대|쌈밥|밥상|국수/ },
  "고기·구이": { cuisine: /barbecue|bbq|steak|grill|meat|korean_grill/, name: /고기|구이|갈비|삼겹|한우|곱창|막창|양꼬치|숯불|족발|보쌈|오겹|목살|항정|꼬치|야끼니쿠|야키니쿠|스테이크|바비큐/ },
  "국밥·탕": { name: /국밥|탕|해장국|설렁탕|곰탕|순대|전골|찌개|백반|국수|죽/ },
  분식: { cuisine: /bunsik|korean_snack|tteokbokki|kimbap/, name: /분식|김밥|떡볶이|순대|튀김|라볶이|오뎅|어묵/ },
  일식: { cuisine: /japanese|sushi|ramen|izakaya|udon|tempura|tonkatsu|soba/, name: /일식|스시|초밥|돈까스|돈카츠|라멘|우동|이자카야|규동|텐동|오마카세|소바|가츠|카츠|덮밥|야끼/ },
  "초밥·회": { cuisine: /sushi|sashimi/, name: /초밥|스시|횟집|오마카세|사시미|회$|회 |물회|활어/ },
  중식: { cuisine: /chinese|dim_sum|hotpot/, name: /중식|중국|짜장|짬뽕|탕수육|마라|반점|딤섬|훠궈|양꼬치|차이나|북경|루/ },
  양식: { cuisine: /american|french|steak|western|italian|pizza|burger|spanish|german|mediterranean|brunch|european/, name: /스테이크|양식|브런치|파스타|레스토랑|비스트로|그릴|다이닝/ },
  이탈리아: { cuisine: /italian|pasta/, name: /파스타|이탈리|트라토리아|리조또|피제리아|오스테리아/ },
  피자: { cuisine: /pizza/, name: /피자/ },
  버거: { cuisine: /burger/, name: /버거|햄버거/ },
  치킨: { cuisine: /chicken/, name: /치킨|닭|통닭|후라이드|강정|닭갈비/ },
  "샌드위치·브런치": { cuisine: /sandwich|brunch|breakfast|salad/, name: /샌드위치|브런치|토스트|샐러드|샌드/ },
  해산물: { cuisine: /seafood|fish/, name: /횟집|해물|조개|회|대게|낙지|생선|꽃게|장어|아구|해산물|게장|굴/ },
  카페: { cuisine: /coffee_shop/, amenity: ["cafe"] },
  베이커리: { cuisine: /bakery/, name: /베이커리|빵|제과|도넛|도너츠|bakery|브레드/i },
  디저트: { cuisine: /ice_cream|dessert|cake|donut|waffle|crepe/, name: /디저트|아이스크림|케이크|와플|빙수|젤라또|마카롱|설빙|크레페|도넛/, amenity: ["ice_cream"] },
  술집: { name: /주점|호프|포차|맥주|술집|와인바|이자카야|펍/, amenity: ["bar", "pub"] },
};

function fits(t: Tags, key: string) {
  const r = RULES[key];
  const cuisine = (t.cuisine || "").toLowerCase();
  const name = `${t["name:ko"] || ""} ${t.name || ""}`;
  return (!!r.cuisine && r.cuisine.test(cuisine)) || (!!r.name && r.name.test(name)) || (!!r.amenity && r.amenity.includes(t.amenity)) || (key === "베이커리" && t.shop === "bakery");
}

export const CATEGORIES = ["한식", "분식", "일식", "중식", "양식", "치킨·피자·버거", "카페", "술집", "기타"] as const;
const GROUPS: Record<string, string[]> = {
  한식: ["한식", "고기·구이", "국밥·탕", "해산물"],
  분식: ["분식"],
  일식: ["일식", "초밥·회"],
  중식: ["중식"],
  양식: ["양식", "이탈리아", "샌드위치·브런치"],
  "치킨·피자·버거": ["피자", "버거", "치킨"],
  카페: ["카페", "베이커리", "디저트"],
  술집: ["술집"],
};

// 고른 종류가 없으면 전체, 여러 개면 그중 하나라도 맞으면 통과한다.
export function matchesCategory(t: Tags, selected: readonly string[]) {
  if (!selected.length) return t.amenity !== "bar" && t.amenity !== "pub";
  return selected.some(c => c === "기타"
    ? (t.amenity === "restaurant" || t.amenity === "fast_food" || t.amenity === "food_court") && !Object.keys(RULES).some(k => fits(t, k))
    : (GROUPS[c] ?? []).some(k => fits(t, k)));
}

const chains = /스타벅스|투썸|이디야|메가.?커피|컴포즈|빽다방|맥도날드|버거킹|롯데리아|맘스터치|서브웨이|교촌|bbq|bhc|굽네|푸라닭|도미노|피자헛|파리바게뜨|뚜레쥬르|홍콩반점|한솥|김밥천국|60계|오설록|이삭토스트|본죽|놀부|아웃백|빕스|애슐리|처갓집|네네치킨|오븐에빠진닭|배스킨|던킨|엔제리너스|탐앤탐스|카페베네|폴바셋|더벤티|매머드|설빙|스시로|신전|죠스떡볶이|엽기떡볶이|명륜진사갈비|롯데리아|KFC|hollys|할리스|파스쿠찌|공차|써브웨이|노브랜드|starbucks|mcdonald|burger king|subway|kfc|domino|pizza hut/i;
export const isChain = (t: Tags) => !!(t.brand || t["brand:wikidata"]) || chains.test(t.name || "") || chains.test(t["name:ko"] || "");
export const hasBranch = (t: Tags) => Boolean(t["branch:ko"] || t.branch || /(?:점|지점|branch|store)\s*$/i.test(t["name:ko"] || t.name || ""));

export function storeName(t: Tags) {
  const base = t["name:ko"] || t.name || t.brand || "이름 없는 매장";
  const branch = t["branch:ko"] || t.branch || "";
  return branch && !base.replace(/\s/g, "").includes(branch.replace(/\s/g, "")) ? `${base} ${branch}` : base;
}

// OpenStreetMap 에 그 매장 자신의 주소 태그로 등록된 값만 이어 붙인다. 근처 주소로 채우지 않는다.
export function storeAddress(t: Tags) {
  if (t["addr:full"]) return t["addr:full"];
  const parts = [t["addr:province"], t["addr:city"], t["addr:district"], t["addr:suburb"], t["addr:street"] || t["addr:place"], t["addr:housenumber"]];
  return parts.filter((v, i, a) => v && a.indexOf(v) === i).join(" ");
}

const rad = (d: number) => d * Math.PI / 180;
export function haversine(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
}

export function shuffle<T>(list: T[]) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export const placeKey = (p: Place) => `${p.type}/${p.id}`;

export function directNaver(t: Tags) {
  for (const key of ["website", "contact:website", "url", "naver", "contact:naver", "website:naver"]) {
    try {
      const u = new URL(t[key]);
      if (u.protocol !== "https:") continue;
      const host = u.hostname.toLowerCase();
      if (["map.naver.com", "m.map.naver.com", "m.place.naver.com", "pcmap.place.naver.com"].includes(host) && /\/(?:entry\/place|place|restaurant|cafe)\/\d+/.test(u.pathname)) return u.href;
    } catch { /* 주소 형식이 아니면 건너뛴다 */ }
  }
  return null;
}

export async function getJson<T>(url: string, signal?: AbortSignal, tries = 2, payload?: unknown): Promise<T> {
  let last = "";
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, payload === undefined ? { signal } : { signal, method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      const body = await r.json().catch(() => ({})) as T & { error?: string };
      if (r.ok) return body;
      last = body.error || `HTTP ${r.status}`;
      if (r.status < 500) break;
    } catch (e) {
      if ((e as Error).name === "AbortError") throw e;
      last = "네트워크 연결을 확인해 주세요";
    }
    if (i < tries - 1) await new Promise(res => setTimeout(res, 700));
  }
  throw new Error(last);
}

// 네이버지도: 상세 페이지 주소(장소 번호)는 지도 데이터에 거의 없어서, 매장 좌표를 중심으로 이름을 검색해 바로 그 매장이 첫 결과로 뜨게 한다.
export function naverUrl(name: string, address: string, p: { lat: number; lng: number }) {
  const q = encodeURIComponent([name, address].filter(Boolean).join(" "));
  return `https://map.naver.com/p/search/${q}?c=17.00,${p.lng.toFixed(6)},${p.lat.toFixed(6)},0,0,0,dh`;
}
