import type { AttributeRecord, DocumentRecord, ProductResult, SourceRecord } from "../../shared/types.js";
import { emptyResult, normalizeFields } from "./normalizer.js";
import type { FetchedText } from "./http-client.js";
import type { ManufacturerConnector, ScrapeContext } from "./types.js";

const ICOTEK_BASE = "https://www.icotek.com";
const SITEMAP_PRODUCTS = `${ICOTEK_BASE}/en/seo/sitemaps/sitemap-products.xml`;
const SITEMAP_IMAGES = `${ICOTEK_BASE}/en/seo/sitemaps/sitemap-image.xml`;
const ICOTEK_PARSER = "icotek-shopware-pdp-v1";
const GROUP = "icotek Product Data";
const INDEX_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * icotek's site is a Nuxt storefront on top of Shopware. Every product page ships the complete
 * product record (`pdp:<lang>:<id>.product`) in its `__NUXT_DATA__` payload, so facts are read from
 * that record instead of the rendered HTML.
 *
 * Product pages are named `<family-slug>-<part number>` but the slug is a human name, so a page is
 * never guessed from the part number. It is found through the PUBLIC sitemaps instead (no search
 * endpoint and no access key is used — `/search` is disallowed by robots.txt):
 *   1. sitemap-products.xml lists many product pages whose URL ends in `-<part number>`;
 *   2. sitemap-image.xml lists each family page with its per-variant images (`<part number>_*.png`),
 *      which maps a variant to its family; the family's own cached `product-variants` list then
 *      yields the variant's canonical page.
 *
 * IMAGES: only `customFields.variantSpecificImageLink` (the picture shown next to that part number in the
 * "Product types" row) is used. The page gallery and the family teaser images are lifestyle/family
 * pictures shared by every variant, so they are deliberately never exported.
 */
export class IcotekConnector implements ManufacturerConnector {
  readonly id = "ico";

  async scrape(catalogNumber: string, context: ScrapeContext): Promise<ProductResult> {
    const attemptedUrls: string[] = [];
    try {
      const productUrl = await resolveIcotekProductUrl(catalogNumber, context, attemptedUrls);
      if (!productUrl) {
        return withAttemptedUrls(
          emptyResult("ico", catalogNumber, `icotek sitemaps do not list ${catalogNumber}.`),
          attemptedUrls
        );
      }
      attemptedUrls.push(productUrl);
      const page = await fetchIcotekPage(productUrl, context);
      const product = extractIcotekProduct(page.text);
      if (!product || !samePartNumber(stringValue(product.productNumber), catalogNumber)) {
        return withAttemptedUrls(
          {
            ...emptyResult("ico", catalogNumber, "icotek page failed exact part-number identity validation."),
            diagnostics: { terminal: { reason: "official-product-identity-failed", skipNetworkFallback: true } }
          },
          attemptedUrls
        );
      }

      const germanUrl = germanIcotekUrl(await loadSitemapIndex(context), productUrl, product);
      let germanProduct: IcotekProduct | undefined;
      if (germanUrl) {
        attemptedUrls.push(germanUrl);
        try {
          const germanPage = await fetchIcotekPage(germanUrl, context);
          const candidate = extractIcotekProduct(germanPage.text);
          if (candidate && samePartNumber(stringValue(candidate.productNumber), catalogNumber)) germanProduct = candidate;
        } catch {
          // The German page only feeds localized descriptions; its failure must not fail the item.
        }
      }

      return withAttemptedUrls(buildIcotekResult(catalogNumber, productUrl, page, product, germanUrl, germanProduct), attemptedUrls);
    } catch (error) {
      return withAttemptedUrls(
        emptyResult("ico", catalogNumber, error instanceof Error ? `icotek lookup failed: ${error.message}` : "icotek lookup failed."),
        attemptedUrls
      );
    }
  }
}

// ---------------------------------------------------------------------------------------------------
// Nuxt payload decoding (devalue format: a flat array whose objects reference each other by index)
// ---------------------------------------------------------------------------------------------------

