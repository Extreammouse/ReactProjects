import fs from "fs/promises";

// ---------- CSV parser (comma/semicolon + quotes) ----------
function parseCSV(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // remove BOM

  const firstLine = text.split(/\r?\n/).find(l => l.trim().length > 0) || "";
  const delimiter = firstLine.includes(";") && !firstLine.includes(",") ? ";" : ",";

  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];

    if (c === '"' && inQuotes && next === '"') { field += '"'; i++; continue; }
    if (c === '"') { inQuotes = !inQuotes; continue; }

    if (c === delimiter && !inQuotes) { row.push(field); field = ""; continue; }

    if ((c === "\n" || c === "\r") && !inQuotes) {
      if (c === "\r" && next === "\n") i++;
      row.push(field); field = "";
      if (row.some(x => x.trim() !== "")) rows.push(row);
      row = [];
      continue;
    }
    field += c;
  }

  if (field.length || row.length) {
    row.push(field);
    if (row.some(x => x.trim() !== "")) rows.push(row);
  }

  const headers = (rows[0] || []).map(h => h.trim().toLowerCase());
  return rows.slice(1).map(vals => {
    const obj = {};
    headers.forEach((h, idx) => obj[h] = (vals[idx] ?? "").trim());
    return obj;
  });
}

function pick(obj, ...keys) {
  for (const k of keys) if (obj[k] && obj[k].trim()) return obj[k].trim();
  return "";
}

function cleanAddress(addr) {
  if (!addr) return "";
  return addr
    .replace(/Διευθ\.?/g, "")
    .replace(/[()]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeCategory(cat) {
  const c = (cat || "").toLowerCase();
  if (c.includes("veggie")) return "veggie";
  if (c.includes("vegan-friendly") || c.includes("vegan friendly")) return "vegan_friendly";
  return c === "veggie" || c === "vegan_friendly" ? c : "vegan_friendly";
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---------- Nominatim free-text search with retry ----------
async function nominatimSearch(q, attempt = 1) {
  const params = new URLSearchParams({
    format: "json",
    limit: "5",
    countrycodes: "gr",
    q
  });

  const url = "https://nominatim.openstreetmap.org/search?" + params.toString();

  let res;
  try {
    res = await fetch(url, {
      headers: {
        "User-Agent": "HellasVeg-VeggieMap/1.0 (student project)",
        // This sometimes helps with Greek results
        "Accept-Language": "el"
      }
    });
  } catch {
    return { ok: false, status: "fetch_failed" };
  }

  if (res.status === 429) {
    const backoff = Math.min(20000, 1500 * attempt);
    await sleep(backoff);
    if (attempt >= 10) return { ok: false, status: 429 };
    return nominatimSearch(q, attempt + 1);
  }

  if (!res.ok) return { ok: false, status: res.status };

  const data = await res.json();
  if (!data.length) return { ok: false, status: "no_results" };

  // Prefer results that mention Thessaloniki (English or Greek)
  const best =
    data.find(d =>
      (d.display_name || "").toLowerCase().includes("thessaloniki") ||
      (d.display_name || "").includes("Θεσσαλονίκη")
    ) || data[0];

  return { ok: true, lat: Number(best.lat), lng: Number(best.lon), display_name: best.display_name };
}

// Remove the house number (fallback)
function stripNumber(address) {
  // e.g. "25ης Μαρτίου 14" -> "25ης Μαρτίου"
  return address.replace(/\s+\d+[A-Za-z]?\s*$/u, "").trim();
}

async function geocodeThessaloniki(address) {
  // Attempt 1: full address + Greek city + country
  const q1 = `${address}, Θεσσαλονίκη, Ελλάδα`;
  let r = await nominatimSearch(q1);
  if (r.ok) return r;

  // Attempt 2: full address + English city + country
  const q2 = `${address}, Thessaloniki, Greece`;
  r = await nominatimSearch(q2);
  if (r.ok) return r;

  // Attempt 3: street only (no number) + Greek city
  const streetOnly = stripNumber(address);
  if (streetOnly && streetOnly !== address) {
    const q3 = `${streetOnly}, Θεσσαλονίκη, Ελλάδα`;
    r = await nominatimSearch(q3);
    if (r.ok) return r;
  }

  return { ok: false, status: "no_results" };
}

async function main() {
  const csvPath = new URL("../data/thessaloniki.csv", import.meta.url);
  const outPath = new URL("../src/data/thessaloniki_geocoded.json", import.meta.url);
  const cachePath = new URL("../data/thessaloniki_geocode_cache.json", import.meta.url);

  const csvText = await fs.readFile(csvPath, "utf8");
  const rows = parseCSV(csvText);

  // Cache so you can rerun without losing work
  let cache = {};
  try { cache = JSON.parse(await fs.readFile(cachePath, "utf8")); } catch { cache = {}; }

  let ok = 0, fail = 0;
  const statusCounts = {};
  const results = [];

  for (let i = 0; i < rows.length; i++) {
    const r0 = rows[i];

    const name_en = pick(r0, "name_en", "name");
    const category = normalizeCategory(pick(r0, "category"));
    const city = pick(r0, "city") || "Thessaloniki";
    const address = cleanAddress(pick(r0, "address"));

    const cacheKey = `${name_en} | ${address} | ${city}`;
    if (cache[cacheKey]) {
      const c = cache[cacheKey];
      results.push({ ...r0, name_en, category, address, city, lat: c.lat, lng: c.lng, geocode_error: !!c.geocode_error });
      if (c.lat && c.lng) ok++; else fail++;
      if ((i + 1) % 10 === 0) console.log(`Progress ${i + 1}/${rows.length} ✅${ok} ❌${fail} (cached)`);
      continue;
    }

    if (!address) {
      fail++;
      statusCounts.missing_address = (statusCounts.missing_address || 0) + 1;
      results.push({ ...r0, name_en, category, address, city, lat: null, lng: null, geocode_error: true });
      cache[cacheKey] = { lat: null, lng: null, geocode_error: true };
      continue;
    }

    const geo = await geocodeThessaloniki(address);

    if (!geo.ok) {
      fail++;
      statusCounts[String(geo.status)] = (statusCounts[String(geo.status)] || 0) + 1;
      results.push({ ...r0, name_en, category, address, city, lat: null, lng: null, geocode_error: true });
      cache[cacheKey] = { lat: null, lng: null, geocode_error: true };
    } else {
      ok++;
      results.push({ ...r0, name_en, category, address, city, lat: geo.lat, lng: geo.lng, geocode_error: false });
      cache[cacheKey] = { lat: geo.lat, lng: geo.lng, geocode_error: false };
    }

    // keep it gentle
    await sleep(900);

    // minimal printing so your PC doesn't feel bogged down
    if ((i + 1) % 10 === 0) {
      console.log(`Progress ${i + 1}/${rows.length} ✅${ok} ❌${fail}`);
      await fs.writeFile(cachePath, JSON.stringify(cache, null, 2), "utf8");
    }
  }

  await fs.writeFile(outPath, JSON.stringify(results, null, 2), "utf8");
  await fs.writeFile(cachePath, JSON.stringify(cache, null, 2), "utf8");

  console.log("\nDONE");
  console.log(`✅ ${ok}   ❌ ${fail}`);
  console.log("Failure reasons:", statusCounts);
  console.log("Wrote: src/data/thessaloniki_geocoded.json");
}

main();
