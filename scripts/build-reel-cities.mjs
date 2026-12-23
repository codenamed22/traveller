// Builds public/reel-cities.json, the city list the travel reel finds places in, from GeoNames' cities with at least
// 15,000 people (CC BY 4.0, https://www.geonames.org). Run it again to refresh the list:
//   node scripts/build-reel-cities.mjs [path/to/cities15000.zip]
// Each row is [name, alternate names joined by "|", country code, latitude, longitude, population]. Alternate names are
// kept only for cities of 100,000 people or more, and only those written like an English name (one capital, plain
// letters, no Latin-style endings), so "Bangalore" finds Bengaluru, "Ghent" finds Gent and "Madras" finds Chennai.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const source = "https://download.geonames.org/export/dump/cities15000.zip";
const output = new URL("../public/reel-cities.json", import.meta.url);

const plain = (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

async function readZip(path) {
  if (path) return execFileSync("unzip", ["-p", path], { maxBuffer: 1 << 30 }).toString("utf8");
  const folder = mkdtempSync(join(tmpdir(), "reel-cities-"));
  try {
    const response = await fetch(source);
    if (!response.ok) throw new Error(`GeoNames returned ${response.status}`);
    const zip = join(folder, "cities.zip");
    writeFileSync(zip, Buffer.from(await response.arrayBuffer()));
    return execFileSync("unzip", ["-p", zip], { maxBuffer: 1 << 30 }).toString("utf8");
  } finally { rmSync(join(folder, "cities.zip"), { force: true }); rmdirSync(folder); }
}

const rows = [];
for (const line of (await readZip(process.argv[2])).split("\n")) {
  const field = line.split("\t");
  if (field.length < 15) continue;
  const [, name, , alternates, lat, lng, featureClass, , country] = field;
  const population = Number(field[14]) || 0;
  if (featureClass !== "P") continue;
  const own = plain(name);
  const alts = population < 100_000 ? [] : [...new Map(alternates.split(",")
    .filter((alt) => /^[A-Z][a-z]+(?:[ '-][A-Z]?[a-z]+){0,3}$/.test(alt) && alt.length <= 30 && !/(?:us|um|o|ai|ia)$/.test(alt))
    .filter((alt) => plain(alt) !== own)
    .map((alt) => [plain(alt), alt])).values()].slice(0, 30);
  rows.push([name, alts.join("|"), country, Math.round(Number(lat) * 100) / 100, Math.round(Number(lng) * 100) / 100, population]);
}
rows.sort((a, b) => b[5] - a[5]);
mkdirSync(new URL(".", output), { recursive: true });
writeFileSync(output, JSON.stringify(rows));
console.log(`${rows.length} cities`);