export type IcotekProduct = Record<string, unknown>;

export function decodeNuxtData(html: string): Record<string, unknown> | undefined {
  const match = html.match(/<script[^>]*id="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) return undefined;
  let table: unknown[];
  try {
    const parsed: unknown = JSON.parse(match[1]);
    if (!Array.isArray(parsed)) return undefined;
    table = parsed;
  } catch {
    return undefined;
  }
  const memo = new Map<number, unknown>();
  const wrappers = new Set(["ShallowReactive", "Reactive", "Ref", "ShallowRef", "EmptyRef", "EmptyShallowRef"]);
  const resolve = (value: unknown, depth: number): unknown => {
    if (typeof value !== "number") return value;
    if (memo.has(value)) return memo.get(value);
    if (depth > 40) return undefined;
    const raw = table[value];
    if (Array.isArray(raw)) {
      if (typeof raw[0] === "string" && wrappers.has(raw[0])) {
        const inner = resolve(raw[1], depth + 1);
        memo.set(value, inner);
        return inner;
      }
      if (typeof raw[0] === "string" && ["Set", "Map", "Date", "null", "undefined", "BigInt", "RegExp"].includes(raw[0])) {
        memo.set(value, null);
        return null;
      }
      const list: unknown[] = [];
      memo.set(value, list);
      for (const item of raw) list.push(resolve(item, depth + 1));
      return list;
    }
    if (raw && typeof raw === "object") {
      const object: Record<string, unknown> = {};
      memo.set(value, object);
      for (const [key, item] of Object.entries(raw as Record<string, unknown>)) object[key] = resolve(item, depth + 1);
      return object;
    }
    memo.set(value, raw);
    return raw;
  };
  const root = resolve(0, 0);
  return root && typeof root === "object" && !Array.isArray(root) ? (root as Record<string, unknown>) : undefined;
}

/** The product record the page was rendered for (`data["pdp:<lang>:<id>"].product`). */
export function extractIcotekProduct(html: string): IcotekProduct | undefined {
  const root = decodeNuxtData(html);
  const data = root && typeof root.data === "object" && root.data ? (root.data as Record<string, unknown>) : undefined;
  if (!data) return undefined;
  for (const [key, value] of Object.entries(data)) {
    if (!key.startsWith("pdp:") || !value || typeof value !== "object") continue;
    const product = (value as Record<string, unknown>).product;
    if (product && typeof product === "object" && stringValue((product as IcotekProduct).productNumber)) return product as IcotekProduct;
  }
  return undefined;
}

export function extractIcotekLanguageId(html: string): string | undefined {
  const root = decodeNuxtData(html);
  const seen = new Set<unknown>();
  const walk = (node: unknown, depth: number): string | undefined => {
    if (!node || typeof node !== "object" || seen.has(node) || depth > 12) return undefined;
    seen.add(node);
    if (!Array.isArray(node)) {
      const direct = (node as Record<string, unknown>).languageId;
      if (typeof direct === "string" && /^[0-9a-f]{32}$/i.test(direct)) return direct;
    }
    for (const child of Array.isArray(node) ? node : Object.values(node as Record<string, unknown>)) {
      const found = walk(child, depth + 1);
      if (found) return found;
    }
    return undefined;
  };
  return root ? walk(root.data ?? root, 0) : undefined;
}

// ---------------------------------------------------------------------------------------------------
// Part number → page (public sitemaps only)
// ---------------------------------------------------------------------------------------------------

export interface IcotekSitemapIndex {
  /** normalized part number → product page whose URL ends in `-<part number>` */
  productPages: Map<string, string>;
  /** normalized part number → family page carrying that variant's picture */
  imageFamilies: Map<string, string>;
  /** English page URL → its German alternate (from the sitemap hreflang links) */
  germanAlternates: Map<string, string>;
}

export function normalizePartNumber(value: string): string {
  return value.replace(/\s+/g, "").toUpperCase();
}

function samePartNumber(left: string | undefined, right: string): boolean {
  return Boolean(left) && normalizePartNumber(left as string) === normalizePartNumber(right);
}

export function parseIcotekSitemaps(productsXml: string, imagesXml: string): IcotekSitemapIndex {
  const productPages = new Map<string, string>();
  for (const match of productsXml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    const url = decodeXml(match[1]);
    const suffix = new URL(url).pathname.match(/-([A-Za-z0-9.]+)$/);
    if (suffix && /\d/.test(suffix[1]) && !productPages.has(normalizePartNumber(suffix[1]))) {
      productPages.set(normalizePartNumber(suffix[1]), url);
    }
  }
  const germanAlternates = new Map<string, string>();
  for (const entry of productsXml.split("<url>").slice(1)) {
    const page = entry.match(/<loc>([^<]+)<\/loc>/)?.[1];
    const german = entry.match(/<xhtml:link[^>]+hreflang="de"[^>]+href="([^"]+)"/i)?.[1];
    if (page && german) germanAlternates.set(decodeXml(page), decodeXml(german));
  }
  const imageFamilies = new Map<string, string>();
  for (const entry of imagesXml.split("<url>").slice(1)) {
    const page = entry.match(/<loc>([^<]+)<\/loc>/)?.[1];
    if (!page) continue;
    for (const image of entry.matchAll(/<image:loc>([^<]+)<\/image:loc>/g)) {
      let file = decodeXml(image[1]).split("/").pop() ?? "";
      try {
        file = decodeURIComponent(file);
      } catch {
        // keep the raw file name
      }
      const part = file.match(/^([A-Za-z0-9.]{3,20})_/)?.[1];
      if (part && /\d/.test(part) && !imageFamilies.has(normalizePartNumber(part))) imageFamilies.set(normalizePartNumber(part), decodeXml(page));
    }
  }
  return { productPages, imageFamilies, germanAlternates };
}

