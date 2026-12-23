import { geoDistance, geoGraticule10, geoInterpolate, geoOrthographic, geoPath, geoRotation, type GeoPermissibleObjects } from "d3-geo";
import { feature, mesh } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import type { ReelLeg, ReelPlace } from "./reel-places";
import { formatKm, modeLabel, modeSummary, reelSize, type ReelFrame, type ReelTimeline } from "./reel-timeline";

// Draws one frame of the reel: a plain globe in the app's colours, the legs travelled so far, the one under way with its
// plane, train, bus or car, and the captions. Text keeps clear of the top 220 and bottom 380 pixels, where Instagram
// puts its own buttons.
type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Layer = { land: GeoPermissibleObjects; borders: GeoPermissibleObjects };
export type ReelWorld = { coarse: Layer; fine: Layer };

const colour = {
  ink: "#273330", muted: "#717b75", line: "#e2e7e2", paper: "#fff", ground: "#f7f8f5",
  green: "#17664f", greenDark: "#104c3b", amber: "#9c641d", sea: "#dce8e1", seaEdge: "#c9dad0", coast: "#b7c6bd", border: "#d6ded9",
};
const font = (weight: number, size: number) => `${weight} ${size}px "IBM Plex Sans", system-ui, sans-serif`;
const { width: W, height: H } = reelSize;
const globeY = H * 0.5;
const credit = "Map: Natural Earth · Cities: GeoNames";

// The outlines are Natural Earth's countries as India sees them (public/reel-world-*.json, from
// scripts/build-reel-world.mjs), so India is drawn with its borders as Indian law prescribes.
type Countries = Topology<{ countries: GeometryCollection; land: GeometryCollection }>;
function layer(topology: Countries): Layer {
  return { land: feature(topology, topology.objects.land), borders: mesh(topology, topology.objects.countries, (a, b) => a !== b) };
}
export function reelWorld(coarse: unknown, fine: unknown): ReelWorld {
  return { coarse: layer(coarse as Countries), fine: layer(fine as Countries) };
}

// Material icons (Apache 2.0), on a 24-pixel grid; the plane points up.
const icons = {
  FLIGHT: "M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z",
  TRAIN: "M12 2c-4 0-8 .5-8 4v9.5C4 17.43 5.57 19 7.5 19L6 20.5v.5h2.23l2-2H14l2 2h2v-.5L16.5 19c1.93 0 3.5-1.57 3.5-3.5V6c0-3.5-3.58-4-8-4zM7.5 17c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm3.5-7H6V6h5v4zm2 0V6h5v4h-5zm3.5 7c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z",
  BUS: "M4 16c0 .88.39 1.67 1 2.22V20c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h8v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1.78c.61-.55 1-1.34 1-2.22V6c0-3.5-3.58-4-8-4s-8 .5-8 4v10zm3.5 1c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm9 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm1.5-6H6V6h12v5z",
  CAR: "M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-1h12v1c0 .55.45 1 1 1h1c.55 0 1-.45 1-1v-8l-2.08-5.99zM6.5 16c-.83 0-1.5-.67-1.5-1.5S5.67 13 6.5 13s1.5.67 1.5 1.5S7.33 16 6.5 16zm11 0c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zM5 11l1.5-4.5h11L19 11H5z",
  BOAT: "M20 21c-1.39 0-2.78-.47-4-1.32-2.44 1.71-5.56 1.71-8 0C6.78 20.53 5.39 21 4 21H2v2h2c1.38 0 2.74-.35 4-.99 2.52 1.29 5.48 1.29 8 0 1.26.65 2.62.99 4 .99h2v-2h-2zM3.95 19H4c1.6 0 3.02-.88 4-2 .98 1.12 2.4 2 4 2s3.02-.88 4-2c.98 1.12 2.4 2 4 2h.05l1.89-6.68c.08-.26.06-.54-.06-.78s-.34-.42-.6-.5L20 10.62V6c0-1.1-.9-2-2-2h-3V1H9v3H6c-1.1 0-2 .9-2 2v4.62l-1.29.42c-.26.08-.48.26-.6.5s-.15.52-.06.78L3.95 19zM6 6h12v3.97L12 8 6 9.97V6z",
} as const;
let shapes: Record<keyof typeof icons, Path2D> | null = null;

