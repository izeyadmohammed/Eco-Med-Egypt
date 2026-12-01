// geo.js — تحويل لينك موقع المستشفى لإحداثيات + حساب المسافات

const EARTH_RADIUS_M = 6371000;

export function isValidLatLon(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

// يستخرج الإحداثيات من أشكال لينكات خرائط جوجل المعروفة:
//   https://www.google.com/maps/@30.0444,31.2357,17z
//   https://www.google.com/maps/place/X/data=!4m2!3m1!1s0x..!8m2!3d30.0444!4d31.2357
//   https://maps.google.com/?q=30.0444,31.2357
export function parseCoordsFromUrl(rawUrl) {
  if (!rawUrl) return null;
  const url = String(rawUrl);
  const patterns = [
    /@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/,
    /!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/,
    /[?&](?:q|ll|center|sll|daddr|query)=(-?\d{1,2}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/i,
  ];
  for (const re of patterns) {
    const m = url.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lon = Number(m[2]);
      if (isValidLatLon(lat, lon)) return { lat, lon };
    }
  }
  return null;
}

// لو اللينك مختصر (maps.app.goo.gl) أو صفحة مكان من غير إحداثيات في العنوان،
// بنتبع التحويل وندور على الإحداثيات في العنوان النهائي أو في محتوى الصفحة.
export async function resolveCoordsFromLocation(locationUrl, opts = {}) {
  const direct = parseCoordsFromUrl(locationUrl);
  if (direct) return direct;
  if (!/^https?:\/\//i.test(String(locationUrl || ''))) return null;

  const timeoutMs = opts.timeoutMs || 7000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(locationUrl, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
        'Accept-Language': 'ar,en;q=0.8',
      },
    });
    const fromFinal = parseCoordsFromUrl(res.url || '');
    if (fromFinal) return fromFinal;
    const html = (await res.text()).slice(0, 3_000_000);
    const candidates = [
      /center=(-?\d{1,2}\.\d+)%2C(-?\d{1,3}\.\d+)/i,
      /center=(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/i,
      /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/,
      /\[null,null,(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)\]/,
      /"latitude":\s*(-?\d{1,2}\.\d+)[^}]{0,120}"longitude":\s*(-?\d{1,3}\.\d+)/,
    ];
    for (const re of candidates) {
      const m = html.match(re);
      if (m) {
        const lat = Number(m[1]);
        const lon = Number(m[2]);
        if (isValidLatLon(lat, lon)) return { lat, lon };
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}