let sitemapIndexCache: { at: number; promise: Promise<IcotekSitemapIndex> } | undefined;

async function loadSitemapIndex(context: ScrapeContext): Promise<IcotekSitemapIndex> {
  if (sitemapIndexCache && Date.now() - sitemapIndexCache.at < INDEX_TTL_MS) return sitemapIndexCache.promise;
  const promise = (async () => {
    const [products, images] = await Promise.all([
      fetchIcotekText(SITEMAP_PRODUCTS, context),
      fetchIcotekText(SITEMAP_IMAGES, context)
    ]);
    return parseIcotekSitemaps(products.text, images.text);
  })();
  sitemapIndexCache = { at: Date.now(), promise };
  promise.catch(() => {
    if (sitemapIndexCache?.promise === promise) sitemapIndexCache = undefined;
  });
  return promise;
}

/** normalized part number → canonical page, filled family by family from the cached `product-variants` lists */
const variantPages = new Map<string, string>();
const familyScans = new Map<string, Promise<void>>();
const NEIGHBOR_FAMILIES = 5;

/** Test seam: forget the process-wide sitemap index and everything learned from family scans. */
export function resetIcotekCaches(): void {
  sitemapIndexCache = undefined;
  variantPages.clear();
  familyScans.clear();
}

/**
 * Part number → canonical product page, cheapest evidence first. Every step only yields a URL that the
 * family's own variant list names for EXACTLY this part number, and the page itself is identity-checked
 * afterwards, so a wrong family costs a request, never a wrong product.
 *   1. a sitemap product page ending in `-<part number>`;
 *   2. variants already learned from families scanned earlier in this process;
 *   3. the family that owns the variant picture (`<part number>_*.png`) — also for `68341.200`, whose V2A
 *      variant shares the picture of `68341`;
 *   4. families that own the numerically nearest known part numbers (icotek numbers a series in a block, so
 *      42907 sits beside 42897);
 *   5. every other family from the sitemaps, until the item's soft time target passes. Progress is kept
 *      process-wide, so later items continue where this one stopped.
 */
