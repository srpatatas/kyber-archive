import fs from "fs";

const API_URL = "https://back.starwarsunlimited.com/api/card-database/cards";
const OUTPUT_PATH = "src/lib/card-images.ts";

const headers = {
  Accept: "application/json",
  Origin: "https://starwarsunlimited.com",
  Referer: "https://starwarsunlimited.com/",
};

// The endpoint returns default printings grouped as { leaders, bases, other }, each paginated
async function fetchCards(group) {
  const all = [];
  for (let page = 1; ; page++) {
    const params = new URLSearchParams({ locale: "en", page: String(page), limit: "100" });
    const res = await fetch(`${API_URL}?${params}`, { headers });
    if (!res.ok) throw new Error(`API error: ${res.status}`);
    const data = (await res.json())[group];
    all.push(...data.docs);
    console.log(`Fetched ${group} page ${page}/${data.totalPages} (${data.docs.length} cards)`);
    if (!data.hasNextPage) break;
  }
  return all;
}

function extractImageUrl(printing) {
  return printing.cardImage?.url ?? null;
}

// The new API has no cropped-art thumbnails; use the 200px card image instead
function extractThumbnailUrl(printing) {
  const img = printing.cardImage;
  return img?.sizes?.w200?.url ?? img?.thumbnailURL ?? img?.url ?? null;
}

function extractSetCode(printing) {
  return printing.set?.code ?? null;
}

function extractAspects(printing) {
  const aspects = printing.card?.aspects;
  if (!Array.isArray(aspects)) return [];
  return aspects.map(a => a?.name).filter(Boolean);
}

// Some leader fronts were uploaded rotated (portrait instead of landscape), e.g. Rey, In Balance
function isRotatedLeader(printing) {
  const img = printing.cardImage;
  return printing.orientation === "horizontal" && img?.width && img?.height && img.width < img.height;
}

// Don't store cards from sets that haven't released yet (preview/spoiler season)
function isUnreleased(printing) {
  const date = printing.set?.releaseDate;
  return !date || new Date(date) > new Date();
}

// Placeholder thumbnails the old API served before art was available
const isBlank = (url) => typeof url === "string" && url.includes("Thumbnail_Blank");

function buildLeaderKey(card) {
  const title = card.card?.title;
  const subtitle = card.card?.subtitle;
  if (!title) return null;
  return subtitle ? `${title}, ${subtitle}` : title;
}

function readExistingMaps() {
  const maps = { LEADER_IMAGES: {}, LEADER_THUMBNAILS: {}, LEADER_SETS: {}, BASE_THUMBNAILS: {}, LEADER_ASPECTS: {} };
  if (!fs.existsSync(OUTPUT_PATH)) return { ...maps, tail: "" };
  const content = fs.readFileSync(OUTPUT_PATH, "utf8");
  const aspectsStart = content.indexOf("export const LEADER_ASPECTS");
  const tail = aspectsStart === -1 ? "" : content.slice(content.indexOf("\n};", aspectsStart) + 3);
  let current = null;
  for (const line of content.split("\n")) {
    const header = line.match(/^export const (\w+):/);
    if (header) { current = maps[header[1]] ?? null; continue; }
    if (line.startsWith("}")) { current = null; continue; }
    const entry = current && line.match(/^  ("(?:[^"\\]|\\.)*"): (.+),$/);
    if (entry) current[JSON.parse(entry[1])] = JSON.parse(entry[2]);
  }
  return { ...maps, tail };
}