type Screen = { x: number; y: number; visible: boolean };

// A point on the globe, raised by a share of the radius, as seen by the camera. A raised point past the edge of the
// globe is still visible against the sky.
function projector(frame: ReelFrame) {
  const rotate = geoRotation([-frame.centre[0], -frame.centre[1]]);
  return (lng: number, lat: number, lift = 0): Screen => {
    const [l, p] = rotate([lng, lat]).map((degrees) => degrees * Math.PI / 180);
    const scale = frame.radius * (1 + lift);
    const x = scale * Math.cos(p) * Math.sin(l), y = -scale * Math.sin(p), z = Math.cos(p) * Math.cos(l);
    return { x: W / 2 + x, y: globeY + y, visible: z > 0 || x * x + y * y > frame.radius * frame.radius };
  };
}

// The leg's line up to how far the traveller has got. Flights rise above the globe, which shows near its edge, and bow
// upwards on screen, which shows everywhere; the rest keep to the ground.
function legPoints(leg: ReelLeg, progress: number, project: ReturnType<typeof projector>) {
  const along = geoInterpolate([leg.from.lng, leg.from.lat], [leg.to.lng, leg.to.lat]);
  const flight = leg.mode === "FLIGHT";
  const height = flight ? Math.min(0.2 * leg.km / 6371, 0.15) : 0;
  const start = project(leg.from.lng, leg.from.lat), end = project(leg.to.lng, leg.to.lat);
  const dx = end.x - start.x, dy = end.y - start.y, chord = Math.hypot(dx, dy);
  // Square to the line between the ends, on its upper side.
  const [nx, ny] = chord ? (dx / chord > 0 ? [dy / chord, -dx / chord] : [-dy / chord, dx / chord]) : [0, -1];
  const bow = flight ? Math.min(0.16 * chord, 260) : 0;
  const steps = Math.max(8, Math.ceil(72 * progress));
  return Array.from({ length: steps + 1 }, (_, step) => {
    const share = progress * step / steps;
    const [lng, lat] = along(share);
    const point = project(lng, lat, height * Math.sin(Math.PI * share));
    const lift = bow * Math.sin(Math.PI * share);
    return { ...point, x: point.x + nx * lift, y: point.y + ny * lift };
  });
}

function strokeLine(ctx: Context, points: Screen[]) {
  ctx.beginPath();
  let drawing = false;
  for (const point of points) {
    if (!point.visible) { drawing = false; continue; }
    if (drawing) ctx.lineTo(point.x, point.y); else { ctx.moveTo(point.x, point.y); drawing = true; }
  }
  ctx.stroke();
}

function drawLeg(ctx: Context, leg: ReelLeg, progress: number, faded: boolean, project: ReturnType<typeof projector>) {
  const points = legPoints(leg, progress, project);
  const flight = leg.mode === "FLIGHT";
  ctx.save();
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.strokeStyle = flight ? colour.green : colour.amber;
  ctx.globalAlpha = faded ? 0.38 : 1;
  ctx.lineWidth = faded ? 5 : 8;
  if (leg.mode === "BUS" || leg.mode === "CAR" || leg.mode === "BOAT") ctx.setLineDash([18, 14]);
  if (!faded) { ctx.shadowColor = flight ? "rgba(23,102,79,0.35)" : "rgba(156,100,29,0.35)"; ctx.shadowBlur = 18; }
  strokeLine(ctx, points);
  ctx.restore();
  return points;
}

function drawVehicle(ctx: Context, leg: ReelLeg, points: Screen[]) {
  const head = points.at(-1)!, back = points.at(-2) ?? head;
  if (!head.visible) return;
  shapes ??= Object.fromEntries(Object.entries(icons).map(([mode, path]) => [mode, new Path2D(path)])) as Record<keyof typeof icons, Path2D>;
  ctx.save();
  ctx.translate(head.x, head.y);
  ctx.beginPath(); ctx.arc(0, 0, 32, 0, Math.PI * 2);
  ctx.fillStyle = leg.mode === "FLIGHT" ? colour.green : colour.amber; ctx.fill();
  ctx.lineWidth = 5; ctx.strokeStyle = colour.paper; ctx.stroke();
  if (leg.mode === "FLIGHT" && (head.x !== back.x || head.y !== back.y)) ctx.rotate(Math.atan2(head.y - back.y, head.x - back.x) + Math.PI / 2);
  ctx.scale(1.75, 1.75); ctx.translate(-12, -12);
  ctx.fillStyle = colour.paper; ctx.fill(shapes[leg.mode]);
  ctx.restore();
}