async function resolveIcotekProductUrl(catalogNumber: string, context: ScrapeContext, attemptedUrls: string[]): Promise<string | undefined> {
  const key = normalizePartNumber(catalogNumber);
  attemptedUrls.push(SITEMAP_PRODUCTS, SITEMAP_IMAGES);
  const index = await loadSitemapIndex(context);
  const direct = index.productPages.get(key) ?? variantPages.get(key);
  if (direct) return direct;

  const tried = new Set<string>();
  const tryFamily = async (familyUrl: string | undefined, cache = true): Promise<string | undefined> => {
    if (!familyUrl || tried.has(familyUrl)) return undefined;
    tried.add(familyUrl);
    attemptedUrls.push(familyUrl);
    try {
      await scanFamily(familyUrl, context, cache);
    } catch (error) {
      if (context.signal?.aborted) throw error;
      return undefined;
    }
    return variantPages.get(key);
  };

  const baseKey = key.replace(/\.\d+$/, "");
  for (const familyUrl of [index.imageFamilies.get(key), baseKey !== key ? index.imageFamilies.get(baseKey) : undefined]) {
    const found = await tryFamily(familyUrl);
    if (found) return found;
  }
  for (const familyUrl of nearestFamilies(index, key, NEIGHBOR_FAMILIES)) {
    const found = await tryFamily(familyUrl);
    if (found) return found;
  }
  for (const familyUrl of allFamilyPages(index)) {
    if (context.deadline?.softTargetPassed()) break;
    const found = await tryFamily(familyUrl, false);
    if (found) return found;
  }
  return undefined;
}

/** Families owning the numerically closest part numbers that the sitemaps do know. */
export function nearestFamilies(index: IcotekSitemapIndex, key: string, limit: number): string[] {
  const target = Number.parseFloat(key.replace(/[^0-9.]/g, "").replace(/^(\d+)\.(\d+).*$/, "$1"));
  if (!Number.isFinite(target)) return [];
  const known: Array<{ distance: number; page: string }> = [];
  for (const map of [index.imageFamilies, index.productPages]) {
    for (const [part, page] of map) {
      const value = Number.parseFloat(part.replace(/[^0-9.]/g, "").replace(/^(\d+)\.(\d+).*$/, "$1"));
      if (Number.isFinite(value)) known.push({ distance: Math.abs(value - target), page });
    }
  }
  known.sort((left, right) => left.distance - right.distance);
  const pages: string[] = [];
  for (const entry of known) {
    if (!pages.includes(entry.page)) pages.push(entry.page);
    if (pages.length >= limit) break;
  }
  return pages;
}

function allFamilyPages(index: IcotekSitemapIndex): string[] {
  const pages = [...new Set([...index.germanAlternates.keys(), ...index.imageFamilies.values(), ...index.productPages.values()])];
  // Pages without a part number in their URL are families or stand-alone products; the numbered ones are
  // already indexed individually, so they go last.
  const numbered = (url: string) => /-\d[\d.]*$/.test(url);
  return [...pages.filter((url) => !numbered(url)), ...pages.filter(numbered)];
}

/** Read one page's family and learn every variant its cached `product-variants` list names. */
function scanFamily(pageUrl: string, context: ScrapeContext, cache: boolean): Promise<void> {
  const existing = familyScans.get(pageUrl);
  if (existing) return existing;
  const scan = (async () => {
    const page = await fetchIcotekText(pageUrl, context, {}, cache);
    const product = extractIcotekProduct(page.text);
    const languageId = extractIcotekLanguageId(page.text);
    const parentId = stringValue(product?.parentId) ?? stringValue(product?.id);
    if (parentId && languageId) {
      const variantsUrl = `${ICOTEK_BASE}/api/cached/product-variants?parentId=${encodeURIComponent(parentId)}&languageId=${encodeURIComponent(languageId)}`;
      try {
        const variants = await fetchIcotekText(variantsUrl, context, { accept: "application/json" }, cache);
        for (const [part, url] of parseVariantPages(variants.text, pageUrl)) if (!variantPages.has(part)) variantPages.set(part, url);
      } catch (error) {
        if (context.signal?.aborted) throw error;
      }
    }
    // A stand-alone product page (e.g. `imas-connect/at-d16`) has no `-<part number>` in its URL and no
    // numbered picture, so its own record is the only place its number appears. A variant list's canonical
    // URL for the same number, when there is one, wins.
    const own = stringValue(product?.productNumber);
    if (own && !variantPages.has(normalizePartNumber(own))) variantPages.set(normalizePartNumber(own), pageUrl);
  })();
  familyScans.set(pageUrl, scan);
  scan.catch(() => {
    if (familyScans.get(pageUrl) === scan) familyScans.delete(pageUrl);
  });
  return scan;
}