async function main() {
  console.log("Fetching leader cards from SWU API...");
  const cards = await fetchCards("leaders");
  console.log(`Found ${cards.length} leader cards`);

  const cards_map = {};
  const thumbs = {};
  const sets = {};
  const aspects = {};
  const rotatedNames = [];
  const skippedUnreleased = [];
  for (const card of cards) {
    if (isUnreleased(card)) { skippedUnreleased.push(buildLeaderKey(card)); continue; }
    const key = buildLeaderKey(card);
    if (!key) continue;
    const rotated = isRotatedLeader(card);
    if (rotated) rotatedNames.push(key);
    const url = rotated ? null : extractImageUrl(card);
    const thumb = rotated ? null : extractThumbnailUrl(card);
    const setCode = extractSetCode(card);
    const cardAspects = extractAspects(card);
    if (url) cards_map[key] = url;
    if (thumb) thumbs[key] = thumb;
    if (setCode) sets[key] = setCode;
    if (cardAspects.length > 0) aspects[key] = cardAspects;
  }

  // Existing entries win (older art-crop thumbnails look better and keep rotated-out leaders);
  // the API only fills gaps and replaces blank placeholder thumbnails
  const existing = readExistingMaps();
  let kept = 0;
  for (const [target, prev] of [[cards_map, existing.LEADER_IMAGES], [thumbs, existing.LEADER_THUMBNAILS], [sets, existing.LEADER_SETS], [aspects, existing.LEADER_ASPECTS]]) {
    for (const [name, value] of Object.entries(prev)) {
      if (isBlank(value)) continue;
      target[name] = value; kept++;
    }
  }
  if (skippedUnreleased.length) console.log(`Skipped unreleased: ${skippedUnreleased.join("; ")}`);
  const unresolved = rotatedNames.filter((name) => !cards_map[name]);
  if (rotatedNames.length) console.log(`Rotated images in the API: ${rotatedNames.join("; ")}`);
  if (unresolved.length) console.warn(`No landscape image for: ${unresolved.join("; ")} (they render without art)`);
  console.log("Fetching base cards from SWU API...");
  const baseCards = await fetchCards("bases");
  const baseThumbs = {};
  for (const card of baseCards) {
    if (isUnreleased(card)) continue;
    const title = card.card?.title;
    const thumb = extractThumbnailUrl(card);
    if (title && thumb && !baseThumbs[title]) baseThumbs[title] = thumb;
  }
  for (const [name, value] of Object.entries(existing.BASE_THUMBNAILS)) {
    if (isBlank(value) && baseThumbs[name]) continue;
    baseThumbs[name] = value; kept++;
  }
  console.log(`Found ${Object.keys(baseThumbs).length} bases`);

  if (kept > 0) console.log(`Kept ${kept} existing entries`);

  const allKeys = [...new Set([...Object.keys(cards_map), ...Object.keys(thumbs), ...Object.keys(sets), ...Object.keys(aspects)])].sort();

  const lines = [
    `// Auto-generated by scripts/generate-card-images.mjs`,
    `// Run: node scripts/generate-card-images.mjs`,
    ``,
    `export const LEADER_IMAGES: Record<string, string> = {`,
  ];
  for (const name of allKeys) {
    if (cards_map[name]) lines.push(`  ${JSON.stringify(name)}: ${JSON.stringify(cards_map[name])},`);
  }
  lines.push(`};`);

  lines.push(``);
  lines.push(`export const LEADER_THUMBNAILS: Record<string, string> = {`);
  for (const name of allKeys) {
    if (thumbs[name]) lines.push(`  ${JSON.stringify(name)}: ${JSON.stringify(thumbs[name])},`);
  }
  lines.push(`};`);

  lines.push(``);
  lines.push(`export const LEADER_SETS: Record<string, string> = {`);
  for (const name of allKeys) {
    if (sets[name]) lines.push(`  ${JSON.stringify(name)}: ${JSON.stringify(sets[name])},`);
  }
  lines.push(`};`);

  lines.push(``);
  lines.push(`export const BASE_THUMBNAILS: Record<string, string> = {`);
  for (const name of Object.keys(baseThumbs).sort()) {
    lines.push(`  ${JSON.stringify(name)}: ${JSON.stringify(baseThumbs[name])},`);
  }
  lines.push(`};`);

  lines.push(``);
  lines.push(`export const LEADER_ASPECTS: Record<string, string[]> = {`);
  for (const name of allKeys) {
    if (aspects[name]) lines.push(`  ${JSON.stringify(name)}: ${JSON.stringify(aspects[name])},`);
  }
  lines.push(`};`);

  // Everything after the generated maps (lookup helpers, manual additions) is preserved as-is
  lines.push(existing.tail);

  fs.writeFileSync(OUTPUT_PATH, lines.join("\n"));
  console.log(`Wrote ${allKeys.length} leaders to ${OUTPUT_PATH}`);
}

main().catch(console.error);
