// 날씨 (브라우저·서버 공용): 하루치 날씨를 짧은 글로. 자료는 Open-Meteo(키 없음)를 앱 서버가 대신 받아 온다 (/api/weather)

export type WeatherDay = { date: string; code: number | null; tmax: number | null; tmin: number | null; rain: number | null; wind: number | null };

/** WMO 날씨 코드 → 한국어 */
export function weatherLabel(code: number | null): string {
  if (code === null) return "";
  if (code === 0) return "맑음";
  if (code === 1) return "대체로 맑음";
  if (code === 2) return "구름 조금";
  if (code === 3) return "흐림";
  if (code === 45 || code === 48) return "안개";
  if (code >= 51 && code <= 57) return "이슬비";
  if (code >= 61 && code <= 67) return "비";
  if (code >= 71 && code <= 77) return "눈";
  if (code >= 80 && code <= 82) return "소나기";
  if (code === 85 || code === 86) return "눈보라";
  if (code >= 95) return "뇌우";
  return "";
}

/** 맑음 · 9~18℃ · 비 4.2mm · 바람 3m/s (값이 없는 것은 뺀다) */
export function weatherText(d: WeatherDay): string {
  const t = d.tmin !== null && d.tmax !== null ? `${Math.round(d.tmin)}~${Math.round(d.tmax)}℃` : "";
  const rain = d.rain !== null && d.rain >= 0.1 ? `강수 ${Math.round(d.rain * 10) / 10}mm` : "";
  const wind = d.wind !== null ? `바람 ${Math.round(d.wind)}m/s` : "";
  return [weatherLabel(d.code), t, rain, wind].filter(Boolean).join(" · ");
}

const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
/** 11/26(수) */
export const dayShort = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}(${WEEK[new Date(`${date}T00:00:00Z`).getUTCDay()]})`;

/** 여행 본문의 날씨 영역 */
export function weatherSection(days: WeatherDay[], where: string): string {
  const lines = days.map((d) => `- ${dayShort(d.date)} ${weatherText(d) || "자료 없음"}`);
  return `### 날씨${where ? ` (${where} 기준)` : ""}\n\n${lines.join("\n")}`;
}

/** 본문의 '### 날씨' 영역을 넣거나 바꾼다 */
export function upsertWeather(doc: string, section: string): string {
  const m = /^### 날씨.*$/m.exec(doc);
  if (!m) return `${doc.trimEnd()}\n\n${section}\n`;
  const start = m.index;
  const rest = doc.slice(start + m[0].length);
  const next = /^#{1,3} /m.exec(rest);
  const end = next ? start + m[0].length + next.index : doc.length;
  return [doc.slice(0, start).trimEnd(), section, doc.slice(end).trimStart()].filter(Boolean).join("\n\n") + "\n";
}

/** 날씨를 받을 만한 야외 운동인지 (AI가 outdoor를 알려 주면 그것을 먼저 본다) */
const INDOOR = /트레드밀|러닝머신|실내|헬스|웨이트|근력|요가|필라테스|탁구|볼링|수영|스피닝|클라이밍|스쿼시|배드민턴|당구/;
const OUTDOOR = /야외|달리기|러닝|조깅|걷기|산책|등산|트레킹|하이킹|자전거|라이딩|골프|축구|테니스|야구|농구|스키|보드|서핑|카약|마라톤/;
export function isOutdoorExercise(type: unknown): boolean {
  const t = String(type ?? "");
  if (!t || INDOOR.test(t)) return false;
  return OUTDOOR.test(t);
}