/** Every `productNumber → canonical page` a family's variant list names. */
export function parseVariantPages(rawJson: string, familyUrl: string): Map<string, string> {
  const pages = new Map<string, string>();
  let list: unknown;
  try {
    list = JSON.parse(rawJson);
  } catch {
    return pages;
  }
  const elements = Array.isArray(list) ? list : list && typeof list === "object" ? Object.values(list as Record<string, unknown>) : [];
  const language = new URL(familyUrl).pathname.split("/")[1] || "en";
  for (const element of elements) {
    if (!element || typeof element !== "object") continue;
    const record = element as IcotekProduct;
    const part = stringValue(record.productNumber);
    const custom = (record.translated as IcotekProduct | undefined)?.customFields as IcotekProduct | undefined;
    const seo = stringValue(custom?.productSeoUrl) ?? stringValue((record.customFields as IcotekProduct | undefined)?.productSeoUrl);
    if (part && seo) pages.set(normalizePartNumber(part), `${ICOTEK_BASE}/${language}${seo.startsWith("/") ? seo : `/${seo}`}`);
  }
  return pages;
}

export function variantPageUrl(rawJson: string, catalogNumber: string, familyUrl: string): string | undefined {
  return parseVariantPages(rawJson, familyUrl).get(normalizePartNumber(catalogNumber));
}

// ---------------------------------------------------------------------------------------------------
// Result building
// ---------------------------------------------------------------------------------------------------

/** Property groups that are shop plumbing, not product facts. */
const SKIPPED_GROUPS = /^(?:pim-variante|ve \(ebene variante\)|request cad data|type)$/i;

