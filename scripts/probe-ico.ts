import path from "node:path";
import { fileURLToPath } from "node:url";
import { getManufacturerConfig, initializeManufacturerConfig } from "../src/server/config/manufacturers.js";
import { ScraperDb } from "../src/server/db.js";
import { createAppPaths } from "../src/server/paths.js";
import { CachedHttpClient } from "../src/server/scrapers/http-client.js";
import { getConnector } from "../src/server/scrapers/index.js";
import { finalizeQualityGate } from "../src/server/scrapers/quality-gate.js";

/** Live probe: `npx tsx scripts/probe-ico.ts 81550 81554 ...` — prints what the ICO connector exports. */
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appPaths = createAppPaths(rootDir);
initializeManufacturerConfig(appPaths.dataDir);
const manufacturer = getManufacturerConfig("ico");
if (!manufacturer) throw new Error("ICO manufacturer not configured");
const db = new ScraperDb(appPaths);
const http = new CachedHttpClient(db, appPaths.cacheDir);
const connector = getConnector("ico");
const catalogNumbers = process.argv.slice(2);

for (const catalogNumber of catalogNumbers.length ? catalogNumbers : ["81550"]) {
  const started = Date.now();
  const scraped = await connector.scrape(catalogNumber, {
    http,
    manufacturer,
    runDir: rootDir,
    documentsDir: path.join(rootDir, "benchmarks", "output", "probe-ico"),
    fallback: { scrape: async () => undefined },
    downloadDocument: async (doc: unknown) => doc
  } as never);
  const result = finalizeQualityGate(scraped, manufacturer);
  console.log(`\n=== ${catalogNumber}: ${result.status} (${result.confidence}) in ${Date.now() - started} ms ===`);
  console.log(`title: ${result.title ?? "-"}\nurl:   ${result.productUrl ?? "-"}\nde:    ${result.localizedUrls?.de ?? "-"}`);
  if (result.error) console.log(`error: ${result.error}`);
  console.log("normalized:", JSON.stringify(result.normalized));
  console.log("localized:", JSON.stringify(result.localizedDescriptions));
  for (const attribute of result.attributes) console.log(`  ${attribute.name}: ${attribute.value}`);
  for (const document of result.documents) console.log(`  [${document.type}${document.enrichable === false ? ", no-enrich" : ""}] ${document.url}`);
}
db.close?.();
