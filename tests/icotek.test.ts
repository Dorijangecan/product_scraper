import { beforeEach, describe, expect, it } from "vitest";
import { getManufacturerConfig } from "../src/server/config/manufacturers.js";
import {
  IcotekConnector,
  buildIcotekResult,
  decodeNuxtData,
  disambiguateMaterial,
  extractIcotekLanguageId,
  extractIcotekProduct,
  germanIcotekUrl,
  nearestFamilies,
  parseIcotekSitemaps,
  resetIcotekCaches,
  variantPageUrl
} from "../src/server/scrapers/icotek.js";
import type { ScrapeContext } from "../src/server/scrapers/types.js";

/** Encode a plain object tree the way Nuxt's devalue does: one flat array, children referenced by index. */
function nuxtPage(root: unknown): string {
  const table: unknown[] = [];
  const encode = (value: unknown): number => {
    const index = table.length;
    table.push(null);
    if (Array.isArray(value)) {
      table[index] = value.map((item) => (item && typeof item === "object" ? encode(item) : addScalar(item)));
    } else if (value && typeof value === "object") {
      const out: Record<string, number> = {};
      for (const [key, item] of Object.entries(value)) out[key] = item && typeof item === "object" ? encode(item) : addScalar(item);
      table[index] = out;
    } else {
      table[index] = value;
    }
    return index;
  };
  const addScalar = (value: unknown): number => {
    table.push(value);
    return table.length - 1;
  };
  encode(root);
  return `<html><body><script type="application/json" id="__NUXT_DATA__">${JSON.stringify(table)}</script></body></html>`;
}

const LANGUAGE_ID = "2fbb5fe2e29a4d70aa5854ce7ce3e20b";

function property(group: string, name: string) {
  return { name, translated: { name }, group: { name: group, translated: { name: group } } };
}

function productRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: "90728b46e3484db8b83834d709f23120",
    parentId: "1933d4cc4bd3d560fb84d8d08e2c59c2",
    productNumber: "81550",
    ean: "4251269338960",
    weight: 0,
    name: "TUBE PC 7W | 360 mm | WH",
    translated: { name: "TUBE PC 7W | 360 mm | WH", description: "<p>White-light luminaire.</p><p>Mounting clips included.</p>" },
    properties: [
      property("Material", "End caps: Stainless steel"),
      property("Material", "Tube: Borosilicate glass"),
      property("Material", "Tube: Polycarbonate"),
      property("Material tube", "Polycarbonate"),
      property("IP rating", "IP67"),
      property("Length", "360 mm"),
      property("Operating voltage", "24 V DC (±5%), UL Class 2"),
      property("Min. operating temperature", "-20 C°"),
      property("Max. operating temperature", "50 C°"),
      property("Certifications", "CE"),
      property("Certifications", "UKCA"),
      property("PIM-Variante", "Polycarbonate"),
      property("VE (Ebene Variante)", "1")
    ],
    customFields: {
      productTitle1: "TUBE WH",
      productTitle2: "Robust, cascadable machine luminaire",
      productFamilyUrl: "/en/products/alliolight/tube-wh",
      productSeoUrl: "/products/alliolight/tube-wh-81550",
      productImageLink1: "https://pim.icotek.com/Produkte/PG16 Alliolight/TUBE 2/icotek_ALLIOLiGHT_Systemleuchten_TUBE_06.jpg",
      variantSpecificImageLink: "https://pim.icotek.com/Produkte/PG16 Alliolight/TUBE 2/Bilder/81550_LED TUBE PC 7W WH.png",
      variantDataSheetLink: "https://pim.icotek.com/Produkte/PG16 Alliolight/TUBE 2/Datenblätter/TUBE_PC-WHITE_PC-WHITE-SC.pdf"
    },
    ...overrides
  };
}

function productPage(product: Record<string, unknown> = productRecord()): string {
  return nuxtPage({
    data: {
      "pdp:en:90728b46e3484db8b83834d709f23120": { product },
      mainNavigationElements: [{ seoUrls: [{ languageId: LANGUAGE_ID }] }]
    }
  });
}