export function buildIcotekResult(
  catalogNumber: string,
  productUrl: string,
  page: Pick<FetchedText, "statusCode" | "fetchedAt">,
  product: IcotekProduct,
  germanUrl?: string,
  germanProduct?: IcotekProduct
): ProductResult {
  const custom = (product.customFields ?? {}) as IcotekProduct;
  const translated = (product.translated ?? {}) as IcotekProduct;
  const name = cleanText(stringValue(translated.name) ?? stringValue(product.name));
  const headline = cleanText(stringValue(custom.productTitle2));
  const familyTitle = cleanText(stringValue(custom.productTitle1));
  const longDescription = htmlToText(stringValue(translated.description) ?? stringValue(product.description));
  const fetchedAt = page.fetchedAt;
  const attributes: AttributeRecord[] = [];
  const push = (attributeName: string, value: string | undefined, confidence = 0.96) => {
    const cleaned = cleanText(value);
    if (!cleaned) return;
    attributes.push({ group: GROUP, name: attributeName, value: cleaned, sourceUrl: productUrl, sourceType: "official", parser: ICOTEK_PARSER, stage: ICOTEK_PARSER, confidence });
  };

  push("Catalog Number", stringValue(product.productNumber), 0.99);
  push("Product Name", name, 0.98);
  push("Product Family", familyTitle, 0.9);
  push("Description", headline, 0.95);
  push("Description long", longDescription, 0.95);
  push("GTIN/EAN", stringValue(product.ean), 0.98);

  const groups = propertyGroups(product);
  const materialTube = groups.get("material tube")?.values;
  for (const group of groups.values()) {
    if (SKIPPED_GROUPS.test(group.name)) continue;
    const lower = group.name.toLowerCase();
    if (lower === "min. operating temperature" || lower === "max. operating temperature") continue;
    let values = group.values;
    if (lower === "material") values = disambiguateMaterial(values, materialTube);
    if (!values.length) continue;
    push(group.name, values.map(fixDegreeUnit).join(lower === "material" ? "; " : ", "));
  }
  const minTemperature = temperatureValue(groups.get("min. operating temperature")?.values[0]);
  const maxTemperature = temperatureValue(groups.get("max. operating temperature")?.values[0]);
  if (minTemperature !== undefined) push("Minimum operating temperature", `${minTemperature} °C`);
  if (maxTemperature !== undefined) push("Maximum operating temperature", `${maxTemperature} °C`);

  const packageQuantity = groups.get("ve (ebene variante)")?.values[0];
  push("Package quantity", packageQuantity);

  // Shopware stores 0 for "weight not published"; that is silence, not a 0 kg product.
  const weight = Number(product.weight);
  if (Number.isFinite(weight) && weight > 0) push("Weight", `${weight} kg`);

  const documents: DocumentRecord[] = [];
  const image = absoluteUrl(stringValue(custom.variantSpecificImageLink));
  if (image) {
    documents.push({
      type: "image", label: name ?? "Product image", url: image, sourceUrl: productUrl, sourceType: "official",
      parser: ICOTEK_PARSER, stage: ICOTEK_PARSER, confidence: 0.97
    });
  }
  const datasheet = absoluteUrl(stringValue(custom.variantDataSheetLink));
  if (datasheet) {
    documents.push({
      type: "datasheet", label: "Data sheet", url: datasheet, sourceUrl: productUrl, sourceType: "official",
      parser: ICOTEK_PARSER, stage: ICOTEK_PARSER, confidence: 0.95,
      // Measured on 10 part-specific datasheets: mining them added only junk ("Feature", "A4", "Parsed
      // document") and overwrote better site values (shorter certificate list, a different minimum temperature,
      // a multi-IP `protection`). Series PDFs additionally mix sibling columns. The link is kept, the PDF is not
      // enriched — the shop record is the source of truth.
      enrichable: false
    });
  }

  const normalized = normalizeFields(attributes, documents);
  if (minTemperature !== undefined) normalized.operatingTemperatureMin = String(minTemperature);
  if (maxTemperature !== undefined) normalized.operatingTemperatureMax = String(maxTemperature);
  const certificates = groups.get("certifications")?.values;
  if (certificates?.length) normalized.certificates = certificates.join(", ");
  // Grommets list every IP class reachable depending on the cable fitted ("IP64, IP66, IP68, ..."); no single
  // one is THE rating, so only an unambiguous value becomes `protection`.
  const protection = groups.get("ip rating")?.values;
  if (protection?.length === 1) normalized.protection = protection[0];
  else delete normalized.protection;
  if (!(weight > 0)) delete normalized.weight;
  // The shared normalizer reads these from free text and from look-alike labels. Measured on 143 icotek parts:
  // "For wall thickness" is the PANEL the part mounts in (not its own wall), "Screw material: ... zinc plated"
  // became the part's finish, and an RGB luminaire's name became its colour. Each field therefore needs its own
  // explicitly named property, or it stays empty.
  if (![...groups.keys()].some((key) => /^colou?r$/.test(key))) delete normalized.color;
  if (![...groups.keys()].some((key) => /^(?:finish|surface(?: finish)?|surface treatment|coating|plating)$/.test(key))) delete normalized.finish;
  if (!groups.has("wall thickness")) delete normalized.wallThickness;
  // Dimensions are composed here, from the exactly-named Height/Width/Length/Depth properties only. Fed the whole
  // attribute list, the shared normalizer let "Min. cut-out width: 0 mm" overwrite a real Width (KEL-ERM:
  // "22 x 0 x 147 mm"), took "Length connecting cable" for the length, and read a lone `Length` as
  // "D 25 mm x L 25 mm" (a tube's diameter is NOT its length). A zero means "not published".
  const dimensionAttributes = attributes.filter((attribute) =>
    /^(?:height|width|length|depth)$/i.test(attribute.name) && (Number.parseFloat(attribute.value.replace(",", ".")) || 0) > 0
  );
  const composed = dimensionAttributes.length ? normalizeFields(dimensionAttributes, []).dimensions : undefined;
  if (composed && hasHousingDimension(groups) && !/^D (\S+(?: \S+)?) x L \1$/.test(composed)) normalized.dimensions = composed;
  else delete normalized.dimensions;
  const supply = groups.get("operating voltage")?.values[0]?.match(/^\d+(?:[.,]\d+)?(?:\s*-\s*\d+(?:[.,]\d+)?)?\s*V(?:\s*(?:AC|DC|AC\/DC))?/i)?.[0];
  if (supply) normalized.voltage = cleanText(supply);

  const sources: SourceRecord[] = [{
    url: productUrl, sourceType: "official", parser: ICOTEK_PARSER, stage: ICOTEK_PARSER, fetchedAt, statusCode: page.statusCode
  }];
  const germanTranslated = (germanProduct?.translated ?? {}) as IcotekProduct;
  const germanCustom = (germanProduct?.customFields ?? {}) as IcotekProduct;
  const germanTitle = cleanText(stringValue(germanTranslated.name) ?? stringValue(germanProduct?.name));
  const germanDescription = cleanText(stringValue(germanCustom.productTitle2)) ?? htmlToText(stringValue(germanTranslated.description));

  return {
    manufacturerId: "ico",
    catalogNumber,
    status: "partial",
    confidence: 0.92,
    productUrl,
    localizedUrls: { en: productUrl, ...(germanUrl && germanProduct ? { de: germanUrl } : {}) },
    localizedDescriptions: {
      en: { title: name, description: headline ?? longDescription },
      ...(germanProduct ? { de: { title: germanTitle, description: germanDescription } } : {})
    },
    title: name,
    description: longDescription ?? headline,
    normalized,
    attributes,
    documents,
    sources,
    diagnostics: { chosenUrl: productUrl }
  };
}

