import { getUser } from "@/lib/session";
import type { WeatherDay } from "@/lib/weather";

// 날씨: 위치·날짜(최대 14일)로 하루씩 날씨를 돌려준다. 자료는 Open-Meteo (키 없음, 위치·날짜만 보냄. 누구인지는 보내지 않음)
// 최근(약 80일 이내)·가까운 앞날은 예보 서버, 그 전은 과거 자료 서버

const json = (body: unknown, status = 200) => Response.json(body, { status });
const isDate = (s: string | null): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const devBase = process.env.NODE_ENV !== "production" ? process.env.DEV_WEATHER_BASE?.trim() : undefined;

const WINDOW_MS = 10 * 60 * 1000;
const LIMIT = 60;
const recent = new Map<string, number[]>();
function allow(email: string): boolean {
  const now = Date.now();
  const list = (recent.get(email) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= LIMIT) return false;
  list.push(now);
  recent.set(email, list);
  return true;
}

const shift = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export async function GET(req: Request) {
  const user = await getUser();
  if (!user) return json({ error: "로그인이 필요합니다." }, 401);
  const sp = new URL(req.url).searchParams;
  const lat = Number(sp.get("lat"));
  const lng = Number(sp.get("lng"));
  const start = sp.get("start");
  const end = sp.get("end") || start;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return json({ error: "위치가 올바르지 않습니다." }, 400);
  if (!isDate(start) || !isDate(end) || end < start) return json({ error: "날짜가 올바르지 않습니다." }, 400);
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
  const last = end > shift(start, 13) ? shift(start, 13) : end;
  if (start > shift(today, 14)) return json({ error: "너무 먼 앞날의 날씨는 알 수 없어요." }, 400);
  if (start < "1950-01-01") return json({ error: "날짜가 너무 옛날이에요." }, 400);
  if (!allow(user.email.toLowerCase())) return json({ error: "잠시 뒤 다시 시도하세요." }, 429);

  const recentRange = last >= shift(today, -80);
  const host = devBase ?? (recentRange ? "https://api.open-meteo.com" : "https://archive-api.open-meteo.com");
  const path = recentRange ? "/v1/forecast" : "/v1/archive";
  const params = new URLSearchParams({
    latitude: lat.toFixed(3),
    longitude: lng.toFixed(3),
    start_date: start,
    end_date: last,
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max",
    timezone: "Asia/Seoul",
    wind_speed_unit: "ms",
  });
  try {
    const res = await fetch(`${host}${path}?${params}`, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    if (!res.ok) return json({ error: `날씨 자료를 받지 못했어요 (${res.status}).` }, 502);
    const j = (await res.json()) as {
      daily?: { time?: string[]; weather_code?: (number | null)[]; temperature_2m_max?: (number | null)[]; temperature_2m_min?: (number | null)[]; precipitation_sum?: (number | null)[]; wind_speed_10m_max?: (number | null)[] };
    };
    const d = j.daily ?? {};
    const days: WeatherDay[] = (d.time ?? []).map((date, i) => ({
      date,
      code: d.weather_code?.[i] ?? null,
      tmax: d.temperature_2m_max?.[i] ?? null,
      tmin: d.temperature_2m_min?.[i] ?? null,
      rain: d.precipitation_sum?.[i] ?? null,
      wind: d.wind_speed_10m_max?.[i] ?? null,
    }));
    return json({ days });
  } catch {
    return json({ error: "날씨 서버에 연결하지 못했어요." }, 502);
  }
}