function haloText(ctx: Context, text: string, x: number, y: number) {
  ctx.lineWidth = 10; ctx.lineJoin = "round"; ctx.strokeStyle = "rgba(255,255,255,0.92)";
  ctx.strokeText(text, x, y); ctx.fillText(text, x, y);
}

function drawPlaces(ctx: Context, frame: ReelFrame, project: ReturnType<typeof projector>) {
  const seen = (place: ReelPlace) => geoDistance([place.lng, place.lat], frame.centre) < Math.PI / 2 - 0.02;
  for (const place of frame.places) {
    if (!seen(place)) continue;
    const { x, y } = project(place.lng, place.lat);
    ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fillStyle = colour.greenDark; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = colour.paper; ctx.stroke();
  }
  ctx.font = font(600, 36); ctx.fillStyle = colour.ink; ctx.textBaseline = "middle";
  const labels = frame.labels.filter(seen).map((place) => ({ place, ...project(place.lng, place.lat) }));
  labels.forEach((label, index) => {
    const other = labels[1 - index];
    // Two labels close together go on opposite sides of their dots.
    const left = other ? label.x < other.x && Math.abs(label.x - other.x) < 420 : label.x > W * 0.62;
    ctx.textAlign = left ? "right" : "left";
    haloText(ctx, label.place.name, label.x + (left ? -46 : 46), label.y - 4);
  });
}

function panel(ctx: Context, x: number, y: number, width: number, height: number) {
  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,0.9)"; ctx.shadowColor = "rgba(39,51,48,0.12)"; ctx.shadowBlur = 24; ctx.shadowOffsetY = 6;
  ctx.beginPath(); ctx.roundRect(x, y, width, height, 32); ctx.fill();
  ctx.restore();
}