interface PropertyGroup {
  name: string;
  values: string[];
}

function propertyGroups(product: IcotekProduct): Map<string, PropertyGroup> {
  const groups = new Map<string, PropertyGroup>();
  const properties = Array.isArray(product.properties) ? product.properties : [];
  for (const property of properties) {
    if (!property || typeof property !== "object") continue;
    const record = property as IcotekProduct;
    const group = (record.group ?? {}) as IcotekProduct;
    const groupName = cleanText(stringValue((group.translated as IcotekProduct | undefined)?.name) ?? stringValue(group.name));
    const value = cleanText(stringValue((record.translated as IcotekProduct | undefined)?.name) ?? stringValue(record.name));
    if (!groupName || !value) continue;
    const key = groupName.toLowerCase();
    const existing = groups.get(key) ?? { name: groupName, values: [] };
    if (!existing.values.includes(value)) existing.values.push(value);
    groups.set(key, existing);
  }
  return groups;
}

/**
 * The shop's `Material` group lists the tube material of EVERY sibling (the page prints both
 * "Tube: Borosilicate glass" and "Tube: Polycarbonate" for the polycarbonate part). The variant's own
 * `Material tube` property is the only authority: keep tube entries that agree with it, drop the rest.
 * If there is no such property the tube entries cannot be attributed, so they are dropped too.
 */
export function disambiguateMaterial(values: string[], materialTube: string[] | undefined): string[] {
  return values.filter((value) => {
    const tube = value.match(/^tube\s*:\s*(.+)$/i);
    if (!tube) return true;
    return Boolean(materialTube?.some((own) => own.toLowerCase() === tube[1].trim().toLowerCase()));
  });
}

function hasHousingDimension(groups: Map<string, PropertyGroup>): boolean {
  return [...groups.keys()].some((key) => /^(?:width|height|depth|diameter|outer diameter|ø)\b/.test(key));
}

