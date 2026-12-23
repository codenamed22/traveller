// Builds the travel reel's world outlines, public/reel-world-coarse.json and public/reel-world-fine.json, from Natural
// Earth's countries as India sees them (public domain, https://www.naturalearthdata.com): India's borders as Indian
// law prescribes, with all of Jammu and Kashmir and Ladakh in India. Natural Earth only offers this at its most
// detailed scale, so it's simplified here to two levels: the whole globe, and a region seen close up. Each file is
// TopoJSON with two objects, "countries" and "land" (the countries merged). Run it again to refresh them:
//   node scripts/build-reel-world.mjs [path/to/ne_10m_admin_0_countries_ind.zip]
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const source = "https://naciscdn.org/naturalearth/10m/cultural/ne_10m_admin_0_countries_ind.zip";
const mapshaper = fileURLToPath(new URL("../node_modules/mapshaper/bin/mapshaper", import.meta.url));
const out = (name) => fileURLToPath(new URL(`../public/reel-world-${name}.json`, import.meta.url));
const levels = { coarse: ["4%", "min-area=2500km2"], fine: ["7%", "min-area=40km2"] };

const folder = mkdtempSync(join(tmpdir(), "reel-world-"));
try {
  let zip = process.argv[2];
  if (!zip) {
    const response = await fetch(source);
    if (!response.ok) throw new Error(`Natural Earth returned ${response.status}`);
    zip = join(folder, "countries.zip");
    writeFileSync(zip, Buffer.from(await response.arrayBuffer()));
  }
  execFileSync("unzip", ["-q", "-o", zip, "-d", folder]);
  const shapes = readdirSync(folder).find((file) => file.endsWith(".shp"));
  if (!shapes) throw new Error("No shapefile in the download.");
  for (const [name, [keep, islands]] of Object.entries(levels)) {
    execFileSync(process.execPath, [mapshaper, "-quiet",
      "-i", join(folder, shapes), "encoding=utf8", "name=countries",
      "-filter-fields", "NAME,ADM0_A3",
      "-simplify", keep, "weighted", "keep-shapes",
      "-filter-islands", islands,
      "-clean",
      "-dissolve", "+", "name=land",
      "-o", "format=topojson", "quantization=100000", "target=countries,land", out(name),
    ]);
    console.log(`${name}: ${Math.round(statSync(out(name)).size / 1024)} KB`);
  }
} finally {
  for (const file of readdirSync(folder)) rmSync(join(folder, file));
  rmdirSync(folder);
}