const PRODUCTS_XML = `<?xml version="1.0"?><urlset xmlns:xhtml="http://www.w3.org/1999/xhtml">
<url><loc>https://www.icotek.com/en/products/alliolight/tube-wh</loc><xhtml:link rel="alternate" hreflang="en" href="https://www.icotek.com/en/products/alliolight/tube-wh"/><xhtml:link rel="alternate" hreflang="de" href="https://www.icotek.com/de/produkte/alliolight/tube-wh"/></url>
<url><loc>https://www.icotek.com/en/products/alliolight/tube-accessories-81530</loc></url>
</urlset>`;
const IMAGES_XML = `<?xml version="1.0"?><urlset>
<url><loc>https://www.icotek.com/en/products/alliolight/tube-wh</loc>
<image:image><image:loc>https://pim.icotek.com/Produkte/PG16 Alliolight/TUBE 2/icotek_ALLIOLiGHT_Systemleuchten_TUBE_06.jpg</image:loc></image:image>
<image:image><image:loc>https://pim.icotek.com/Produkte/PG16 Alliolight/TUBE 2/Bilder/81550_LED TUBE PC 7W WH.png</image:loc></image:image>
</url></urlset>`;

describe("icotek (ICO) connector", () => {
  beforeEach(() => resetIcotekCaches());

  it("is registered with the requested manufacturer identity", () => {
    expect(getManufacturerConfig("ico")).toMatchObject({ id: "ico", canonicalName: "icotek", shortName: "ICO", homepageUrl: "https://www.icotek.com/en" });
  });

  it("decodes the Nuxt payload and finds the page's own product and language id", () => {
    const html = productPage();
    expect(decodeNuxtData(html)).toBeTruthy();
    expect(extractIcotekProduct(html)?.productNumber).toBe("81550");
    expect(extractIcotekLanguageId(html)).toBe(LANGUAGE_ID);
    expect(extractIcotekProduct("<html></html>")).toBeUndefined();
  });

  it("maps part numbers to pages from the public sitemaps without guessing slugs", () => {
    const index = parseIcotekSitemaps(PRODUCTS_XML, IMAGES_XML);
    expect(index.productPages.get("81530")).toBe("https://www.icotek.com/en/products/alliolight/tube-accessories-81530");
    expect(index.productPages.has("81550")).toBe(false);
    expect(index.imageFamilies.get("81550")).toBe("https://www.icotek.com/en/products/alliolight/tube-wh");
    expect(index.germanAlternates.get("https://www.icotek.com/en/products/alliolight/tube-wh")).toBe("https://www.icotek.com/de/produkte/alliolight/tube-wh");
  });

  it("derives the German page from the German family directory", () => {
    const index = parseIcotekSitemaps(PRODUCTS_XML, IMAGES_XML);
    expect(germanIcotekUrl(index, "https://www.icotek.com/en/products/alliolight/tube-wh-81550", productRecord()))
      .toBe("https://www.icotek.com/de/produkte/alliolight/tube-wh-81550");
    expect(germanIcotekUrl(index, "https://www.icotek.com/en/products/other/x-1", productRecord({ customFields: {} }))).toBeUndefined();
  });

  it("selects the exact variant from the family's variant list", () => {
    const json = JSON.stringify([
      { productNumber: "81554", translated: { customFields: { productSeoUrl: "/products/alliolight/tube-wh-81554" } } },
      { productNumber: "81550", translated: { customFields: { productSeoUrl: "/products/alliolight/tube-wh-81550" } } }
    ]);
    expect(variantPageUrl(json, "81550", "https://www.icotek.com/en/products/alliolight/tube-wh"))
      .toBe("https://www.icotek.com/en/products/alliolight/tube-wh-81550");
    expect(variantPageUrl(json, "81555", "https://www.icotek.com/en/products/alliolight/tube-wh")).toBeUndefined();
    expect(variantPageUrl("not json", "81550", "https://www.icotek.com/en/products/alliolight/tube-wh")).toBeUndefined();
  });

  it("exports ONLY the variant's own picture, never the family gallery", () => {
    const result = buildIcotekResult("81550", "https://www.icotek.com/en/products/alliolight/tube-wh-81550", { statusCode: 200, fetchedAt: "2026-12-03T00:00:00Z" }, productRecord());
    const images = result.documents.filter((document) => document.type === "image");
    expect(images).toHaveLength(1);
    expect(images[0].url).toContain("81550_LED%20TUBE%20PC%207W%20WH.png");
    expect(result.documents.some((document) => /Systemleuchten_TUBE_06/.test(document.url))).toBe(false);
  });

  it("keeps the shared series datasheet as a link but never mines it for this part", () => {
    const result = buildIcotekResult("81550", "https://www.icotek.com/en/products/alliolight/tube-wh-81550", { statusCode: 200, fetchedAt: "now" }, productRecord());
    const datasheet = result.documents.find((document) => document.type === "datasheet");
    expect(datasheet?.enrichable).toBe(false);
    expect(datasheet?.url).toContain("Datenbl%C3%A4tter");
  });

  it("drops the sibling's tube material and keeps only the variant's own", () => {
    expect(disambiguateMaterial(["End caps: Stainless steel", "Tube: Borosilicate glass", "Tube: Polycarbonate"], ["Polycarbonate"]))
      .toEqual(["End caps: Stainless steel", "Tube: Polycarbonate"]);
    expect(disambiguateMaterial(["End caps: Steel", "Tube: Glass"], undefined)).toEqual(["End caps: Steel"]);
    const result = buildIcotekResult("81550", "https://x/y", { statusCode: 200, fetchedAt: "now" }, productRecord());
    expect(result.normalized.material).toBe("End caps: Stainless steel; Tube: Polycarbonate");
  });

  it("stays silent where the site is: weight 0, a lone Length, ambiguous IP classes", () => {
    const result = buildIcotekResult("81550", "https://x/y", { statusCode: 200, fetchedAt: "now" }, productRecord());
    expect(result.normalized.weight).toBeUndefined();
    expect(result.attributes.some((attribute) => attribute.name === "Weight")).toBe(false);
    // The shared normalizer would otherwise compose "D 360 mm x L 360 mm" from the single Length.
    expect(result.normalized.dimensions).toBeUndefined();
    expect(result.attributes.find((attribute) => attribute.name === "Length")?.value).toBe("360 mm");

    const grommet = buildIcotekResult("39934", "https://x/y", { statusCode: 200, fetchedAt: "now" }, productRecord({
      properties: [property("IP rating", "IP64"), property("IP rating", "IP66"), property("IP rating", "IP68")]
    }));
    expect(grommet.normalized.protection).toBeUndefined();
    expect(grommet.attributes.find((attribute) => attribute.name === "IP rating")?.value).toBe("IP64, IP66, IP68");
  });

  it("normalizes supply voltage, temperature and certificates", () => {
    const result = buildIcotekResult("81550", "https://x/y", { statusCode: 200, fetchedAt: "now" }, productRecord());
    expect(result.normalized.voltage).toBe("24 V DC");
    expect(result.normalized.protection).toBe("IP67");
    expect(result.normalized.operatingTemperatureMin).toBe("-20");
    expect(result.normalized.operatingTemperatureMax).toBe("50");
    expect(result.normalized.certificates).toBe("CE, UKCA");
    expect(result.attributes.find((attribute) => attribute.name === "GTIN/EAN")?.value).toBe("4251269338960");
    expect(result.attributes.some((attribute) => /pim-variante/i.test(attribute.name))).toBe(false);
  });

  function stubContext(pages: Record<string, string>): ScrapeContext {
    const fetchText = async (url: string) => {
      const text = pages[url];
      if (text === undefined) throw new Error(`unexpected fetch ${url}`);
      return { requestedUrl: url, effectiveUrl: url, statusCode: 200, contentType: "text/html", text, fetchedAt: "2026-12-03T00:00:00Z", fromCache: false };
    };
    return {
      manufacturer: getManufacturerConfig("ico")!,
      runDir: "",
      documentsDir: "",
      http: { fetchText } as never,
      downloadDocument: async (document) => document,
      fallback: { scrape: async () => undefined }
    } as ScrapeContext;
  }

  it("resolves a variant that only the image sitemap knows, then confirms identity on its page", async () => {
    const family = productRecord({ id: "1933d4cc4bd3d560fb84d8d08e2c59c2", parentId: null, productNumber: "81551" });
    const context = stubContext({
      "https://www.icotek.com/en/seo/sitemaps/sitemap-products.xml": PRODUCTS_XML,
      "https://www.icotek.com/en/seo/sitemaps/sitemap-image.xml": IMAGES_XML,
      "https://www.icotek.com/en/products/alliolight/tube-wh": productPage(family),
      [`https://www.icotek.com/api/cached/product-variants?parentId=1933d4cc4bd3d560fb84d8d08e2c59c2&languageId=${LANGUAGE_ID}`]: JSON.stringify([
        { productNumber: "81550", translated: { customFields: { productSeoUrl: "/products/alliolight/tube-wh-81550" } } }
      ]),
      "https://www.icotek.com/en/products/alliolight/tube-wh-81550": productPage(),
      "https://www.icotek.com/de/produkte/alliolight/tube-wh-81550": productPage(productRecord({
        translated: { name: "TUBE PC 7W | 360 mm | WH", description: "<p>Weißlicht-Leuchte.</p>" },
        customFields: { productTitle1: "TUBE WH", productTitle2: "Robuste Maschinenleuchte" }
      }))
    });
    const result = await new IcotekConnector().scrape("81550", context);
    expect(result.status).toBe("partial");
    expect(result.productUrl).toBe("https://www.icotek.com/en/products/alliolight/tube-wh-81550");
    expect(result.localizedUrls?.de).toBe("https://www.icotek.com/de/produkte/alliolight/tube-wh-81550");
    expect(result.localizedDescriptions?.de?.description).toBe("Robuste Maschinenleuchte");
  });

  it("refuses a page whose own part number differs from the one requested", async () => {
    const context = stubContext({
      "https://www.icotek.com/en/seo/sitemaps/sitemap-products.xml": PRODUCTS_XML,
      "https://www.icotek.com/en/seo/sitemaps/sitemap-image.xml": IMAGES_XML,
      "https://www.icotek.com/en/products/alliolight/tube-accessories-81530": productPage(productRecord({ productNumber: "81531" }))
    });
    const result = await new IcotekConnector().scrape("81530", context);
    expect(result.status).toBe("failed");
    expect(result.diagnostics?.terminal).toEqual({ reason: "official-product-identity-failed", skipNetworkFallback: true });
  });

  it("fails cleanly, without inventing a page, for a part number the sitemaps do not list", async () => {
    const context = stubContext({
      "https://www.icotek.com/en/seo/sitemaps/sitemap-products.xml": PRODUCTS_XML,
      "https://www.icotek.com/en/seo/sitemaps/sitemap-image.xml": IMAGES_XML
    });
    const result = await new IcotekConnector().scrape("00000", context);
    expect(result.status).toBe("failed");
    expect(result.productUrl).toBeUndefined();
  });

  const VARIANTS = (parts: string[]) => JSON.stringify(parts.map((part) => ({
    productNumber: part, translated: { customFields: { productSeoUrl: `/products/cable-grommets/st-${part}` } }
  })));

  it("orders families by the numerically nearest part numbers the sitemaps know", () => {
    const index = parseIcotekSitemaps("", `<urlset>
<url><loc>https://www.icotek.com/en/products/a</loc><image:image><image:loc>https://p/x/11111_A.png</image:loc></image:image></url>
<url><loc>https://www.icotek.com/en/products/b</loc><image:image><image:loc>https://p/x/42897_B.png</image:loc></image:image></url>
<url><loc>https://www.icotek.com/en/products/c</loc><image:image><image:loc>https://p/x/42950_C.png</image:loc></image:image></url></urlset>`);
    expect(nearestFamilies(index, "42907", 2)).toEqual(["https://www.icotek.com/en/products/b", "https://www.icotek.com/en/products/c"]);
    expect(nearestFamilies(index, "68341.200", 1)).toEqual(["https://www.icotek.com/en/products/c"]);
  });

  it("finds a variant the sitemaps never name through the family of its numeric neighbour", async () => {
    const family = productRecord({ id: "98bd65207ee83bfd17ebb0db971eddf9", parentId: "98bd65207ee83bfd17ebb0db971eddf9", productNumber: "42897" });
    const sitemapImages = `<urlset><url><loc>https://www.icotek.com/en/products/cable-grommets/st</loc><image:image><image:loc>https://p/x/42897_ST.svg</image:loc></image:image></url></urlset>`;
    const context = stubContext({
      "https://www.icotek.com/en/seo/sitemaps/sitemap-products.xml": PRODUCTS_XML,
      "https://www.icotek.com/en/seo/sitemaps/sitemap-image.xml": sitemapImages,
      "https://www.icotek.com/en/products/cable-grommets/st": productPage(family),
      [`https://www.icotek.com/api/cached/product-variants?parentId=98bd65207ee83bfd17ebb0db971eddf9&languageId=${LANGUAGE_ID}`]: VARIANTS(["42897", "42907"]),
      "https://www.icotek.com/en/products/cable-grommets/st-42907": productPage(productRecord({ productNumber: "42907", customFields: {} }))
    });
    const result = await new IcotekConnector().scrape("42907", context);
    expect(result.productUrl).toBe("https://www.icotek.com/en/products/cable-grommets/st-42907");
    expect(result.catalogNumber).toBe("42907");
  });

  it("finds a stand-alone product page whose URL carries no part number by scanning the sitemap pages", async () => {
    const standalone = productRecord({ id: "ccccddddeeeeffff0000111122223333", parentId: null, productNumber: "39984", customFields: {} });
    const productsXml = `<urlset><url><loc>https://www.icotek.com/en/products/imas-connect/at-d16</loc></url></urlset>`;
    const context = stubContext({
      "https://www.icotek.com/en/seo/sitemaps/sitemap-products.xml": productsXml,
      "https://www.icotek.com/en/seo/sitemaps/sitemap-image.xml": "<urlset></urlset>",
      "https://www.icotek.com/en/products/imas-connect/at-d16": productPage(standalone),
      [`https://www.icotek.com/api/cached/product-variants?parentId=ccccddddeeeeffff0000111122223333&languageId=${LANGUAGE_ID}`]: "[]"
    });
    const result = await new IcotekConnector().scrape("39984", context);
    expect(result.productUrl).toBe("https://www.icotek.com/en/products/imas-connect/at-d16");
  });

  it("builds the German page from the translated family slug", () => {
    const index = parseIcotekSitemaps(`<urlset>
<url><loc>https://www.icotek.com/en/products/cable-entry-plates/kel-dp-round</loc><xhtml:link rel="alternate" hreflang="de" href="https://www.icotek.com/de/produkte/kabeldurchfuehrung/kel-dp-rund"/></url></urlset>`, "");
    const product = productRecord({ customFields: { productFamilyUrl: "/en/products/cable-entry-plates/kel-dp-round" } });
    expect(germanIcotekUrl(index, "https://www.icotek.com/en/products/cable-entry-plates/kel-dp-round-50535", product))
      .toBe("https://www.icotek.com/de/produkte/kabeldurchfuehrung/kel-dp-rund-50535");
  });

  it("composes dimensions only from Height/Width/Length/Depth, never from cut-out or cable lengths", () => {
    const build = (properties: ReturnType<typeof property>[]) =>
      buildIcotekResult("68341", "https://x/y", { statusCode: 200, fetchedAt: "now" }, productRecord({ properties })).normalized.dimensions;
    // KEL-ERM: a real Width must survive "Min. cut-out width: 0 mm".
    expect(build([property("Length", "147 mm"), property("Height", "22 mm"), property("Width", "65 mm"), property("Min. cut-out width", "0 mm")]))
      .toBe("22 x 65 x 147 mm");
    // ALU-LINE: the connecting cable is not the luminaire.
    expect(build([property("Width", "26.2 mm"), property("Length connecting cable", "3000 mm"), property("Length", "448 mm"), property("Height", "56.5 mm")]))
      .toBe("56.5 x 26.2 x 448 mm");
    // A zero is "not published", and two widths (B1/B2) are not one Width.
    expect(build([property("Length", "10 mm"), property("Width", "0 mm"), property("Height", "5 mm")])).not.toMatch(/\b0 /);
    expect(build([property("Length", "26 mm"), property("Height", "50 mm"), property("Width B1", "109 mm"), property("Width B2", "92 mm")]))
      .not.toMatch(/109|92/);
  });

  it("keeps colour, finish and wall thickness only when the shop names that property itself", () => {
    const build = (properties: ReturnType<typeof property>[], name = "TUBE PC 7W CVS | 360 mm | RGB") =>
      buildIcotekResult("1", "https://x/y", { statusCode: 200, fetchedAt: "now" }, productRecord({ properties, name, translated: { name } })).normalized;
    const panel = build([
      property("Screw material", "Mild steel, galvanically zinc plated"),
      property("For wall thickness", "1,5 - 2,5 mm"), property("For min. wall thickness", "1.5 mm")
    ]);
    expect(panel.finish).toBeUndefined();
    expect(panel.wallThickness).toBeUndefined();
    expect(panel.color).toBeUndefined();
    expect(build([property("Colour", "black")], "KEL plate").color).toBe("black");
  });

  it("drops the D = L artifact the shared normalizer builds from a lone Length", () => {
    const result = buildIcotekResult("42907", "https://x/y", { statusCode: 200, fetchedAt: "now" }, productRecord({
      properties: [property("Diameter D1", "4.5 mm"), property("Length", "25 mm")]
    }));
    expect(result.normalized.dimensions).toBeUndefined();
  });

  it("resolves a `.200` variant through the family of its base part number and still demands the exact number", async () => {
    const family = productRecord({ id: "aaaabbbbccccddddeeeeffff00001111", parentId: null, productNumber: "68341" });
    const sitemapImages = `<urlset><url><loc>https://www.icotek.com/en/products/cable-entry-systems/kel-erm-vario</loc><image:image><image:loc>https://p/x/68341_KEL.svg</image:loc></image:image></url></urlset>`;
    const context = stubContext({
      "https://www.icotek.com/en/seo/sitemaps/sitemap-products.xml": PRODUCTS_XML,
      "https://www.icotek.com/en/seo/sitemaps/sitemap-image.xml": sitemapImages,
      "https://www.icotek.com/en/products/cable-entry-systems/kel-erm-vario": productPage(family),
      [`https://www.icotek.com/api/cached/product-variants?parentId=aaaabbbbccccddddeeeeffff00001111&languageId=${LANGUAGE_ID}`]: JSON.stringify([
        { productNumber: "68341", translated: { customFields: { productSeoUrl: "/products/cable-entry-systems/kel-erm-vario-68341" } } },
        { productNumber: "68341.200", translated: { customFields: { productSeoUrl: "/products/cable-entry-systems/kel-erm-vario-68341.200" } } }
      ]),
      "https://www.icotek.com/en/products/cable-entry-systems/kel-erm-vario-68341.200": productPage(productRecord({ productNumber: "68341.200", customFields: {} }))
    });
    const result = await new IcotekConnector().scrape("68341.200", context);
    expect(result.productUrl).toBe("https://www.icotek.com/en/products/cable-entry-systems/kel-erm-vario-68341.200");
  });
});