function fixDegreeUnit(value: string): string {
  return value.replace(/(-?\d+(?:[.,]\d+)?)\s*C°/g, "$1 °C");
}

function temperatureValue(value: string | undefined): number | undefined {
  const match = value?.match(/(-?\d+(?:[.,]\d+)?)\s*(?:C°|°\s*C)/i);
  if (!match) return undefined;
  const number = Number(match[1].replace(",", "."));
  return Number.isFinite(number) ? number : undefined;
}

/**
 * German page for the same part. The sitemap lists German alternates for family/listing pages, and a variant
 * page keeps its `<slug>-<part number>` name under the German family directory. The result is only a
 * candidate: the caller drops it unless the fetched page carries the same part number.
 */
export function germanIcotekUrl(index: IcotekSitemapIndex, productUrl: string, product: IcotekProduct): string | undefined {
  const direct = index.germanAlternates.get(productUrl);
  if (direct) return direct;
  const familyPath = stringValue((product.customFields as IcotekProduct | undefined)?.productFamilyUrl);
  const germanFamily = familyPath ? index.germanAlternates.get(new URL(familyPath, ICOTEK_BASE).href) : undefined;
  if (!germanFamily) return undefined;
  const directory = germanFamily.slice(0, germanFamily.lastIndexOf("/"));
  const englishLeaf = productUrl.slice(productUrl.lastIndexOf("/") + 1);
  const englishFamilySlug = familyPath ? familyPath.slice(familyPath.lastIndexOf("/") + 1) : "";
  const germanFamilySlug = germanFamily.slice(germanFamily.lastIndexOf("/") + 1);
  // The slug itself is translated ("kel-dp-round" -> "kel-dp-rund"), so the German leaf is the German family
  // slug plus the English leaf's own "-<part number>" suffix, not the English leaf verbatim.
  const leaf = englishFamilySlug && englishLeaf.startsWith(`${englishFamilySlug}-`)
    ? `${germanFamilySlug}${englishLeaf.slice(englishFamilySlug.length)}`
    : englishLeaf;
  return directory && leaf ? `${directory}/${leaf}` : undefined;
}

// ---------------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------------

async function fetchIcotekText(url: string, context: ScrapeContext, extraHeaders: Record<string, string> = {}, cache = true): Promise<FetchedText> {
  const policy = context.manufacturer.fetchPolicy;
  return context.http.fetchText(url, {
    timeoutMs: policy?.timeoutMs ?? 20000,
    cache,
    maxAttempts: policy?.maxAttempts ?? 2,
    retryBackoffMs: policy?.retryBackoffMs,
    headers: {
      ...extraHeaders,
      ...(policy?.acceptLanguage ? { "accept-language": policy.acceptLanguage } : {}),
      ...(policy?.referer ? { referer: policy.referer } : {})
    },
    signal: context.signal
  });
}

function fetchIcotekPage(url: string, context: ScrapeContext): Promise<FetchedText> {
  return fetchIcotekText(url, context);
}

function stringValue(value: unknown): string | undefined {
  if (typeof value === "string") return value || undefined;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

function cleanText(value: string | undefined): string | undefined {
  const cleaned = value?.replace(/\s+/g, " ").trim();
  return cleaned || undefined;
}

function htmlToText(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return cleanText(
    decodeXml(value.replace(/<\/(?:p|li|div|h[1-6])>/gi, "\n").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " "))
      .split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join(" ")
  );
}

function absoluteUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value, ICOTEK_BASE).href;
  } catch {
    return undefined;
  }
}

function decodeXml(value: string): string {
  return value
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#x2F;/gi, "/").replace(/&#39;|&apos;/g, "'");
}

function withAttemptedUrls(result: ProductResult, attemptedUrls: string[]): ProductResult {
  return {
    ...result,
    diagnostics: {
      ...result.diagnostics,
      attemptedUrls: [...new Set([...(result.diagnostics?.attemptedUrls ?? []), ...attemptedUrls])]
    }
  };
}