// Up to two lines of text no wider than the width, the second cut short if need be.
function wrap(ctx: Context, text: string, width: number) {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  for (const word of words) {
    const last = lines.at(-1);
    if (last !== undefined && ctx.measureText(`${last} ${word}`).width <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  if (lines.length > 2) lines.splice(1, lines.length, `${lines.slice(1).join(" ").slice(0, 28)}…`);
  return lines;
}

const plural = (count: number, one: string, many: string) => `${count.toLocaleString("en-GB")} ${count === 1 ? one : many}`;

function drawCaption(ctx: Context, leg: ReelLeg) {
  ctx.font = font(600, 58);
  const title = `${leg.from.name} → ${leg.to.name}`;
  const lines = wrap(ctx, title, W - 220);
  const height = 72 * lines.length + 92;
  panel(ctx, 70, 250, W - 140, height);
  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic"; ctx.fillStyle = colour.ink;
  lines.forEach((line, index) => ctx.fillText(line, W / 2, 250 + 84 + index * 72));
  ctx.font = font(500, 38); ctx.fillStyle = colour.muted;
  ctx.fillText(`${modeLabel[leg.mode]} · ${formatKm(leg.km)}`, W / 2, 250 + height - 34);
}

function drawCounters(ctx: Context, frame: ReelFrame) {
  const stats = [formatKm(frame.km), plural(frame.cities, "city", "cities"), plural(frame.countries, "country", "countries")];
  panel(ctx, 70, 1400, W - 140, 120);
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = colour.ink; ctx.font = font(600, 40);
  stats.forEach((stat, index) => ctx.fillText(stat, 70 + (W - 140) * (index + 0.5) / 3, 1460));
}

function drawTitle(ctx: Context, timeline: ReelTimeline, opacity: number) {
  ctx.save(); ctx.globalAlpha = opacity;
  ctx.font = font(600, 96); ctx.textAlign = "center"; ctx.textBaseline = "alphabetic"; ctx.fillStyle = colour.ink;
  const lines = wrap(ctx, timeline.title || "My year in travel", W - 160);
  lines.forEach((line, index) => haloText(ctx, line, W / 2, 400 + index * 110 - (lines.length - 1) * 55));
  ctx.restore();
}

function drawEnd(ctx: Context, timeline: ReelTimeline, opacity: number) {
  const { totals } = timeline;
  ctx.save(); ctx.globalAlpha = opacity;
  ctx.font = font(600, 76); ctx.textAlign = "center"; ctx.textBaseline = "alphabetic"; ctx.fillStyle = colour.ink;
  const lines = wrap(ctx, timeline.title || "My year in travel", W - 160);
  lines.forEach((line, index) => haloText(ctx, line, W / 2, 360 + index * 90 - (lines.length - 1) * 45));
  panel(ctx, 70, 1290, W - 140, 240);
  ctx.fillStyle = colour.ink; ctx.font = font(600, 40);
  ctx.fillText(modeSummary(totals.modes), W / 2, 1362, W - 200);
  ctx.font = font(500, 38); ctx.fillStyle = colour.muted;
  ctx.fillText(`${plural(totals.cities, "city", "cities")} · ${plural(totals.countries.length, "country", "countries")}`, W / 2, 1422, W - 200);
  ctx.fillText(`About ${formatKm(Math.round(totals.km / 100) * 100)}`, W / 2, 1478, W - 200);
  ctx.font = font(400, 24); ctx.fillText(credit, W / 2, 1520 + 6);
  ctx.restore();
}

export function drawFrame(ctx: Context, world: ReelWorld, timeline: ReelTimeline, frame: ReelFrame) {
  const projection = geoOrthographic().rotate([-frame.centre[0], -frame.centre[1]]).scale(frame.radius).translate([W / 2, globeY]).clipAngle(90).clipExtent([[-20, -20], [W + 20, H + 20]]);
  const path = geoPath(projection, ctx as CanvasRenderingContext2D);
  const project = projector(frame);
  ctx.save();
  ctx.fillStyle = colour.ground; ctx.fillRect(0, 0, W, H);
  // The sea, shaded towards the edge so the globe looks round.
  const sea = ctx.createRadialGradient(W / 2 - frame.radius * 0.35, globeY - frame.radius * 0.4, frame.radius * 0.1, W / 2, globeY, frame.radius);
  sea.addColorStop(0, colour.sea); sea.addColorStop(1, colour.seaEdge);
  ctx.beginPath(); path({ type: "Sphere" }); ctx.fillStyle = sea; ctx.fill();
  ctx.beginPath(); path(geoGraticule10()); ctx.strokeStyle = "rgba(16,76,59,0.07)"; ctx.lineWidth = 1.5; ctx.stroke();
  const layer = frame.radius > W * 1.5 ? world.fine : world.coarse;
  ctx.beginPath(); path(layer.land); ctx.fillStyle = colour.paper; ctx.fill(); ctx.strokeStyle = colour.coast; ctx.lineWidth = 2; ctx.stroke();
  ctx.beginPath(); path(layer.borders); ctx.strokeStyle = colour.border; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.beginPath(); path({ type: "Sphere" }); ctx.strokeStyle = colour.coast; ctx.lineWidth = 2; ctx.stroke();

  for (const leg of timeline.legs.slice(0, frame.done)) drawLeg(ctx, leg, 1, true, project);
  const current = frame.current && timeline.legs[frame.current.index];
  const points = current && frame.current!.progress > 0 ? drawLeg(ctx, current, frame.current!.progress, false, project) : null;
  drawPlaces(ctx, frame, project);
  if (current && points) drawVehicle(ctx, current, points);
  else if (current) drawVehicle(ctx, current, [project(current.from.lng, current.from.lat)]);

  if (current) { drawCaption(ctx, current); drawCounters(ctx, frame); }
  if (frame.card === "title") drawTitle(ctx, timeline, frame.cardOpacity);
  if (frame.card === "end") drawEnd(ctx, timeline, frame.cardOpacity);
  ctx.restore();
}
