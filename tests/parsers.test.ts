import { describe, expect, it, vi } from "vitest";
import { ABBConnector, parseAbbGlobalSearchProductUrls, parseAbbPm50xxCurrentConsumption, parseAbbProductPage } from "../src/server/scrapers/abb.js";
import { BalluffConnector, parseBalluffProductPage } from "../src/server/scrapers/balluff.js";
import {
  EatonConnector,
  buildEatonProductUrlCandidates,
  buildEatonSearchApiUrlCandidates,
  extractEatonSearchCandidates,
  extractEatonSearchDocuments,
  parseEatonProductPage,
  stripEatonCatalogPrefix
} from "../src/server/scrapers/eaton.js";
import { parseGenericProductPage } from "../src/server/scrapers/generic.js";
import { mergeResults, normalizeFields } from "../src/server/scrapers/normalizer.js";
import { buildSchneiderOfficialUrls, parseSchneiderDatasheetReaderPage, parseSchneiderProductPage, parseTelemecaniqueProductPage } from "../src/server/scrapers/schneider.js";
import { extractSiemensProductAndPricesEan, extractSiemensTechnicalData, normalizeSiemensFields, parseSiemensBuildingTechnologiesGermanDescriptions, parseSiemensBuildingTechnologiesPview, parseSiemensProductApiResponse, siemensEuropeanWeightToDot } from "../src/server/scrapers/siemens.js";
import { parseRockwellCutsheetPage, parseRockwellDpp, parseRockwellDrawingsPage, parseRockwellFamilyPage } from "../src/server/scrapers/rockwell.js";
import { SCEConnector, parseSceProductPage } from "../src/server/scrapers/sce.js";
import { SpelsbergConnector } from "../src/server/scrapers/spelsberg.js";
import { filterNventProductImages } from "../src/server/scrapers/nvent.js";
import type { FetchedText } from "../src/server/scrapers/http-client.js";
import type { ScrapeContext } from "../src/server/scrapers/types.js";

describe("manufacturer parsers", () => {
  it("extracts PM50xx PLC current only from the matching model and output-version column", () => {
    const html = `
      <table>
        <thead>
          <tr><th colspan="2">Parameter</th><th colspan="3">Value</th></tr>
          <tr><th>PM5012</th><th>PM5032</th><th>PM5052</th></tr>
        </thead>
        <tbody>
          <tr><td colspan="3">Current consumption from power supply (max.)</td></tr>
          <tr><td></td><td>Transistor version</td><td>200 mA</td><td>340 mA</td><td>400 mA</td></tr>
          <tr><td></td><td>Relay version</td><td>200 mA</td><td>340 mA</td><td>400 mA</td></tr>
        </tbody>
      </table>`;

    expect(parseAbbPm50xxCurrentConsumption(html, "PM5032", "T")).toBe("340 mA");
    expect(parseAbbPm50xxCurrentConsumption(html, "PM5032", "R")).toBe("340 mA");
    expect(parseAbbPm50xxCurrentConsumption(html, "PM5072", "T")).toBeUndefined();
  });

  it("keeps only the exact ABB product linked by global search", () => {
    const html = `
      <a href="https://new.abb.com/products/1STQ005365B0000">IS2 blind door 1STQ005365B0000</a>
      <a href="https://new.abb.com/products/1STQ005315B0000">Internal kit 1STQ005315B0000</a>
      <a href="https://example.com/products/1STQ005365B0000">Non-ABB result</a>
    `;
    expect(parseAbbGlobalSearchProductUrls("1STQ005365B0000", html, "https://www.abb.com/global/en/search?q=1STQ005365B0000"))
      .toEqual(["https://new.abb.com/products/1STQ005365B0000"]);
  });

  it("rejects nVent accessory, drawing, and sibling-SKU thumbnails as product images", () => {
    const documents = [
      { type: "image" as const, label: "Lift eyes product photo", url: "https://www.nvent.com/lift-eyes.png" },
      { type: "image" as const, label: "HoleSeals Product Photo", url: "https://www.nvent.com/holeseals.png" },
      { type: "image" as const, label: "DAH4002B Electric Heater", url: "https://www.nvent.com/dah4002b.png" },
      { type: "image" as const, label: "Product photo", url: "https://www.nvent.com/real-device.png" }
    ];
    expect(filterNventProductImages("DAH8001B", documents)).toEqual([
      expect.objectContaining({ url: "https://www.nvent.com/real-device.png" })
    ]);
    expect(filterNventProductImages("A48X2E7824", [
      { type: "image", label: "A48X2E7810; A48X2E7818; A48X2E7824 photo rendering", url: "https://www.nvent.com/family.png" },
      { type: "image", label: "A48X2E7810 photo rendering", url: "https://www.nvent.com/sibling.png" }
    ]).map((document) => document.url)).toEqual(["https://www.nvent.com/family.png"]);
  });

  it("removes an Eaton catalog number prefix from the exported description", () => {
    expect(
      stripEatonCatalogPrefix(
        "166753 - Eaton xEnergy Main Niederspannungs-Systeme Niederspannungs-Schaltgeräte Montageset, IZMX40, 3/4p, fest montierte Ausführung, B=1000mm, grau",
        "166753"
      )
    ).toBe("Eaton xEnergy Main Niederspannungs-Systeme Niederspannungs-Schaltgeräte Montageset, IZMX40, 3/4p, fest montierte Ausführung, B=1000mm, grau");
  });

  it("removes Eaton catalog numbers followed by a pipe, with or without the EP prefix", () => {
    expect(stripEatonCatalogPrefix("192691 | Eaton xEnergy Main LV systems LV switchgear", "192691"))
      .toBe("Eaton xEnergy Main LV systems LV switchgear");
    expect(stripEatonCatalogPrefix("EP-192691 | Eaton xEnergy Main LV systems LV switchgear", "EP-192691"))
      .toBe("Eaton xEnergy Main LV systems LV switchgear");
  });

  it("does not treat an Eaton site-search query URL as proof for unrelated documents", () => {
    const catalogNumber = "9999999999";
    const searchUrl = "https://www.eaton.com.cn/content/eaton/cn/zh-cn/site-search/jcr:content/root/responsivegrid/search_results.searchTerm$9999999999.SortBy$relevance.json";
    const documents = extractEatonSearchDocuments(
      JSON.stringify({
        siteSearchResults: [
          {
            title: "Eaton IQ6000 communication protocol",
            description: "Power quality meter documentation",
            contentType: "resource",
            completeUrl: "https://www.eaton.com.cn/content/dam/eaton/products/power-meters/eaton-iq6000-communication-protocol-zh-cn.pdf"
          }
        ]
      }),
      searchUrl,
      catalogNumber
    );

    expect(documents).toEqual([]);
  });

  it("parses Rockwell cutsheet, drawings and digital product passport evidence", () => {
    const catalog = "800F-X10";
    const cutsheet = parseRockwellCutsheetPage(
      catalog,
      fetched(
        `<html><body>
          <h3>800F Contact Blocks</h3>
          <p><a href="https://configurator.rockwellautomation.com/#/configurator/800F-X10/summary">800F-X10</a></p>
          <p>22.5mm PB No Latch, Screw Contact Block, 1 N.O.</p>
          <h3>Product Details</h3>
          <table><tr><th colspan="2">CONTACT BLOCK DATA</th></tr>
            <tr><td>Latch Style</td><td>No Latch</td></tr>
            <tr><td>Contact Block(s) Termination Style</td><td>Screw Contact Block</td></tr>
            <tr><td>Contact Blocks</td><td>1 N.O.</td></tr>
          </table>
          <a href="https://literature.rockwellautomation.com/idc/groups/literature/documents/td/800-td008_-en-p.pdf">Technical Document</a>
        </body></html>`,
        "https://configurator.rockwellautomation.com/api/Product/800F-X10/cutsheet"
      )
    );
    expect(cutsheet.documents.some((doc) => doc.type === "datasheet" && doc.url.includes("/cutsheet"))).toBe(true);
    expect(cutsheet.attributes.some((attr) => attr.name === "Contact Blocks" && attr.value === "1 N.O.")).toBe(true);

    const drawings = parseRockwellDrawingsPage(
      catalog,
      fetched(
        `<html><body>
          Available Drawings for 800F-X10
          <table><tr><td>800F-X10</td><td><a href="/api/Doc/800f_x10.pdf">ABPFB020.pdf</a></td><td><a href="/api/Doc/ABPFB020.dxf">ABPFB020.dxf</a></td></tr></table>
        </body></html>`,
        "https://configurator.rockwellautomation.com/api/Product/800F-X10/drawings"
      )
    );
    expect(drawings.documents.filter((doc) => doc.type === "cad").length).toBe(2);

    const payload = {
      uniqueProductIdentifier: "https://www.rockwellautomation.com/en-us/products/details.800f-x10.html",
      elements: [
        { name: [{ language: "en", value: "Product Name" }], elementId: "productName", value: "22mm Contact Block 800F PB" },
        { name: [{ language: "en", value: "Registered ID" }], elementId: "registeredId", value: "800f-x10" },
        { elementId: "productImage", url: "https://www.rockwellautomation.com/resources/images/productinfo/800F-X10_1000x1000.jpg", resourceTitle: "Product image", contentType: "image/jpeg" },
        {
          elementId: "dimensions",
          elements: [
            { name: [{ language: "en", value: "Weight" }], elementId: "weight", value: "10.0 GRM" },
            { name: [{ language: "en", value: "Length" }], elementId: "length", value: "1.0 CMT" },
            { name: [{ language: "en", value: "Width" }], elementId: "width", value: "6.0 CMT" },
            { name: [{ language: "en", value: "Height" }], elementId: "height", value: "2.0 CMT" }
          ]
        }
      ]
    };
    const jwt = `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.x`;
    const dpp = parseRockwellDpp(catalog, fetched(JSON.stringify({ verifiableCredential: { id: `data:application/vc+jwt,${jwt}` } }), "https://www.rockwellautomation.com/bin/rockwell-automation/dpp?catalogNumber=800f-x10&serialNumber="));

    expect(dpp?.normalized.weight).toBe("10.0 g (0.01 kg)");
    expect(dpp?.normalized.dimensions).toBe("2.0 x 6.0 x 1.0 cm (20 x 60 x 10 mm)");
    expect(dpp?.documents.some((doc) => doc.type === "image")).toBe(true);
  });

  it("prefers the live product page's schema.org dimensions over DPP's likely-packaging dimensions, but keeps DPP's weight", () => {
    // DPP's Length/Width/Height read like rounded packaging-box dimensions (confirmed live: exact
    // quarter-inch cm conversions that don't match the printed datasheet), so they must lose to a
    // higher-confidence competing "Height"/"Width"/"Depth" attribute the way the product page's own
    // schema.org JSON-LD would supply (via parseGenericProductPage, boosted to 0.84 confidence) —
    // while DPP's Weight, confirmed to agree with the customer's own reference table, keeps winning.
    const dppPayload = {
      elements: [
        {
          elementId: "dimensions",
          elements: [
            { name: [{ language: "en", value: "Weight" }], elementId: "weight", value: "0.408 KGM" },
            { name: [{ language: "en", value: "Length" }], elementId: "length", value: "13.335 CMT" },
            { name: [{ language: "en", value: "Width" }], elementId: "width", value: "13.97 CMT" },
            { name: [{ language: "en", value: "Height" }], elementId: "height", value: "3.175 CMT" }
          ]
        }
      ]
    };
    const dppJwt = `x.${Buffer.from(JSON.stringify(dppPayload)).toString("base64url")}.x`;
    const dpp = parseRockwellDpp(
      "1606-XLB120E",
      fetched(
        JSON.stringify({ verifiableCredential: { id: `data:application/vc+jwt,${dppJwt}` } }),
        "https://www.rockwellautomation.com/bin/rockwell-automation/dpp?catalogNumber=1606-xlb120e&serialNumber="
      )
    )!;

    const productPage = {
      ...dpp,
      attributes: [
        { group: "Physical", name: "Height", value: "124 mm", sourceType: "official" as const, confidence: 0.84 },
        { group: "Physical", name: "Width", value: "39 mm", sourceType: "official" as const, confidence: 0.84 },
        { group: "Physical", name: "Depth", value: "124 mm", sourceType: "official" as const, confidence: 0.84 }
      ]
    };

    const merged = mergeResults(dpp, productPage);
    const normalized = normalizeFields(merged.attributes, merged.documents);
    expect(normalized.dimensions).toBe("124 x 39 x 124 mm");
    expect(normalized.weight).toBe("0.408 kg");
  });

  it("recognizes Rockwell's country-qualified certification badge icons (Korean KC, Australian RCM, Eurasian Economic Community) instead of silently dropping them", () => {
    // Real layout confirmed live on rockwellautomation.com product pages: certification icons carry
    // the full country-qualified name as alt text, not the bare code — certificateTokensFromText
    // used to only recognize a short generic list (REACH/RoHS/WEEE/CE/UL family/CSA/UKCA/PED/NEMA/
    // IEC/IP) and dropped every one of these real Rockwell badges entirely.
    const result = parseGenericProductPage(
      "rockwell",
      "1606-XLB90EQ",
      fetched(
        `<html><body>
          <div class="ra-product-new__certification-icons">
            <a href="https://literature.rockwellautomation.com/idc/groups/literature/documents/ct/1606-ct050_-en-e.pdf"><img alt="Korean KC"/></a>
            <a href="https://literature.rockwellautomation.com/idc/groups/literature/documents/ct/1606-ct049_-en-e.pdf"><img alt="Australian RCM"/></a>
            <a href="https://literature.rockwellautomation.com/idc/groups/literature/documents/ct/1606-ct048_-en-e.pdf">CE</a>
            <a href="https://literature.rockwellautomation.com/idc/groups/literature/documents/ct/ec-ct001_-ru-e.pdf"><img alt="Eurasian Economic Community"/></a>
            <a href="https://literature.rockwellautomation.com/idc/groups/literature/documents/ct/1606-ct079_-en-e.pdf"><img alt="UKCA DOC"/></a>
          </div>
          1606-XLB90EQ
        </body></html>`,
        "https://www.rockwellautomation.com/en-us/products/details.1606-xlb90eq.html"
      ),
      "official",
      "rockwell-product-page",
      { confidence: 0.78 }
    );
    const certValues = result.attributes.filter((attr) => /certif/i.test(`${attr.group} ${attr.name}`)).map((attr) => attr.value);
    expect(certValues.sort()).toEqual(["CE", "EAC", "KC", "RCM", "UKCA"]);
  });

  it("extracts Rockwell cutsheet line-pair specs without injecting family-mapped literature", () => {
    const result = parseRockwellCutsheetPage(
      "1783-US5T",
      fetched(
        `<html><body>
          <h1>Cut Sheet 1783-US5T</h1>
          <div>Stratix 2000</div>
          <div>1783-US5T</div>
          <div>Stratix 2000 , 5 port unmanaged switch</div>
          <h2>Product Details</h2>
          <div>Type</div><div>Unmanaged Switch</div>
          <h2>DATA</h2>
          <div>Environment</div><div>IP20</div>
          <div>Stratix Ethernet Family</div><div>Stratix 2000</div>
          <h2>Additional Details</h2>
          <div>Mounting</div><div>Din Rail</div>
          <div>Operating Temperature</div><div>0...60 °C (32...140 °F)</div>
          <div>Ports per Module</div><div>5</div>
        </body></html>`,
        "https://configurator.rockwellautomation.com/api/Product/1783-US5T/cutsheet"
      )
    );

    expect(result.attributes).toEqual(expect.arrayContaining([
      expect.objectContaining({ group: "Rockwell Cutsheet - Product Details", name: "Type", value: "Unmanaged Switch" }),
      expect.objectContaining({ group: "Rockwell Cutsheet - Data", name: "Environment", value: "IP20" }),
      expect.objectContaining({ group: "Rockwell Cutsheet - Additional Details", name: "Operating Temperature", value: "0...60 °C (32...140 °F)" })
    ]));
    expect(result.documents.some((doc) => doc.parser === "rockwell-literature-rules")).toBe(false);
    expect(result.documents.some((doc) => /1783-td002|1783-in003|1783-um007/i.test(doc.url))).toBe(false);
  });

  it("does not add Rockwell Compact 5000 I/O technical data PDF unless the page exposes it", () => {
    const result = parseRockwellCutsheetPage(
      "5069-IB32",
      fetched(
        `<html><body>
          <h1>Cut Sheet 5069-IB32</h1>
          <div>Compact 5000 I/O</div>
          <div>5069-IB32</div>
          <div>Compact 5000 DC Input Module Hi-Density</div>
          <h2>Product Details</h2>
          <div>Digital Inputs</div><div>32</div>
        </body></html>`,
        "https://configurator.rockwellautomation.com/api/Product/5069-IB32/cutsheet"
      )
    );

    expect(result.documents.some((doc) => doc.url === "https://literature.rockwellautomation.com/idc/groups/literature/documents/td/5069-td001_-en-p.pdf")).toBe(false);
  });

  it("extracts hidden Rockwell literature links from data attributes and page JSON", () => {
    const result = parseRockwellCutsheetPage(
      "5094-IF8",
      fetched(
        `<html><body>
          <h1>Cut Sheet 5094-IF8</h1>
          <div>5094-IF8</div>
          <button data-document-url="https://literature.rockwellautomation.com/idc/groups/literature/documents/td/5094-td001_-en-p.pdf">Technical Detail</button>
          <script>
            window.docs = {"manual":"https:\\/\\/literature.rockwellautomation.com\\/idc\\/groups\\/literature\\/documents\\/in\\/5094-in001_-en-p.pdf"};
          </script>
        </body></html>`,
        "https://configurator.rockwellautomation.com/api/Product/5094-IF8/cutsheet"
      )
    );

    expect(result.documents).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "datasheet",
        url: "https://literature.rockwellautomation.com/idc/groups/literature/documents/td/5094-td001_-en-p.pdf"
      }),
      expect.objectContaining({
        type: "manual",
        url: "https://literature.rockwellautomation.com/idc/groups/literature/documents/in/5094-in001_-en-p.pdf"
      })
    ]));
  });

  it("keeps sparse Rockwell cutsheets source-backed instead of adding family-mapped literature", () => {
    const result = parseRockwellCutsheetPage(
      "5094-IF8",
      fetched(
        `<html><body>
          <h1>Cut Sheet 5094-IF8</h1>
          <div>5094-IF8</div>
          <div>FLEX 5000 I/O analog input module</div>
        </body></html>`,
        "https://configurator.rockwellautomation.com/api/Product/5094-IF8/cutsheet"
      )
    );

    expect(result.attributes.some((attr) => attr.group === "Rockwell Catalog Mapping")).toBe(false);
    expect(result.documents.some((doc) => /5094-(?:td001|in001)/i.test(doc.url))).toBe(false);
  });

  it("extracts Rockwell specs from data attributes, tables and embedded page JSON", () => {
    const result = parseRockwellCutsheetPage(
      "5094-IF8",
      fetched(
        `<html><body>
          <h1>Cut Sheet 5094-IF8</h1>
          <div>5094-IF8</div>
          <section>
            <h2>Technical Specifications</h2>
            <div data-label="Field Power Voltage Range" data-value="18...32V DC"></div>
            <table>
              <tr><th>Input Type</th><td>Analog Current/Voltage</td></tr>
              <tr><td>Current Draw @ 24V DC</td><td>180 mA</td></tr>
            </table>
            <dl><dt>Isolation Voltage</dt><dd>250V continuous</dd></dl>
          </section>
          <script>
            window.__rockwellSpecs = {
              "attributes": [
                {"attributeName":"Output Current Rating","value":"2 A per channel"},
                {"displayName":"On-state Voltage Drop","values":["0.2 V max"]}
              ]
            };
          </script>
        </body></html>`,
        "https://configurator.rockwellautomation.com/api/Product/5094-IF8/cutsheet"
      )
    );

    expect(result.attributes).toEqual(expect.arrayContaining([
      expect.objectContaining({ group: "Rockwell Data Attributes - Technical Specifications", name: "Field Power Voltage Range", value: "18...32V DC" }),
      expect.objectContaining({ group: "Rockwell Structured Table - Technical Specifications", name: "Current Draw @ 24V DC", value: "180 mA" }),
      expect.objectContaining({ group: "Rockwell Structured List - Technical Specifications", name: "Isolation Voltage", value: "250V continuous" }),
      expect.objectContaining({ group: "Rockwell Embedded JSON", name: "Output Current Rating", value: "2 A per channel" }),
      expect.objectContaining({ group: "Rockwell Embedded JSON", name: "On-state Voltage Drop", value: "0.2 V max" })
    ]));
  });

  it("rejects Rockwell digital product passport payloads for a different catalog", () => {
    const payload = {
      elements: [
        { name: [{ language: "en", value: "Registered ID" }], elementId: "registeredId", value: "800f-x11" },
        { name: [{ language: "en", value: "Product Name" }], elementId: "productName", value: "Wrong product" }
      ]
    };
    const jwt = `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.x`;
    const result = parseRockwellDpp(
      "800F-X10",
      fetched(JSON.stringify({ verifiableCredential: { id: `data:application/vc+jwt,${jwt}` } }), "https://www.rockwellautomation.com/bin/rockwell-automation/dpp?catalogNumber=800f-x10&serialNumber=")
    );

    expect(result).toBeUndefined();
  });

  it("rejects Rockwell cutsheet and drawing responses that are not exact product pages", () => {
    const missingCutsheet = parseRockwellCutsheetPage(
      "800F-X10",
      { ...fetched("<html><body>Not Found</body></html>", "https://configurator.rockwellautomation.com/api/Product/800F-X10/cutsheet"), statusCode: 404 }
    );
    const wrongDrawing = parseRockwellDrawingsPage(
      "800F-X10",
      fetched("<html><body>Available Drawings for 800T-X10</body></html>", "https://configurator.rockwellautomation.com/api/Product/800F-X10/drawings")
    );

    expect(missingCutsheet.status).toBe("failed");
    expect(missingCutsheet.documents).toHaveLength(0);
    expect(wrongDrawing.status).toBe("failed");
    expect(wrongDrawing.documents).toHaveLength(0);
  });

  it("parses Rockwell Micro820 family pages as official family evidence", () => {
    const result = parseRockwellFamilyPage(
      "2080-LC20-20AWB",
      fetched(
        `<html><body>
          <h1>Micro820 Controllers</h1>
          <p>Micro820 programmable controllers from Rockwell Automation.</p>
          <a href="https://literature.rockwellautomation.com/idc/groups/literature/documents/td/2080-td004_-en-e.pdf">Technical Data</a>
        </body></html>`,
        "https://www.rockwellautomation.com/en-us/products/hardware/allen-bradley/programmable-controllers/micro-controllers/micro800-family/micro820-controllers.html"
      )
    );

    expect(result.status).toBe("partial");
    expect(result.productUrl).toContain("/micro820-controllers.html");
    expect(result.normalized.weight).toBeUndefined();
    expect(result.localizedDescriptions?.de).toBeUndefined();
    expect(result.attributes.some((attr) => attr.parser === "rockwell-family-page" && attr.value === "Micro820 Controllers")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.label === "Rockwell family page")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url.includes("2080-td004_-en-e.pdf"))).toBe(true);
  });

  it("parses ABB JSON-LD product data", () => {
    const html = `
      <html><head>
        <title>ABB Product</title>
        <link rel="canonical" href="https://new.abb.com/products/1SDA126387R1/test" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","sku":"1SDA126387R1","name":"ABB Padlock","description":"Padlock device","weight":"0.028 kg","url":"https://new.abb.com/products/1SDA126387R1/test"}
        </script>
      </head><body>1SDA126387R1</body></html>
    `;
    const result = parseAbbProductPage("1SDA126387R1", fetched(html, "https://new.abb.com/products/1SDA126387R1/test"));
    expect(result.status).toBe("found");
    expect(result.title).toBe("ABB Padlock");
    expect(result.normalized.weight).toBe("0.028 kg");
  });

  it("parses ABB embedded PIS attributes by stable attribute codes", () => {
    const html = `
      <html><head>
        <title>S201-C6 | ABB</title>
        <link rel="canonical" href="https://new.abb.com/products/pl/2CDS251001R0064/s201-c6" />
      </head><body>
        2CDS251001R0064
        <script>
          window.__ABB_PRODUCT__ = {"productId":"2CDS251001R0064","attributes":{
            "ExtendedProductType":{"type":"Text","attributeCode":"ExtendedProductType","attributeName":"Typ produktu","values":[{"text":"S201-C6"}],"isInternal":false},
            "ProductId":{"type":"Text","attributeCode":"ProductId","attributeName":"Kod zamowieniowy","values":[{"text":"2CDS251001R0064"}],"isInternal":false},
            "CatalogDescription":{"type":"Text","attributeCode":"CatalogDescription","attributeName":"Opis katalogowy","values":[{"text":"Miniature Circuit Breaker - S200 - 1P - 6 A - C - (AC) 6 kA"}],"isInternal":false},
            "OperationalVoltage":{"type":"Text","attributeCode":"OperationalVoltage","attributeName":"Napiecie znamionowe laczeniowe","values":[{"text":"Maximum (Incl. Tolerance) 253 V AC"},{"text":"Maximum (Incl. Tolerance) 72 V DC"},{"text":"Minimum 12 V AC"},{"text":"Minimum 12 V DC"}],"isInternal":false},
            "RatedCurrent":{"type":"Text","attributeCode":"RatedCurrent","attributeName":"Prad znamionowy (I<sub>n</sub>)","values":[{"text":"6 A"}],"isInternal":false},
            "DegreeOfProtection":{"type":"Text","attributeCode":"DegreeOfProtection","attributeName":"Stopien ochrony","values":[{"text":"IP20"},{"text":"IP40"}],"isInternal":false},
            "ProductNetWidth":{"type":"Text","attributeCode":"ProductNetWidth","attributeName":"Szerokosc netto","values":[{"text":"17.5 mm"}],"isInternal":false},
            "ProductNetHeight":{"type":"Text","attributeCode":"ProductNetHeight","attributeName":"Wysokosc netto","values":[{"text":"88 mm"}],"isInternal":false},
            "ProductNetDepth":{"type":"Text","attributeCode":"ProductNetDepth","attributeName":"Glebokosc / dlugosc netto","values":[{"text":"69 mm"}],"isInternal":false},
            "ProductNetWeight":{"type":"Text","attributeCode":"ProductNetWeight","attributeName":"Masa netto","values":[{"text":"0.112 kg"}],"isInternal":false},
            "DataSheetTechnicalInformation":{"type":"Text","attributeCode":"DataSheetTechnicalInformation","attributeName":"Data Sheet, Technical Information","values":[{"text":"2CDC400002D0201"}],"isInternal":false},
            "RoHSInformation":{"type":"Text","attributeCode":"RoHSInformation","attributeName":"RoHS Declaration","values":[{"text":"9AKK108472A0372"}],"isInternal":false},
            "DimensionDiagram":{"type":"Text","attributeCode":"DimensionDiagram","attributeName":"Dimension Diagram","values":[{"text":"2CDC022007F0010"}],"isInternal":false}
          },"images":[{"url":"https:\\/\\/cdn.productimages.abb.com\\/9PAA00000348460_400x400.png"},{"url":"https:\\/\\/cdn.productimages.abb.com\\/9PAA00000348460_100x100.png"}]};
        </script>
      </body></html>
    `;
    const result = parseAbbProductPage("2CDS251001R0064", fetched(html, "https://new.abb.com/products/pl/2CDS251001R0064/s201-c6"));

    expect(result.status).toBe("found");
    expect(result.attributes.some((attr) => attr.name === "Rated Current" && attr.value === "6 A")).toBe(true);
    expect(result.normalized.current).toBe("6 A");
    expect(result.normalized.voltage).toContain("253 V AC");
    expect(result.normalized.protection).toBe("IP20; IP40");
    expect(result.normalized.weight).toBe("0.112 kg");
    expect(result.normalized.dimensions).toBe("88 x 17.5 x 69 mm");
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url.includes("DocumentID=2CDC400002D0201"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "certificate" && doc.url.includes("DocumentID=9AKK108472A0372"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "cad" && doc.url.includes("DocumentID=2CDC022007F0010"))).toBe(true);
    expect(result.documents.filter((doc) => doc.type === "image").map((doc) => doc.url)).toEqual([
      "https://cdn.productimages.abb.com/9PAA00000348460_400x400.png"
    ]);
  });

  it("drops ABB's generic Eco Solutions logo from product image candidates", () => {
    const catalogNumber = "1SBL137205R1100";
    const model = {
      ProductViewModel: {
        Product: {
          productDetails: {
            item: {
              productId: catalogNumber,
              images: [
                {
                  url: "https://cdn.productimages.abb.com/1SBC101560V0014_400x400.png",
                  masterUrl: "https://cdn.productimages.abb.com/9PAA00000125069_master.jpg",
                  thumbnailUrl: "https://cdn.productimages.abb.com/9PAA00000125069_100x100.jpg"
                }
              ],
              attributes: {
                ProductId: abbAttribute("ProductId", "Product ID", catalogNumber),
                CatalogDescription: abbAttribute("CatalogDescription", "Catalog Description", "AF09 contactor")
              }
            }
          }
        }
      }
    };
    const html = `<html><head><title>AF09 | ABB</title></head><body>${catalogNumber}<script>var model = ${JSON.stringify(model)};</script></body></html>`;

    const result = parseAbbProductPage(catalogNumber, fetched(html, `https://new.abb.com/products/${catalogNumber}/af09`));
    const image = result.documents.find((doc) => doc.type === "image");

    expect(image?.url).toBe("https://cdn.productimages.abb.com/1SBC101560V0014_400x400.png");
    expect(image?.candidateUrls ?? []).not.toContain(expect.stringContaining("9PAA00000125069"));
  });

  it("derives ABB rated current from an exact product long description when the PIS detail has no current field", () => {
    // Captured by the ABB CSV detector: 1SBL131001R5501 is returned by the official PIS detail API
    // with this description, but no explicit current attribute.
    const catalogNumber = "1SBL131001R5501";
    const html = `
      <html><head><title>AFC09-30-01-55 | ABB</title></head><body>
        ${catalogNumber}
        <script>
          var model = {"ProductViewModel":{"Product":{"productDetails":{"item":{"productId":"${catalogNumber}","attributes":{
            "ProductId":{"type":"Text","attributeCode":"ProductId","attributeName":"Product ID","values":[{"text":"${catalogNumber}"}]},
            "CatalogDescription":{"type":"Text","attributeCode":"CatalogDescription","attributeName":"Catalog Description","values":[{"text":"AFC09-30-01-55 500V50Hz 600V60Hz Contactor"}]},
            "LongDescription":{"type":"Text","attributeCode":"LongDescription","attributeName":"Long Description","values":[{"text":"The AFC09-30-01-55 is a 3-pole - 690 V IEC or 600 V UL contactor with 1 N.C built-in auxiliary contact and Screw terminals, mainly controlling power circuits up to 4 kW / 400 V AC (AC-3) or 5 hp / 480 V AC UL and 25 A (AC-1) or 25 A UL general use."}]}
          }}}}}};
        </script>
      </body></html>
    `;

    const result = parseAbbProductPage(catalogNumber, fetched(html, `https://new.abb.com/products/pl/${catalogNumber}/afc09-30-01-55`));

    expect(result.status).toBe("found");
    expect(result.normalized.current).toBe("25 A");
  });

  it("does not copy ABB product-model weight from a sibling catalog payload", () => {
    const html = `
      <html><head>
        <title>1SDA124707R1 | ABB</title>
        <link rel="canonical" href="https://new.abb.com/products/1SDA124707R1/product" />
      </head><body>
        1SDA124707R1
        <script>
          var model = {"ProductViewModel":{"Product":{"productDetails":{"item":{"attributes":{
            "ProductId":{"attributeCode":"ProductId","attributeName":"Product ID","values":[{"text":"1SDA124708R1"}]},
            "ProductNetWeight":{"attributeCode":"ProductNetWeight","attributeName":"Product Net Weight","values":[{"text":"14 kg"}]},
            "ProductNetHeight":{"attributeCode":"ProductNetHeight","attributeName":"Product Net Height","values":[{"text":"100 mm"}]}
          }}}}}};
        </script>
      </body></html>
    `;
    const result = parseAbbProductPage("1SDA124707R1", fetched(html, "https://new.abb.com/products/1SDA124707R1/product"));

    expect(result.normalized.weight).toBeUndefined();
    expect(result.normalized.dimensions).toBeUndefined();
    expect(result.attributes.some((attr) => /weight/i.test(attr.name) && attr.value === "14 kg")).toBe(false);
  });

  it("derives ABB voltage range and type from Emax accessory product text", () => {
    const html = `
      <html><head>
        <title>SACE Emax 3 EKIP SUPPLY LITE 24-240VAC/DC E1.3..E6.3 | ABB</title>
        <link rel="canonical" href="https://new.abb.com/products/1SDA126470R1/ekip-supply-lite" />
      </head><body>
        1SDA126470R1
        <script>
          var model = {"ProductViewModel":{"Product":{"productDetails":{"item":{"attributes":{
            "ProductId":{"attributeCode":"ProductId","attributeName":"Product ID","values":[{"text":"1SDA126470R1"}]},
            "CatalogDescription":{"attributeCode":"CatalogDescription","attributeName":"Catalog Description","values":[{"text":"SACE Emax 3 EKIP SUPPLY LITE 24-240VAC/DC E1.3..E6.3"}]},
            "LongDescription":{"attributeCode":"LongDescription","attributeName":"Long Description","values":[{"text":"EKIP SUPPLY POWER SUPPLY MODULE 24...240V AC-DC E1.3...E6.3"}]}
          }}}}}};
        </script>
      </body></html>
    `;
    const result = parseAbbProductPage("1SDA126470R1", fetched(html, "https://new.abb.com/products/1SDA126470R1/ekip-supply-lite"));

    expect(result.attributes.some((attr) => attr.name === "Derived Voltage Range" && attr.value === "24-240")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Derived Voltage Type" && attr.value === "AC/DC")).toBe(true);
  });

  it("parses ABB product model groups, downloads, classifications, and accessories", () => {
    const model = {
      ProductViewModel: {
        Product: {
          productDetails: {
            item: {
              images: [
                {
                  url: "https://cdn.productimages.abb.com/9PAA00000074124_400x400.png",
                  thumbnailUrl: "https://cdn.productimages.abb.com/9PAA00000074124_100x100.png",
                  masterUrl: "https://cdn.productimages.abb.com/9PAA00000074124_master.png"
                }
              ],
              productId: "1SLM004100A1100",
              attributes: {
                ExtendedProductType: abbAttribute("ExtendedProductType", "Extended Product Type", "41A04X11"),
                ProductId: abbAttribute("ProductId", "Product ID", "1SLM004100A1100"),
                "ABB.Type": abbAttribute("ABB.Type", "ABB Type Designation", "Mistral41F"),
                CatalogDescription: abbAttribute(
                  "CatalogDescription",
                  "Catalog Description",
                  "Consumer unit MISTRAL41F, Flush mounting, IP41"
                )
              }
            }
          },
          attributeGroups: {
            items: [
              {
                code: "PopularDownloads",
                description: "Popular Downloads",
                attributes: {
                  DatSheTecInf: abbAttribute("DatSheTecInf", "Data Sheet, Technical Information", "1SBC100214C0202"),
                  InsMan: abbAttribute("InsMan", "Instructions and Manuals", "9AKK107046A4893")
                }
              },
              {
                code: "Technical",
                description: "Technical",
                attributes: {
                  DooSurFin: abbAttribute("DooSurFin", "Door Surface Finishing", "Opaque"),
                  ImpResRat: abbAttribute("ImpResRat", "Impact Resistance Rating", "IK08")
                }
              },
              {
                code: "Design",
                description: "Design",
                attributes: {
                  RalNum: abbAttribute("RalNum", "RAL Number", "RAL 9016 - Traffic White"),
                  Color: abbAttribute("Color", "Color", "Traffic white")
                }
              }
            ]
          },
          productClassifications: {
            items: {
              Products: [
                [
                  { cid: "ROOT", name: "Products" },
                  { cid: "9AAC910006", name: "Low Voltage Products and Systems" },
                  { cid: "9AAC100241", name: "Consumer Units" }
                ]
              ]
            }
          },
          productRelationships: {
            items: [
              {
                code: "ACCESSORIES",
                description: "Accessories",
                type: "Accessories",
                table: {
                  rows: [
                    {
                      values: {
                        Identifier: [{ text: "1SBN010015R1001", link: { productId: "1SBN010015R1001", type: "Detail" } }],
                        Description: [{ text: "Auxiliary Contact Block" }],
                        Type: [{ text: "CE5-01D0.1" }],
                        Quantity: [{ text: "1" }],
                        UnitOfMeasure: [{ text: "piece" }]
                      }
                    }
                  ]
                }
              }
            ]
          }
        }
      }
    };
    const html = `
      <html><head>
        <title>41A04X11 | ABB</title>
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","sku":"1SLM004100A1100","name":"41A04X11","description":"Consumer unit"}
        </script>
      </head><body>
        1SLM004100A1100
        <script>var model = ${JSON.stringify(model)};</script>
      </body></html>
    `;
    const result = parseAbbProductPage("1SLM004100A1100", fetched(html, "https://new.abb.com/products/1SLM004100A1100/41a04x11"));

    expect(result.status).toBe("found");
    expect(result.attributes.some((attr) => attr.group === "ABB Technical" && attr.name === "Door Surface Finishing" && attr.value === "Opaque")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "ABB Design" && attr.name === "RAL Number" && attr.value.includes("Traffic White"))).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "ABB Product Classification" && attr.name === "Products Path")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "ABB Accessories" && attr.name === "Accessory" && attr.value.includes("1SBN010015R1001"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url.includes("DocumentID=1SBC100214C0202"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "manual" && doc.url.includes("DocumentID=9AKK107046A4893"))).toBe(true);
    expect(result.documents.find((doc) => doc.type === "image")?.candidateUrls?.some((url) => url.includes("_master"))).toBe(true);
  });

  it("names an ABB product from the PIS API payload, which ships no HTML heading", () => {
    // This is the document `fetchAbbPisApiResult` synthesises: the authoritative PIS record wrapped
    // in a bare <script> tag, with no <h1>, <title>, JSON-LD or meta description to read a name off.
    // It is also the connector's fast path, so an empty Title/Description here meant every ABB
    // product that resolved quickly exported blank identity columns.
    const payload = {
      productDetails: {
        item: {
          productId: "1SDA130199R1",
          attributes: {
            ProductId: abbAttribute("ProductId", "Product ID", "1SDA130199R1"),
            ExtendedProductType: abbAttribute("ExtendedProductType", "Extended Product Type", "E4.3-A W FP Iu=2500 3p"),
            CatalogDescription: abbAttribute("CatalogDescription", "Catalog Description", "SACE Emax 3 E4.3-A W FP Iu=2500 3p"),
            LongDescription: abbAttribute("LongDescription", "Long Description", "FIXED PART WITHDRAWABLE FOR C.BREAKER SACE EMAX3"),
            Ean: abbAttribute("Ean", "EAN", "8056221316286")
          }
        }
      }
    };
    const model = { ProductViewModel: { Product: payload, AppSettings: { langCode: "en" }, ApiUrl: "https://external.productinformation.abb.com/PisWebApi/v1/" } };
    const html = `<script>var model = ${JSON.stringify(model).replace(/</g, "\\u003c")};</script>`;

    const result = parseAbbProductPage("1SDA130199R1", fetched(html, "https://new.abb.com/products/1SDA130199R1", "application/json"));

    expect(result.title).toBe("SACE Emax 3 E4.3-A W FP Iu=2500 3p");
    expect(result.description).toBe("FIXED PART WITHDRAWABLE FOR C.BREAKER SACE EMAX3");
    const germanPayload = {
      productDetails: {
        item: {
          productId: "1SDA130199R1",
          attributes: {
            ProductId: abbAttribute("ProductId", "Product ID", "1SDA130199R1"),
            CatalogDescription: abbAttribute("CatalogDescription", "Catalog Description", "Leistungsschalter SACE Emax 3 E4.3"),
            LongDescription: abbAttribute("LongDescription", "Long Description", "Ausfahrbarer Leistungsschalter mit fester Ausführung")
          }
        }
      }
    };
    const germanModel = { ProductViewModel: { Product: germanPayload, AppSettings: { langCode: "de" }, ApiUrl: "https://external.productinformation.abb.com/PisWebApi/v1/" } };
    const germanHtml = `<script>var model = ${JSON.stringify(germanModel).replace(/</g, "\\u003c")};</script>`;
    const germanResult = parseAbbProductPage(
      "1SDA130199R1",
      fetched(germanHtml, "https://new.abb.com/products/de/1SDA130199R1/e4-3", "application/json")
    );

    expect(germanResult.localizedDescriptions?.de).toEqual({
      title: "Leistungsschalter SACE Emax 3 E4.3",
      description: "Ausfahrbarer Leistungsschalter mit fester Ausführung"
    });
    // A payload whose own Product ID is the requested catalog number is identity-proven evidence,
    // so it is not capped at the "no structured data" confidence.
    expect(result.confidence).toBe(0.9);
  });

  it("drops an ABB long description that names a different monitoring relay variant", () => {
    const catalogNumber = "1SVR730884R4300";
    const payload = {
      productDetails: {
        item: {
          productId: catalogNumber,
          attributes: {
            ProductId: abbAttribute("ProductId", "Product ID", catalogNumber),
            CatalogDescription: abbAttribute("CatalogDescription", "Catalog Description", "CM-MPS.43S Three-phase monitoring relay"),
            DisplayName: abbAttribute("DisplayName", "Display Name", "CM-MPS.43S"),
            LongDescription: abbAttribute("LongDescription", "Long Description", "The CM-MPN.43S is a multifunctional relay from the CM three-phase monitors range.")
          }
        }
      }
    };
    const model = { ProductViewModel: { Product: payload, AppSettings: { langCode: "en" }, ApiUrl: "https://external.productinformation.abb.com/PisWebApi/v1/" } };
    const html = `<script>var model = ${JSON.stringify(model).replace(/</g, "\\u003c")};</script>`;

    const result = parseAbbProductPage(catalogNumber, fetched(html, `https://new.abb.com/products/${catalogNumber}`, "application/json"));

    expect(result.title).toBe("CM-MPS.43S Three-phase monitoring relay");
    expect(result.description).toBe("");
  });

  it("cross-checks the ABB M4M 20 malformed frequency field against its official manual", () => {
    const catalogNumber = "2CSG251151R4051";
    const payload = {
      productDetails: {
        item: {
          productId: catalogNumber,
          attributes: {
            ProductId: abbAttribute("ProductId", "Product ID", catalogNumber),
            CatalogDescription: abbAttribute("CatalogDescription", "Catalog Description", "M4M 20 Network analyzer"),
            DisplayName: abbAttribute("DisplayName", "Display Name", "M4M 20"),
            Frequency: abbAttribute("Frequency", "Frequency", "175 … 60 Hz")
          }
        }
      }
    };
    const model = { ProductViewModel: { Product: payload, AppSettings: { langCode: "en" }, ApiUrl: "https://external.productinformation.abb.com/PisWebApi/v1/" } };
    const html = `<script>var model = ${JSON.stringify(model).replace(/</g, "\\u003c")};</script>`;

    const result = parseAbbProductPage(catalogNumber, fetched(html, `https://new.abb.com/products/${catalogNumber}`, "application/json"));
    const frequency = result.attributes.find((attribute) => attribute.group === "ABB Verified Product Data" && attribute.name === "Frequency");

    expect(result.attributes.some((attribute) => attribute.name === "Frequency" && /175/.test(attribute.value))).toBe(false);
    expect(frequency).toMatchObject({ value: "50 ... 60 Hz", sourceType: "official", scope: "family" });
  });

  it("attaches the applicable official ACS580-01 family manual without parsing it as exact-SKU evidence", () => {
    const catalogNumber = "3AXD50000038968";
    const payload = {
      productDetails: {
        item: {
          productId: catalogNumber,
          attributes: {
            ProductId: abbAttribute("ProductId", "Product ID", catalogNumber),
            CatalogDescription: abbAttribute("CatalogDescription", "Catalog Description", "3 kW, 7.2 A drive (ACS580-01-07A3-4+B056)"),
            ExtendedProductType: abbAttribute("ExtendedProductType", "Extended Product Type", "ACS580-01-07A3-4+B056")
          }
        }
      }
    };
    const model = { ProductViewModel: { Product: payload, AppSettings: { langCode: "en" }, ApiUrl: "https://external.productinformation.abb.com/PisWebApi/v1/" } };
    const html = `<script>var model = ${JSON.stringify(model).replace(/</g, "\\u003c")};</script>`;

    const result = parseAbbProductPage(catalogNumber, fetched(html, `https://new.abb.com/products/${catalogNumber}`, "application/json"));
    const manual = result.documents.find((document) => document.parser === "abb-acs580-01-family-manual-map");

    expect(manual).toMatchObject({
      type: "manual",
      sourceType: "official",
      enrichable: false,
      url: expect.stringContaining("DocumentID=3AXD50000044794")
    });
  });

  it("keeps a source-confirmed Balluff catalog number as an identity attribute", () => {
    const html = `
      <html><head><link rel="canonical" href="https://www.balluff.com/en-gb/products/BES0608"></head>
      <body><h1>BES0608 inductive sensor</h1><p>BES0608</p></body></html>`;
    const result = parseBalluffProductPage("BES0608", fetched(html, "https://www.balluff.com/en-gb/products/BES0608"));

    expect(result.attributes).toContainEqual(expect.objectContaining({ name: "Catalog Number", value: "BES0608", sourceType: "official" }));
  });

  it("uses Balluff's official product title instead of the rendered Livewire status heading", () => {
    const html = `
      <html><head>
        <link rel="canonical" href="https://www.balluff.com/en-gb/products/BES00TM" />
        <meta property="og:title" content="BES00TM (BES 516-343-E4-C-03) Inductive proximity switches - BALLUFF United Kingdom" />
      </head><body>
        <h1>BES00TM</h1><h2>Verification successful. Waiting for www.balluff.com to respond</h2><p>BES00TM</p>
      </body></html>`;

    const result = parseBalluffProductPage("BES00TM", fetched(html, "https://www.balluff.com/en-gb/products/BES00TM"));

    expect(result.title).toBe("BES00TM (BES 516-343-E4-C-03) Inductive proximity switches - BALLUFF United Kingdom");
  });

  it("canonicalizes ABB switch-disconnector PIS codes and summary ratings", () => {
    const html = `
      <html><head>
        <title>OT200US03 | ABB</title>
        <link rel="canonical" href="https://new.abb.com/products/1SCA022870R6290/ot200us03" />
      </head><body>
        1SCA022870R6290
        <script>
          window.__ABB_PRODUCT__ = {"productId":"1SCA022870R6290","attributes":{
            "ExtendedProductType":{"type":"Text","attributeCode":"ExtendedProductType","attributeName":"Extended Product Type","values":[{"text":"OT200US03"}],"isInternal":false},
            "ProductId":{"type":"Text","attributeCode":"ProductId","attributeName":"Product ID","values":[{"text":"1SCA022870R6290"}],"isInternal":false},
            "CatalogDescription":{"type":"Text","attributeCode":"CatalogDescription","attributeName":"Catalog Description","values":[{"text":"OT200US03 SWITCH-DISCONNECTOR"}],"isInternal":false},
            "RatOpeVol":{"type":"Text","attributeCode":"RatOpeVol","attributeName":"Rated Operational Voltage","values":[{"text":"Main Circuit 1000 V"}],"isInternal":false},
            "MaxOpeVolUlCsa":{"type":"Text","attributeCode":"MaxOpeVolUlCsa","attributeName":"Maximum Operating Voltage UL/CSA","values":[{"text":"600 V"}],"isInternal":false},
            "AmpereRating":{"type":"Text","attributeCode":"AmpereRating","attributeName":"Ampere Rating","values":[{"text":"200 A"}],"isInternal":false},
            "RatOpeCurAc23a":{"type":"Text","attributeCode":"RatOpeCurAc23a","attributeName":"Rated Operational Current AC-23A","values":[{"text":"(380 ... 415 V) 250 A"},{"text":"(690 V) 250 A"}],"isInternal":false},
            "NumberOfPoles":{"type":"Text","attributeCode":"NumberOfPoles","attributeName":"Number of Poles","values":[{"text":"3P"}],"isInternal":false},
            "ProductNetWidth":{"type":"Text","attributeCode":"ProductNetWidth","attributeName":"Product Net Width","values":[{"text":"205.5 mm"}],"isInternal":false},
            "ProductNetHeight":{"type":"Text","attributeCode":"ProductNetHeight","attributeName":"Product Net Height","values":[{"text":"150 mm"}],"isInternal":false},
            "ProductNetDepth":{"type":"Text","attributeCode":"ProductNetDepth","attributeName":"Product Net Depth / Length","values":[{"text":"101.5 mm"}],"isInternal":false},
            "ProductNetWeight":{"type":"Text","attributeCode":"ProductNetWeight","attributeName":"Product Net Weight","values":[{"text":"1.655 kg"}],"isInternal":false},
            "Standards":{"type":"Text","attributeCode":"Standards","attributeName":"Standards","values":[{"text":"IEC 60947-3 / UL 98 / CSA C22.2 NO.4"}],"isInternal":false}
          }};
        </script>
      </body></html>
    `;
    const result = parseAbbProductPage("1SCA022870R6290", fetched(html, "https://new.abb.com/products/1SCA022870R6290/ot200us03"));

    expect(result.status).toBe("found");
    expect(result.attributes.some((attr) => attr.name === "Rated Operational Current AC-23A" && attr.value.includes("250 A"))).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Maximum Operating Voltage UL/CSA" && attr.value === "600 V")).toBe(true);
    // ABB prints the measuring condition in front of the magnitude ("Main Circuit 1000 V"). The
    // condition belongs to the attribute, not to the exported rating, so only the magnitude lands
    // in the normalized field.
    expect(result.normalized.voltage).toBe("1000 V");
    expect(result.normalized.current).toBe("200 A");
    expect(result.normalized.weight).toBe("1.655 kg");
    expect(result.normalized.dimensions).toBe("150 x 205.5 x 101.5 mm");
  });

  it("retries a PIS detail answer that contradicts the PIS search instead of declaring the product absent", async () => {
    // `200 {}` is how PIS answers for an id it has no record of — confirmed against both a retired
    // ABB id and a made-up one — so it is normally the definitive "not in the catalogue" answer.
    // Intermittently it comes back for a product the search just matched, and reading that as
    // definitive silently costs the item its only complete data route: 1SVR340667R1000 came back
    // with 28 attributes and no certificates in one run and 202 in the next, same code, same input.
    const connector = new ABBConnector();
    const detailCalls: string[] = [];
    const globalSearchJson = JSON.stringify({
      search_results: {
        total: 1,
        results: [{ url: "https://new.abb.com/products/1SVR340667R1000/cp-s-3-24-10-0" }]
      }
    });
    const detailJson = JSON.stringify({
      productDetails: {
        item: {
          productId: "1SVR340667R1000",
          attributes: {
            ProductId: abbAttribute("ProductId", "Product ID", "1SVR340667R1000"),
            CatalogDescription: abbAttribute("CatalogDescription", "Catalog Description", "CP-S.3 24/10.0 Power supply"),
            ProductNetWeight: abbAttribute("ProductNetWeight", "Product Net Weight", "0.85 kg")
          }
        }
      }
    });
    const context = {
      manufacturer: { id: "abb", canonicalName: "ABB", shortName: "ABB", rateLimitMs: 0, officialBaseUrls: [], localizedUrlTemplates: [], fallbackSources: [] },
      http: {
        fetchText: async (url: string) => {
          if (url.endsWith("/pis/access-token.json")) {
            return fetched(JSON.stringify({ accessToken: "test-token", expiresIn: 3600 }), url, "application/json");
          }
          if (url.includes("/api/es/search/searchgeneric")) return fetched(globalSearchJson, url, "application/json");
          if (url.includes("/Products/Detail")) {
            detailCalls.push(url);
            // The initial direct lookup is not search-confirmed. The exact global search result
            // then confirms the SKU, so PIS must retry the contradictory empty detail response.
            return fetched(detailCalls.length <= 2 ? "{}" : detailJson, url, "application/json");
          }
          return fetched(`<html><body>not ${url}</body></html>`, url);
        },
        fetchTextViaPowerShell: async (url: string) => fetched(`<html><body>not ${url}</body></html>`, url)
      },
      runDir: "",
      documentsDir: "",
      imageOnly: false,
      downloadDocuments: false,
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: { scrape: async () => undefined }
    } as unknown as ScrapeContext;

    const result = await connector.scrape("1SVR340667R1000", context);

    expect(detailCalls.length).toBeGreaterThanOrEqual(2);
    expect(result.status).toBe("found");
    expect(result.title).toBe("CP-S.3 24/10.0 Power supply");
    expect(result.normalized.weight).toBe("0.85 kg");
    // The item must NOT be reported as missing from the official catalogue.
    expect(result.diagnostics?.terminal?.reason).not.toBe("official-catalog-not-found");
  });

  it("discovers ABB product IDs from the official PIS search API for commercial aliases", async () => {
    const connector = new ABBConnector();
    const requestedUrls: string[] = [];
    const sparseHtml = `
      <html><head>
        <title>ACS580-01-039A-4 | ABB</title>
        <script type="application/ld+json">
          {"@context":"https://schema.org/","@type":"Product","sku":"3ABD50000038962","name":"LV AC drive (ACS580-01-039A-4)","description":"LV AC drive, 38 A (ACS580-01-039A-4)"}
        </script>
      </head><body>ACS580-01-039A-4 3ABD50000038962</body></html>
    `;
    const richHtml = `
      <html><head>
        <title>ACS580-01-039A-4 | ABB</title>
        <link rel="canonical" href="https://new.abb.com/products/pl/3AXD50000038962/acs580-01-039a-4" />
      </head><body>
        ACS580-01-039A-4
        <script>
          window.__ABB_PRODUCT__ = {"productId":"3AXD50000038962","attributes":{
            "GloComAli":{"type":"Text","attributeCode":"GloComAli","attributeName":"Global Commercial Alias","values":[{"text":"ACS580-01-039A-4"}],"isInternal":false},
            "ProductId":{"type":"Text","attributeCode":"ProductId","attributeName":"Product ID","values":[{"text":"3AXD50000038962"}],"isInternal":false},
            "ABB.Type":{"type":"Text","attributeCode":"ABB.Type","attributeName":"ABB Type","values":[{"text":"ACS580-01-039A-4"}],"isInternal":false},
            "CatalogDescription":{"type":"Text","attributeCode":"CatalogDescription","attributeName":"Catalog Description","values":[{"text":"LV AC general purpose wall-mounted drive, IEC: Pn 18.5 kW, 38 A, 400 V (ACS580-01-039A-4)"}],"isInternal":false},
            "InputVoltage":{"type":"Text","attributeCode":"InputVoltage","attributeName":"Input Voltage","values":[{"text":"380 ... 480 V"}],"isInternal":false},
            "OutputCurrent":{"type":"Text","attributeCode":"OutputCurrent","attributeName":"Output Current","values":[{"text":"38 A"}],"isInternal":false},
            "OutputPower":{"type":"Text","attributeCode":"OutputPower","attributeName":"Output Power","values":[{"text":"18.5 kW"}],"isInternal":false},
            "DegreeOfProtection":{"type":"Text","attributeCode":"DegreeOfProtection","attributeName":"Degree of Protection","values":[{"text":"IP21"}],"isInternal":false},
            "ProductNetWidth":{"type":"Text","attributeCode":"ProductNetWidth","attributeName":"Product Net Width","values":[{"text":"203 mm"}],"isInternal":false},
            "ProductNetHeight":{"type":"Text","attributeCode":"ProductNetHeight","attributeName":"Product Net Height","values":[{"text":"490 mm"}],"isInternal":false},
            "ProductNetDepth":{"type":"Text","attributeCode":"ProductNetDepth","attributeName":"Product Net Depth / Length","values":[{"text":"229 mm"}],"isInternal":false},
            "ProductNetWeight":{"type":"Text","attributeCode":"ProductNetWeight","attributeName":"Product Net Weight","values":[{"text":"11.8 kg"}],"isInternal":false},
            "DataSheetTechnicalInformation":{"type":"Text","attributeCode":"DataSheetTechnicalInformation","attributeName":"Data Sheet, Technical Information","values":[{"text":"3AXD10000497691"}],"isInternal":false}
          }};
        </script>
      </body></html>
    `;
    const searchJson = JSON.stringify({
      Items: [
        { ProductId: "3ABD50000038962", CatalogDescription: "LV AC general purpose wall-mounted drive, IEC: Pn 18.5 kW, 38 A (ACS580-01-039A-4)" },
        { ProductId: "3AXD50000038962", CatalogDescription: "LV AC general purpose wall-mounted drive, IEC: Pn 18.5 kW, 38 A, 400 V (ACS580-01-039A-4)" }
      ],
      TotalResultsCount: 2
    });
    const context = {
      manufacturer: {
        id: "abb",
        canonicalName: "ABB",
        shortName: "ABB",
        rateLimitMs: 0,
        officialBaseUrls: ["https://new.abb.com/products"],
        localizedUrlTemplates: [],
        fallbackSources: []
      },
      http: {
        fetchText: async (url: string) => {
          requestedUrls.push(url);
          if (url.includes("/api/PisSearchApi?")) return fetched(searchJson, url, "application/json");
          if (url.includes("/products/pl/3ABD50000038962/")) return fetched(sparseHtml, url);
          if (url.includes("/products/pl/3AXD50000038962/")) return fetched(richHtml, url);
          return fetched(`<html><body>not ${url}</body></html>`, url);
        },
        fetchTextViaPowerShell: async (url: string) => fetched(`<html><body>not ${url}</body></html>`, url)
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: {
        scrape: async () => undefined
      }
    } as unknown as ScrapeContext;

    const result = await connector.scrape("ACS580-01-039A-4", context);

    expect(result.status).toBe("found");
    expect(result.productUrl).toBe("https://new.abb.com/products/ACS580-01-039A-4");
    expect(result.attributes.some((attr) => attr.name === "Product ID" && attr.value === "3AXD50000038962")).toBe(true);
    expect(result.normalized.voltage).toBe("380...480 V");
    expect(result.normalized.current).toBe("38 A");
    expect(result.normalized.dimensions).toBe("490 x 203 x 229 mm");
    expect(result.normalized.weight).toBe("11.8 kg");
    expect(result.normalized.protection).toBe("IP21");
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url.includes("DocumentID=3AXD10000497691"))).toBe(true);
    expect(requestedUrls).toContain("https://new.abb.com/api/PisSearchApi?query=ACS580-01-039A-4&pageNumber=1&pageSize=8&lang=en");
    expect(requestedUrls).toContain("https://new.abb.com/products/pl/3AXD50000038962/acs580-01-039a-4");
    expect(requestedUrls).not.toContain("https://new.abb.com/products/de/3AXD50000038962/acs580-01-039a-4");
  });

  it("uses ABB PIS search before direct official product pages", async () => {
    const connector = new ABBConnector();
    const requestedUrls: string[] = [];
    const catalogNumber = "1SCA022871R9780";
    const searchJson = JSON.stringify({
      Items: [{ ProductId: catalogNumber, CatalogDescription: `Switch-disconnector (${catalogNumber})` }],
      TotalResultsCount: 1
    });
    const context = {
      manufacturer: {
        id: "abb",
        canonicalName: "ABB",
        shortName: "ABB",
        rateLimitMs: 0,
        officialBaseUrls: ["https://new.abb.com/products"],
        localizedUrlTemplates: [],
        fallbackSources: [],
        markerRules: []
      },
      http: {
        fetchText: async (url: string) => {
          requestedUrls.push(url);
          if (url.includes("/api/PisSearchApi?")) return fetched(searchJson, url, "application/json");
          return fetched(richAbbProductHtml(catalogNumber), url);
        },
        fetchTextViaPowerShell: async (url: string) => fetched(richAbbProductHtml(catalogNumber), url)
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: {
        scrape: async () => undefined
      }
    } as unknown as ScrapeContext;

    const result = await connector.scrape(catalogNumber, context);

    expect(result.status).toBe("found");
    expect(result.attributes.length).toBeGreaterThanOrEqual(25);
    expect(result.normalized.weight).toBe("0.8 kg");
    expect(requestedUrls).toContain(`https://new.abb.com/api/PisSearchApi?query=${catalogNumber}&pageNumber=1&pageSize=8&lang=en`);
    expect(requestedUrls).toContain(`https://new.abb.com/products/pl/${catalogNumber}/${catalogNumber.toLowerCase()}`);
    expect(requestedUrls).not.toContain(`https://new.abb.com/products/${catalogNumber}`);
  });

  it("does not repeat dead ABB product URLs or enter locale fallback after a network failure", async () => {
    const connector = new ABBConnector();
    const requestedUrls: string[] = [];
    const catalogNumber = "1SBH131001R5522";
    const searchJson = JSON.stringify({
      Items: [{ ProductId: catalogNumber, CatalogDescription: `ABB contactor (${catalogNumber})` }],
      TotalResultsCount: 1
    });
    const context = {
      imageOnly: true,
      downloadDocuments: false,
      manufacturer: {
        id: "abb",
        canonicalName: "ABB",
        shortName: "ABB",
        rateLimitMs: 0,
        officialBaseUrls: ["https://new.abb.com/products"],
        localizedUrlTemplates: [],
        fallbackSources: [],
        markerRules: []
      },
      http: {
        fetchText: async (url: string) => {
          requestedUrls.push(url);
          if (url.includes("/api/PisSearchApi?")) return fetched(searchJson, url, "application/json");
          if (url.includes("new.abb.com/products/")) throw new Error("native request failed; curl fallback failed");
          return fetched("<html><body>no catalog data</body></html>", url);
        },
        fetchTextViaPowerShell: async (url: string) => {
          if (url.includes("new.abb.com/products/")) throw new Error("PowerShell request failed");
          return fetched("<html><body>no catalog data</body></html>", url);
        }
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: { scrape: async () => undefined }
    } as unknown as ScrapeContext;

    await connector.scrape(catalogNumber, context);

    const directUrl = `https://new.abb.com/products/pl/${catalogNumber}/${catalogNumber.toLowerCase()}`;
    expect(requestedUrls.filter((url) => url === directUrl)).toHaveLength(1);
  });

  it("fails ABB closed after search and canonical PDP time out instead of repeating PIS and generic discovery", async () => {
    const connector = new ABBConnector();
    const requestedUrls: string[] = [];
    const catalogNumber = "1STQ005365B0000";
    const fallbackScrape = vi.fn(async () => undefined);
    const context = {
      manufacturer: {
        id: "abb",
        canonicalName: "ABB",
        shortName: "ABB",
        rateLimitMs: 0,
        officialBaseUrls: ["https://new.abb.com/products"],
        localizedUrlTemplates: [],
        fallbackSources: [],
        markerRules: []
      },
      http: {
        fetchText: async (url: string) => {
          requestedUrls.push(url);
          throw new Error("ABB request timed out");
        }
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: { scrape: fallbackScrape }
    } as unknown as ScrapeContext;

    const result = await connector.scrape(catalogNumber, context);

    expect(result.status).toBe("failed");
    expect(result.diagnostics?.terminal).toEqual({ reason: "official-source-unavailable", skipNetworkFallback: true });
    expect(requestedUrls).toContain("https://www.abb.com/api/es/search/searchgeneric");
    expect(requestedUrls).toContain(`https://new.abb.com/api/PisSearchApi?query=${catalogNumber}&pageNumber=1&pageSize=8&lang=en`);
    expect(requestedUrls.some((url) => url.endsWith("/v1/Products/Detail") || url.endsWith("/pis/access-token.json"))).toBe(true);
    expect(fallbackScrape).not.toHaveBeenCalled();
    expect(result.documents.filter((document) => document.type === "image")).toHaveLength(0);
  });

  it("does not spend ABB fallback retries on definite missing product pages", async () => {
    const connector = new ABBConnector();
    const requestedUrls: string[] = [];
    const powerShellUrls: string[] = [];
    const catalogNumber = "1SDA124715R1";
    const notFoundHtml = "<html><head><title>Not found | ABB</title></head><body>Product not found</body></html>";
    const context = {
      manufacturer: {
        id: "abb",
        canonicalName: "ABB",
        shortName: "ABB",
        rateLimitMs: 0,
        officialBaseUrls: ["https://new.abb.com/products"],
        localizedUrlTemplates: [],
        fallbackSources: [],
        markerRules: []
      },
      http: {
        fetchText: async (url: string) => {
          requestedUrls.push(url);
          if (url.includes("/api/es/search/searchgeneric")) return fetched(JSON.stringify({ search_results: { total: 0, results: [] } }), url, "application/json");
          if (url.endsWith("/pis/access-token.json")) return fetched(JSON.stringify({ accessToken: "test-token", expiresIn: 3600 }), url, "application/json");
          if (url.endsWith("/v1/Products/Detail")) return fetched("{}", url, "application/json");
          return { ...fetched(notFoundHtml, url), statusCode: 404 };
        },
        fetchTextViaPowerShell: async (url: string) => {
          powerShellUrls.push(url);
          return { ...fetched(notFoundHtml, url), statusCode: 404 };
        }
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: {
        scrape: async () => undefined
      }
    } as unknown as ScrapeContext;

    const result = await connector.scrape(catalogNumber, context);

    expect(result.status).toBe("failed");
    expect(result.diagnostics?.terminal).toEqual({
      reason: "official-catalog-not-found",
      skipNetworkFallback: true
    });
    expect(powerShellUrls).toHaveLength(0);
    expect(requestedUrls).toContain("https://www.abb.com/api/es/search/searchgeneric");
    expect(requestedUrls).toContain(`https://new.abb.com/api/PisSearchApi?query=${catalogNumber}&pageNumber=1&pageSize=8&lang=en`);
    expect(requestedUrls.filter((url) => url.includes(`/products/de/${catalogNumber}/product`))).toHaveLength(0);
    expect(requestedUrls.filter((url) => url.includes(`/products/pl/${catalogNumber}/product`))).toHaveLength(0);
    expect(requestedUrls.filter((url) => url.includes(`/products/it/${catalogNumber}/product`))).toHaveLength(0);
  });

  it("uses the exact ABB PIS detail API before global search for a known catalog number", async () => {
    const connector = new ABBConnector();
    const requestedUrls: string[] = [];
    const catalogNumber = "1SBH131001R5522";
    const searchJson = JSON.stringify({
      search_results: { total: 1, results: [{ url: `https://www.abb.com/products/${catalogNumber}` }] }
    });
    const detailJson = JSON.stringify({
      productDetails: {
        item: {
          productId: catalogNumber,
          images: [{ url: "https://cdn.productimages.abb.com/9PAA00000030652_400x400.jpg" }],
          attributes: {
            ProductId: { type: "Text", attributeCode: "ProductId", attributeName: "Product ID", values: [{ text: catalogNumber }] },
            CatalogDescription: { type: "Text", attributeCode: "CatalogDescription", attributeName: "Catalog Description", values: [{ text: "NFC22E-55 contactor relay" }] },
            ProductNetWeight: { type: "Text", attributeCode: "ProductNetWeight", attributeName: "Product Net Weight", values: [{ text: "0.3 kg" }] }
          }
        }
      },
      attributeGroups: {
        items: [{
          code: "Dimensions",
          description: "Dimensions",
          attributes: {
            ProductNetWidth: { type: "Text", attributeCode: "ProductNetWidth", attributeName: "Product Net Width", values: [{ text: "45 mm" }] },
            ProductNetHeight: { type: "Text", attributeCode: "ProductNetHeight", attributeName: "Product Net Height", values: [{ text: "86 mm" }] },
            ProductNetDepth: { type: "Text", attributeCode: "ProductNetDepth", attributeName: "Product Net Depth / Length", values: [{ text: "77 mm" }] },
            ReferenceWidth: { type: "Text", attributeCode: "ReferenceWidth", attributeName: "Reference Width", values: [{ text: "400 mm" }] },
            ReferenceHeight: { type: "Text", attributeCode: "ReferenceHeight", attributeName: "Reference Height", values: [{ text: "1800 mm" }] },
            ReferenceDepthLength: { type: "Text", attributeCode: "ReferenceDepthLength", attributeName: "Reference Depth/Length", values: [{ text: "500 mm" }] }
          }
        }]
      }
    });
    let detailCalls = 0;
    const context = {
      downloadDocuments: false,
      manufacturer: {
        id: "abb",
        canonicalName: "ABB",
        shortName: "ABB",
        rateLimitMs: 0,
        officialBaseUrls: ["https://new.abb.com/products"],
        localizedUrlTemplates: [],
        fallbackSources: [],
        markerRules: []
      },
      http: {
        fetchText: async (url: string, options?: { method?: string }) => {
          requestedUrls.push(url);
          if (url.endsWith("/api/es/search/searchgeneric")) return fetched(searchJson, url, "application/json");
          if (url.endsWith("/pis/access-token.json")) return fetched(JSON.stringify({ accessToken: "test-token", expiresIn: 3600 }), url, "application/json");
          if (url.endsWith("/v1/Products/Detail")) {
            detailCalls += 1;
            expect(options?.method).toBe("POST");
            return fetched(detailJson, url, "application/json");
          }
          throw new Error(`HTML product route should not be used: ${url}`);
        },
        fetchTextViaPowerShell: async (url: string) => {
          throw new Error(`PowerShell product route should not be used: ${url}`);
        }
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: { scrape: async () => undefined }
    } as unknown as ScrapeContext;

    const result = await connector.scrape(catalogNumber, context);

    expect(result.status).toBe("found");
    expect(detailCalls).toBe(2); // EN + DE PIS records are fetched directly, without HTML page walks.
    expect(result.normalized.weight).toBe("0.3 kg");
    expect(result.normalized.dimensions).toBe("86 x 45 x 77 mm");
    expect(result.attributes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Product Net Depth / Length", value: "77 mm" }),
      expect.objectContaining({ name: "Reference Depth/Length", value: "500 mm" })
    ]));
    expect(requestedUrls.some((url) => url.endsWith("/api/es/search/searchgeneric"))).toBe(false);
    expect(requestedUrls.some((url) => url.includes("/products/pl/"))).toBe(false);
  });

  it("short-circuits ABB image-only runs once an official image is found", async () => {
    const connector = new ABBConnector();
    const requestedUrls: string[] = [];
    const catalogNumber = "1SDA126387R1";
    const html = `
      <html><head><title>ABB image product</title></head>
      <body>
        ${catalogNumber}
        <img src="https://cdn.productimages.abb.com/9PAA00000348460_400x400.png" alt="${catalogNumber}" />
      </body></html>
    `;
    const context = {
      imageOnly: true,
      downloadDocuments: false,
      manufacturer: {
        id: "abb",
        canonicalName: "ABB",
        shortName: "ABB",
        rateLimitMs: 0,
        officialBaseUrls: ["https://new.abb.com/products"],
        localizedUrlTemplates: [],
        fallbackSources: [],
        markerRules: []
      },
      http: {
        fetchText: async (url: string) => {
          requestedUrls.push(url);
          return fetched(html, url);
        },
        fetchTextViaPowerShell: async (url: string) => fetched(html, url)
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: {
        scrape: async () => undefined
      }
    } as unknown as ScrapeContext;

    const result = await connector.scrape(catalogNumber, context);

    expect(result.status).toBe("found");
    expect(result.documents.some((doc) => doc.type === "image")).toBe(true);
    expect(requestedUrls).toContain("https://www.abb.com/api/es/search/searchgeneric");
    expect(requestedUrls).toContain(`https://new.abb.com/api/PisSearchApi?query=${catalogNumber}&pageNumber=1&pageSize=8&lang=en`);
    expect(requestedUrls).toContain(`https://new.abb.com/products/${catalogNumber}`);
    expect(requestedUrls.some((url) => url.includes("/Products/Detail"))).toBe(false);
    expect(requestedUrls.some((url) => url.includes("/products/de/"))).toBe(false);
  });

  it("parses SCE detail and CAD download links", () => {
    const detailHtml = `
      <html><head><title>SCE-20EL2010LP - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-20EL2010LP</h1>
        <img src="/images/sce-20el2010lp.png" alt="SCE-20EL2010LP" />
        <div class="prod-details-div">
          <p class="prod-info-header">Product Information</p>
          <p class="prod-info-body">Description: EL Enclosure</p>
          <p class="prod-info-body">Weight: 41 lb</p>
          <span class="product-dimension">20.00H</span><span class="product-dimension">20.00W</span><span class="product-dimension">10.00D</span>
          <a href="/instman/manual.pdf">Installation Manual</a>
          <a href="/download-doc/?Part=sce-20el2010lp">Download CAD Package</a>
        </div>
      </body></html>
    `;
    const cadHtml = `<html><head><meta http-equiv="Refresh" content="1;URL=https://www.saginawcontrol.com/download/sce-20el2010lp.zip"></head><body>SCE-20EL2010LP</body></html>`;
    const result = parseSceProductPage(
      "SCE-20EL2010LP",
      fetched(detailHtml, "https://www.saginawcontrol.com/partnumber_info?n=SCE-20EL2010LP"),
      undefined,
      fetched(cadHtml, "https://www.saginawcontrol.com/download-doc/?PartNumber=SCE-20EL2010LP")
    );
    expect(result.status).toBe("found");
    expect(result.normalized.weight).toBe("41 lb (18.60 kg)");
    expect(result.normalized.dimensions).toContain("20.00H");
    expect(result.localizedUrls?.en).toBe("https://www.saginawcontrol.com/partnumber_info?n=SCE-20EL2010LP");
    expect(result.localizedUrls?.de).toBeUndefined();
    expect(result.documents.some((doc) => doc.type === "cad" && doc.url.includes("download-doc"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "cad" && doc.url.includes("sce-20el2010lp.zip"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "image" && doc.url.includes("sce-20el2010lp.png"))).toBe(true);
  });

  it("prefers the official SCE product-specification description over page snippets", () => {
    const detailHtml = `
      <html><head><title>SCE-60RA19TH - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-60RA19TH</h1>
        <div class="part-desc">Rack mounting accessory summary</div>
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: SCE-60RA19TH</p>
          <p class="prod-info-body"><strong>Description</strong>: <span itemprop="description">Angle, Rack</span></p>
        </div>
      </body></html>
    `;

    const result = parseSceProductPage(
      "SCE-60RA19TH",
      fetched(detailHtml, "https://www.saginawcontrol.com/partnumber_info/?n=SCE-60RA19TH")
    );

    expect(result.description).toBe("Angle, Rack");
    expect(result.attributes).toContainEqual(expect.objectContaining({
      group: "Product Specifications",
      name: "Description",
      value: "Angle, Rack"
    }));
  });

  it("normalizes an SCE Current (A) specification as a rated current", () => {
    const html = `
      <html><head><title>SCE-N12FA66-24VDC - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-N12FA66-24VDC</h1>
        <img src="/images/sce-n12fa66-24vdc.png" alt="SCE-N12FA66-24VDC" />
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: SCE-N12FA66-24VDC</p>
          <p class="prod-info-body"><strong>Description</strong>: Filter Fan (24VDC)</p>
          <p class="prod-info-body"><strong>Volts</strong>: 24V DC</p>
          <p class="prod-info-body"><strong>Current (A)</strong>: 0.71</p>
        </div>
      </body></html>
    `;
    const result = parseSceProductPage("SCE-N12FA66-24VDC", fetched(html, "https://www.saginawcontrol.com/partnumber_info/?n=SCE-N12FA66-24VDC"));

    expect(result.normalized.current).toBe("0.71 A");
    expect(result.attributes).toContainEqual(expect.objectContaining({ group: "Product Specifications", name: "Rated Current", value: "0.71 A" }));
  });

  it("uses the exact SCE product URL and PowerShell after a direct HTTP failure", async () => {
    const seenUrls: string[] = [];
    const detailHtml = `
      <html><head><title>SCE-60EL4812LPPL - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-60EL4812LPPL</h1>
        <img src="/images/sce-60el4812lppl.png" alt="SCE-60EL4812LPPL" />
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: SCE-60EL4812LPPL</p>
          <p class="prod-info-body"><strong>Description</strong>: 2DR EL LPPL Enclosure</p>
          <p class="prod-info-body"><strong>Height</strong>: 60.00"</p>
          <p class="prod-info-body"><strong>Width</strong>: 48.00"</p>
          <p class="prod-info-body"><strong>Depth</strong>: 12.00"</p>
          <p class="prod-info-body"><strong>Est. Ship Weight</strong>: 509.00 lbs</p>
        </div>
      </body></html>
    `;
    const context = {
      manufacturer: {
        id: "sce",
        canonicalName: "Saginaw Control and Engineering",
        shortName: "SCE",
        rateLimitMs: 0,
        officialBaseUrls: ["https://www.saginawcontrol.com"],
        localizedUrlTemplates: [],
        fallbackSources: []
      },
      http: {
        fetchText: async (url: string) => {
          seenUrls.push(`fetch:${url}`);
          throw new Error("fetch failed");
        },
        fetchTextViaPowerShell: async (url: string) => {
          seenUrls.push(`powershell:${url}`);
          if (url.includes("/download-doc/")) return fetched("<html><body></body></html>", url);
          return fetched(detailHtml, url);
        }
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: {
        scrape: async () => undefined
      }
    } as unknown as ScrapeContext;

    const result = await new SCEConnector().scrape("SCE-60EL4812LPPL", context);

    expect(result.status).toBe("found");
    expect(result.productUrl).toBe("https://www.saginawcontrol.com/partnumber_info/?n=SCE-60EL4812LPPL");
    expect(result.normalized.dimensions).toContain("60.00 x 48.00 x 12.00 in");
    expect(result.attributes.some((attr) => attr.group === "SCE Family Inference")).toBe(false);
    expect(seenUrls).toContain("fetch:https://www.saginawcontrol.com/partnumber_info/?n=SCE-60EL4812LPPL");
    expect(seenUrls).toContain("powershell:https://www.saginawcontrol.com/partnumber_info/?n=SCE-60EL4812LPPL");
    expect(seenUrls.some((url) => url.includes("/download-doc/"))).toBe(false);
  });

  it("reports a clean miss and skips discovery when SCE has no web-viewable part", async () => {
    // SCE answers HTTP 200 and echoes the requested part in <title> even for parts that do not
    // exist, so the miss must not slip through as a match and must not trigger the generic
    // discovery fallback (which used to fabricate a product URL + the SCE logo as an image).
    let fallbackCalled = false;
    const errorHtml = `
      <html><head><title>SCE-N80RXS2018SS - Saginaw Control and Engineering</title></head>
      <body>
        <img src="/images/logo.png" alt="Saginaw Control and Engineering" />
        <p>Sorry, but this is not a web viewable part, or there was a problem with your request.</p>
      </body></html>
    `;
    const context = {
      manufacturer: {
        id: "sce",
        canonicalName: "Saginaw Control and Engineering",
        shortName: "SCE",
        rateLimitMs: 0,
        officialBaseUrls: ["https://www.saginawcontrol.com"],
        localizedUrlTemplates: [],
        fallbackSources: []
      },
      http: {
        fetchText: async (url: string) => {
          if (url.includes("/advanced-part-search/")) return fetched("<html><body></body></html>", url);
          return fetched(errorHtml, url);
        },
        fetchTextViaPowerShell: async (url: string) => fetched(errorHtml, url)
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: {
        scrape: async () => {
          fallbackCalled = true;
          return undefined;
        }
      }
    } as unknown as ScrapeContext;

    const result = await new SCEConnector().scrape("SCE-N80RXS2018SS", context);

    expect(result.status).toBe("failed");
    expect(result.productUrl).toBeUndefined();
    expect(result.documents.some((doc) => doc.type === "image")).toBe(false);
    expect(fallbackCalled).toBe(false);
  });

  it("parses SCE product specs, sections, accessories, and manuals", () => {
    const detailHtml = `
      <html><head><title>SCE-16H1206LP - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-16H1206LP</h1>
        <div class="bom-message"><p><a href="/partnumber_info?n=SCE-16EL1206LP">SCE-16EL1206LP</a> - Cost Effective Alternative.</p></div>
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: <span>SCE-16H1206LP</span></p>
          <p class="prod-info-body"><strong>Description</strong>: <span>Nema 4 LP Enclosure</span></p>
          <p class="prod-info-body"><strong>Height</strong>: 16.00"</p>
          <p class="prod-info-body"><strong>Width</strong>: 12.00"</p>
          <p class="prod-info-body"><strong>Depth</strong>: 6.00"</p>
          <p class="prod-info-body"><strong>Price Code</strong>: A3</p>
          <p class="prod-info-body"><strong>List Price</strong>: $259.81</p>
          <p class="prod-info-body"><strong>Catalog Page</strong>: 98</p>
          <p class="prod-info-body"><strong>Est. Ship Weight</strong>: 21.00 lbs</p>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Construction</p>
          <ul class="prod-info-body-wrap">
            <li class="prod-info-body">0.075 In. carbon steel.</li>
            <li class="prod-info-body">Concealed hinge.</li>
          </ul>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Finish</p>
          <div class="prod-info-body-wrap"><p class="prod-info-body">ANSI-61 gray powder coating inside and out.</p></div>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Industry Standards - (IS6)</p>
          <div class="prod-info-body-wrap">
            <ul>
              <li>NEMA Type 3R, 4, 12 and Type 13</li>
              <li>UL Listed Type 3R, 4 and 12</li>
              <li>CSA Type 3R, 4 and 12</li>
              <li>IEC 60529</li>
              <li>IP 66</li>
            </ul>
          </div>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Accessories Included</p>
          <div class="prod-info-body-wrap">
            <div class="part-acc"><a href="/partnumber_info?n=SCE-HLPMFK"><p class="prod-float-link">SCE-HLPMFK <br>Mounting Foot Kit for HLP and SA LPPL Enc.</p></a></div>
          </div>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Optional Accessories</p>
          <div class="prod-info-body-wrap">
            <div class="part-acc"><a href="/partnumber_info?n=SCE-16P12"><p class="prod-float-link">SCE-16P12 <br>Subpanel, Flat</p></a></div>
          </div>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Similar Part Numbers</p>
          <div class="prod-info-body-wrap">
            <div class="part-acc"><a href="/partnumber_info?n=SCE-16H1208LP"><p class="prod-float-link">SCE-16H1208LP<br>Nema 4 LP Enclosure</p></a></div>
          </div>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Installation Information</p>
          <ul class="prod-info-body-wrap">
            <li class="prod-info-body"><a href="/instman/deadfrontel-hlp.pdf">Dead Front Wall Mount Installation Instructions. H-LP REV. 2</a></li>
          </ul>
        </div>
      </body></html>
    `;
    const result = parseSceProductPage("SCE-16H1206LP", fetched(detailHtml, "https://www.saginawcontrol.com/partnumber_info/?n=SCE-16H1206LP"));

    expect(result.normalized.weight).toBe("21.00 lbs (9.53 kg)");
    expect(result.normalized.dimensions).toBe("16.00 x 12.00 x 6.00 in (406.4 x 304.8 x 152.4 mm)");
    expect(result.normalized.material).toBe("carbon steel");
    expect(result.normalized.wallThickness).toBe("0.075 in (1.91 mm)");
    expect(result.normalized.finish).toBe("ANSI-61 gray powder coating inside and out.");
    expect(result.normalized.color).toBe("ANSI-61 gray");
    expect(result.attributes.some((attr) => attr.group === "SCE Product Data" && attr.name === "Product Type" && attr.value === "Nema 4 LP Enclosure")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "Product Specifications" && attr.name === "List Price" && attr.value === "$259.81")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "Finish" && attr.name === "Finish" && attr.value.includes("ANSI-61"))).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Included Accessory" && attr.value.includes("SCE-HLPMFK - Mounting Foot Kit"))).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Optional Accessory" && attr.value.includes("SCE-16P12 - Subpanel"))).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Similar Part" && attr.value === "SCE-16H1208LP - Nema 4 LP Enclosure")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "Recommended Alternative" && attr.value.includes("SCE-16EL1206LP"))).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "SCE Family Inference")).toBe(false);
    expect(result.attributes.some((attr) => attr.group === "Construction" && attr.value === "Construction")).toBe(false);
    expect(result.attributes.some((attr) => attr.group === "Industry Standards - (IS6)" && attr.value === "NEMA Type 3R, 4, 12 and Type 13")).toBe(true);
    expect(result.normalized.certificates).toBe("NEMA Type 3R, 4, 12 and Type 13, UL Listed Type 3R, 4 and 12, CSA Type 3R, 4 and 12, IEC 60529, IP 66");
    expect(result.documents.some((doc) => doc.type === "manual" && doc.url.includes("deadfrontel-hlp.pdf"))).toBe(true);
  });

  it("infers SCE material from sparse official descriptions without using part-code grade guesses", () => {
    const html = `
      <html><head><title>SCE-DS12SS6 - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-DS12SS6</h1>
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: SCE-DS12SS6</p>
          <p class="prod-info-body"><strong>Description</strong>: Shield, S.S. Drip</p>
          <p class="prod-info-body"><strong>Height</strong>: 1.00"</p>
          <p class="prod-info-body"><strong>Width</strong>: 12.00"</p>
          <p class="prod-info-body"><strong>Depth</strong>: 3.00"</p>
          <p class="prod-info-body"><strong>Est. Ship Weight</strong>: 1.20 lbs</p>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Application</p>
          <p class="prod-info-body">Furnished with stainless steel screws and sealing washers.</p>
        </div>
      </body></html>
    `;
    const result = parseSceProductPage("SCE-DS12SS6", fetched(html, "https://www.saginawcontrol.com/partnumber_info/?n=SCE-DS12SS6"));

    expect(result.normalized.material).toBe("stainless steel");
    expect(result.attributes.some((attr) => attr.group === "SCE Description Inference" && attr.name === "Material")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "SCE Catalog Inference" && attr.name === "Material")).toBe(false);
  });

  it("uses SCE GALV part text to prefer galvanized steel over default steel and white color", () => {
    const panelPage = (part: string) => `
      <html><head><title>${part} - Saginaw Control and Engineering</title></head>
      <body>
        <h1>${part}</h1>
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: ${part}</p>
          <p class="prod-info-body"><strong>Description</strong>: Panel, Sub</p>
          <p class="prod-info-body"><strong>Height</strong>: 12.00"</p>
          <p class="prod-info-body"><strong>Width</strong>: 10.00"</p>
          <p class="prod-info-body"><strong>Est. Ship Weight</strong>: 3.00 lbs</p>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Application</p>
          <div class="prod-info-body-wrap">
            <p class="prod-info-body">Panels for single-door enclosures, can be positioned anywhere along the horizontal mounting channels. Mounting hardware is included. Made of heavy gauge steel and powder coated white. GALV panels made of galvanized steel.</p>
            <p class="prod-info-body">GALV Part numbers are Galvanized.</p>
          </div>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Finish</p>
          <p class="prod-info-body">Powder coated white.</p>
        </div>
      </body></html>
    `;
    const standard = parseSceProductPage("SCE-12P10", fetched(panelPage("SCE-12P10"), "https://www.saginawcontrol.com/partnumber_info/?n=SCE-12P10"));
    const result = parseSceProductPage("SCE-12P10GALV", fetched(panelPage("SCE-12P10GALV"), "https://www.saginawcontrol.com/partnumber_info/?n=SCE-12P10GALV"));

    expect(standard.normalized.material).toBe("steel");
    expect(standard.normalized.finish).toBe("Powder coated white.");
    expect(standard.normalized.color).toBe("white");
    expect(standard.attributes.some((attr) => attr.group === "SCE Catalog Variant")).toBe(false);
    expect(standard.attributes.some((attr) => attr.group === "SCE Prose Understanding" && attr.name === "Material" && attr.value === "steel")).toBe(true);
    expect(result.normalized.material).toBe("galvanized steel");
    expect(result.normalized.finish).toBe("galvanized");
    expect(result.normalized.color).toBeUndefined();
    expect(result.attributes.some((attr) => attr.group === "SCE Catalog Variant" && attr.name === "Material")).toBe(true);
  });

  it("parses Saginaw program port part numbers without the SCE prefix", () => {
    const html = `
      <html><head><title>P-P11R2-K3RF0-U450 - Saginaw Control and Engineering</title></head>
      <body>
        <h1>P-P11R2-K3RF0-U450</h1>
        <img src="/images/p-p11r2-k3rf0-u450.png" alt="P-P11R2-K3RF0-U450" />
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: P-P11R2-K3RF0-U450</p>
          <p class="prod-info-body"><strong>Description</strong>: Port, Programming</p>
          <p class="prod-info-body"><strong>Height</strong>: 3.50"</p>
          <p class="prod-info-body"><strong>Width</strong>: 5.10"</p>
          <p class="prod-info-body"><strong>Depth</strong>: 1.65"</p>
          <p class="prod-info-body"><strong>Interface</strong>: Ethernet/USB</p>
          <p class="prod-info-body"><strong>Est. Ship Weight</strong>: 2.00 lbs</p>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Construction</p>
          <p class="prod-info-body">Body made of polycarbonate.</p>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Similar Part Numbers</p>
          <div class="prod-info-body-wrap">
            <div class="part-acc"><a href="/partnumber_info"><p class="prod-float-link">P-Q9-K3RF3-U450<br>Programming Port</p></a></div>
          </div>
        </div>
      </body></html>
    `;
    const result = parseSceProductPage("P-P11R2-K3RF0-U450", fetched(html, "https://www.saginawcontrol.com/partnumber_info?n=P-P11R2-K3RF0-U450"));

    expect(result.status).toBe("found");
    expect(result.description).toBe("Port, Programming");
    expect(result.normalized.material).toBe("polycarbonate");
    expect(result.normalized.weight).toBe("2.00 lbs (0.91 kg)");
    expect(result.attributes.some((attr) => attr.name === "Similar Part" && attr.value === "P-Q9-K3RF3-U450 - Programming Port")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "image" && doc.url.includes("p-p11r2-k3rf0-u450.png"))).toBe(true);
  });

  it("keeps SCE official product images when the filename is a representative series image", () => {
    const html = `
      <html><head><title>SCE-10086PCW - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-10086PCW</h1>
        <img src="/wp-content/uploads/2017/05/SCE-1412PCW.png" alt="SCE-10086PCW" />
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: SCE-10086PCW</p>
          <p class="prod-info-body"><strong>Description</strong>: Polycarbonate Window, Enclosure</p>
          <p class="prod-info-body"><strong>Height</strong>: 11.41"</p>
          <p class="prod-info-body"><strong>Width</strong>: 9.41"</p>
          <p class="prod-info-body"><strong>Depth</strong>: 7.39"</p>
          <p class="prod-info-body"><strong>Est. Ship Weight</strong>: 4.50 lbs</p>
        </div>
      </body></html>
    `;
    const result = parseSceProductPage("SCE-10086PCW", fetched(html, "https://www.saginawcontrol.com/partnumber_info/?n=SCE-10086PCW"));
    const image = result.documents.find((doc) => doc.type === "image");

    expect(image?.url).toContain("SCE-1412PCW.png");
    expect(image?.label).toContain("SCE-10086PCW");
  });

  it("derives SCE thermostat switch capacity and set point ratings from application text", () => {
    const html = `
      <html><head><title>SCE-TEMNC - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-TEMNC</h1>
        <img src="/images/sce-temnc.png" alt="SCE-TEMNC" />
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: SCE-TEMNC</p>
          <p class="prod-info-body"><strong>Description</strong>: Thermostat (Normally Closed)</p>
          <p class="prod-info-body"><strong>Height</strong>: 2.40"</p>
          <p class="prod-info-body"><strong>Width</strong>: 1.26"</p>
          <p class="prod-info-body"><strong>Depth</strong>: 1.42"</p>
          <p class="prod-info-body"><strong>Est. Ship Weight</strong>: 1.00 lbs</p>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Application</p>
          <p class="prod-info-body">Designed to regulate air temperature. This mechanical bi-metallic thermostat has a set point range of 30° to 140° F and switch capacity 10 amp 120-250 VAC Resistive load and 1 amp 120-250VAC Inductive load, 1.25 amp 24VDC.</p>
        </div>
      </body></html>
    `;
    const result = parseSceProductPage("SCE-TEMNC", fetched(html, "https://www.saginawcontrol.com/partnumber_info/?n=SCE-TEMNC"));

    expect(result.normalized.voltage).toBe("120...250 V AC");
    expect(result.normalized.current).toBe("10 A");
    expect(result.attributes.some((attr) => attr.group === "SCE Electrical Ratings" && attr.name === "Switch Capacity")).toBe(true);
    expect(result.attributes.find((attr) => attr.group === "SCE Electrical Ratings" && attr.name === "Switch Capacity")?.value).toContain("1.25 amp 24VDC");
    expect(result.attributes.some((attr) => attr.group === "SCE Thermal Ratings" && attr.name === "Set Point Range" && attr.value === "30° to 140° F")).toBe(true);
  });

  it("keeps an SCE manual for the requested voltage variant and drops sibling-voltage manuals", () => {
    const html = `
      <html><head><title>SCE-AC5100B120VSS6 - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-AC5100B120VSS6</h1>
        <img src="/images/sce-ac5100b120vss6.png" alt="SCE-AC5100B120VSS6" />
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: SCE-AC5100B120VSS6</p>
          <p class="prod-info-body"><strong>Description</strong>: Conditioner, Air - 5100 BTU/Hr. 120 Volt</p>
        </div>
        <a href="/instman/sce-ac5100b120v.pdf">Air Conditioners - SCE-AC5100B120V</a>
        <a href="/instman/sce-ac5100b230v.pdf">Air Conditioners - SCE-AC5100B230V</a>
      </body></html>
    `;
    const result = parseSceProductPage("SCE-AC5100B120VSS6", fetched(html, "https://www.saginawcontrol.com/partnumber_info/?n=SCE-AC5100B120VSS6"));

    expect(result.documents.filter((doc) => doc.type === "manual").map((doc) => doc.url)).toEqual([
      "https://www.saginawcontrol.com/instman/sce-ac5100b120v.pdf"
    ]);
  });

  it("keeps only the model-matched heat exchanger manual among SCE sibling capacity links", () => {
    const html = `
      <html><head><title>SCE-HE18W120V - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-HE18W120V</h1>
        <img src="/images/sce-he18w120v.png" alt="SCE-HE18W120V" />
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: SCE-HE18W120V</p>
          <p class="prod-info-body"><strong>Description</strong>: Exchanger, Heat</p>
        </div>
        <a href="/instman/sce-he04w120v.pdf">Heat Exchangers - SCE-HE04W120V</a>
        <a href="/instman/sce-he18w120v.pdf">Heat Exchangers - SCE-HE18W120V</a>
      </body></html>`;
    const result = parseSceProductPage("SCE-HE18W120V", fetched(html, "https://www.saginawcontrol.com/partnumber_info/?n=SCE-HE18W120V"));

    expect(result.documents.filter((doc) => doc.type === "manual").map((doc) => doc.url)).toEqual([
      "https://www.saginawcontrol.com/instman/sce-he18w120v.pdf"
    ]);
  });

  it("infers SCE catalog voltage from heat exchanger part numbers when specs omit volts", () => {
    const html = `
      <html><head><title>SCE-HE04W120V - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-HE04W120V</h1>
        <img src="/images/sce-he04w120v.png" alt="SCE-HE04W120V" />
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: SCE-HE04W120V</p>
          <p class="prod-info-body"><strong>Description</strong>: Exchanger, Heat</p>
          <p class="prod-info-body"><strong>Height</strong>: 20.00"</p>
          <p class="prod-info-body"><strong>Width</strong>: 7.50"</p>
          <p class="prod-info-body"><strong>Depth</strong>: 5.95"</p>
          <p class="prod-info-body"><strong>Est. Ship Weight</strong>: 14.08 lbs</p>
        </div>
      </body></html>
    `;
    const result = parseSceProductPage("SCE-HE04W120V", fetched(html, "https://www.saginawcontrol.com/partnumber_info/?n=SCE-HE04W120V"));

    expect(result.normalized.voltage).toBe("120 V");
    expect(result.attributes.some((attr) => attr.group === "SCE Catalog Inference" && attr.name === "Voltage" && attr.value === "120 V")).toBe(true);
  });

  it("keeps an SCE heater's published input range ahead of a manual's nominal test voltage", () => {
    const html = `
      <html><head><title>SCE-H350 - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-H350</h1>
        <img src="/images/sce-h350.png" alt="SCE-H350" />
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: SCE-H350</p>
          <p class="prod-info-body"><strong>Description</strong>: Heater - 350W</p>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Application</p>
          <p class="prod-info-body">100 - 240V 50/60 HZ Heater and 24 V Integrated fan.</p>
        </div>
      </body></html>
    `;
    const result = parseSceProductPage("SCE-H350", fetched(html, "https://www.saginawcontrol.com/partnumber_info/?n=SCE-H350"));

    expect(result.normalized.voltage).toBe("100...240 V 50/60 HZ");
    expect(result.attributes).toContainEqual(expect.objectContaining({
      group: "SCE Electrical Ratings",
      name: "Supply Voltage Range",
      value: "100-240 V 50/60 HZ"
    }));
  });

  it("resolves the exact SCE window kit material instead of borrowing the stainless sibling option", () => {
    const page = (part: string) => `
      <html><head><title>${part} - Saginaw Control and Engineering</title></head>
      <body>
        <h1>${part}</h1>
        <img src="/images/${part.toLowerCase()}.png" alt="${part}" />
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: ${part}</p>
          <p class="prod-info-body"><strong>Description</strong>: Kit, Window</p>
        </div>
        <div class="prod-details-div"><p class="prod-info-header">Application</p>
          <p class="prod-info-body">Carbon steel kit powder coated ANSI-61 gray. Stainless steel kits are made of Type 304 stainless.</p>
        </div>
      </body></html>`;
    const standard = parseSceProductPage("SCE-PWK53NF", fetched(page("SCE-PWK53NF"), "https://www.saginawcontrol.com/partnumber_info/?n=SCE-PWK53NF"));
    const stainless = parseSceProductPage("SCE-PWK53NFSS", fetched(page("SCE-PWK53NFSS"), "https://www.saginawcontrol.com/partnumber_info/?n=SCE-PWK53NFSS"));

    expect(standard.normalized.material).toBe("carbon steel");
    expect(stainless.normalized.material).toBe("stainless steel Type 304");
  });

  it("does not infer material for SCE stainless steel cleaner consumables", () => {
    const html = `
      <html><head><title>SCE-SSCLEAN - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-SSCLEAN</h1>
        <img src="/images/sce-ssclean.png" alt="SCE-SSCLEAN" />
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: SCE-SSCLEAN</p>
          <p class="prod-info-body"><strong>Description</strong>: Stainless Steel Cleaner</p>
          <p class="prod-info-body"><strong>Height</strong>: 1.00"</p>
          <p class="prod-info-body"><strong>Width</strong>: 1.00"</p>
          <p class="prod-info-body"><strong>Depth</strong>: 1.00"</p>
          <p class="prod-info-body"><strong>Est. Ship Weight</strong>: 1.00 lbs</p>
        </div>
      </body></html>
    `;
    const result = parseSceProductPage("SCE-SSCLEAN", fetched(html, "https://www.saginawcontrol.com/partnumber_info/?n=SCE-SSCLEAN"));

    expect(result.normalized.material).toBeUndefined();
    expect(result.attributes.some((attr) => attr.group === "SCE Catalog Inference" && attr.name === "Material")).toBe(false);
  });

  it("derives SCE thermal, mechanical, and certification details from buried page text", () => {
    const html = `
      <html><head><title>SCE-AC3400B120V - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-AC3400B120V</h1>
        <img src="/images/sce-ac3400b120v.png" alt="SCE-AC3400B120V" />
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: SCE-AC3400B120V</p>
          <p class="prod-info-body"><strong>Description</strong>: Conditioner, Air - 3400 BTU/Hr. 120 Volt</p>
          <p class="prod-info-body"><strong>Height</strong>: 35.43"</p>
          <p class="prod-info-body"><strong>Width</strong>: 12.00"</p>
          <p class="prod-info-body"><strong>Depth</strong>: 10.63"</p>
          <p class="prod-info-body"><strong>Est. Ship Weight</strong>: 91.30 lbs</p>
          <p class="prod-info-body"><strong>Heating Capacity</strong>: 400 Watt</p>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Construction</p>
          <ul class="prod-info-body-wrap">
            <li class="prod-info-body">R513a Refrigerant - Chlorine-free and harmless to the environment</li>
            <li class="prod-info-body">Controller Preset 95°F to cool - adjustable 68°F to 122°F</li>
            <li class="prod-info-body">Preset at 41°F to heat - adjustable -4°F to 122°F</li>
            <li class="prod-info-body">Temperature differential hysteresis 5.4°F</li>
            <li class="prod-info-body">High temp alarm Preset 131°F</li>
          </ul>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Notes</p>
          <p class="prod-info-body">cULus File Component Recognized SA32278 cULus Listed E498756</p>
        </div>
      </body></html>
    `;
    const result = parseSceProductPage("SCE-AC3400B120V", fetched(html, "https://www.saginawcontrol.com/partnumber_info/?n=SCE-AC3400B120V"));

    expect(result.attributes.some((attr) => attr.group === "SCE Thermal Ratings" && attr.name === "Cooling Capacity" && attr.value === "3400 BTU/Hr")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "SCE Thermal Ratings" && attr.name === "Refrigerant" && attr.value === "R513a Refrigerant")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Controller Cooling Setpoint" && attr.value.includes("95°F"))).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Controller Heating Setpoint" && attr.value.includes("41°F"))).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Temperature Hysteresis" && attr.value === "5.4°F")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "High Temperature Alarm" && attr.value === "Preset 131°F")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "SCE Certification Details" && attr.value === "cULus File Component Recognized SA32278")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "SCE Certification Details" && attr.value === "cULus Listed E498756")).toBe(true);
    expect(result.normalized.certificates).toContain("cULus File Component Recognized SA32278");
    expect(result.normalized.certificates).toContain("cULus Listed E498756");
    expect(result.normalized.certificates?.split(";").map((item) => item.trim())).not.toContain("UL");
  });

  it("derives SCE pressure, filter, thread, airflow, and watt ratings from compact accessory fields", () => {
    const html = `
      <html><head><title>SCE-FRK24VDC - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-FRK24VDC</h1>
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: SCE-FRK24VDC</p>
          <p class="prod-info-body"><strong>Description</strong>: Kit, Filter/regulator with 24VDC Shut off</p>
          <p class="prod-info-body"><strong>Volt</strong>: 24 VDC</p>
          <p class="prod-info-body"><strong>CFM</strong>: 140</p>
          <p class="prod-info-body"><strong>Watt</strong>: 125</p>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Construction</p>
          <ul class="prod-info-body-wrap">
            <li class="prod-info-body">Base material - Techpolymer</li>
            <li class="prod-info-body">0 to 180 PSI Gage</li>
            <li class="prod-info-body">5um filter</li>
            <li class="prod-info-body">1/4 inch NPT</li>
          </ul>
        </div>
      </body></html>
    `;
    const result = parseSceProductPage("SCE-FRK24VDC", fetched(html, "https://www.saginawcontrol.com/partnumber_info/?n=SCE-FRK24VDC"));

    expect(result.attributes.some((attr) => attr.group === "SCE Thermal Ratings" && attr.name === "Air Flow" && attr.value === "140 CFM")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "SCE Electrical Ratings" && attr.name === "Power" && attr.value === "125 W")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "SCE Mechanical Ratings" && attr.name === "Pressure Range" && attr.value === "0 to 180 PSI Gage")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "SCE Mechanical Ratings" && attr.name === "Filter Rating" && attr.value === "5um filter")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "SCE Mechanical Ratings" && attr.name === "Thread Size" && attr.value === "1/4 inch NPT")).toBe(true);
  });

  it("keeps SCE assembly component materials when no single main material is published", () => {
    const html = `
      <html><head><title>SCE-FA66 - Saginaw Control and Engineering</title></head>
      <body>
        <h1>SCE-FA66</h1>
        <div class="prod-specs">
          <p class="prod-info-body"><strong>Part Number</strong>: SCE-FA66</p>
          <p class="prod-info-body"><strong>Description</strong>: Assembly, Fan Housing (6in.)</p>
          <p class="prod-info-body"><strong>CFM</strong>: 140</p>
          <p class="prod-info-body"><strong>Volt</strong>: 115</p>
        </div>
        <div class="prod-details-div">
          <p class="prod-info-header">Application</p>
          <p class="prod-info-body">Consists of a washable aluminum filter, steel air plenum, removable stainless steel grille, single phase fan, and approximately 14 inch of lead wire. Air plenum is ANSI-61 gray urethane polyester powder coated.</p>
        </div>
      </body></html>
    `;
    const result = parseSceProductPage("SCE-FA66", fetched(html, "https://www.saginawcontrol.com/partnumber_info/?n=SCE-FA66"));

    expect(result.normalized.material).toContain("aluminum filter");
    expect(result.normalized.material).toContain("steel air plenum");
    expect(result.normalized.material).toContain("stainless steel grille");
    expect(result.normalized.wallThickness).toBeUndefined();
    expect(result.attributes.some((attr) => attr.group === "SCE Mechanical Ratings" && attr.name === "Material Components")).toBe(true);
  });

  it("parses Balluff product specs and downloads", () => {
    const html = `
      <html><head>
        <title>BCC039H (BCC M415-M414-3A-304-PX0434-003) Double-ended cordsets - BALLUFF USA</title>
        <link rel="canonical" href="https://www.balluff.com/en-us/products/BCC039H" />
        <meta name="description" content="BCC039H (BCC M415-M414-3A-304-PX0434-003) - Double-ended cordsets - List price USA: 25.39 USD - Connection 1: M12x1-Female, straight, 5-pin, A-coded, Cable: PUR black, 0.3 m, Drag chain compatible, Operating voltage Ub: 250 VDC / 250 VAC, Rated current (40 °C): 4.0 A, IP rating: IP67, IP68, IP69K, Approval/Conformity: CE, cULus, WEEE - BALLUFF USA" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BCC039H","sku":"BCC039H","alternateName":"BCC M415-M414-3A-304-PX0434-003","mpn":"BCC039H","image":"https://assets.balluff.com/webp_1000x1000/50644_01_P_01_bk_bk_bk.webp"}
        </script>
      </head><body>
        <h1>BCC039H</h1>
        <h2>Sensor cables unshielded</h2>
        <table>
          <tr><th>Operating voltage Ub</th><td>250 VDC / 250 VAC</td></tr>
          <tr><th>Rated current (40 °C)</th><td>4.0 A</td></tr>
          <tr><th>IP rating</th><td>IP67, IP68, IP69K</td></tr>
        </table>
        <a href="https://publications.balluff.com/pdfengine/pdf?type=pdb&id=296250&con=en">Datasheet</a>
        <div wire:snapshot="{&quot;data&quot;:{&quot;cadLink&quot;:&quot;https:\/\/balluff-login-embedded.partcommunity.com\/?catalog=balluff&amp;part=BCC M415-M414-3A-304-PX0434-003&quot;}}"></div>
      </body></html>
    `;
    const result = parseBalluffProductPage("BCC039H", fetched(html, "https://www.balluff.com/en-us/products/BCC039H"));
    expect(result.status).toBe("found");
    expect(result.normalized.voltage).toBe("250 V DC / 250 V AC");
    expect(result.normalized.current).toBe("4.0 A");
    expect(result.normalized.protection).toBe("IP67, IP68, IP69K");
    expect(result.normalized.material).toBe("PUR black");
    expect(result.normalized.certificates).toContain("cULus, CE, WEEE");
    expect(result.localizedUrls?.en).toBe("https://www.balluff.com/en-us/products/BCC039H");
    expect(result.localizedUrls?.de).toBe("https://www.balluff.com/de-de/products/BCC039H");
    expect(result.documents.some((doc) => doc.type === "datasheet")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "cad" && doc.url.includes("BCC%20M415"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "image" && doc.url.includes("assets.balluff.com"))).toBe(true);
  });

  it("keeps one Balluff product image with fallback candidates", () => {
    const html = `
      <html><head>
        <link rel="canonical" href="https://www.balluff.com/en-us/products/BCC039H" />
        <meta property="og:image" content="https://assets.balluff.com/thumbnails/50644_01_P_01_bk_bk_bk.png" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BCC039H","sku":"BCC039H","mpn":"BCC039H","image":"https://assets.balluff.com/webp_1000x1000/50644_01_P_01_bk_bk_bk.webp"}
        </script>
      </head><body>
        <h1>BCC039H</h1>
        <img src="https://assets.balluff.com/png_1000x1000/50644_02_P_01_bk_bk_bk.png" />
        <img src="https://assets.balluff.com/thumbnails/50644_03_P_01_bk_bk_bk.png" />
      </body></html>
    `;
    const result = parseBalluffProductPage("BCC039H", fetched(html, "https://www.balluff.com/en-us/products/BCC039H"));
    const images = result.documents.filter((doc) => doc.type === "image");
    expect(images).toHaveLength(1);
    expect(images[0].url).toContain("/product_view_cropped/");
    expect(images[0].candidateUrls?.length).toBeGreaterThan(1);
  });

  it("does not accept undiscovered Balluff product-code aliases but accepts pages containing the requested catalog", () => {
    const btlHtml = `
      <html><head>
        <link rel="canonical" href="https://www.balluff.com/en-gb/products/BTL4E6W" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BTL4E6W","sku":"BTL4E6W","mpn":"BTL4E6W"}
        </script>
      </head><body><h1>BTL4E6W</h1><div>BTL5-H114-M0229-J-DEXC-TA12</div></body></html>
    `;
    expect(parseBalluffProductPage("BTL4W6A", fetched(btlHtml, "https://www.balluff.com/en-gb/products/BTL4E6W")).status).toBe("failed");

    const bdgHtml = `
      <html><head>
        <link rel="canonical" href="https://www.balluff.com/en-gb/products/MP11418306" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BDG - FXX58-BC Series - SSI","sku":"MP11418306","mpn":"MP11418306"}
        </script>
      </head><body>
        <h1>BDG - FXX58-BC Series - SSI</h1>
        <div>BDG04LM BDG FB058-BCR6-DSRB2-1417-0000-S8R1</div>
      </body></html>
    `;
    expect(parseBalluffProductPage("BDG FB058-BCR6-DSRB2-1417-0000-S8R1", fetched(bdgHtml, "https://www.balluff.com/en-gb/products/MP11418306")).status).toBe("found");
  });

  it("does not try hardcoded Balluff aliases before direct product codes", async () => {
    const seenUrls: string[] = [];
    const aliasHtml = `
      <html><head>
        <link rel="canonical" href="https://www.balluff.com/en-gb/products/BTL4E6W" />
        <meta name="description" content="BTL4E6W - Magnetostrictive linear position sensors - Product group: Linear position sensors, Measuring range: 229 mm, Operating voltage Ub: 20...28 VDC, Material: Aluminum, Approval/Conformity: CE, WEEE" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BTL4E6W","sku":"BTL4E6W","mpn":"BTL4E6W","image":"https://assets.balluff.com/product_view_cropped/test.png"}
        </script>
      </head><body>
        <h1>BTL4E6W</h1>
        <h2>Key features</h2>
        <div>Product group</div><div>Linear position sensors</div>
        <div>Measuring range</div><div>229 mm</div>
        <div>Operating voltage Ub</div><div>20...28 VDC</div>
        <div>Material</div><div>Aluminum</div>
        <div>Approval/Conformity</div><div>CE; WEEE</div>
        <h2>Downloads</h2>
        <a href="https://publications.balluff.com/pdfengine/pdf?type=pdb&id=BTL4E6W&con=en">Datasheet</a>
        <h2>Classifications</h2>
        <div>ECLASS 14.0</div><div>27-27-07-02</div>
        <div>ETIM 9.0</div><div>EC002544</div>
      </body></html>
    `;
    const context = {
      manufacturer: {
        id: "balluff",
        canonicalName: "Balluff",
        shortName: "BAL",
        rateLimitMs: 0,
        officialBaseUrls: ["https://www.balluff.com/en-gb/products"],
        fallbackSources: [],
        fetchPolicy: { minContentLength: 0 },
        localizedUrlTemplates: []
      },
      http: {
        fetchText: async (url: string) => {
          seenUrls.push(url);
          if (!/\/products\/BTL4W6A/i.test(url)) throw new Error(`Unexpected fallback URL ${url}`);
          return fetched(aliasHtml, url);
        },
        fetchTextViaPowerShell: async (url: string) => {
          seenUrls.push(url);
          if (!/\/products\/BTL4W6A/i.test(url)) throw new Error(`Unexpected fallback URL ${url}`);
          return fetched(aliasHtml, url);
        }
      },
      runDir: "",
      documentsDir: "",
      browserRenderer: {
        renderProductPageWithModalSequence: async (url: string) => ({
          fetched: fetched(aliasHtml, url),
          networkTexts: [],
          networkDiagnostics: []
        })
      },
      learnedEndpoints: { list: () => [], upsert: () => undefined },
      downloadDocument: async (doc: unknown) => doc,
      fallback: { scrape: async () => undefined }
    } as unknown as ScrapeContext;

    const result = await new BalluffConnector().scrape("BTL4W6A", context);

    expect(seenUrls[0]).toContain("/products/BTL4W6A");
    expect(result.status).toBe("failed");
  });

  it("canonicalizes ugly Balluff configurator URLs", () => {
    const html = `
      <html><head>
        <link rel="canonical" href="https://www.balluff.com/de-de/products/BCC039P?pm=S-BCC+DE+SCU&pf=G1103&attrs[cal_pm_connection_sel_1][0]=18421822" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BCC039P","sku":"BCC039P","mpn":"BCC039P"}
        </script>
      </head><body>
        <h1>BCC039P</h1>
        <div>Hauptmerkmale</div>
        <div>Anschluss 1</div><div>M12x1-Buchse, gerade, 5-polig, A-codiert</div>
        <div>Anschluss 2</div><div>M12x1-Stecker, gerade, 4-polig, A-codiert</div>
        <div>Kabel</div><div>PUR schwarz, 5 m, schleppkettentauglich</div>
        <div>Betriebsspannung Ub</div><div>250 VDC / 250 VAC</div>
        <div>Nennstrom (40 °C)</div><div>4.0 A</div>
        <div>Schutzart</div><div>IP67, IP68, IP69K</div>
        <div>Zulassung/Konformität</div><div>CE</div><div>cULus</div><div>WEEE</div>
        <div>Klassifizierungen</div>
        <div>ECLASS 14.0</div><div>27-06-03-11</div>
        <div>ETIM 9.0</div><div>EC001855</div>
        <div>UNSPSC 11</div><div>26121604</div>
      </body></html>
    `;
    const result = parseBalluffProductPage(
      "BCC039P",
      fetched(
        html,
        "https://www.balluff.com/de-de/products/BCC039P?pm=S-BCC+DE+SCU&pf=G1103&attrs[cal_pm_connection_sel_1][0]=18421822"
      )
    );

    expect(result.productUrl).toBe("https://www.balluff.com/de-de/products/BCC039P");
    expect(result.normalized.voltage).toBe("250 V DC / 250 V AC");
    expect(result.attributes.some((attr) => attr.name === "ECLASS 14.0" && attr.value === "27-06-03-11")).toBe(true);
  });

  it("accepts Balluff long order codes while keeping localized links on the short product code", () => {
    const html = `
      <html><head>
        <link rel="canonical" href="https://www.balluff.com/en-us/products/BOD0014" />
        <meta name="description" content="BOD0014 (BOD 66M-LB04-S92-C) - Photoelectric distance sensors - Operating voltage Ub: 18...30 VDC, Interface: Analog, current 4...20 mA - BALLUFF USA" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BOD0014","sku":"BOD0014","mpn":"BOD0014","alternateName":"BOD 66M-LB04-S92-C"}
        </script>
      </head><body>
        <h1>BOD0014</h1>
        <section>
          <h2>Key features</h2>
          <div>Interface</div><div>Analog, current 4...20 mA</div>
          <div>Operating voltage Ub</div><div>18...30 VDC</div>
          <div>Dimension</div><div>30 x 100.5 x 73.2 mm</div>
          <div>Approval/Conformity</div><div>CE</div><div>WEEE</div>
        </section>
        <section>
          <h2>Classifications</h2>
          <div>ECLASS 14.0</div><div>27-27-09-04</div>
          <div>ETIM 9.0</div><div>EC001825</div>
          <div>UNSPSC 11</div><div>39121528</div>
        </section>
      </body></html>
    `;
    const result = parseBalluffProductPage("BOD 66M-LB04-S92-C", fetched(html, "https://www.balluff.com/en-us/products/BOD0014"));

    expect(result.status).toBe("found");
    expect(result.productUrl).toBe("https://www.balluff.com/en-us/products/BOD0014");
    expect(result.localizedUrls?.en).toBe("https://www.balluff.com/en-us/products/BOD0014");
    expect(result.localizedUrls?.de).toBe("https://www.balluff.com/de-de/products/BOD0014");
    expect(result.normalized.voltage).toBe("18...30 V DC");
    expect(result.normalized.current).toBe("4...20 mA");
  });

  it("prefers expanded Balluff detail sections over alternative-product comparison rows", () => {
    const html = `
      <html><head>
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BCC039P","sku":"BCC039P","mpn":"BCC039P"}
        </script>
      </head><body>
        <h1>BCC039P</h1>
        <div>Hauptmerkmale</div><div>Downloads</div><div>Klassifizierungen</div>
        <section>
          <h2>Alternative Produkte</h2>
          <div>BCC039P BCC03A7 BCC0AP7</div>
          <div>Betriebsspannung Ub 250 VDC / 250 VAC 30 VDC 250 VDC / 250 VAC</div>
          <div>Schutzart IP67 IP67 IP67</div>
        </section>
        <section>
          <h2>Hauptmerkmale</h2>
          <div>Anschluss 1</div><div>M12x1-Buchse, gerade, 5-polig, A-codiert</div>
          <div>Anschluss 2</div><div>M12x1-Stecker, gerade, 4-polig, A-codiert</div>
          <div>Kabel</div><div>PUR schwarz, 5 m, schleppkettentauglich</div>
          <div>Anzahl der Leiter</div><div>4</div>
          <div>Betriebsspannung Ub</div><div>250 VDC / 250 VAC</div>
          <div>Nennstrom (40 °C)</div><div>4.0 A</div>
          <div>Schutzart</div><div>IP67, IP68, IP69K/IP67, IP68, IP69K</div>
          <div>Zulassung/Konformität</div><div>CE</div><div>cULus</div><div>WEEE</div>
        </section>
        <section>
          <h2>Klassifizierungen</h2>
          <div>ECLASS 14.0</div><div>27-06-03-11</div>
          <div>ETIM 9.0</div><div>EC001855</div>
          <div>UNSPSC 11</div><div>26121604</div>
        </section>
      </body></html>
    `;
    const result = parseBalluffProductPage("BCC039P", fetched(html, "https://www.balluff.com/de-de/products/BCC039P"));

    expect(result.normalized.voltage).toBe("250 V DC / 250 V AC");
    expect(result.normalized.voltage).not.toContain("30 VDC");
    expect(result.normalized.protection).toBe("IP67, IP68, IP69K/IP67, IP68, IP69K");
  });

  it("extracts Balluff lifecycle status and recommended replacement without losing negative ranges", () => {
    const html = `
      <html><head>
        <meta name="description" content="BSI000E - Measuring principle: MEMS, Measuring range: -45...45°, Operating voltage Ub: 12...30 VDC - BALLUFF USA" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BSI000E","sku":"BSI000E","mpn":"BSI000E","offers":{"availability":"https://schema.org/OutOfStock"}}
        </script>
      </head><body>
        <div>Canceled</div>
        <a href="#recommended-alternative">Recommended alternative</a>
        <h1>BSI000E</h1>
        <div>Show all main features</div>
        <section id="recommended-alternative">
          <h2>Recommended alternative</h2>
          <a href="/en-us/products/BSI0013">BSI0013</a>
          <div>Inclination sensors with two measuring axes</div>
          <div>BSI Q41K0-XA-MYS045-S92</div>
          <div>Availability</div>
          <button>Retrieve data</button>
        </section>
        <section>
          <h2>Alternative products</h2>
          <div>Discontinued</div>
          <div>Recommended alternative</div>
          <div>BSI000E</div><div>BSI0013</div>
          <div>Measuring range</div><div>-45...45°</div><div>-45...45°</div>
        </section>
        <section>
          <h2>Key features</h2>
          <div>Measuring principle</div><div>MEMS</div>
          <div>Measuring axes</div><div>2</div>
          <div>Measuring range</div><div>-45...45°</div>
          <div>Operating voltage Ub</div><div>12...30 VDC</div>
          <div>Interface</div><div>2x Analog, voltage 0…10 V</div>
          <div>IP rating</div><div>IP67</div>
          <div>Approval/Conformity</div><div>CE</div><div>UKCA</div><div>WEEE</div>
        </section>
        <section>
          <h2>Classifications</h2>
          <div>ECLASS 14.0</div><div>27-27-11-01</div>
          <div>ETIM 9.0</div><div>EC001852</div>
          <div>UNSPSC 11</div><div>41111938</div>
        </section>
      </body></html>
    `;
    const result = parseBalluffProductPage("BSI000E", fetched(html, "https://www.balluff.com/en-us/products/BSI000E"));

    expect(result.attributes.some((attr) => attr.name === "Product status" && attr.value === "Canceled")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Recommended alternative" && attr.value.includes("BSI0013"))).toBe(true);
    expect(result.attributes.find((attr) => attr.name === "Recommended alternative")?.value).not.toContain("BSI000E");
    expect(result.attributes.some((attr) => attr.name === "Measuring range" && attr.value === "-45...45°")).toBe(true);
    expect(result.normalized.voltage).toBe("12...30 V DC");
  });

  it("keeps Balluff inline summary labels from contaminating neighboring specifications", () => {
    const html = `
      <html><head>
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BML0001","sku":"BML0001","mpn":"BML0001"}
        </script>
      </head><body>
        <h1>BML0001</h1>
        <div class="grid grid-cols-2 md:grid-cols-3">
          <div class="hyphens-auto">Analog output</div>
          <div class="font-medium">Analog, sin/cos 1 Vpp, Read distance: 0.01...0.35 mm, Reference signal: Individually or fixed-periodic</div>
          <div class="hyphens-auto">IP rating</div>
          <div class="font-medium">IP67, Procedure direction: transverse to tape</div>
          <div class="hyphens-auto">Dimension</div>
          <div class="font-medium">10 x 30 x 54 mm, Fork opening: 10 mm</div>
          <div class="hyphens-auto">Approval/Conformity</div>
          <div class="font-medium">CE, UKCA, cULus, WEEE, Trademark: Global</div>
        </div>
        <section>
          <h2>Key features</h2>
          <div>Analog output</div><div>Analog, sin/cos 1 Vpp</div>
          <div>Read distance</div><div>0.01...0.35 mm</div>
          <div>Reference signal</div><div>Individually or fixed-periodic</div>
          <div>Limit frequency –3 dB</div><div>200 Hz</div>
          <div>IP rating</div><div>IP67</div>
          <div>Procedure direction</div><div>transverse to tape</div>
          <div>Dimension</div><div>10 x 30 x 54 mm</div>
          <div>Fork opening</div><div>10 mm</div>
          <div>Approval/Conformity</div><div>CE</div><div>UKCA</div><div>WEEE</div>
          <div>Trademark</div><div>Global</div>
        </section>
        <section>
          <h2>Classifications</h2>
          <div class="flex"><div class="w-1/3">BML0001 ; BML-S1F2-A62Z-M310-90-KA05; Linear encoder</div><div class="w-2/3">// Update its position popperInstance.update();</div></div>
          <div>ECLASS 14.0</div><div>27-27-43-04</div>
          <div>ETIM 9.0</div><div>EC002544</div>
          <div>UNSPSC 11</div><div>41111945</div>
        </section>
      </body></html>
    `;
    const result = parseBalluffProductPage("BML0001", fetched(html, "https://www.balluff.com/en-us/products/BML0001"));

    expect(result.attributes.some((attr) => attr.name === "Analog output" && attr.value === "Analog, sin/cos 1 Vpp")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Read distance" && attr.value === "0.01...0.35 mm")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Reference signal" && attr.value === "Individually or fixed-periodic")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Limit frequency -3 dB" && attr.value === "200 Hz")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "IP rating" && attr.value === "IP67")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Procedure direction" && attr.value === "transverse to tape")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Dimension" && attr.value === "10 x 30 x 54 mm")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Fork opening" && attr.value === "10 mm")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Trademark" && attr.value === "Global")).toBe(true);
    expect(result.attributes.some((attr) => /popperInstance/.test(`${attr.name} ${attr.value}`))).toBe(false);
  });

  it("extracts Balluff safety and limit-switch labels as separate specifications", () => {
    const html = `
      <html><head>
        <meta name="description" content="BID0013 - Performance Level: e (for locking function), Safety category (EN ISO 13849-1): 4, SIL (IEC 61508): 3, SIL CL (EN 62061): 3, Coding level (EN ISO 14119): high, Operating principle: non-contact (RFID), Utilization category: DC-12: 24 V/0.25 A, No of contacts: 2x positive opening - BALLUFF USA" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BID0013","sku":"BID0013","mpn":"BID0013"}
        </script>
      </head><body>
        <h1>BID0013</h1>
        <section>
          <h2>Key features</h2>
          <div>Performance Level</div><div>e (for locking function); d (for retention function)</div>
          <div>Safety category (EN ISO 13849-1)</div><div>4 (for locking function); 2 (for retention function)</div>
          <div>SIL (IEC 61508)</div><div>3 (for locking function); 2 (for retention function)</div>
          <div>SIL CL (EN 62061)</div><div>3 (for locking function); 2 (for retention function)</div>
          <div>Coding level (EN ISO 14119)</div><div>high</div>
          <div>B10d (EN ISO 13849-1)</div><div>5 mil. switching operations</div>
          <div>Operating principle</div><div>non-contact (RFID)</div>
          <div>Utilization category</div><div>DC-12: 24 V/0.25 A; DC-13: 24 V/0.25 A</div>
          <div>No of contacts</div><div>2x positive opening</div>
          <div>Guard locking, principle</div><div>Quiescent current</div>
          <div>Holding force FZH</div><div>1000 N</div>
          <div>Axillary release</div><div>Triangular Key</div>
          <div>Escape release</div><div>yes</div>
          <div>Switch position spacing</div><div>12 mm</div>
          <div>Connection</div><div>Connector, M12x1, 8-pin</div>
          <div>IP rating</div><div>IP69, IP67, IP66</div>
          <div>Approval/Conformity</div><div>CE</div><div>cULus</div><div>TÜV</div><div>WEEE</div>
        </section>
        <section>
          <h2>Classifications</h2>
          <div>ECLASS 14.0</div><div>27-27-26-03</div>
          <div>ETIM 9.0</div><div>EC002593</div>
          <div>UNSPSC 11</div><div>39122205</div>
        </section>
      </body></html>
    `;
    const result = parseBalluffProductPage("BID0013", fetched(html, "https://www.balluff.com/en-us/products/BID0013"));

    expect(result.attributes.some((attr) => attr.name === "SIL CL (EN 62061)" && attr.value.includes("3"))).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Coding level (EN ISO 14119)" && attr.value === "high")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "B10d (EN ISO 13849-1)" && attr.value === "5 mil. switching operations")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "No of contacts" && attr.value === "2x positive opening")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Utilization category" && attr.value.includes("DC-12"))).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Guard locking, principle" && attr.value === "Quiescent current")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Holding force FZH" && attr.value === "1000 N")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Axillary release" && attr.value === "Triangular Key")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Escape release" && attr.value === "Yes")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Switch position spacing" && attr.value === "12 mm")).toBe(true);
    expect(result.attributes.find((attr) => attr.name === "Operating principle")?.value).not.toContain("No of contacts");
  });

  it("extracts Balluff SmartLight and machine-light labels plus EPREL documents", () => {
    const html = `
      <html><head>
        <meta name="description" content="BNI008A - SmartLight - Interface: IO-Link 1.1, Operating voltage Ub: 18...30.2 VDC, Segments, number max.: 3, Function indicator: Chaser, Level indicator, Stack light, Flexi-Mode, Volume max.: 95 dB, Setting: Function indicator, Volume, Additional function: Expanded process data, Light intensity: 746 lm, Color temperature: 4000 K, Illumination area: 332 x 14 mm - BALLUFF USA" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BNI008A","sku":"BNI008A","mpn":"BNI008A"}
        </script>
      </head><body>
        <h1>BNI008A</h1>
        <section>
          <h2>Key features</h2>
          <div>Principle of operation</div><div>Indicator light with sound module</div>
          <div>Interface</div><div>IO-Link 1.1</div>
          <div>Operating voltage Ub</div><div>18...30.2 VDC</div>
          <div>Segments, number max.</div><div>3</div>
          <div>Predefined colors</div><div>Yellow</div><div>White</div><div>Green</div><div>Blue</div><div>Red</div><div>Orange</div><div>Configurable</div>
          <div>Function indicator</div><div>Chaser</div><div>Level indicator</div><div>Stack light</div><div>Flexi-Mode</div>
          <div>Volume max.</div><div>95 dB</div>
          <div>Setting</div><div>Function indicator</div><div>Volume</div>
          <div>Additional function</div><div>Expanded process data</div>
          <div>Light intensity</div><div>746 lm</div>
          <div>Color temperature</div><div>4000 K</div>
          <div>Illumination area</div><div>332 x 14 mm</div>
          <div>Beam angle</div><div>120 °</div>
          <div>IP rating</div><div>IP30</div>
          <div>Approval/Conformity</div><div>CE</div><div>WEEE</div>
        </section>
        <section>
          <h2>Classifications</h2>
          <div>ECLASS 14.0</div><div>27-11-03-50</div>
          <div>ETIM 9.0</div><div>EC000232</div>
          <div>UNSPSC 11</div><div>39100000</div>
        </section>
        <img src="https://eprel.ec.europa.eu/assets/images/label/thumbnails/F-Right-DarkOrange-WithAGScale.svg" alt="Efficiency class F" />
        <p href="https://eprel.ec.europa.eu/screen/product/lightsources/2018608"
          x-on:click="$dispatch('new-energy-label', {&quot;class&quot;:&quot;F&quot;,&quot;url&quot;:&quot;https:\/\/eprel.ec.europa.eu\/screen\/product\/lightsources\/2018608&quot;,&quot;icon_url&quot;:&quot;https:\/\/eprel.ec.europa.eu\/assets\/images\/label\/thumbnails\/F-Right-DarkOrange-WithAGScale.svg&quot;,&quot;image_url&quot;:&quot;https:\/\/eprel.ec.europa.eu\/labels\/lightsources\/Label_2018608_big_color.svg&quot;})">EPREL product data sheet</p>
      </body></html>
    `;
    const result = parseBalluffProductPage("BNI008A", fetched(html, "https://www.balluff.com/en-us/products/BNI008A"));

    expect(result.attributes.some((attr) => attr.name === "Segments, number max." && attr.value === "3")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Predefined colors" && attr.value.includes("Yellow"))).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Volume max." && attr.value === "95 dB")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Additional function" && attr.value === "Expanded process data")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Light intensity" && attr.value === "746 lm")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Color temperature" && attr.value === "4000 K")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Illumination area" && attr.value === "332 x 14 mm")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Beam angle" && attr.value === "120 °")).toBe(true);
    expect(result.attributes.find((attr) => attr.name === "Function indicator")?.value).not.toContain("Volume max.");
    expect(result.documents.some((doc) => doc.type === "other" && doc.label === "EPREL product data sheet" && doc.url.includes("2018608"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "image" && doc.label === "EPREL energy label" && doc.url.includes("Label_2018608"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "image" && doc.label === "EPREL efficiency label")).toBe(true);
  });

  it("extracts Balluff Livewire download snapshots", () => {
    const snapshot = JSON.stringify({
      data: {
        productVariant: "BCC039P",
        productLabel: "BCC M415-M414-3A-304-PX0434-050",
        datasheet: "https://publications.balluff.com/pdfengine/pdf?type=pdb&id=289976&con=de",
        weeePdfUrl: "https://publications.balluff.com/pdfengine/pdf?id=PV156662&type=weee&language=de",
        cadLink: "https://balluff-embedded.partcommunity.com/?catalog=balluff&part=BCC M415-M414-3A-304-PX0434-050",
        caeLink: "https://assets.balluff.com/cad/BCC039P.igs?download=1"
      },
      memo: { name: "product::downloads" }
    }).replaceAll('"', "&quot;");
    const html = `
      <html><head>
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BCC039P","sku":"BCC039P","mpn":"BCC039P"}
        </script>
      </head><body>
        <h1>BCC039P</h1>
        <div wire:snapshot="${snapshot}"></div>
      </body></html>
    `;
    const result = parseBalluffProductPage("BCC039P", fetched(html, "https://www.balluff.com/de-de/products/BCC039P"));

    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url.includes("type=pdb"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "certificate" && doc.url.includes("type=weee"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "cad" && doc.url.includes("part=BCC%20M415"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "cad" && doc.url.includes("BCC039P.igs"))).toBe(true);
  });

  it("parses Balluff DOM feature grids with device-specific labels", () => {
    const html = `
      <html><head>
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BOS025P","sku":"BOS025P","mpn":"BOS025P"}
        </script>
      </head><body>
        <h1>BOS025P</h1>
        <div class="grid grid-cols-2 md:grid-cols-3 gap-y-2 gap-x-1 text-14px leading-tightest">
          <div class="hyphens-auto">Series</div><div class="md:col-span-2 font-medium">18M</div>
          <div class="hyphens-auto">Dimension</div><div class="md:col-span-2 font-medium">Ø 18 x 75 mm</div>
          <div class="hyphens-auto">Interface</div><div class="md:col-span-2 font-medium">PNP normally open (NO)<br>PNP normally closed (NC)</div>
          <div class="hyphens-auto">Principle of operation</div><div class="md:col-span-2 font-medium">Photoelectric sensor</div>
        </div>
        <section>
          <h2>Key features</h2>
          <div class="grid grid-cols-1 sm:grid-cols-5 space-y-1 sm:space-y-0 py-3">
            <div class="col-span-2 pr-6.5 hyphens-auto">Principle of optical operation</div>
            <div class="col-span-3">Through-beam sensor (receiver)</div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-5 space-y-1 sm:space-y-0 py-3">
            <div class="col-span-2 pr-6.5 hyphens-auto">Light type</div>
            <div class="col-span-3">Infrared</div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-5 space-y-1 sm:space-y-0 py-3">
            <div class="col-span-2 pr-6.5 hyphens-auto">Scope of delivery</div>
            <div class="col-span-3">2x nut M18x1<br>User manual</div>
          </div>
        </section>
        <section>
          <h2>Classifications</h2>
          <div class="flex py-3"><div class="w-1/3">ECLASS 14.0</div><div class="w-2/3">27-27-09-01</div></div>
        </section>
      </body></html>
    `;
    const result = parseBalluffProductPage("BOS025P", fetched(html, "https://www.balluff.com/en-gb/products/BOS025P"));

    expect(result.attributes.some((attr) => attr.name === "Series" && attr.value === "18M")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Principle of operation" && attr.value === "Photoelectric sensor")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Principle of optical operation" && attr.value === "Through-beam sensor (receiver)")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Scope of delivery" && attr.value === "2x nut M18x1; User manual")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "ECLASS 14.0" && attr.value === "27-27-09-01")).toBe(true);
    expect(result.normalized.dimensions).toBe("Ø 18 x 75 mm");
  });

  it("parses Balluff generic meta specs without swallowing adjacent labels", () => {
    const html = `
      <html><head>
        <meta name="description" content="BNI0098 (BNI IOF-329-P02-Z038) - Profisafe over IO-Link - List price United Kingdom: 743.99 GBP - Performance Level: e, Safety category (EN ISO 13849-1): 4, SIL (IEC 61508): 3, Response time max.: 20 ms, Approval/Conformity: CE, UKCA, Safety, cULus, WEEE, Number of safe inputs: 12, Number of safe outputs: 2, Current sum US, sensor: 4.8 A, Dimension: 68 x 32.4 x 181.5 mm, IP rating: IP67 - BALLUFF United Kingdom" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BNI0098","sku":"BNI0098","mpn":"BNI0098"}
        </script>
      </head><body><h1>BNI0098</h1></body></html>
    `;
    const result = parseBalluffProductPage("BNI0098", fetched(html, "https://www.balluff.com/en-gb/products/BNI0098"));

    expect(result.attributes.some((attr) => attr.name === "Performance Level" && attr.value === "e")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Safety category (EN ISO 13849-1)" && attr.value === "4")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "SIL (IEC 61508)" && attr.value === "3")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Response time max." && attr.value === "20 ms")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Approval/Conformity" && attr.value === "CE, UKCA, Safety, cULus, WEEE")).toBe(true);
    expect(result.attributes.find((attr) => attr.name === "Approval/Conformity")?.value).not.toContain("Number of safe inputs");
    expect(result.normalized.dimensions).toBe("68 x 32.4 x 181.5 mm");
    expect(result.normalized.current).toBe("4.8 A");
    expect(result.normalized.protection).toBe("IP67");
  });

  it("does not derive Balluff voltage or wall thickness from product codes and dimensions", () => {
    const html = `
      <html><head>
        <meta name="description" content="BFO0041 (BFO 18V-LCC-MZG-23-2,0) - Fiber optic sensors - List price United Kingdom: 377.98 GBP - Version: Ø 6, standard, Reference base unit: BFB M18M-011-P-S4, Fiber type material: Glass, Cable length L: 2 m, Material jacket: Stainless steel, Range: 200 mm, Ambient temperature: -20...250 °C, Active surface, fibers: Bundle Ø 2.1 mm, Active surface, fiber arrangement: Homogeneous bundle, IP rating: IP50 - BALLUFF United Kingdom" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BFO0041","sku":"BFO0041","mpn":"BFO0041"}
        </script>
      </head><body>
        <h1>BFO0041</h1>
        <section>
          <h2>Key features</h2>
          <div>Version</div><div>Ø 6, standard</div>
          <div>Reference base unit</div><div>BFB M18M-011-P-S4</div>
          <div>Fiber type material</div><div>Glass</div>
          <div>Cable length L</div><div>2 m</div>
          <div>Material jacket</div><div>Stainless steel</div>
          <div>Range</div><div>200 mm</div>
          <div>IP rating</div><div>IP50</div>
        </section>
        <section>
          <h2>Digital Product Passport</h2>
          <div>Dimension</div><div>Ø 8 x 25 mm</div>
          <div>Weight</div><div>516 g</div>
        </section>
      </body></html>
    `;
    const result = parseBalluffProductPage("BFO0041", fetched(html, "https://www.balluff.com/en-gb/products/BFO0041"));

    expect(result.normalized.voltage).toBeUndefined();
    expect(result.normalized.current).toBeUndefined();
    expect(result.normalized.wallThickness).toBeUndefined();
    expect(result.normalized.dimensions).toBe("Ø 8 x 25 mm");
    expect(result.normalized.weight).toBe("516 g (0.516 kg)");
  });

  it("parses Balluff lens meta specs without treating focal length as product length", () => {
    const html = `
      <html><head>
        <meta name="description" content="FHW0069 (LM8HC-VIS-SW) - C-mount lenses - Ambient temperature: -10...50 °C, Focal length: 8 mm, Aperture: 1.8, Minimum object distance (MOD): 200 mm, Angle of view, horizontal: 81.3 °, Angle of view, vertical: 63.5 °, Max. Sensor size: 1&quot;, Image resolution: 12 MP, Mounting part: Threads, Lens mount: C-Mount, Dimension: Ø 58 x 79.5 mm, Material: Aluminum, black anodized, Weight: 235 g, Manufacturer: KOWA - BALLUFF United Kingdom" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"FHW0069","sku":"FHW0069","mpn":"FHW0069"}
        </script>
      </head><body><h1>FHW0069</h1></body></html>
    `;
    const result = parseBalluffProductPage("FHW0069", fetched(html, "https://www.balluff.com/en-gb/products/FHW0069"));

    expect(result.attributes.some((attr) => attr.name === "Focal length" && attr.value === "8 mm")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Aperture" && attr.value === "1.8")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Lens mount" && attr.value === "C-Mount")).toBe(true);
    expect(result.attributes.find((attr) => attr.name === "Ambient temperature")?.value).toBe("-10...50 °C");
    expect(result.normalized.dimensions).toBe("Ø 58 x 79.5 mm");
    expect(result.normalized.weight).toBe("235 g (0.235 kg)");
    expect(result.normalized.finish).toBe("black anodized");
    expect(result.normalized.color).toBe("black");
  });

  it("parses Balluff capacitive and vision labels without folding them into previous values", () => {
    const html = `
      <html><head>
        <meta name="description" content="BCS01CY (BCS R08RRE-PICFHC-BP00,3-GS04) - Capacitive level sensors - Sensitivity: teachable depending on media, Function: Smart Level 50, Additional features: Electrically conductive media, Foam and residue compensation, Image resolution: 1280 x 1024 pixels, Sensor type Vision: CMOS 1/1.8 color global shutter, Total current max.: 8 A, Connection type: Screw terminal - BALLUFF United Kingdom" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BCS01CY","sku":"BCS01CY","mpn":"BCS01CY"}
        </script>
      </head><body>
        <h1>BCS01CY</h1>
        <section>
          <h2>Key features</h2>
          <div>Sensitivity</div><div>teachable depending on media</div>
          <div>Function</div><div>Smart Level 50</div>
          <div>Additional features</div><div>Electrically conductive media<br>Foam and residue compensation</div>
          <div>Image resolution</div><div>1280 x 1024 pixels</div>
          <div>Sensor type Vision</div><div>CMOS 1/1.8 color global shutter</div>
          <div>Total current max.</div><div>8 A</div>
          <div>Connection type</div><div>Screw terminal</div>
        </section>
      </body></html>
    `;
    const result = parseBalluffProductPage("BCS01CY", fetched(html, "https://www.balluff.com/en-gb/products/BCS01CY"));

    expect(result.attributes.some((attr) => attr.name === "Sensitivity" && attr.value === "teachable depending on media")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Function" && attr.value === "Smart Level 50")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Additional features" && attr.value === "Electrically conductive media, Foam and residue compensation")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Image resolution" && attr.value === "1280 x 1024 pixels")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Sensor type Vision" && attr.value === "CMOS 1/1.8 color global shutter")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Total current max." && attr.value === "8 A")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Connection type" && attr.value === "Screw terminal")).toBe(true);
    expect(result.attributes.find((attr) => attr.name === "Sensitivity")?.value).not.toContain("Function");
  });

  it("parses Balluff condition monitoring labels and video links", () => {
    const html = `
      <html><head>
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BCM0002","sku":"BCM0002","mpn":"BCM0002"}
        </script>
      </head><body>
        <h1>BCM0002</h1>
        <section>
          <h2>Key features</h2>
          <div>Function</div><div>Vibration analysis in time domain<br>Contact temperature monitoring</div>
          <div>Vibration, frequency range</div><div>2...1800 Hz<br>2...2500 Hz</div>
          <div>Vibration, number of measuring axes</div><div>3</div>
          <div>Vibration, measuring range</div><div>-16...16 g</div>
          <div>Contact temperature, measuring range</div><div>-25...+70 °C</div>
          <div>Relative humidity, measuring range</div><div>5...95 %RH</div>
          <div>Ambient pressure, measuring range</div><div>300...1100 hPa</div>
          <div>Rated operating voltage Ue DC</div><div>24 V</div>
        </section>
        <div>
          <img src="https://img.youtube.com/vi_webp/NdntbY6WxJU/sddefault.webp" alt="Condition Monitoring im Fokus - Montage" />
          <button x-on:click.prevent="$dispatch('open-video-preview', {'src': 'https://www.youtube.com/embed/NdntbY6WxJU'})">Play</button>
        </div>
      </body></html>
    `;
    const result = parseBalluffProductPage("BCM0002", fetched(html, "https://www.balluff.com/en-gb/products/BCM0002"));

    expect(result.attributes.some((attr) => attr.name === "Vibration, frequency range" && attr.value === "2...1800 Hz; 2...2500 Hz")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Relative humidity, measuring range" && attr.value === "5...95 %RH")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Ambient pressure, measuring range" && attr.value === "300...1100 hPa")).toBe(true);
    expect(result.normalized.voltage).toBe("24 V");
    expect(result.documents.some((doc) => doc.type === "other" && doc.label.includes("Condition Monitoring") && doc.url.includes("youtube.com/embed/NdntbY6WxJU"))).toBe(true);
  });

  it("renders Balluff accordion sections and merges lazy-loaded passport and knowledge data", async () => {
    const staticHtml = `
      <html><head>
        <link rel="canonical" href="https://www.balluff.com/en-gb/products/BCC039H" />
        <meta name="description" content="BCC039H - Double-ended cordsets - Cable: PUR black, 0.3 m, Operating voltage Ub: 250 VDC / 250 VAC, Rated current (40 °C): 4.0 A, IP rating: IP67, Approval/Conformity: CE, cULus, WEEE" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BCC039H","sku":"BCC039H","mpn":"BCC039H"}
        </script>
      </head><body>
        <h1>BCC039H</h1>
        <h2>Key features</h2>
        <div>Connection 1</div><div>M12x1-Female, straight, 5-pin, A-coded</div>
        <div>Cable</div><div>PUR black, 0.3 m</div>
        <h2>Downloads</h2>
        <a href="https://publications.balluff.com/pdfengine/pdf?type=pdb&id=289970&con=en">Datasheet</a>
        <h2>Classifications</h2>
        <div>ECLASS 14.0</div><div>27-44-01-02</div>
        <div>ETIM 9.0</div><div>EC001855</div>
        <div>UNSPSC 11</div><div>39121413</div>
        <h2>Digital Product Passport</h2>
        <h2>Knowledge Base articles</h2>
      </body></html>
    `;
    const expandedHtml = `
      <html><head>
        <link rel="canonical" href="https://www.balluff.com/en-gb/products/BCC039H" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BCC039H","sku":"BCC039H","mpn":"BCC039H"}
        </script>
      </head><body>
        <h1>BCC039H</h1>
        <section><h2>Digital Product Passport</h2>
          <div class="grid"><div class="col-span-2">Battery regulation</div><div class="col-span-3">Not applicable</div></div>
        </section>
        <section><h2>Knowledge Base articles</h2>
          <a href="/en-gb/knowledge-base/articles/how-to-connect-BCC039H">How to connect BCC039H</a>
        </section>
      </body></html>
    `;
    const livewireSnapshot = {
      memo: { name: "product::digital-product-pass" },
      data: {
        productVariant: "BCC039H",
        data: {
          manufacturer: "Balluff",
          countryOfOrigin: "Hungary",
          productCarbonFootprint: "1.2 kg CO2e"
        }
      }
    };
    const networkText = JSON.stringify({
      components: [
        {
          snapshot: JSON.stringify(livewireSnapshot),
          effects: {
            html: `<div>Digital Product Passport</div><dl><dt>Battery regulation</dt><dd>Not applicable</dd></dl>`
          }
        }
      ]
    });
    let renderCalls = 0;
    const connector = new BalluffConnector();
    const context = {
      manufacturer: {
        id: "balluff",
        canonicalName: "Balluff",
        shortName: "BAL",
        rateLimitMs: 0,
        officialBaseUrls: ["https://www.balluff.com/en-gb/products"],
        fallbackSources: [],
        fetchPolicy: { minContentLength: 0 },
        localizedUrlTemplates: [
          { locale: "en", urlTemplate: "https://www.balluff.com/en-gb/products/{part}" },
          { locale: "de", urlTemplate: "https://www.balluff.com/de-de/products/{part}" }
        ]
      },
      http: {
        fetchText: async (url: string) => fetched(staticHtml, url),
        fetchTextViaPowerShell: async (url: string) => fetched(staticHtml, url)
      },
      runDir: "",
      documentsDir: "",
      browserRenderer: {
        renderProductPage: async (url: string) => {
          renderCalls += 1;
          return {
            fetched: fetched(expandedHtml, url),
            networkTexts: [fetched(networkText, "https://www.balluff.com/livewire/message/product::digital-product-pass", "application/json")],
            networkDiagnostics: [
              {
                url: "https://www.balluff.com/livewire/message/product::digital-product-pass",
                statusCode: 200,
                contentType: "application/json",
                category: "product-api"
              }
            ]
          };
        }
      },
      learnedEndpoints: { list: () => [], upsert: () => undefined },
      downloadDocument: async (doc: unknown) => doc,
      fallback: { scrape: async () => undefined }
    } as unknown as ScrapeContext;

    const result = await connector.scrape("BCC039H", context);

    expect(renderCalls).toBe(1);
    expect(result.attributes.some((attr) => attr.group === "Digital Product Passport" && attr.name === "Manufacturer" && attr.value === "Balluff")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "Digital Product Passport" && attr.name === "Country Of Origin" && attr.value === "Hungary")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "Digital Product Passport" && attr.name === "Battery regulation" && attr.value === "Not applicable")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "other" && doc.label === "How to connect BCC039H")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "datasheet")).toBe(true);
    expect(result.normalized.certificates).toContain("CE");
  });

  it("uses one rendered exact PDP when Balluff's HTTP client is access-blocked", async () => {
    let renderCalls = 0;
    let fallbackCalls = 0;
    const renderedHtml = `
      <html><head>
        <link rel="canonical" href="https://www.balluff.com/en-us/products/BES00TM" />
        <meta property="og:title" content="BES00TM (BES 516-343-E4-C-03) Inductive proximity switches - BALLUFF USA" />
        <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"BES00TM","sku":"BES00TM","mpn":"BES00TM","image":"https://assets.balluff.com/BES00TM.png"}</script>
      </head><body>
        <h1>BES00TM</h1><h2>Inductive proximity switches and proximity sensors</h2>
        <div>Dimension</div><div>Ø 8 x 30 mm</div>
        <div>Operating voltage Ub</div><div>10...30 VDC</div>
        <div>IP rating</div><div>IP68</div>
        <a href="https://publications.balluff.com/pdfengine/pdf?type=pdb&id=247296&con=en">Datasheet</a>
      </body></html>`;
    const connector = new BalluffConnector();
    const context = {
      manufacturer: {
        id: "balluff", canonicalName: "Balluff", shortName: "BAL", rateLimitMs: 0,
        officialBaseUrls: ["https://www.balluff.com/en-us/products"], fallbackSources: [], fetchPolicy: { minContentLength: 0 }
      },
      http: {
        fetchText: async (url: string) => ({ ...fetched("<html><title>Just a moment...</title></html>", url), statusCode: 403 }),
        fetchTextViaPowerShell: async (url: string) => ({ ...fetched("<html><title>Just a moment...</title></html>", url), statusCode: 403 })
      },
      runDir: "", documentsDir: "",
      browserRenderer: {
        renderProductPageWithModalSequence: async (url: string) => {
          renderCalls += 1;
          return { fetched: fetched(renderedHtml, url), networkTexts: [], networkDiagnostics: [], sectionFragments: [] };
        }
      },
      fallback: { scrape: async () => { fallbackCalls += 1; return undefined; } }
    } as unknown as ScrapeContext;

    const result = await connector.scrape("BES00TM", context);

    expect(renderCalls).toBe(1);
    expect(fallbackCalls).toBe(0);
    expect(result.status).toBe("found");
    expect(result.title).toBe("BES00TM (BES 516-343-E4-C-03) Inductive proximity switches - BALLUFF USA");
    expect(result.attributes.some((attr) => attr.name === "Catalog Number" && attr.value === "BES00TM")).toBe(true);
    expect(result.normalized.voltage).toBe("10...30 V DC");
    expect(result.documents.some((doc) => doc.type === "datasheet")).toBe(true);
  });

  it("stops after every exact Balluff product locale is access-blocked", async () => {
    let fetchCalls = 0;
    let fallbackCalls = 0;
    const connector = new BalluffConnector();
    const context = {
      manufacturer: {
        id: "balluff",
        canonicalName: "Balluff",
        shortName: "BAL",
        rateLimitMs: 0,
        officialBaseUrls: ["https://www.balluff.com/en-gb/products"],
        fallbackSources: [],
        fetchPolicy: { minContentLength: 0 }
      },
      http: {
        fetchText: async (url: string) => {
          fetchCalls += 1;
          return { ...fetched("<html><title>Just a moment...</title></html>", url), statusCode: 403 };
        },
        fetchTextViaPowerShell: async (url: string) => ({ ...fetched("<html><title>Just a moment...</title></html>", url), statusCode: 403 })
      },
      runDir: "",
      documentsDir: "",
      fallback: {
        scrape: async () => {
          fallbackCalls += 1;
          return undefined;
        }
      }
    } as unknown as ScrapeContext;

    const result = await connector.scrape("BNI004A", context);

    expect(fetchCalls).toBeGreaterThan(1);
    expect(fallbackCalls).toBe(0);
    expect(result.status).toBe("failed");
    expect(result.diagnostics?.terminal).toEqual({
      skipNetworkFallback: true,
      reason: expect.stringMatching(/HTTP 403.*every attempted locale/i)
    });
  });

  it("skips Balluff Downloads modal during datasheet-only enrichment", async () => {
    const staticHtml = `
      <html><head>
        <link rel="canonical" href="https://www.balluff.com/en-gb/products/BCC039H" />
        <meta name="description" content="BCC039H - Double-ended cordsets - Cable: PUR black, 0.3 m, Operating voltage Ub: 250 VDC / 250 VAC" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BCC039H","sku":"BCC039H","mpn":"BCC039H"}
        </script>
      </head><body>
        <h1>BCC039H</h1>
        <h2>Key features</h2>
        <div>Connection 1</div><div>M12x1-Female, straight, 5-pin, A-coded</div>
        <div>Cable</div><div>PUR black, 0.3 m</div>
        <h2>Classifications</h2>
        <div>ECLASS 14.0</div><div>27-44-01-02</div>
        <div>ETIM 9.0</div><div>EC001855</div>
        <div>UNSPSC 11</div><div>39121413</div>
        <a href="https://publications.balluff.com/pdfengine/pdf?type=pdb&id=113299&con=en">Datasheet</a>
      </body></html>
    `;
    const expandedHtml = `
      <html><head>
        <link rel="canonical" href="https://www.balluff.com/en-gb/products/BCC039H" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BCC039H","sku":"BCC039H","mpn":"BCC039H"}
        </script>
      </head><body>
        <h1>BCC039H</h1>
        <h2>Key features</h2>
        <div>IP rating</div><div>IP67</div>
        <div>Operating voltage Ub</div><div>250 VDC / 250 VAC</div>
        <h2>Classifications</h2>
        <div>ECLASS 14.0</div><div>27-44-01-02</div>
        <div>ETIM 9.0</div><div>EC001855</div>
        <div>UNSPSC 11</div><div>39121413</div>
        <h2>Digital Product Passport</h2>
        <div>Weight</div><div>17 g</div>
      </body></html>
    `;
    let openedSections: string[] = [];
    const connector = new BalluffConnector();
    const context = {
      manufacturer: {
        id: "balluff",
        canonicalName: "Balluff",
        shortName: "BAL",
        rateLimitMs: 0,
        officialBaseUrls: ["https://www.balluff.com/en-gb/products"],
        fallbackSources: [],
        fetchPolicy: { minContentLength: 0 }
      },
      http: {
        fetchText: async (url: string) => fetched(staticHtml, url),
        fetchTextViaPowerShell: async (url: string) => fetched(staticHtml, url)
      },
      runDir: "",
      documentsDir: "",
      downloadDocuments: true,
      saveDocuments: false,
      browserRenderer: {
        renderProductPageWithModalSequence: async (url: string, _recipe: unknown, sections: Array<{ label: string }>) => {
          openedSections = sections.map((section) => section.label);
          return {
            fetched: fetched(expandedHtml, url),
            networkTexts: [],
            networkDiagnostics: [],
            sectionFragments: sections.map((section) => ({ label: section.label, html: `<section>${section.label}</section>` }))
          };
        }
      },
      learnedEndpoints: { list: () => [], upsert: () => undefined },
      downloadDocument: async (doc: unknown) => doc,
      fallback: { scrape: async () => undefined }
    } as unknown as ScrapeContext;

    const result = await connector.scrape("BCC039H", context);

    expect(openedSections).not.toContain("Downloads");
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url.includes("id=113299"))).toBe(true);
  });

  it("opens only missing Balluff data modal sections once static sections are already parsed", async () => {
    const staticHtml = `
      <html><head>
        <link rel="canonical" href="https://www.balluff.com/en-gb/products/BCC039H" />
        <meta name="description" content="BCC039H - Double-ended cordsets - Cable: PUR black, 0.3 m, Operating voltage Ub: 250 VDC / 250 VAC, Rated current (40 C): 4.0 A, IP rating: IP67, Approval/Conformity: CE, cULus, WEEE" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BCC039H","sku":"BCC039H","mpn":"BCC039H"}
        </script>
      </head><body>
        <h1>BCC039H</h1>
        <h2>Key features</h2>
        <div>Connection 1</div><div>M12x1-Female, straight, 5-pin, A-coded</div>
        <div>Cable</div><div>PUR black, 0.3 m</div>
        <h2>Downloads</h2>
        <a href="https://publications.balluff.com/pdfengine/pdf?type=pdb&id=289970&con=en">Datasheet</a>
        <h2>Classifications</h2>
        <div>ECLASS 14.0</div><div>27-44-01-02</div>
        <div>ETIM 9.0</div><div>EC001855</div>
        <div>UNSPSC 11</div><div>39121413</div>
        <h2>Digital Product Passport</h2>
      </body></html>
    `;
    const passportHtml = `
      <html><head>
        <link rel="canonical" href="https://www.balluff.com/en-gb/products/BCC039H" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","name":"BCC039H","sku":"BCC039H","mpn":"BCC039H"}
        </script>
      </head><body>
        <h1>BCC039H</h1>
        <section><h2>Digital Product Passport</h2>
          <div><div class="col-span-2">Country of origin</div><div class="col-span-3">Hungary</div></div>
        </section>
      </body></html>
    `;
    let requestedLabels: string[] = [];
    const context = {
      manufacturer: {
        id: "balluff",
        canonicalName: "Balluff",
        shortName: "BAL",
        rateLimitMs: 0,
        officialBaseUrls: ["https://www.balluff.com/en-gb/products"],
        fallbackSources: [],
        fetchPolicy: { minContentLength: 0 },
        localizedUrlTemplates: []
      },
      http: {
        fetchText: async (url: string) => fetched(staticHtml, url),
        fetchTextViaPowerShell: async (url: string) => fetched(staticHtml, url)
      },
      runDir: "",
      documentsDir: "",
      browserRenderer: {
        renderProductPageWithModalSequence: async (url: string, _recipe: unknown, sections: Array<{ label: string }>) => {
          requestedLabels = sections.map((section) => section.label);
          return {
            fetched: fetched(passportHtml, url),
            networkTexts: [],
            networkDiagnostics: []
          };
        }
      },
      learnedEndpoints: { list: () => [], upsert: () => undefined },
      downloadDocument: async (doc: unknown) => doc,
      fallback: { scrape: async () => undefined }
    } as unknown as ScrapeContext;

    const result = await new BalluffConnector().scrape("BCC039H", context);

    expect(requestedLabels).toEqual(["Digital Product Passport"]);
    expect(result.attributes.some((attr) => attr.group === "Digital Product Passport" && attr.name === "Country of origin" && attr.value === "Hungary")).toBe(true);
  });

  it("rejects Balluff HTTP error pages even when the URL contains the catalog number", () => {
    const html = `
      <html><head><title>BCS00A0 Balluff</title></head><body>
        <h1>We could not find BCS00A0</h1>
        <div>Key features</div><div>Downloads</div><div>Classifications</div>
      </body></html>
    `;
    const result = parseBalluffProductPage("BCS00A0", { ...fetched(html, "https://www.balluff.com/en-gb/products/BCS00A0"), statusCode: 404 });

    expect(result.status).toBe("failed");
    expect(result.attributes).toHaveLength(0);
    expect(result.error).toContain("HTTP 404");
  });

  it("parses generic embedded product data and skips unrelated policy PDFs", () => {
    const html = `
      <html><head>
        <title>1SDA126387R1 - Distributor</title>
        <meta name="description" content="ABB padlock accessory" />
        <script type="application/ld+json">
          {"@context":"http://schema.org/","@type":"Product","name":"ACB ACCS PADLOCK DEVICE IN OPEN POSITION LEFT 4MMD FOR E2.3,E4.3,E6.3 ABB"}
        </script>
        <script>
          window.products = [{"Description":"ACB ACCS PADLOCK DEVICE","ProductCode":"1SDA126387R1"}];
        </script>
      </head><body>
        <h1>ACB ACCS PADLOCK DEVICE</h1>
        <a href="/Documents/Pdf/TermsConditions.pdf">Trading Terms & Conditions</a>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "abb",
      "1SDA126387R1",
      fetched(html, "https://www.ipd.com.au/ProductDisplay.aspx?Product=1SDA126387R1"),
      "distributor",
      "IPD distributor product page"
    );
    expect(result.status).toBe("partial");
    expect(result.documents).toHaveLength(0);
    expect(result.attributes.some((attr) => attr.name === "ProductCode" && attr.value === "1SDA126387R1")).toBe(true);
  });

  it("parses generic product images from structured data, meta tags, and product image elements", () => {
    const html = `
      <html><head>
        <title>ABC-123 - Eaton</title>
        <meta property="og:image" content="/assets/ABC-123-og.webp" />
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"Product","sku":"ABC-123","name":"ABC-123 breaker","image":["https://assets.example.com/ABC-123-main.jpg"]}
        </script>
      </head><body>
        <h1>ABC-123 breaker</h1>
        <img class="product-gallery-image" src="/media/ABC-123-side.png" alt="ABC-123 side view" />
        <table>
          <tr><th>Material</th><td>Steel</td></tr>
          <tr><th>Weight</th><td>1.2 kg</td></tr>
        </table>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "eaton",
      "ABC-123",
      fetched(html, "https://www.eaton.com/us/en-us/skuPage.ABC-123.html"),
      "official-fallback",
      "Eaton SKU page"
    );

    expect(result.status).toBe("partial");
    expect(result.normalized.weight).toBe("1.2 kg");
    expect(result.normalized.material).toBe("Steel");
    expect(result.localizedUrls?.de).toBe("https://www.eaton.com/de/de-de/skuPage.ABC-123.html");
    expect(result.documents.filter((doc) => doc.type === "image").map((doc) => doc.url)).toEqual([
      "https://assets.example.com/ABC-123-main.jpg",
      "https://www.eaton.com/assets/ABC-123-og.webp",
      "https://www.eaton.com/media/ABC-123-side.png"
    ]);
  });

  it("extracts registry-backed inline specs from an unseen manufacturer plain-text page", () => {
    const html = `
      <html><head><title>XYZ-777 enclosure</title></head><body>
        <h1>XYZ-777 field enclosure</h1>
        <p>XYZ-777</p>
        <p>
          Technical summary
          Housing material Glass-fiber reinforced polyester
          Enclosure protection IP66
          Power input 24 V DC
          Ambient temperature -25...+60 C
          Colour RAL 7035
        </p>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "unseen-maker",
      "XYZ-777",
      fetched(html, "https://example.test/products/XYZ-777"),
      "official-fallback",
      "Unseen manufacturer page"
    );

    expect(result.normalized.material).toBe("Glass-fiber reinforced polyester");
    expect(result.normalized.protection).toBe("IP66");
    expect(result.normalized.voltage).toBe("24 V DC");
    expect(result.normalized.color).toBe("RAL 7035");
    expect(result.attributes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ group: "Plain Text Specs", name: "Housing material", value: "Glass-fiber reinforced polyester" }),
        expect.objectContaining({ group: "Plain Text Specs", name: "Enclosure protection", value: "IP66" }),
        expect.objectContaining({ group: "Plain Text Specs", name: "Power input", value: "24 V DC" })
      ])
    );
  });

  it("extracts generic section-aware specs from card and grid layouts", () => {
    const html = `
      <html><head><title>PSU-24 module</title></head><body>
        <h1>PSU-24 module</h1>
        <p>Catalog PSU-24</p>
        <section class="product-tech-data">
          <h2>Electrical specifications</h2>
          <div class="spec-row"><span class="spec-name">Supply voltage [V]</span><span class="spec-value">24 DC</span></div>
          <div class="property"><div>Output current rating</div><div>500 mA</div></div>
          <div class="attribute"><span>Power dissipation</span><strong>1.8 W</strong></div>
        </section>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "unseen-maker",
      "PSU-24",
      fetched(html, "https://example.test/products/PSU-24"),
      "official-fallback",
      "Unseen manufacturer page"
    );

    expect(result.normalized.voltage).toBe("24 V DC");
    expect(result.normalized.current).toBe("500 mA");
    expect(result.attributes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ group: "Electrical specifications", name: "Supply voltage [V]", value: "24 V DC" }),
        expect.objectContaining({ group: "Electrical specifications", name: "Output current rating", value: "500 mA" }),
        expect.objectContaining({ group: "Electrical specifications", name: "Power dissipation", value: "1.8 W" })
      ])
    );
  });

  it("extracts generic section-aware specs from tab panels and accordion rows", () => {
    const html = `
      <html><head><title>IO-55 module</title></head><body>
        <h1>IO-55 module</h1>
        <p>IO-55</p>
        <div class="accordion technical-data">
          <div role="tabpanel" aria-label="Technical data">
            <div class="row"><div class="label">Current consumption max.</div><div class="value">55 mA</div></div>
            <div class="feature-row"><span>Operating temperature</span><span>-25...+70 C</span></div>
            <div class="download-row"><span class="label">Downloads</span><span class="value">Download</span></div>
          </div>
        </div>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "unseen-maker",
      "IO-55",
      fetched(html, "https://example.test/products/IO-55"),
      "official-fallback",
      "Unseen manufacturer page"
    );

    expect(result.normalized.operatingTemperatureMin).toBe("-25");
    expect(result.normalized.operatingTemperatureMax).toBe("70");
    expect(result.attributes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ group: "Technical data", name: "Current consumption max.", value: "55 mA" }),
        expect.objectContaining({ group: "Technical data", name: "Operating temperature", value: "-25...+70 C" })
      ])
    );
    expect(result.attributes.some((attr) => attr.name === "Downloads" && attr.value === "Download")).toBe(false);
  });

  it("does not treat a nested product header card as a loose colon pair", () => {
    const html = `
      <html><head><title>HDR-24 safety switch</title></head><body>
        <div class="product-card">
          <div class="identity"><h1>HDR-24</h1><div><span>Item number:</span><span>HDR-24</span></div></div>
          <div class="product-features"><h2>Product features</h2><p>Connector plug M12</p><button>Add to Cart</button><button>Add to watchlist</button></div>
        </div>
        <section class="technical-data"><h2>Technical data</h2><div><span>Rated voltage</span><span>24 V DC</span></div></section>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "unseen-maker",
      "HDR-24",
      fetched(html, "https://example.test/products/HDR-24"),
      "official-fallback",
      "Unseen manufacturer page"
    );

    expect(result.attributes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Item number", value: "HDR-24" }),
      expect.objectContaining({ name: "Rated voltage", value: "24 V DC" })
    ]));
    expect(result.attributes.some((attr) => /Add to Cart|Add to watchlist|Product features/.test(attr.value))).toBe(false);
  });

  it("does not turn a section's parent layout grid into an extra spec pair", () => {
    const html = `
      <html><head><title>GRID-24 safety switch</title></head><body>
        <section class="technical-data"><h2>Technical data</h2>
          <h3 id="ordering-heading">Ordering data</h3>
          <div class="spec-grid" aria-labelledby="ordering-heading">
            <div class="spec-row"><span>Rated voltage</span><span>24 V DC</span></div>
            <div class="spec-row"><span>Housing material</span><span>Glass-fibre reinforced thermoplastic</span></div>
            <div class="spec-row"><span>Weight</span><span>275 g</span></div>
          </div>
        </section>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "unseen-maker",
      "GRID-24",
      fetched(html, "https://example.test/products/GRID-24"),
      "official-fallback",
      "Unseen manufacturer page"
    );

    expect(result.attributes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Rated voltage", value: "24 V DC" }),
      expect.objectContaining({ name: "Housing material", value: "Glass-fibre reinforced thermoplastic" }),
      expect.objectContaining({ name: "Weight", value: "275 g" })
    ]));
    expect(result.attributes.some((attr) => /^Rated voltage\s*24 V DC/i.test(attr.name))).toBe(false);
    expect(result.attributes.some((attr) => attr.name === "Ordering data" && /Housing material.*Weight/i.test(attr.value))).toBe(false);
  });

  it("extracts generic page-wide specs from product tables, loose pairs, responsive cells, and JSON-LD properties", () => {
    const html = `
      <html><head><title>PRD-55 module</title>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "Product",
            "sku": "PRD-55",
            "name": "PRD-55 I/O module",
            "additionalProperty": [
              {"name": "Operating temperature", "value": "-20...+60", "unitText": "C"},
              {"name": "Protection rating", "value": "IP67"}
            ]
          }
        </script>
      </head><body>
        <h1>PRD-55 I/O module</h1>
        <section>
          <h2>Technical data</h2>
          <table>
            <tr><th>Article number</th><th>Rated voltage [V]</th><th>Current consumption</th><th>Housing material</th></tr>
            <tr><td>PRD-55</td><td>24 DC</td><td>55 mA</td><td>Polycarbonate</td></tr>
          </table>
        </section>
        <section>
          <h2>Mechanical data</h2>
          <div><span>Weight</span><span>120 g</span></div>
          <span id="mounting-label">Mounting type</span>
          <span aria-labelledby="mounting-label">DIN rail</span>
        </section>
        <table>
          <tr>
            <td data-label="Number of channels">4</td>
            <td data-label="Input type">AI, DI</td>
          </tr>
        </table>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "unseen-maker",
      "PRD-55",
      fetched(html, "https://example.test/products/PRD-55"),
      "official-fallback",
      "Unseen manufacturer page"
    );

    expect(result.normalized.voltage).toBe("24 V DC");
    expect(result.normalized.current).toBe("55 mA");
    expect(result.normalized.material).toBe("Polycarbonate");
    expect(result.normalized.weight).toBe("120 g (0.12 kg)");
    expect(result.normalized.protection).toBe("IP67");
    expect(result.normalized.operatingTemperatureMin).toBe("-20");
    expect(result.normalized.operatingTemperatureMax).toBe("60");
    expect(result.attributes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ group: "Technical data", name: "Rated voltage [V]", value: "24 V DC" }),
        expect.objectContaining({ group: "Mechanical data", name: "Weight", value: "120 g" }),
        expect.objectContaining({ group: "Mechanical data", name: "Mounting type", value: "DIN rail" }),
        expect.objectContaining({ group: "Product Table", name: "Number of channels", value: "4" }),
        expect.objectContaining({ group: "Structured Properties", name: "Protection rating", value: "IP67" })
      ])
    );
  });

  it("extracts matching variant specs from JSON-LD graphs without mixing sibling products", () => {
    const html = `
      <html><head><title>MOD-24 module family</title>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@graph": [
              {
                "@type": "ProductGroup",
                "name": "MOD I/O modules",
                "hasVariant": [
                  {
                    "@type": ["Product", "IndividualProduct"],
                    "sku": "MOD-24",
                    "name": "MOD-24 digital input module",
                    "additionalProperty": [
                      {"name": "Rated voltage", "value": "24", "unitText": "V DC"},
                      {"name": "Input channels", "value": "16"}
                    ],
                    "image": "/images/MOD-24.png"
                  },
                  {
                    "@type": "Product",
                    "sku": "MOD-120",
                    "additionalProperty": [
                      {"name": "Rated voltage", "value": "120", "unitText": "V AC"}
                    ]
                  }
                ]
              }
            ]
          }
        </script>
      </head><body><h1>MOD-24 digital input module</h1></body></html>
    `;
    const result = parseGenericProductPage(
      "unseen-maker",
      "MOD-24",
      fetched(html, "https://example.test/products/mod-family"),
      "official-fallback",
      "Unseen manufacturer page"
    );

    expect(result.normalized.voltage).toBe("24 V DC");
    expect(result.attributes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ group: "Structured Properties", name: "Rated voltage", value: "24 V DC" }),
        expect.objectContaining({ group: "Structured Properties", name: "Input channels", value: "16" })
      ])
    );
    expect(result.attributes.some((attr) => attr.value === "120 V AC")).toBe(false);
    expect(result.documents.some((doc) => doc.type === "image" && doc.url === "https://example.test/images/MOD-24.png")).toBe(true);
  });

  it("extracts generic product evidence from analytics data layers and schema quantitative values", () => {
    const html = `
      <html><head><title>DRV-480 servo drive</title>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "Product",
            "sku": "DRV-480",
            "subjectOf": {
              "@type": "DigitalDocument",
              "name": "DRV-480 technical datasheet",
              "encodingFormat": "application/pdf",
              "contentUrl": "/downloads/DRV-480-datasheet.pdf"
            },
            "additionalProperty": [
              {"name": "Rated power", "value": {"@type": "QuantitativeValue", "value": "1.5", "unitText": "kW"}},
              {"name": "Ambient temperature", "value": {"value": "-10...+50", "unitText": "C"}}
            ]
          }
        </script>
        <script>
          dataLayer.push({
            "event": "view_item",
            "ecommerce": {
              "items": [{
                "item_id": "DRV-480",
                "item_name": "DRV-480 servo drive",
                "item_brand": "ACME Drives",
                "item_category": "Servo drive",
                "technicalSpecs": [
                  {"propertyName": "Rated voltage", "propertyValue": "480", "unit": "V AC"},
                  {"propertyName": "Output current", "propertyValue": "4.2", "unit": "A"}
                ]
              }]
            }
          });
        </script>
      </head><body><h1>DRV-480 servo drive</h1></body></html>
    `;
    const result = parseGenericProductPage(
      "unseen-maker",
      "DRV-480",
      fetched(html, "https://example.test/products/DRV-480"),
      "official-fallback",
      "Unseen manufacturer page"
    );

    expect(result.normalized.voltage).toBe("480 V AC");
    expect(result.normalized.current).toBe("4.2 A");
    expect(result.normalized.operatingTemperatureMin).toBe("-10");
    expect(result.normalized.operatingTemperatureMax).toBe("50");
    expect(result.attributes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ group: "Embedded State", name: "Rated voltage", value: "480 V AC" }),
        expect.objectContaining({ group: "Embedded State", name: "Output current", value: "4.2 A" }),
        expect.objectContaining({ group: "Structured Properties", name: "Rated power", value: "1.5 kW" }),
        expect.objectContaining({ group: "Structured Properties", name: "Ambient temperature", value: "-10...+50 C" })
      ])
    );
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url === "https://example.test/downloads/DRV-480-datasheet.pdf")).toBe(true);
  });

  it("extracts generic schema.org microdata and RDFa PropertyValue specs", () => {
    const html = `
      <html><head><title>SNS-24 sensor</title></head><body>
        <h1>SNS-24 sensor</h1>
        <section>
          <h2>Electrical data</h2>
          <div itemprop="additionalProperty" itemscope itemtype="https://schema.org/PropertyValue">
            <span itemprop="name">Rated voltage</span>
            <meta itemprop="value" content="24" />
            <meta itemprop="unitText" content="V DC" />
          </div>
          <div itemscope itemtype="https://schema.org/PropertyValue">
            <span itemprop="name">Current consumption</span>
            <span itemprop="value">80</span>
            <span itemprop="unitText">mA</span>
          </div>
        </section>
        <section>
          <h2>Mechanical data</h2>
          <div typeof="PropertyValue">
            <span property="name">Housing material</span>
            <span property="value">stainless steel</span>
          </div>
          <div typeof="schema:PropertyValue">
            <span property="name">Ambient temperature</span>
            <span property="value">-25...+70</span>
            <span property="unitText">C</span>
          </div>
        </section>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "unseen-maker",
      "SNS-24",
      fetched(html, "https://example.test/products/SNS-24"),
      "official-fallback",
      "Unseen manufacturer page"
    );

    expect(result.normalized.voltage).toBe("24 V DC");
    expect(result.normalized.current).toBe("80 mA");
    expect(result.normalized.material).toBe("stainless steel");
    expect(result.normalized.operatingTemperatureMin).toBe("-25");
    expect(result.normalized.operatingTemperatureMax).toBe("70");
    expect(result.attributes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ group: "Electrical data", name: "Rated voltage", value: "24 V DC" }),
        expect.objectContaining({ group: "Electrical data", name: "Current consumption", value: "80 mA" }),
        expect.objectContaining({ group: "Mechanical data", name: "Housing material", value: "stainless steel" })
      ])
    );
  });

  it("uses manufacturer-configured embedded table names in the generic parser", () => {
    const html = `
      <html><head><title>ABC-123 custom product</title></head><body>
        <h1>ABC-123 custom product</h1>
        <script>
          window.customProductRows = [
            ["Catalog", "Material", "Weight"],
            ["ABC-123", "Steel", "1.2 kg"],
            ["ZZZ-999", "Plastic", "2 kg"]
          ];
          window.customResourceRows = [
            ["Document Name", "Document URL"],
            ["Datasheet", "/downloads/ABC-123-datasheet.pdf"]
          ];
        </script>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "eaton",
      "ABC-123",
      fetched(html, "https://example.test/products/ABC-123"),
      "official-fallback",
      "custom",
      {
        extractionPolicy: {
          embeddedProductTableNames: ["customProductRows"],
          embeddedResourceTableNames: ["customResourceRows"]
        }
      }
    );

    expect(result.attributes.some((attr) => attr.group === "Embedded Product Table" && attr.name === "Material" && attr.value === "Steel")).toBe(true);
    expect(result.attributes.some((attr) => attr.value === "Plastic")).toBe(false);
    expect(result.normalized.weight).toBe("1.2 kg");
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url === "https://example.test/downloads/ABC-123-datasheet.pdf")).toBe(true);
  });

  it("ranks target-scoped, registry-known specs before applying a small raw attribute budget", () => {
    const html = `
      <html><head><title>ABC-123 product</title></head><body>
        <h1>ABC-123 product</h1>
        <table><tbody>
          <tr><th>Catalog number</th><td>ABC-123</td></tr>
          <tr><th>Weight</th><td>1.2 kg</td></tr>
          <tr><th>Dimensions</th><td>100 x 40 x 20 mm</td></tr>
        </tbody></table>
        <dl><dt>Marketing claim</dt><dd>Available worldwide</dd></dl>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "custom",
      "ABC-123",
      fetched(html, "https://example.test/products/ABC-123"),
      "official",
      "budget-test",
      { extractionPolicy: { maxRawAttributes: 2 } }
    );
    expect(result.attributes).toHaveLength(2);
    expect(result.attributes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Weight", value: "1.2 kg" }),
      expect.objectContaining({ name: "Dimensions", value: "100 x 40 x 20 mm" })
    ]));
  });

  it("admits a multilingual ontology-known embedded JSON key without adding another English keyword", () => {
    const html = `
      <html><head><title>ABC-123 product</title></head><body>
        <h1>ABC-123 product</h1>
        <script type="application/json">{"technicalData":{"Bemessungsstrom":"16 A"}}</script>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "custom",
      "ABC-123",
      fetched(html, "https://example.test/products/ABC-123"),
      "official",
      "ontology-dynamic-key"
    );
    expect(result.attributes).toContainEqual(expect.objectContaining({ name: "Bemessungsstrom", value: "16 A" }));
  });

  it("keeps the real product photo and rejects schematics, dimension drawings and CAD previews", () => {
    const html = `
      <html><head>
        <title>ABC-123 - Eaton</title>
      </head><body>
        <h1>ABC-123 circuit breaker</h1>
        <img class="product-gallery-image" src="/media/ABC-123-side.png" alt="ABC-123 circuit breaker side view" />
        <img src="/media/ABC-123-wiring-diagram.png" alt="Wiring diagram" />
        <img src="/media/ABC-123-dim.png" alt="Dimension drawing" />
        <img src="/cad/ABC-123-preview.png" alt="CAD model" />
      </body></html>
    `;
    const result = parseGenericProductPage(
      "eaton",
      "ABC-123",
      fetched(html, "https://www.eaton.com/us/en-us/skuPage.ABC-123.html"),
      "official-fallback",
      "Eaton SKU page"
    );
    const imageUrls = result.documents.filter((doc) => doc.type === "image").map((doc) => doc.url);
    expect(imageUrls).toContain("https://www.eaton.com/media/ABC-123-side.png");
    expect(imageUrls.some((url) => /diagram|dim\.png|\/cad\//i.test(url))).toBe(false);
  });

  it("parses Phoenix Contact reader inline technical data as source-backed specs", () => {
    const markdown = `
      # MKDS 1,5/ 2-5,08 - PCB terminal block - 1715721 | Phoenix Contact
      URL Source: http://www.phoenixcontact.com/product/1715721
      Printed circuit board terminal, nominal current: 17.5 A, rated voltage (III/2): 400 V, nominal cross section: 1.5 mm 2, number of positions per row: 2, product range: MKDS 1,5, pitch: 5.08 mm, connection method: Screw connection with tension sleeve, color: green.
      ## Product details
      - [x] Technical data
      Product type Printed circuit board terminal Product family MKDS 1,5 Product line COMBICON Terminals S Type PC terminal block can be aligned Number of positions 2 Pitch 5.08 mm
      Electrical properties Properties Nominal current I N 17.5 A Nominal voltage U N 400 V Rated voltage (III/3)250 V Rated voltage (III/2)400 V
      Commercial data Item number 1715721 GTIN 4017918024192 Weight per piece (excluding packing)2.74 g Customs tariff number 85369010 Country of origin DE
      Classifications ECLASS-13.0 27460101 ETIM 10.0 EC002643 UNSPSC 21.0 39121400
    `;
    const result = parseGenericProductPage(
      "phoenix",
      "1715721",
      fetched(markdown, "https://r.jina.ai/http://www.phoenixcontact.com/product/1715721"),
      "official-fallback",
      "Phoenix Contact product page"
    );

    expect(result.attributes.some((attr) => attr.name === "Product type" && attr.value === "Printed circuit board terminal")).toBe(true);
    expect(result.attributes.some((attr) => /^nominal current$/i.test(attr.name) && attr.value === "17.5 A")).toBe(true);
    expect(result.attributes.some((attr) => /^rated voltage \(III\/2\)$/i.test(attr.name) && attr.value === "400 V")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "ECLASS-13.0" && attr.value === "27460101")).toBe(true);
    expect(result.normalized.current).toBe("17.5 A");
    expect(result.normalized.voltage).toBe("400 V");
    expect(result.normalized.weight).toContain("2.74 g");
  });

  it("parses Phoenix Contact marker-card dimensions and material from reader text", () => {
    const markdown = `
      # SK 5,08/3,8:FORTL.ZAHLEN - Marker card - 0804293 | Phoenix Contact
      URL Source: http://www.phoenixcontact.com/product/0804293
      Product properties Product type Terminal marker Pitch 5.08 mm Marking Number of individual labels 12
      Dimensions Width 50 mm Height 3.8 mm Depth 0.075 mm Pitch 5.08 mm Text field Text field width 5.08 mm Text field height 3.8 mm
      Material specifications Foil strength 53 um Adhesive strength 20 um Adhesive Acrylic Color white (RAL 9010) Material Polyester Base element material Polyester Components free from silicone and halogen
      Commercial data Item number 0804293 Weight per piece (excluding packing)0.81 g Customs tariff number 49119900 Country of origin DE
      Classifications ECLASS-13.0 27281101 ETIM 10.0 EC000761 UNSPSC 21.0 39131500
    `;
    const result = parseGenericProductPage(
      "phoenix",
      "0804293",
      fetched(markdown, "https://r.jina.ai/http://www.phoenixcontact.com/product/0804293"),
      "official-fallback",
      "Phoenix Contact product page"
    );

    expect(result.attributes.some((attr) => attr.name === "Product type" && attr.value === "Terminal marker")).toBe(true);
    expect(result.normalized.dimensions).toBe("3.8 x 50 x 0.075 mm");
    expect(result.normalized.material).toBe("Polyester");
    expect(result.normalized.color).toBe("white (RAL 9010)");
    expect(result.normalized.weight).toContain("0.81 g");
  });

  it("parses generic Next-style embedded state and document URLs", () => {
    const html = `
      <html><head>
        <script id="__NEXT_DATA__" type="application/json">
          {
            "props": {
              "pageProps": {
                "product": {
                  "sku": "ABC-123",
                  "name": "ABC-123 enclosure",
                  "attributes": [
                    {"label": "Material", "value": "Steel"},
                    {"label": "Product Weight", "value": "1.2 kg"}
                  ],
                  "downloads": [
                    {"title": "ABC-123 datasheet", "url": "/downloads/ABC-123-datasheet.pdf"}
                  ]
                }
              }
            }
          }
        </script>
      </head><body><h1>ABC-123</h1></body></html>
    `;
    const result = parseGenericProductPage(
      "eaton",
      "ABC-123",
      fetched(html, "https://example.test/products/ABC-123"),
      "official-fallback",
      "fixture"
    );

    expect(result.attributes.some((attr) => attr.group === "Next Data" && attr.name === "Material" && attr.value === "Steel")).toBe(true);
    expect(result.normalized.weight).toBe("1.2 kg");
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url === "https://example.test/downloads/ABC-123-datasheet.pdf")).toBe(true);
  });

  it("promotes readable markdown document links into generic fallback documents", () => {
    const markdown = `
Title: 6ES7193-6BP00-0DA0 | Siemens Industry Mall
URL Source: https://mall.industry.siemens.com/mall/en/WW/Catalog/Product?mlfb=6ES7193-6BP00-0DA0
# 6ES7193-6BP00-0DA0
SIMATIC ET 200SP, BaseUnit BU15-P16+A0+2D
Article Number: 6ES7193-6BP00-0DA0
[Download product data sheet](https | //mall.industry.siemens.com/teddatasheet/?format=PDF&mlfbs=6ES7193-6BP00-0DA0&language=en&caller=SiePortal)
    `;
    const result = parseGenericProductPage(
      "siemens",
      "6ES7193-6BP00-0DA0",
      fetched(markdown, "https://r.jina.ai/http://mall.industry.siemens.com/mall/en/WW/Catalog/Product?mlfb=6ES7193-6BP00-0DA0"),
      "official-fallback",
      "reader-fallback"
    );

    const datasheet = result.documents.find((doc) => doc.type === "datasheet");
    expect(datasheet).toMatchObject({
      label: "Download product data sheet",
      sourceType: "official-fallback"
    });
    expect(datasheet?.url).toBe("https://mall.industry.siemens.com/teddatasheet/?format=PDF&mlfbs=6ES7193-6BP00-0DA0&language=en&caller=SiePortal");
    expect(result.attributes.some((attr) => /\[Download product data sheet\]/i.test(`${attr.name} ${attr.value}`))).toBe(false);
  });

  it("parses generic escaped Next flight product properties and extensionless product images", () => {
    const html = `
      <html><head>
        <meta property="og:image" content="https://products.schmersal.com/api/og?type=product&slug=abc&locale=en-US" />
        <script>
          self.__next_f.push([1,"{\\"translatedName\\":\\"Electrical data\\",\\"properties\\":[{\\"groupName\\":\\"Rated operating voltage\\",\\"values\\":[\\"24\\"],\\"unit\\":\\"VDC\\"},{\\"groupName\\":\\"Operating current\\",\\"values\\":[\\"800\\"],\\"unit\\":\\"mA\\"},{\\"groupName\\":\\"Certificates\\",\\"values\\":[\\"UKCA\\",\\"cULus\\"],\\"unit\\":null}]}"]);
        </script>
      </head><body><h1>AZM300B-ST-1P2P-A</h1></body></html>
    `;
    const result = parseGenericProductPage(
      "schmersal",
      "AZM300B-ST-1P2P-A",
      fetched(html, "https://products.schmersal.com/en_US/azm300b-st-1p2p-a-103001423"),
      "official-fallback",
      "fixture"
    );

    expect(result.normalized.voltage).toBe("24 V DC");
    expect(result.normalized.current).toBe("800 mA");
    expect(result.normalized.certificates).toContain("UKCA");
    expect(result.normalized.certificates).toContain("cULus");
    expect(result.documents.some((doc) => doc.type === "image" && doc.url.includes("/api/og?type=product"))).toBe(true);
  });

  it("classifies product download links with generic PDF file parameters as datasheets", () => {
    const html = `
      <html><body>
        <h1>TK PS 2518-11-m</h1>
        <a title="Download PDF" href="/industrial-housing/with-/-without-metric-knock-outs.download?file=10590801.pdf&uri=%2Fp%2F10590801.pdf">PDF</a>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "spelsberg",
      "TK PS 2518-11-m",
      fetched(html, "https://www.spelsberg.com/industrial-housing/with-/-without-metric-knock-outs/10590801/"),
      "official-fallback",
      "fixture"
    );

    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url.includes("10590801.pdf"))).toBe(true);
  });

  it("adds Spelsberg datasheet evidence from the official product finder article number", async () => {
    const detailHtml = `<html><body><h1>KVR M50</h1><p>Cable gland, polyamide, grey.</p></body></html>`;
    const context = {
      manufacturer: {
        id: "spelsberg",
        canonicalName: "Spelsberg",
        shortName: "SPE",
        rateLimitMs: 0,
        officialBaseUrls: ["https://www.spelsberg.com", "https://www.spelsberg.de"],
        localizedUrlTemplates: [],
        fallbackSources: []
      },
      http: {
        fetchText: async (url: string, init?: { method?: string }) => {
          if (init?.method === "POST") {
            return fetched(JSON.stringify({
              hits: [{
                artnr: "24745001",
                name: "KVR M50",
                produktart: "Cable gland",
                agtext: "Cable gland, IP68/IP69, polyamide, grey",
                abmessungen: "60 x 60 x 63 mm",
                url: "/accessories/spelsberg-general-accessories/24745001/",
                image: "/media/kvr-m50.jpg",
                MATERIAL: "Polyamide",
                EANMINVME: "4013902858095",
                ETIMKLASSE: "EC000441"
              }]
            }), url);
          }
          return fetched(detailHtml, url);
        }
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: {
        scrape: async () => undefined
      }
    } as unknown as ScrapeContext;

    const result = await new SpelsbergConnector().scrape("KVR M50", context);

    expect(result.productUrl).toBe("https://www.spelsberg.com/accessories/spelsberg-general-accessories/24745001/");
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url === "https://www.spelsberg.com/p/24745001.pdf")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "image" && doc.url === "https://www.spelsberg.com/media/kvr-m50.jpg")).toBe(true);
    expect(result.normalized.dimensions).toContain("60 x 60 x 63 mm");
    expect(result.normalized.material).toContain("Polyamide");
  });

  it("keeps Spelsberg exact-product datasheet and image, and uses base-unit material over accessory material", async () => {
    const context = {
      manufacturer: {
        id: "spelsberg", canonicalName: "Spelsberg", shortName: "SPE", rateLimitMs: 0,
        officialBaseUrls: ["https://www.spelsberg.com"], localizedUrlTemplates: [], fallbackSources: []
      },
      http: {
        fetchText: async (_url: string, init?: { method?: string }) => init?.method === "POST"
          ? fetched(JSON.stringify({ hits: [{
              artnr: "20003401", name: "TG BCS 3 LED", produktart: "E-Bike charging station",
              url: "/e-bike-charging-stations/with-schuko-sockets/20003401/", image: "/media/20003401.jpg",
              MATERIAL: "Stainless steel V2A", abmessungen: "202 x 152 x 110 mm"
            }] }), "https://algolia.example/query")
          : fetched(`<html><body><h1>TG BCS 3 LED</h1>
              <article class="productview__item"><span id="description"></span><div class="artikeltext"><p>with LED lighting</p><p>equipped with:</p><ul><li>3 x SCHUKO plug socket (on front), 230V</li></ul></div></article>
              <p>Accessory weather cover, Material: Stainless steel V2A</p>
              <table><tr><th>Base unit material</th><td>Polycarbonate</td></tr></table>
              <a href="/p/20003401.pdf">Data Sheet (20003401.pdf)</a>
              <a href="/media/accessory.jpg">Accessory image</a>
              <a href="/p/20003001.pdf">Sibling data sheet</a></body></html>`, _url)
      },
      runDir: "", documentsDir: "", downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: { scrape: async () => undefined }
    } as unknown as ScrapeContext;
    const result = await new SpelsbergConnector().scrape("20003401", context);
    expect(result.normalized.material).toBe("Polycarbonate");
    expect(result.normalized.voltage).toBe("230 V");
    expect(result.documents.filter((document) => document.type === "datasheet").map((document) => document.url)).toEqual([
      "https://www.spelsberg.com/p/20003401.pdf"
    ]);
    expect(result.documents.filter((document) => document.type === "image").map((document) => document.url)).toEqual([
      "https://www.spelsberg.com/media/20003401.jpg"
    ]);
  });

  it("uses a complete exact Spelsberg product-finder record without a slower second PDP request", async () => {
    let requests = 0;
    const context = {
      manufacturer: {
        id: "spelsberg", canonicalName: "Spelsberg", shortName: "SPE", rateLimitMs: 0,
        officialBaseUrls: ["https://www.spelsberg.com"], localizedUrlTemplates: [], fallbackSources: []
      },
      http: {
        fetchText: async (_url: string, init?: { method?: string }) => {
          requests++;
          if (init?.method !== "POST") throw new Error("complete structured hit should not fetch a second product page");
          return fetched(JSON.stringify({ hits: [{
            artnr: "20003401", name: "TG BCS 3 LED", produktart: "E-Bike charging station",
            url: "//www.spelsberg.com/p/20003401", image: "_pim_images/20003401/product.jpg",
            abmessungen: "202 x 152 x 110 mm", SCHUTZART: "IP44", GEW: "0.811",
            MATERIAL: ["Polycarbonate", "Polycarbonate", "Polyurethane"],
            ANZSCHUKO230VF: "3", BEMISOLATIONSSPANAC: 400
          }] }), "https://algolia.example/query");
        }
      },
      runDir: "", documentsDir: "", downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: { scrape: async () => undefined }
    } as unknown as ScrapeContext;
    const result = await new SpelsbergConnector().scrape("20003401", context);
    expect(requests).toBe(1);
    expect(result.productUrl).toBe("https://www.spelsberg.com/p/20003401");
    expect(result.normalized.voltage).toBe("230 V");
    expect(result.normalized.material).toBe("Polycarbonate");
    expect(result.documents.map((document) => document.type)).toEqual(["datasheet", "image"]);
  });

  it("does not treat image dimensions metadata as product dimensions or images", () => {
    const html = `
      <html><head>
        <title>BPZ:VSG519K15-5</title>
        <meta property="og:image" content="/products/BPZ-VSG519K15-5.webp" />
        <meta property="og:image:width" content="300" />
        <meta property="og:image:height" content="300" />
      </head><body>
        <h1>BPZ:VSG519K15-5</h1>
        <p>SKU: BPZ:VSG519K15-5</p>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "siemens",
      "BPZ:VSG519K15-5",
      fetched(html, "https://example.test/product"),
      "distributor",
      "test"
    );

    expect(result.documents.filter((doc) => doc.type === "image").map((doc) => doc.url)).toEqual([
      "https://example.test/products/BPZ-VSG519K15-5.webp"
    ]);
    expect(result.normalized.dimensions).toBeUndefined();
  });

  it("skips generic favicon, menu, and footer illustration images", () => {
    const html = `
      <html><head>
        <title>1SDA126387R1 - Product</title>
        <meta property="og:image" content="/cropped-ABB-favicon-270x270.png" />
      </head><body>
        <h1>1SDA126387R1</h1>
        <img src="/mobile_menu.svg" alt="menu" />
        <img src="/assets/illustration-footer.svg" alt="footer" />
        <img class="product-gallery-image" src="/images/1SDA126387R1-product.png" alt="1SDA126387R1" />
      </body></html>
    `;
    const result = parseGenericProductPage("abb", "1SDA126387R1", fetched(html, "https://example.test/product"), "distributor", "test");

    expect(result.documents.filter((doc) => doc.type === "image").map((doc) => doc.url)).toEqual([
      "https://example.test/images/1SDA126387R1-product.png"
    ]);
  });

  it("parses nVent data-row-data specs without Drupal settings noise or related accessory images", () => {
    const rowData = JSON.stringify([
      { value: "16084", label: "Article Number" },
      { value: "12in", label: "Height", measuresys: "imperial", attributeId: "height_imperial" },
      { value: "12in", label: "Width", measuresys: "imperial", attributeId: "width_imperial" },
      { value: "6in", label: "Depth", measuresys: "imperial", attributeId: "depth_imperial" },
      { value: "Mild Steel", label: "Material", attributeId: "material" },
      { value: "12lb", label: "Weight", measuresys: "imperial", attributeId: "weight_imperial" }
    ]).replaceAll('"', "&quot;");
    const html = `
      <html><head>
        <meta property="og:image" content="/share/A12126T1PP.webp" />
        <script type="application/json" data-drupal-selector="drupal-settings-json">
          {"dataLayer":{"languages":{"neutral":{"weight":-10},"en":{"weight":-9}}}}
        </script>
      </head><body>
        <h1>Hinged-Cover with Perforated Panel Type 1, 12.00x12.00x6.00, Gray, Steel</h1>
        <div>Catalog#: A12126T1PP</div>
        <h2>Industry Standards</h2>
        <div>UL 50, 50E Listed; Type 1; File No. E27567</div>
        <div>NEMA/EEMAC Type 1 IEC 60529, IP30</div>
        <img src="/images/main-product.png" alt="T1LockPerfPanelEnclPair Product Photo" />
        <section>
          <h3>Features</h3>
          <div><ul>
            <li>Door has key lock quarter-turn latch; two keys included</li>
            <li>Includes removable, 16-gauge, ANSI 61 gray, perforated panel</li>
          </ul></div>
        </section>
        <section><h3>Bulletin Number</h3><div>A1PP</div></section>
        <div data-row-data="${rowData}"></div>
        <section>
          <h2>Related Accessories</h2>
          <img src="/images/accessory.png" alt="Hol-Sealers Non-Metallic Hole Seals; Photo Render; ASPB05075NM" />
        </section>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "nvent",
      "A12126T1PP",
      fetched(html, "https://www.nvent.com/en-us/hoffman/products/enca12126t1pp"),
      "official-fallback",
      "nVent fixture"
    );

    expect(result.normalized.weight).toBe("12lb (5.44 kg)");
    expect(result.normalized.dimensions).toBe("12 x 12 x 6 in (304.8 x 304.8 x 152.4 mm)");
    expect(result.normalized.material).toBe("Mild Steel");
    expect(result.normalized.protection).toContain("IP30");
    expect(result.attributes.some((attr) => attr.group === "Identity" && attr.name === "Catalog Number" && attr.value === "A12126T1PP")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "Features" && attr.name === "Feature" && attr.value.includes("quarter-turn latch"))).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "Industry Standards" && attr.value.includes("UL 50"))).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Bulletin Number" && attr.value === "A1PP")).toBe(true);
    expect(result.attributes.some((attr) => attr.value === "-10")).toBe(false);
    expect(result.attributes.some((attr) => /^<noscript|^<title/i.test(attr.name))).toBe(false);
    expect(result.attributes.some((attr) => /^"description"$/i.test(attr.name))).toBe(false);
    expect(result.documents.filter((doc) => doc.type === "image").map((doc) => doc.url)).toEqual([
      "https://www.nvent.com/share/A12126T1PP.webp",
      "https://www.nvent.com/images/main-product.png"
    ]);
  });

  it("keeps nVent hero images when the same URL appears in meta and DOM", () => {
    const html = `
      <html><head>
        <meta property="og:image" content="/sites/default/files/styles/product_and_sku_image_582x334_no_crop/public/dam/u3esjx4y5p/dah4002b_electricheater_m_sq.png.webp?itok=VHT_YPJ6" />
      </head><body>
        <h1>Electric Heater, 115VAC 400W, 7.50x4.25x4.38 inch, Brushed, Aluminum</h1>
        <div>Catalog#: DAH4001B</div>
        <div class="product-hero__main-box">
          <div class="product-hero__image product-hero__zoom">
            <img class="img" src="/sites/default/files/styles/product_and_sku_image_582x334_no_crop/public/dam/u3esjx4y5p/dah4002b_electricheater_m_sq.png.webp?itok=VHT_YPJ6" alt="Dah4002B Electric Heaters D85 26074" />
          </div>
        </div>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "nvent",
      "DAH4001B",
      fetched(html, "https://www.nvent.com/en-us/hoffman/products/encdah4001b"),
      "official-fallback",
      "nVent hero image fixture"
    );

    expect(result.documents.filter((doc) => doc.type === "image").map((doc) => doc.url)).toEqual([
      "https://www.nvent.com/sites/default/files/styles/product_and_sku_image_582x334_no_crop/public/dam/u3esjx4y5p/dah4002b_electricheater_m_sq.png.webp?itok=VHT_YPJ6"
    ]);
  });

  it("keeps nVent product gallery images with generic alt text", () => {
    const html = `
      <html><body>
        <h1>Busbar With FASTON Connections</h1>
        <div>Catalog#: 69001-073</div>
        <div class="product-gallery__main">
          <div class="carousel__main-wrapper">
            <img class="img" src="/sites/default/files/styles/product_and_sku_image_582x334_no_crop/public/dam/gyl30p4k6n/00097008_0.png.webp?itok=mFJL_vtY" alt="busbar" title="busbar" />
          </div>
        </div>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "nvent",
      "69001-073",
      fetched(html, "https://www.nvent.com/en-us/schroff/products/enc69001-073"),
      "official-fallback",
      "nVent gallery image fixture"
    );

    expect(result.documents.some((doc) => doc.type === "image" && doc.url.includes("00097008_0.png.webp"))).toBe(true);
  });

  it("derives nVent fallback specs from title and description when structured rows are absent", () => {
    const html = `
      <html><head>
        <meta name="description" content="Electric enclosure heater with aluminum housing and brushed finish." />
      </head><body>
        <h1>Electric Heater, 115VAC 400W, 7.50x4.25x4.38 inch, Brushed, Aluminum</h1>
        <div>Catalog#: DAH4001B</div>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "nvent",
      "DAH4001B",
      fetched(html, "https://www.nvent.com/en-us/hoffman/products/encdah4001b"),
      "official-fallback",
      "nVent title fallback fixture"
    );

    expect(result.normalized.voltage).toBe("115 V AC");
    expect(result.normalized.dimensions).toBe("7.50 x 4.25 x 4.38 inch (190.5 x 107.95 x 111.25 mm)");
    expect(result.normalized.material).toBe("Aluminum");
    expect(result.normalized.finish).toBe("Brushed");
    expect(result.attributes.some((attr) => attr.group === "Title/Description Inference" && attr.name === "Power" && attr.value === "400W")).toBe(true);
  });

  it("captures nVent certification, declaration, and compliance sections as product attributes", () => {
    const html = `
      <html><body>
        <h1>Self-Regulating Heating Cable</h1>
        <div>Catalog#: 10BTV1-CR</div>
        <h2>Certifications</h2>
        <div>UL 2269</div>
        <div>CSA C22.2 No. 18.2</div>
        <h2>Declarations</h2>
        <div>nVent RoHS Declaration</div>
        <h2>Compliance</h2>
        <div>REACH; WEEE</div>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "nvent",
      "10BTV1-CR",
      fetched(html, "https://www.chemelex.com/en-us/raychem/products/btv-self-regulating-heating-cable"),
      "official-fallback",
      "nVent compliance fixture"
    );

    expect(result.attributes.some((attr) => attr.group === "Certifications" && attr.name === "Certification" && attr.value === "UL 2269")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "Declarations" && attr.name === "Declaration" && attr.value === "nVent RoHS Declaration")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "Compliance" && attr.name === "Compliance" && attr.value === "REACH; WEEE")).toBe(true);
    expect(result.normalized.certificates).toContain("UL");
    expect(result.normalized.certificates).toContain("CSA");
    expect(result.normalized.certificates).toContain("RoHS");
    expect(result.normalized.certificates).toContain("REACH");
    expect(result.normalized.certificates).toContain("WEEE");
  });

  it("parses the matching row from nVent product family data-row-data tables", () => {
    const rowData = JSON.stringify([
      {
        sku: "<a href='/en-us/hoffman/products/encdah4001b'>DAH4001B</a>",
        height_imperial: "7.5in",
        width_imperial: "4.25in",
        depth_imperial: "4.38in",
        nominal_voltage: "115V",
        max_current: "3.72A",
        material: "Aluminum",
        finish: "Brushed",
        weight_imperial: "2.5lb"
      },
      {
        sku: "<a href='/en-us/hoffman/products/encdah8001b'>DAH8001B</a>",
        nominal_voltage: "230V",
        max_current: "9.9A",
        weight_imperial: "9.9lb"
      }
    ]).replaceAll('"', "&quot;");
    const html = `
      <html><body>
        <h1>Electric Heaters, DAH</h1>
        <div data-row-data="${rowData}"></div>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "nvent",
      "DAH4001B",
      fetched(html, "https://www.nvent.com/en-us/hoffman/products/electric-heaters-dah-0"),
      "official-fallback",
      "nVent family fixture"
    );

    expect(result.normalized.dimensions).toBe("7.5 x 4.25 x 4.38 in (190.5 x 107.95 x 111.25 mm)");
    expect(result.normalized.voltage).toBe("115 V");
    expect(result.normalized.current).toBe("3.72 A");
    expect(result.normalized.weight).toBe("2.5lb (1.13 kg)");
    expect(result.attributes.some((attr) => attr.value === "230V")).toBe(false);
  });

  it("parses nVent CADDY data-row measurements with measure-system units", () => {
    const rowData = JSON.stringify([
      { value: "Steel", label: "Material", measuresys: null, attributeId: "material" },
      { value: "Pregalvanized;Powder Coated", label: "Finish", measuresys: null, attributeId: "finish" },
      { value: "Black", label: "Color", measuresys: null, attributeId: "color" },
      { value: "2", label: "Height (H)", measuresys: "imperial", attributeId: "height_imperial_range" },
      { value: "50", label: "Height (H)", measuresys: "metric", attributeId: "height_metric_range" },
      { value: "12", label: "Width (W)", measuresys: "imperial", attributeId: "width_imperial_range" },
      { value: "300", label: "Width (W)", measuresys: "metric", attributeId: "width_metric_range" },
      { value: "118", label: "Length (L)", measuresys: "imperial", attributeId: "length_imperial" },
      { value: "3", label: "Length (L)", measuresys: "metric", attributeId: "length_metric" },
      { value: "14 lb", label: "Unit Weight", measuresys: "imperial", attributeId: "unit_weight_imperial" },
      { label: "EAN", value: "0784805130765" }
    ]).replaceAll('"', "&quot;");
    const html = `
      <html><body>
        <h1>Wire Basket Tray Shaped Wire 2"X12"X118", Black, Pregalvanized</h1>
        <div>Catalog#: WBT2X12SBA</div>
        <div data-row-data="${rowData}"></div>
        <p>nVent CADDY Adjustable Depth Multi-Gang Masonry Open Back Box</p>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "nvent",
      "WBT2X12SBA",
      fetched(html, "https://www.nvent.com/en-us/caddy/products/efswbt2x12sba"),
      "official-fallback",
      "nVent CADDY fixture"
    );

    expect(result.normalized.dimensions).toBe("2 x 12 x 118 in (50.8 x 304.8 x 2997.2 mm)");
    expect(result.normalized.weight).toBe("14 lb (6.35 kg)");
    expect(result.normalized.material).toBe("Steel");
    expect(result.normalized.finish).toBe("Pregalvanized;Powder Coated");
    expect(result.normalized.color).toBe("Black");
    expect(result.attributes.some((attr) => attr.name === "Length (L)" && attr.value === "118in")).toBe(true);
  });

  it("uses nVent resource row context to keep catalog and declaration documents", () => {
    const html = `
      <html><body>
        <h1>Busbar With FASTON Connections</h1>
        <div>Catalog#: 69001-073</div>
        <div data-row-data="${JSON.stringify([{ value: "Busbar", label: "Product Type" }]).replaceAll('"', "&quot;")}"></div>
        <section class="resources">
          <div class="resource"><h3>Catalog</h3><span>Connector 2.91 MB English</span><a href="/sites/default/files/dam/zitr7zavwy/zitr7zavwy.pdf"><svg></svg></a></div>
          <div class="resource"><h3>Declarations</h3><span>nVent RoHS SCHROFF 125.04 KB English</span><a href="/sites/default/files/dam/yuk9ejwiwl/nvent-rohs-declaration-_schroff.pdf"><svg></svg></a></div>
        </section>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "nvent",
      "69001-073",
      fetched(html, "https://www.nvent.com/en-us/schroff/products/enc69001-073"),
      "official-fallback",
      "nVent SCHROFF fixture"
    );

    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.label.includes("Connector 2.91 MB English"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "certificate" && doc.label.includes("nVent RoHS SCHROFF"))).toBe(true);
  });

  it("parses nVent RAYCHEM/Chemelex embedded variant and resource tables", () => {
    const html = `
      <html><body>
        <h1>BTV Self-Regulating Heating Cable</h1>
        <div id="cxproductstyle_specifications_section">
          <h3 class="cxproductstyle-section-header">Specifications</h3>
          <div class="cxproductstyle-specs-container">
            <div class="cxproductstyle-spec-item"><span class="cxproductstyle-spec-label">Area Classification:</span> Non-Hazardous; Hazardous</div>
            <div class="cxproductstyle-spec-item"><span class="cxproductstyle-spec-label">Ground Path Type:</span> Braid</div>
            <div class="cxproductstyle-spec-item"><span class="cxproductstyle-spec-label">Max Intermittent Exposure Temperature, Power On/Off:</span> 185 F</div>
          </div>
        </div>
        <table><tr><th>Header 1</th><th>Header 2</th><th>Header 3</th></tr></table>
        <script>
          window.__CHEMELEX_PRODUCT__ = {
            "productItemsTableDataMetric": [
              ["Catalog Number","Item Name","Nominal Power Output @ 10°C, 120V","Supply Voltage","Outer Jacket Material"],
              ["002349-000","10BTV1-CR","33 W/m","100 - 130 V","Modified Polyolefin"],
              ["498639-000","10BTV2-CR","33 W/m","200 - 277 V","Modified Polyolefin"]
            ],
            "productItemsTableDataImperial": [
              ["Catalog Number","Item Name","Nominal Power Output @ 50°F, 120V","Supply Voltage","Outer Jacket Material"],
              ["002349-000","10BTV1-CR","10 W/ft","100 - 130 V","Modified Polyolefin"]
            ],
            "resourcesTableData": [
              [{"columnName":"Document Category"},{"columnName":"Document Type"},{"columnName":"Document Name"},{"columnName":"Document Size"},{"columnName":"Document Language"},{"columnName":"Document URL"}],
              ["Data Sheet","PDF","English (Americas) Datasheet BTV","705.37 KB","English","https://cdn.chemelex.com/Product%20Documents/Data%20Sheets/RAYCHEM-DS-BTV-EN.pdf"],
              ["Certification","PDF","CSA 1233495 BTV","172.16 KB","English","https://cdn.chemelex.com/Product%20Documents/Certifications/CSA-1233495-BTV.pdf"],
              ["Installation Instructions","PDF","Industrial Heat-Tracing Installation and Maintenance Manual","1.3 MB","English","https://cdn.chemelex.com/Product%20Documents/Installation%20Manuals/RAYCHEM-IM-H57374-EN.pdf"]
            ]
          };
        </script>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "nvent",
      "10BTV1-CR",
      fetched(html, "https://www.chemelex.com/en-us/raychem/products/btv-self-regulating-heating-cable-0"),
      "official-fallback",
      "nVent RAYCHEM fixture"
    );

    expect(result.normalized.voltage).toBe("100...130 V");
    expect(result.normalized.material).toBe("Modified Polyolefin");
    expect(result.attributes.some((attr) => attr.name === "Catalog Number" && attr.value === "002349-000")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Item Name" && attr.value === "10BTV1-CR")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Nominal Power Output @ 10°C, 120V" && attr.value === "33 W/m")).toBe(true);
    expect(result.attributes.some((attr) => attr.value === "200 - 277 V")).toBe(false);
    expect(result.attributes.some((attr) => attr.name === "Area Classification" && attr.value === "Non-Hazardous; Hazardous")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Ground Path Type" && attr.value === "Braid")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Header 1")).toBe(false);
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.label.includes("Datasheet BTV"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "certificate" && doc.label.includes("CSA 1233495"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "manual" && doc.label.includes("Installation and Maintenance Manual"))).toBe(true);
  });

  it("extracts first-seen product specs from alternating responsive grids", () => {
    const html = `
      <html><head>
        <meta name="description" content="Compact IO module with spring terminals and IP67 protection." />
      </head><body>
        <h1>HX-24IO Industrial I/O Module</h1>
        <div>Catalog number HX-24IO</div>
        <section class="pdp-technical-data">
          <h2>Technical data</h2>
          <div class="responsive-spec-grid" role="grid">
            <div>Rated supply voltage</div>
            <div>24 V DC</div>
            <div>Input current</div>
            <div>180 mA</div>
            <div>Degree of protection</div>
            <div>IP67</div>
            <div>Operating temperature</div>
            <div>-25 to +70 °C</div>
            <div>Housing material</div>
            <div>Polyamide</div>
            <div>Product weight</div>
            <div>0.42 kg</div>
          </div>
        </section>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "firstseen",
      "HX-24IO",
      fetched(html, "https://example.test/products/hx-24io"),
      "official-fallback",
      "first-seen-grid-fixture"
    );

    expect(result.attributes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ group: "Technical data", name: "Rated supply voltage", value: "24 V DC" }),
        expect.objectContaining({ group: "Technical data", name: "Input current", value: "180 mA" }),
        expect.objectContaining({ group: "Technical data", name: "Degree of protection", value: "IP67" }),
        expect.objectContaining({ group: "Technical data", name: "Operating temperature", value: "-25 to +70 °C" }),
        expect.objectContaining({ group: "Technical data", name: "Housing material", value: "Polyamide" }),
        expect.objectContaining({ group: "Technical data", name: "Product weight", value: "0.42 kg" })
      ])
    );
    expect(result.attributes.some((attr) => attr.name === "Rated supply voltage" && /Input current/.test(attr.value))).toBe(false);
    expect(result.normalized.voltage).toBe("24 V DC");
    expect(result.normalized.current).toBe("180 mA");
    expect(result.normalized.protection).toBe("IP67");
    expect(result.normalized.material).toBe("Polyamide");
    expect(result.normalized.weight).toBe("0.42 kg");
    expect(result.normalized.operatingTemperatureMin).toBe("-25");
    expect(result.normalized.operatingTemperatureMax).toBe("70");
  });

  it("extracts first-seen specs and documents from embedded JSON maps", () => {
    const payload = {
      props: {
        pageProps: {
          product: {
            sku: "HX-JSON",
            name: "HX JSON module",
            specifications: {
              ratedSupplyVoltage: { minValue: 18, maxValue: 30, unitText: "V DC" },
              housingMaterial: "Polycarbonate",
              productWeight: { value: 850, unitText: "g" },
              degreeOfProtection: "IP65"
            },
            resources: [
              {
                resourceName: "HX-JSON technical datasheet",
                pdfUrl: "/downloads/hx-json-datasheet.pdf",
                documentType: "Data Sheet",
                language: "English"
              }
            ]
          }
        }
      }
    };
    const html = `
      <html><body>
        <h1>HX JSON module</h1>
        <p>Catalog HX-JSON</p>
        <script id="__NEXT_DATA__" type="application/json">${JSON.stringify(payload)}</script>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "firstseen",
      "HX-JSON",
      fetched(html, "https://example.test/products/hx-json"),
      "official-fallback",
      "first-seen-json-fixture"
    );

    expect(result.attributes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Rated Supply Voltage", value: "18...30 V DC" }),
        expect.objectContaining({ name: "Housing Material", value: "Polycarbonate" }),
        expect.objectContaining({ name: "Product Weight", value: "850 g" }),
        expect.objectContaining({ name: "Degree Of Protection", value: "IP65" })
      ])
    );
    expect(result.documents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "datasheet", label: expect.stringContaining("HX-JSON technical datasheet"), url: "https://example.test/downloads/hx-json-datasheet.pdf" })
      ])
    );
    expect(result.normalized.voltage).toBe("18...30 V DC");
    console.log("SPELSBERG-DEBUG", result.catalogNumber, result.normalized, result.attributes.filter((a) => /equipped|SCHUKO/i.test(`${a.name} ${a.value}`)));
    expect(result.normalized.material).toBe("Polycarbonate");
    expect(result.normalized.weight).toBe("850 g (0.85 kg)");
    expect(result.normalized.protection).toBe("IP65");
  });

  it("opens stringified hydration JSON and scopes product arrays to the requested catalog", () => {
    const hydration = {
      products: [
        {
          sku: "HX-STRING",
          specifications: {
            ratedSupplyVoltage: "24 V DC",
            inputCurrent: "90 mA",
            housingMaterial: "Aluminum"
          }
        },
        {
          sku: "HX-SIBLING",
          specifications: {
            ratedSupplyVoltage: "230 V AC",
            inputCurrent: "4 A",
            housingMaterial: "Steel"
          }
        }
      ],
      assets: [
        {
          resourceName: "HX-STRING installation guide",
          manualUrl: "/downloads/hx-string-installation.pdf",
          documentType: "Manual"
        }
      ]
    };
    const payload = {
      props: {
        pageProps: {
          hydration: JSON.stringify(hydration)
        }
      }
    };
    const html = `
      <html><body>
        <h1>HX-STRING compact module</h1>
        <p>Catalog HX-STRING</p>
        <script id="__NEXT_DATA__" type="application/json">${JSON.stringify(payload)}</script>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "firstseen",
      "HX-STRING",
      fetched(html, "https://example.test/products/hx-string"),
      "official-fallback",
      "first-seen-stringified-json-fixture"
    );

    expect(result.attributes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Rated Supply Voltage", value: "24 V DC" }),
        expect.objectContaining({ name: "Input Current", value: "90 mA" }),
        expect.objectContaining({ name: "Housing Material", value: "Aluminum" })
      ])
    );
    expect(result.attributes.some((attr) => attr.value === "230 V AC" || attr.value === "4 A" || attr.value === "Steel")).toBe(false);
    expect(result.documents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "manual", label: expect.stringContaining("HX-STRING installation guide"), url: "https://example.test/downloads/hx-string-installation.pdf" })
      ])
    );
    expect(result.normalized.voltage).toBe("24 V DC");
    expect(result.normalized.current).toBe("90 mA");
    expect(result.normalized.material).toBe("Aluminum");
  });

  it("extracts first-seen specs from heading-value and ARIA describedby cards", () => {
    const html = `
      <html><body>
        <h1>HX Card Sensor</h1>
        <p>Catalog HX-CARD</p>
        <section class="technical-overview">
          <h2>Technical overview</h2>
          <article class="metric-card">
            <h3>Product weight</h3>
            <p>1.2 kg</p>
          </article>
          <article class="metric-card">
            <h3>Housing material</h3>
            <p>Stainless steel</p>
          </article>
          <span id="voltage-label">Rated supply voltage</span>
          <span id="voltage-value">24 V DC</span>
          <div class="metric-card" aria-labelledby="voltage-label" aria-describedby="voltage-value"></div>
        </section>
      </body></html>
    `;
    const result = parseGenericProductPage(
      "firstseen",
      "HX-CARD",
      fetched(html, "https://example.test/products/hx-card"),
      "official-fallback",
      "first-seen-card-fixture"
    );

    expect(result.attributes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Product weight", value: "1.2 kg" }),
        expect.objectContaining({ name: "Housing material", value: "Stainless steel" }),
        expect.objectContaining({ name: "Rated supply voltage", value: "24 V DC" })
      ])
    );
    expect(result.normalized.weight).toBe("1.2 kg");
    expect(result.normalized.material).toBe("Stainless steel");
    expect(result.normalized.voltage).toBe("24 V DC");
  });

  it("rejects blocked official pages before marker extraction can produce false specs", () => {
    const html = `<html><head><title>Just a moment...</title></head><body><style>body{height:100vh;width:100%;color:#313131}</style></body></html>`;
    const result = parseGenericProductPage(
      "nvent",
      "DAHHL4001A",
      { ...fetched(html, "https://www.nvent.com/en-us/hoffman/products/encdahhl4001a"), statusCode: 403 },
      "official-fallback",
      "nVent blocked fixture"
    );

    expect(result.status).toBe("failed");
    expect(result.attributes).toHaveLength(0);
    expect(result.normalized.weight).toBeUndefined();
  });

  it("parses Eaton markdown product pages from the public reader fallback", () => {
    const markdown = `
Title: 5250C81G17 | Eaton motor control contact kit | Eaton
URL Source: http://www.eaton.com/us/en-us/skuPage.5250C81G17.html
![Image 11: 5250C81G17 - sku page](https://www.eaton.com/mdmfiles/PDM39110324/ES-ICD-MC-RENEWAL_FM/500x500_72dpi)
# 5250C81G17
Motor Control Renewal Parts- Contact Kit, A201, Model K, Three-pole
**Product Name**Eaton motor control contact kit
**Catalog Number**5250C81G17
**Product Length/Depth**2.6 in
**Product Height**2.5 in
**Product Width**2.6 in
**Product Weight**0.25 lb
**Certifications**Not Applicable
**Type**Renewal Parts/Accessories
* [Eaton Specification Sheet - 5250C81G17](https://www.eaton.com/us/en-us/skuPage.5250C81G17.pdf)
    `;
    const result = parseEatonProductPage(
      "5250C81G17",
      fetched(markdown, "https://r.jina.ai/http://www.eaton.com/us/en-us/skuPage.5250C81G17.html"),
      "https://www.eaton.com/us/en-us/skuPage.5250C81G17.html"
    );

    expect(result.status).toBe("found");
    expect(result.productUrl).toBe("https://www.eaton.com/us/en-us/skuPage.5250C81G17.html");
    expect(result.normalized.weight).toBe("0.25 lb (0.11 kg)");
    expect(result.normalized.dimensions).toBe("2.5 x 2.6 x 2.6 in (63.5 x 66.04 x 66.04 mm)");
    expect(result.documents.find((doc) => doc.type === "image")?.url).toBe(
      "https://dynamicmedia.eaton.com/is/image/eaton/ES-ICD-MC-RENEWAL_FM?wid=500&hei=500"
    );
    expect(result.documents.some((doc) => doc.type === "image")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "datasheet")).toBe(true);
  });

  it("normalizes built-in Eaton LED ratings from the exact Accessories row", () => {
    const sku = "257064";
    const url = `https://www.eaton.com/us/en-us/skuPage.${sku}.html`;
    const markdown = `
Title: ${sku} | Eaton RMQ16 emergency stop pushbutton | Eaton
URL Source: ${url}
# ${sku}
Eaton RMQ16 emergency-stop illuminated pushbutton
## General specifications
Product Name
Eaton RMQ16 emergency stop pushbutton
Catalog Number
${sku}
Product Type
Emergency stop/emergency switching off pushbutton
## Product specifications
**Accessories**With built-in multiple LED, 24 V DC, Ie = 15 mA
`;
    const result = parseEatonProductPage(sku, fetched(markdown, `https://r.jina.ai/${url}`), url);

    expect(result.normalized.voltage).toBe("24 V DC");
    expect(result.normalized.current).toBe("15 mA");
    expect(result.attributes).toContainEqual(expect.objectContaining({
      group: "Included built-in LED",
      name: "LED voltage",
      value: "24 V DC",
      sourceUrl: url
    }));
    expect(result.attributes).toContainEqual(expect.objectContaining({
      group: "Included built-in LED",
      name: "LED rated current",
      value: "15 mA",
      sourceUrl: url
    }));
  });

  it("keeps Eaton markdown PDF URLs with parentheses intact", () => {
    const markdown = `
Title: M030-151 | Eaton 5A split core current sensor | Eaton
URL Source: http://www.eaton.com/us/en-us/skuPage.M030-151.html
# M030-151
Split Core Current Transformer, 150A, 5% accuracy, 0.80 x 1.95 in window
## General specifications
Product Name
Eaton 5A split core current sensor
Catalog Number
M030-151
Product Weight
1 lb
## Product specifications
Amperage Rating
150A
Output Current (Secondary)
5A
* [5A split core current transformers (CT-SP) technical data](https://www.eaton.com/content/dam/eaton/products/low-voltage-power-distribution-controls-systems/power-energy-meters/5a-solid-core-current-transformer/5a-split-core-current-transformers-(ct-sp).pdf)
    `;
    const result = parseEatonProductPage(
      "M030-151",
      fetched(markdown, "https://r.jina.ai/http://www.eaton.com/us/en-us/skuPage.M030-151.html"),
      "https://www.eaton.com/us/en-us/skuPage.M030-151.html"
    );

    expect(result.status).toBe("found");
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url.endsWith("5a-split-core-current-transformers-(ct-sp).pdf"))).toBe(true);
    expect(result.documents.some((doc) => doc.url.endsWith("(ct-sp"))).toBe(false);
  });

  it("adds Eaton generated SKU specification sheets even when the page hides resource links", () => {
    const markdown = `
Title: ABC-123 | Eaton hidden-link product | Eaton
URL Source: http://www.eaton.com/us/en-us/skuPage.ABC-123.html
# ABC-123
Eaton hidden-link product, 24 V DC, 2 A
## General specifications
Product Name
Eaton hidden-link product
Catalog Number
ABC-123
Product Weight
0.2 kg
    `;
    const result = parseEatonProductPage(
      "ABC-123",
      fetched(markdown, "https://r.jina.ai/http://www.eaton.com/us/en-us/skuPage.ABC-123.html"),
      "https://www.eaton.com/us/en-us/skuPage.ABC-123.html"
    );

    expect(result.status).toBe("found");
    expect(result.documents).toContainEqual(
      expect.objectContaining({
        type: "datasheet",
        label: "Eaton Specification Sheet - ABC-123",
        url: "https://www.eaton.com/us/en-us/skuPage.ABC-123.pdf"
      })
    );
  });

  it("keeps an exact Eaton PDP linked family catalog for exact-row PDF enrichment", () => {
    const url = "https://www.eaton.com/us/en-us/skuPage.1173A-100.html";
    const html = `
      <html><head><title>1173A-100 | Eaton 70 series photoelectric sensor</title></head>
      <body>
        <h1>1173A-100</h1>
        <p>Eaton 70 Series Photoelectric Sensor Head</p>
        <div>
          <a aria-label="Go to Sensing Solutions, Legacy Sensor Products catalog, Volume 8, Tab 11"
             href="https://www.eaton.com/content/dam/eaton/products/industrialcontrols-drives-automation-sensors/legacy-sensor-products-ca08100010e.pdf">
            Sensing Solutions, Legacy Sensor Products, Volume 8, Tab 11
          </a>
        </div>
      </body></html>`;
    const result = parseEatonProductPage("1173A-100", fetched(html, url), url);

    expect(result.productUrl).toBe(url);
    expect(result.documents).toContainEqual(expect.objectContaining({
      type: "datasheet",
      label: expect.stringContaining("Sensing Solutions, Legacy Sensor Products"),
      url: "https://www.eaton.com/content/dam/eaton/products/industrialcontrols-drives-automation-sensors/legacy-sensor-products-ca08100010e.pdf"
    }));
  });

  it("reads an Eaton PDU input current from the exact SKU description, not its breaker rating", () => {
    const url = "https://www.eaton.com/us/en-us/skuPage.TPC2234-3866.html";
    const markdown = `
Title: TPC2234-3866 | Eaton ATS PDU | Eaton
URL Source: ${url}
# TPC2234-3866
Eaton ATS rack PDU, (2) C20 input, (8) C13 output, Flush mounting, 1U orientation, 1.92 kVA max, 200-240V input voltage, 16A, Spike/surge suppression, Single-phase, 50-60 Hz, (2) two-pole 15A breaker
## General specifications
Product Name
Eaton ATS PDU
Catalog Number
TPC2234-3866
Product Type
ATS PDU
Product Weight
15 lb
`;
    const result = parseEatonProductPage("TPC2234-3866", fetched(markdown, url), url);

    expect(result.normalized.current).toBe("16 A");
    expect(result.attributes).toContainEqual(expect.objectContaining({
      name: "Amperage Rating",
      value: "16 A",
      sourceUrl: url,
      matchLevel: "exact"
    }));
  });

  it("canonicalizes Eaton search SKU hits to the English product URL", () => {
    const searchJson = JSON.stringify({
      siteSearchResults: [
        {
          title: "150482",
          description: "Eaton xEnergy Main LV systems LV switchgear. Height section, section add-on configuration, H = 2000 mm, grey XSFH20-I-D",
          contentType: "sku",
          completeUrl: "https://www.eaton.com/de/de-de/skuPage.150482.html"
        }
      ]
    });

    const [candidate] = extractEatonSearchCandidates(
      searchJson,
      "https://www.eaton.com/us/en-us/site-search.html.searchTerm$XSFH20-I-D.tabs$all.html",
      "XSFH20-I-D"
    );

    expect(candidate?.url).toBe("https://www.eaton.com/us/en-us/skuPage.150482.html");
  });

  it("keeps Eaton English title/description primary while adding German localized descriptions", async () => {
    const connector = new EatonConnector();
    const requestedUrls: string[] = [];
    const englishHtml = `
      <html><head>
        <title>150482 | Eaton xEnergy Main LV switchgear | Eaton</title>
        <meta name="description" content="Eaton xEnergy Main LV systems LV switchgear. Height section, section add-on configuration, H = 2000 mm, grey" />
      </head><body>
        <div class="product-specification-item">
          <h2 class="product-specification-item__title">General specifications</h2>
          <table>
            <tr class="specification-row"><td class="specification-title"><strong>Product Name</strong></td><td class="specification-value">Eaton xEnergy Main LV switchgear</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Catalog Number</strong></td><td class="specification-value">150482</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Model Code</strong></td><td class="specification-value">XSFH20-I-D</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Height</strong></td><td class="specification-value">2000 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Width</strong></td><td class="specification-value">65.5 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Length/Depth</strong></td><td class="specification-value">40 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Weight</strong></td><td class="specification-value">17.138 kg</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Voltage rating</strong></td><td class="specification-value">415 V</td></tr>
          </table>
        </div>
      </body></html>
    `;
    const germanHtml = `
      <html><head>
        <title>150482 | Eaton xEnergy Main Niederspannungs-Schaltgerate | Eaton</title>
        <meta name="description" content="Eaton xEnergy Main Niederspannungs-Systeme Niederspannungs-Schaltgerate Fachhohe, Feldanreihung, H = 2000 mm, grau" />
      </head><body>
        <div class="product-specification-item">
          <h2 class="product-specification-item__title">Allgemeine Spezifikationen</h2>
          <table>
            <tr class="specification-row"><td class="specification-title"><strong>Produktname</strong></td><td class="specification-value">Eaton xEnergy Main Niederspannungs-Schaltgerate</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Catalog Number</strong></td><td class="specification-value">150482</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Model Code</strong></td><td class="specification-value">XSFH20-I-D</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Height</strong></td><td class="specification-value">2000 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Weight</strong></td><td class="specification-value">17.138 kg</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Farbe</strong></td><td class="specification-value">Grau</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Material</strong></td><td class="specification-value">Metall</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>RAL-Nummer</strong></td><td class="specification-value">7035</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Ausfuhrung</strong></td><td class="specification-value">Profil</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Geeignet fur Gehaeusebauhoehe</strong></td><td class="specification-value">2000 mm</td></tr>
          </table>
        </div>
      </body></html>
    `;
    const context = {
      manufacturer: {
        id: "eaton",
        canonicalName: "Eaton",
        shortName: "EAT",
        rateLimitMs: 0,
        officialBaseUrls: ["https://www.eaton.com"],
        localizedUrlTemplates: [
          { locale: "en", urlTemplate: "https://www.eaton.com/us/en-us/skuPage.{partSlashBraces}.html" },
          { locale: "de", urlTemplate: "https://www.eaton.com/de/de-de/skuPage.{partSlashBraces}.html" }
        ],
        fallbackSources: []
      },
      http: {
        fetchText: async (url: string) => {
          requestedUrls.push(url);
          if (url === "https://www.eaton.com/us/en-us/skuPage.150482.html") return fetched(englishHtml, url);
          if (url === "https://www.eaton.com/de/de-de/skuPage.150482.html") return fetched(germanHtml, url);
          if (/skuPage\.150482\.pdf/i.test(url)) throw new Error(`PDF fetch is not part of this test ${url}`);
          throw new Error(`Unexpected URL ${url}`);
        }
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: {
        scrape: async () => undefined
      }
    } as unknown as ScrapeContext;

    const result = await connector.scrape("150482", context);

    expect(result.productUrl).toBe("https://www.eaton.com/us/en-us/skuPage.150482.html");
    expect(result.localizedUrls?.en).toBe("https://www.eaton.com/us/en-us/skuPage.150482.html");
    expect(result.localizedUrls?.de).toBe("https://www.eaton.com/de/de-de/skuPage.150482.html");
    expect(result.title).toBe("150482 | Eaton xEnergy Main LV switchgear");
    expect(result.description).toBe("Eaton xEnergy Main LV systems LV switchgear. Height section, section add-on configuration, H = 2000 mm, grey");
    expect(result.localizedDescriptions?.de?.title).toBe("150482 | Eaton xEnergy Main Niederspannungs-Schaltgerate");
    expect(result.localizedDescriptions?.de?.description).toBe("Eaton xEnergy Main Niederspannungs-Systeme Niederspannungs-Schaltgerate Fachhohe, Feldanreihung, H = 2000 mm, grau");
    expect(result.documents).toContainEqual(
      expect.objectContaining({
        type: "datasheet",
        url: "https://www.eaton.com/us/en-us/skuPage.150482.pdf"
      })
    );
    expect(requestedUrls.some((url) => /r\.jina\.ai|site-search/i.test(url))).toBe(false);
    expect(requestedUrls.slice(0, 2)).toEqual([
      "https://www.eaton.com/us/en-us/skuPage.150482.html",
      "https://www.eaton.com/de/de-de/skuPage.150482.html"
    ]);
  });

  it("rejects Eaton soft-404 SKU pages so discovery can continue", () => {
    const html = `
      <html>
        <head>
          <title>404 | Eaton</title>
          <meta name="description" content="The page you requested could not be found." />
        </head>
        <body>
          <h1>404 error</h1>
          <p>The page you requested could not be found. DILM9-10</p>
        </body>
      </html>
    `;
    const result = parseEatonProductPage(
      "DILM9-10",
      fetched(html, "https://www.eaton.com/us/en-us/skuPage.DILM9-10.html"),
      "https://www.eaton.com/us/en-us/skuPage.DILM9-10.html"
    );

    expect(result.status).toBe("failed");
    expect(result.error).toContain("not-found");

    const readerResult = parseEatonProductPage(
      "DILM9-10",
      fetched("Title: Errore 404\nURL Source: https://www.eaton.com/it/it-it/skuPage.DILM9-10.html\n\n# Errore 404\nDILM9-10", "https://r.jina.ai/http://https://www.eaton.com/it/it-it/skuPage.DILM9-10.html"),
      "https://www.eaton.com/de/de-de/skuPage.DILM9-10.html"
    );

    expect(readerResult.status).toBe("failed");
    expect(readerResult.error).toContain("not-found");
  });

  it("parses Eaton reader label-value lines without merging adjacent fields", () => {
    const markdown = `
Title: 5S1500G | Eaton 5S UPS | Eaton
# 5S1500G
Eaton 5S UPS, 1500 VA, 900 W, C14 input, Outputs: (8) C13
## General specifications
Product Name
Eaton 5S UPS
Catalog Number
5S1500G
Product Length/Depth
15 in
Product Height
9.8 in
Product Width
3.4 in
Product Weight
24.6 lb
Certifications
UL 497A
NOM-019-SCFI
UL 1778
Product Type
UPS
## Electrical output
Battery type
Sealed, lead-acid
Receptacle
(8) C13
VA rating
1500 VA
Wattage
900 W
Output nominal voltage
230V
## Electrical input
Input connection
C14
Input nominal voltage
230V
Nominal frequency
50/60 Hz
* [Eaton Specification Sheet - 5S1500G](https://www.eaton.com/us/en-us/skuPage.5S1500G.pdf)
* [Eaton extended warranty certificate](https://www.eaton.com/content/dam/eaton/support/warranty/eaton-extended-warranty-certificate.pdf)
    `;
    const result = parseEatonProductPage(
      "5S1500G",
      fetched(markdown, "https://r.jina.ai/http://www.eaton.com/us/en-us/skuPage.5S1500G.html"),
      "https://www.eaton.com/us/en-us/skuPage.5S1500G.html"
    );

    expect(result.status).toBe("found");
    expect(result.normalized.weight).toBe("24.6 lb (11.16 kg)");
    expect(result.normalized.dimensions).toBe("9.8 x 3.4 x 15 in (248.92 x 86.36 x 381 mm)");
    expect(result.normalized.voltage).toBe("230 V");
    expect(result.attributes.find((attr) => attr.name === "Product Name")?.value).toBe("Eaton 5S UPS");
    expect(result.attributes.find((attr) => attr.name === "Catalog Number")?.value).toBe("5S1500G");
    expect(result.attributes.some((attr) => attr.name === "VA rating" && attr.value === "1500 VA")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Input connection" && attr.value === "C14")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "datasheet")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "other" && /warranty/i.test(doc.label))).toBe(true);
  });

  it("parses Eaton reader fields for contactors and residential breakers", () => {
    const markdown = `
Title: 276705 | Eaton Moeller series DILM contactor | Eaton
# 276705
Model code: DILM9-10(24VDC)
Eaton Moeller series DILM Contactor, 3 pole, 380 V 400 V 4 kW, 1 N/O, 24 V DC, DC operation, Screw terminals DILM9-10(24VDC)
## General specifications
Product Name
Eaton Moeller series DILM contactor
Catalog Number
276705
Model Code
DILM9-10(24VDC)
Product Length/Depth
75 mm
Product Height
68 mm
Product Width
45 mm
Product Weight
0.24 kg
Product Type
Contactor
## Product specifications
Amperage Rating
9A
HP rating - max
0.5, 1.5/ 3, 3, 5, 7.5 (1/3PH @120,240/208,240,480,575 V)
Frame size
45 mm
Coil
24 V DC
Coil voltage
24 V DC
Contact configuration
1 NO
Continuous ampere rating
9 A
Operation
Non-reversing
## Installation
Terminals
Screw terminals
* [Eaton Specification Sheet - 276705](https://www.eaton.com/us/en-us/skuPage.276705.pdf)
    `;
    const result = parseEatonProductPage(
      "DILM9-10",
      fetched(markdown, "https://r.jina.ai/http://www.eaton.com/us/en-us/skuPage.276705.html"),
      "https://www.eaton.com/us/en-us/skuPage.276705.html"
    );

    expect(result.status).toBe("found");
    expect(result.attributes.some((attr) => attr.name === "Coil" && attr.value === "24 V DC")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "HP rating - max" && attr.value.includes("1/3PH"))).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Contact configuration" && attr.value === "1 NO")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Operation" && attr.value === "Non-reversing")).toBe(true);
    expect(result.normalized.dimensions).toBe("68 x 45 x 75 mm");
    expect(result.normalized.current).toBe("9 A");
    expect(result.documents.some((doc) => doc.type === "datasheet")).toBe(true);
  });

  it("parses Eaton breaker and safety switch distribution fields", () => {
    const markdown = `
Title: DG221URB | Eaton general duty non-fusible safety switch | Eaton
# DG221URB
Eaton General duty non-fusible safety switch, single-throw, 30 A, 240 V, NEMA 3R, Rainproof, Painted galvanized steel, Two-pole, Two-wire
## General specifications
Product Name
Eaton general duty non-fusible safety switch
Catalog Number
DG221URB
Product Length/Depth
6.88 in
Product Height
10.81 in
Product Width
6.38 in
Product Weight
6 lb
Product Type
Non-fusible safety switch
## Physical Attributes
Enclosure
NEMA 3R
Enclosure material
Painted galvanized steel
Fuse configuration
Non-fusible
Number of poles
Two-pole
Number of wires
2
Type
Non-fusible, single-throw
## Performance Ratings
Amperage Rating
30A
Voltage rating
240V
## Miscellaneous
Product Category
General duty safety switch
* [Eaton Specification Sheet - DG221URB](https://www.eaton.com/us/en-us/skuPage.DG221URB.pdf)
    `;
    const result = parseEatonProductPage(
      "DG221URB",
      fetched(markdown, "https://r.jina.ai/http://www.eaton.com/us/en-us/skuPage.DG221URB.html"),
      "https://www.eaton.com/us/en-us/skuPage.DG221URB.html"
    );

    expect(result.status).toBe("found");
    expect(result.normalized.current).toBe("30 A");
    expect(result.normalized.voltage).toBe("240 V");
    expect(result.normalized.protection).toBe("NEMA 3R");
    expect(result.normalized.material).toBe("Painted galvanized steel");
    expect(result.attributes.some((attr) => attr.name === "Fuse configuration" && attr.value === "Non-fusible")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Number of wires" && attr.value === "2")).toBe(true);
  });

  it("parses Eaton M22 operator fields and environmental ratings", () => {
    const markdown = `
Title: M22-PV-K12 | Eaton M22 modular pushbutton | Eaton
# M22-PV-K12
Eaton M22 modular pushbutton, M22 Push-Pull Emergency stop, Complete Device, 22.5 mm, Knob, Maintained, Non-illuminated, Bezel: Silver, Button: Red, 1NO-2NC, IP67, IP69K, NEMA 4X, 13
## General specifications
Product Name
Eaton M22 modular pushbutton
Catalog Number
M22-PV-K12
UPC
786685271767
Product Length/Depth
1.5 in
Product Height
2.5 in
Product Width
6 in
Product Weight
0.15 lb
Product Type
Modular pushbutton
## Product specifications
Type
Emergency Stop
Bezel
Silver
Actuator function
Maintained
Button color
Red
Actuator
Knob, push-pull
Contact configuration
1 NO-2 NC
Illumination
Non-illuminated
Series
M22
Environmental rating
IP67, IP69K, NEMA 4X, NEMA 13
Size
22.5 mm
* [Eaton Specification Sheet - M22-PV-K12](https://www.eaton.com/us/en-us/skuPage.M22-PV-K12.pdf)
    `;
    const result = parseEatonProductPage(
      "M22-PV-K12",
      fetched(markdown, "https://r.jina.ai/http://www.eaton.com/us/en-us/skuPage.M22-PV-K12.html"),
      "https://www.eaton.com/us/en-us/skuPage.M22-PV-K12.html"
    );

    expect(result.status).toBe("found");
    expect(result.normalized.protection).toBe("IP67, IP69K, NEMA 4X, NEMA 13");
    expect(result.attributes.some((attr) => attr.name === "Button color" && attr.value === "Red")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Contact configuration" && attr.value === "1 NO-2 NC")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Actuator function" && attr.value === "Maintained")).toBe(true);
  });

  it("builds Eaton SKU candidates across common Eaton locales", () => {
    const urls = buildEatonProductUrlCandidates("P1-25/I2/SVB", [
      { locale: "en", urlTemplate: "https://www.eaton.com/us/en-us/skuPage.{partSlashBraces}.html" },
      { locale: "de", urlTemplate: "https://www.eaton.com/de/de-de/skuPage.{partSlashBraces}.html" }
    ]);

    expect(urls[0]).toBe("https://www.eaton.com/us/en-us/skuPage.P1-25%7B%7DI2%7B%7DSVB.html");
    expect(urls).toContain("https://www.eaton.com/de/de-de/skuPage.P1-25%7B%7DI2%7B%7DSVB.html");
    expect(urls).toContain("https://www.eaton.com/gb/en-gb/skuPage.P1-25%7B%7DI2%7B%7DSVB.html");
    expect(urls).toContain("https://www.eaton.com/no/no-no/skuPage.P1-25%7B%7DI2%7B%7DSVB.html");
    expect(urls).toContain("https://www.eaton.com.cn/cn/zh-cn/skuPage.P1-25%7B%7DI2%7B%7DSVB.html");
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("trims Eaton catalog numbers before building SKU candidates", () => {
    const urls = buildEatonProductUrlCandidates("CBE04417 ");

    expect(urls).toContain("https://www.eaton.com/us/en-us/skuPage.CBE04417.html");
    expect(urls.every((url) => !/%20|CBE04417%20/i.test(url))).toBe(true);
  });

  it("builds Eaton official site-search API candidates with encoded catalog input", () => {
    const urls = buildEatonSearchApiUrlCandidates("P1-25/I2/SVB", [
      "https://www.eaton.com/content/eaton/us/en-us/site-search/jcr:content/root/responsivegrid/search_results.searchTerm${part}.SortBy$relevance.Facets$.startDate$.endDate$.loadMore$.json"
    ]);

    expect(urls[0]).toContain("search_results.searchTerm$P1-25%2FI2%2FSVB.SortBy$relevance");
    expect(urls).toContain(
      "https://www.eaton.com/content/eaton/no/no-no/site-search/jcr:content/root/responsivegrid/search_results.searchTerm$P1-25%2FI2%2FSVB.SortBy$relevance.Facets$.startDate$.endDate$.loadMore$.json"
    );
    expect(urls).toContain(
      "https://www.eaton.com.cn/content/eaton/cn/zh-cn/site-search/jcr:content/root/responsivegrid/search_results.searchTerm$P1-25%2FI2%2FSVB.SortBy$relevance.Facets$.startDate$.endDate$.loadMore$.json"
    );
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("extracts SKU pages from Eaton site-search JSON", () => {
    const searchJson = JSON.stringify({
      siteSearchResults: [
        {
          title: "M22-PV-K12",
          description: "Eaton M22 modular pushbutton, emergency stop, 1NO-2NC",
          contentType: "sku",
          completeUrl: "https://www.eaton.com/us/en-us/skuPage.M22-PV-K12.specifications.html",
          secondaryLinkList: [
            { text: "Specifications", url: "https://www.eaton.com/us/en-us/skuPage.M22-PV-K12.html#tab-1" }
          ]
        },
        {
          title: "Catalog PDF",
          contentType: "resource",
          completeUrl: "https://www.eaton.com/content/dam/eaton/catalog.pdf"
        }
      ]
    });

    const candidates = extractEatonSearchCandidates(
      searchJson,
      "https://www.eaton.com/content/eaton/us/en-us/site-search/jcr:content/root/responsivegrid/search_results.json",
      "M22-PV-K12"
    );

    expect(candidates[0]?.url).toBe("https://www.eaton.com/us/en-us/skuPage.M22-PV-K12.html");
    expect(candidates[0]?.score).toBeGreaterThanOrEqual(90);
    expect(candidates.some((candidate) => candidate.url.endsWith(".pdf"))).toBe(false);
  });

  it("prefers exact Eaton model-code variants from site-search JSON", () => {
    const searchJson = JSON.stringify({
      siteSearchResults: [
        {
          title: "276704",
          description: "Eaton Moeller series DILM Contactor, Model code: DILM9-10(12VDC)",
          contentType: "sku",
          completeUrl: "https://www.eaton.com/us/en-us/skuPage.276704.html"
        },
        {
          title: "276705",
          description: "Eaton Moeller series DILM Contactor, Model code: DILM9-10(24VDC)",
          contentType: "sku",
          completeUrl: "https://www.eaton.com/us/en-us/skuPage.276705.html"
        }
      ]
    });

    const candidates = extractEatonSearchCandidates(
      searchJson,
      "https://www.eaton.com/content/eaton/us/en-us/site-search/jcr:content/root/responsivegrid/search_results.json",
      "DILM9-10(24VDC)"
    );

    expect(candidates[0]?.url).toBe("https://www.eaton.com/us/en-us/skuPage.276705.html");
    expect(candidates[0]?.score).toBeGreaterThan(candidates[1]?.score ?? 0);
  });

  it("preserves Eaton China SKU search hits instead of canonicalizing them back to US pages", () => {
    const searchJson = JSON.stringify({
      siteSearchResults: [
        {
          title: "279159",
          description: "Eaton Moeller series xEffect FAZ-PN MCB, 16 A, 240 V AC / 415 V AC",
          contentType: "sku",
          completeUrl: "https://www.eaton.com.cn/cn/zh-cn/skuPage.279159.specifications.html",
          secondaryLinkList: [
            { text: "Specifications", url: "/content/eaton/cn/zh-cn/skuPage.279159" }
          ]
        }
      ]
    });

    const candidates = extractEatonSearchCandidates(
      searchJson,
      "https://www.eaton.com.cn/content/eaton/cn/zh-cn/site-search/jcr:content/root/responsivegrid/search_results.json",
      "279159"
    );

    expect(candidates[0]?.url).toBe("https://www.eaton.com.cn/cn/zh-cn/skuPage.279159.html");
  });

  it("uses Eaton China search PDF documents when a catalog has no SKU page", async () => {
    const searchUrl = buildEatonSearchApiUrlCandidates("CDVRL00001").find((url) => url.includes("www.eaton.com.cn"))!;
    const requestedUrls: string[] = [];
    const connector = new EatonConnector();
    const searchJson = JSON.stringify({
      siteSearchResults: [
        {
          title: "Eaton Rapid Link 5X RASP5X Product Catalog",
          description: "",
          contentType: "resource",
          completeUrl:
            "https://www.eaton.com.cn/content/dam/eaton/products/industrialcontrols-drives-automation-sensors/en-globalprime/rapid-link-5x/eaton-rapid-link-5x-catalog-zh-cn.pdf"
        }
      ]
    });
    const context = {
      manufacturer: {
        id: "eaton",
        canonicalName: "Eaton",
        shortName: "EAT",
        rateLimitMs: 0,
        officialBaseUrls: ["https://www.eaton.com", "https://www.eaton.com.cn"],
        localizedUrlTemplates: [
          { locale: "en", urlTemplate: "https://www.eaton.com/us/en-us/skuPage.{partSlashBraces}.html" },
          { locale: "de", urlTemplate: "https://www.eaton.com/de/de-de/skuPage.{partSlashBraces}.html" },
          { locale: "zh", urlTemplate: "https://www.eaton.com.cn/cn/zh-cn/skuPage.{partSlashBraces}.html" }
        ],
        fallbackSources: [],
        scrapeRecipe: { searchUrlTemplates: [searchUrl] }
      },
      http: {
        fetchText: async (url: string) => {
          requestedUrls.push(url);
          if (url === searchUrl) return fetched(searchJson, url);
          if (/skuPage\.CDVRL00001\.html/i.test(url) || /r\.jina\.ai\/http:\/\/www\.eaton\.com\/us\/en-us\/skuPage\.CDVRL00001\.html/i.test(url)) {
            throw new Error(`No SKU page for ${url}`);
          }
          throw new Error(`Unexpected URL ${url}`);
        }
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: {
        scrape: async () => undefined
      }
    } as unknown as ScrapeContext;

    const result = await connector.scrape("CDVRL00001", context);

    expect(result.status).toBe("partial");
    expect(result.documents).toContainEqual(
      expect.objectContaining({
        type: "datasheet",
        stage: "search-document",
        url: "https://www.eaton.com.cn/content/dam/eaton/products/industrialcontrols-drives-automation-sensors/en-globalprime/rapid-link-5x/eaton-rapid-link-5x-catalog-zh-cn.pdf"
      })
    );
    expect(result.diagnostics?.fallbackStages).toContain("eaton-search-documents");
    expect(requestedUrls).toContain(searchUrl);
    expect(requestedUrls.filter((url) => /site-search\/jcr:content/i.test(url))).toEqual([searchUrl]);
    expect(requestedUrls.some((url) => /at\/de-de\/skuPage\.CDVRL00001/i.test(url) && url.includes("r.jina.ai"))).toBe(false);
  });

  it("uses the Rapid Link family catalog for covered Eaton CDVRL numbers when exact China search is empty", async () => {
    const searchUrl = buildEatonSearchApiUrlCandidates("CDVRL00060").find((url) => url.includes("www.eaton.com.cn"))!;
    const requestedUrls: string[] = [];
    let genericFallbackCalled = false;
    const connector = new EatonConnector();
    const context = {
      manufacturer: {
        id: "eaton",
        canonicalName: "Eaton",
        shortName: "EAT",
        rateLimitMs: 0,
        officialBaseUrls: ["https://www.eaton.com", "https://www.eaton.com.cn"],
        localizedUrlTemplates: [
          { locale: "en", urlTemplate: "https://www.eaton.com/us/en-us/skuPage.{partSlashBraces}.html" },
          { locale: "de", urlTemplate: "https://www.eaton.com/de/de-de/skuPage.{partSlashBraces}.html" },
          { locale: "zh", urlTemplate: "https://www.eaton.com.cn/cn/zh-cn/skuPage.{partSlashBraces}.html" }
        ],
        fallbackSources: [],
        scrapeRecipe: { searchUrlTemplates: [searchUrl] }
      },
      http: {
        fetchText: async (url: string) => {
          requestedUrls.push(url);
          if (url === searchUrl) {
            return fetched(JSON.stringify({ siteSearchResults: [] }), url);
          }
          if (/skuPage\.CDVRL00060\.html/i.test(url) && !/r\.jina\.ai/i.test(url)) {
            throw new Error(`No SKU page for ${url}`);
          }
          throw new Error(`Unexpected URL ${url}`);
        }
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: {
        scrape: async () => {
          genericFallbackCalled = true;
          return undefined;
        }
      }
    } as unknown as ScrapeContext;

    const result = await connector.scrape("CDVRL00060", context);

    expect(result.status).toBe("partial");
    expect(result.documents).toContainEqual(
      expect.objectContaining({
        type: "datasheet",
        parser: "eaton-rapid-link-family-catalog",
        url: "https://www.eaton.com.cn/content/dam/eaton/products/industrialcontrols-drives-automation-sensors/en-globalprime/rapid-link-5x/eaton-rapid-link-5x-catalog-zh-cn.pdf"
      })
    );
    expect(genericFallbackCalled).toBe(false);
    expect(requestedUrls).toContain(searchUrl);
    expect(requestedUrls.filter((url) => /site-search\/jcr:content/i.test(url))).toEqual([searchUrl]);
    expect(requestedUrls.some((url) => /r\.jina\.ai/i.test(url))).toBe(false);
  });

  it("fails fast for uncovered Eaton CDVRL ranges when China search has no source document", async () => {
    const searchUrl = buildEatonSearchApiUrlCandidates("CDVRL30001").find((url) => url.includes("www.eaton.com.cn"))!;
    const requestedUrls: string[] = [];
    let genericFallbackCalled = false;
    const connector = new EatonConnector();
    const context = {
      manufacturer: {
        id: "eaton",
        canonicalName: "Eaton",
        shortName: "EAT",
        rateLimitMs: 0,
        officialBaseUrls: ["https://www.eaton.com", "https://www.eaton.com.cn"],
        localizedUrlTemplates: [
          { locale: "en", urlTemplate: "https://www.eaton.com/us/en-us/skuPage.{partSlashBraces}.html" },
          { locale: "de", urlTemplate: "https://www.eaton.com/de/de-de/skuPage.{partSlashBraces}.html" },
          { locale: "zh", urlTemplate: "https://www.eaton.com.cn/cn/zh-cn/skuPage.{partSlashBraces}.html" }
        ],
        fallbackSources: [],
        scrapeRecipe: { searchUrlTemplates: [searchUrl] }
      },
      http: {
        fetchText: async (url: string) => {
          requestedUrls.push(url);
          if (url === searchUrl) {
            return fetched(JSON.stringify({ siteSearchResults: [] }), url);
          }
          if (/skuPage\.CDVRL30001\.html/i.test(url) && !/r\.jina\.ai/i.test(url)) {
            throw new Error(`No SKU page for ${url}`);
          }
          throw new Error(`Unexpected URL ${url}`);
        }
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: {
        scrape: async () => {
          genericFallbackCalled = true;
          return undefined;
        }
      }
    } as unknown as ScrapeContext;

    const result = await connector.scrape("CDVRL30001", context);

    expect(result.status).toBe("failed");
    expect(result.error).toContain("Eaton site search did not expose");
    expect(genericFallbackCalled).toBe(false);
    expect(requestedUrls).toContain(searchUrl);
    expect(requestedUrls.filter((url) => /site-search\/jcr:content/i.test(url))).toEqual([searchUrl]);
    expect(requestedUrls.some((url) => /r\.jina\.ai/i.test(url))).toBe(false);
  });

  it("uses Eaton site-search discovery when the input is a model code instead of the SKU page number", async () => {
    const searchUrl = buildEatonSearchApiUrlCandidates("DILM9-10")[0];
    const requestedUrls: string[] = [];
    const connector = new EatonConnector();
    const searchJson = JSON.stringify({
      siteSearchResults: [
        {
          title: "276704",
          description: "Eaton Moeller series DILM Contactor, 3 pole, 380 V 400 V 4 kW, 1 N/O, 12 V DC, DC operation, Screw terminals",
          contentType: "sku",
          url: "/content/eaton/us/en-us/skuPage.276704",
          completeUrl: "https://www.eaton.com/us/en-us/skuPage.276704.html",
          secondaryLinkList: [
            { text: "Specifications", url: "https://www.eaton.com/us/en-us/skuPage.276704.html#tab-1" }
          ]
        }
      ]
    });
    const html = `
      <html><head>
        <title>276704 | Eaton Moeller series DILM contactor | Eaton</title>
        <meta name="description" content="Eaton Moeller series DILM contactor DILM9-10(12VDC)" />
      </head><body>
        <h1>276704</h1>
        <p>Model code: DILM9-10(12VDC)</p>
        <div class="product-specification-item">
          <h2 class="product-specification-item__title">General specifications</h2>
          <table>
            <tr class="specification-row"><td class="specification-title"><strong>Product Name</strong></td><td class="specification-value">Eaton Moeller series DILM contactor</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Catalog Number</strong></td><td class="specification-value">276704</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Model Code</strong></td><td class="specification-value">DILM9-10(12VDC)</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Length/Depth</strong></td><td class="specification-value">75 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Height</strong></td><td class="specification-value">68 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Width</strong></td><td class="specification-value">45 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Weight</strong></td><td class="specification-value">0.24 kg</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Type</strong></td><td class="specification-value">Contactor</td></tr>
          </table>
        </div>
        <div class="product-specification-item">
          <h2 class="product-specification-item__title">Product specifications</h2>
          <table>
            <tr class="specification-row"><td class="specification-title"><strong>Amperage Rating</strong></td><td class="specification-value">9 A</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Coil voltage</strong></td><td class="specification-value">12 V DC</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Terminals</strong></td><td class="specification-value">Screw terminals</td></tr>
          </table>
        </div>
        <a href="https://www.eaton.com/us/en-us/skuPage.276704.pdf">Eaton Specification Sheet - 276704</a>
      </body></html>
    `;
    const soft404Html = `
      <html><head><title>404 error | Eaton</title></head>
      <body><h1>404 error</h1><p>The page you requested could not be found. DILM9-10</p></body></html>
    `;
    const context = {
      manufacturer: {
        id: "eaton",
        canonicalName: "Eaton",
        shortName: "EAT",
        rateLimitMs: 0,
        officialBaseUrls: ["https://www.eaton.com"],
        localizedUrlTemplates: [],
        fallbackSources: [],
        scrapeRecipe: { searchUrlTemplates: [searchUrl] }
      },
      http: {
        fetchText: async (url: string) => {
          requestedUrls.push(url);
          if (url === searchUrl) return fetched(searchJson, url);
          if (url === "https://www.eaton.com/us/en-us/skuPage.276704.html") return fetched(html, url);
          if (/skuPage\.DILM9-10\.html/i.test(url)) return fetched(soft404Html, url);
          throw new Error(`Unexpected URL ${url}`);
        }
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: {
        scrape: async () => undefined
      }
    } as unknown as ScrapeContext;

    const result = await connector.scrape("DILM9-10", context);

    expect(result.status).toBe("found");
    expect(result.productUrl).toBe("https://www.eaton.com/us/en-us/skuPage.276704.html");
    expect(result.attributes.some((attr) => attr.name === "Model Code" && attr.value === "DILM9-10(12VDC)")).toBe(true);
    expect(result.normalized.dimensions).toBe("68 x 45 x 75 mm");
    expect(result.documents.some((doc) => doc.type === "datasheet")).toBe(true);
    expect(result.diagnostics?.attemptedUrls).toContain(searchUrl);
    expect(result.diagnostics?.discoveredCandidates?.some((candidate) => candidate.url === "https://www.eaton.com/us/en-us/skuPage.276704.html")).toBe(true);
    expect(result.localizedUrls?.en).toBe("https://www.eaton.com/us/en-us/skuPage.276704.html");
    expect(result.localizedUrls?.de).toBe("https://www.eaton.com/de/de-de/skuPage.276704.html");
    expect(requestedUrls).toContain("https://www.eaton.com/us/en-us/skuPage.276704.html");
  });

  it("prefers exact Eaton model-code search results over similar sibling SKUs", async () => {
    const searchUrl = buildEatonSearchApiUrlCandidates("XSFH20")[0];
    const connector = new EatonConnector();
    const searchJson = JSON.stringify({
      siteSearchResults: [
        {
          title: "284245",
          description: "Eaton xEnergy Main LV switchgear XSFH20",
          contentType: "sku",
          completeUrl: "https://www.eaton.com/us/en-us/skuPage.284245.html"
        },
        {
          title: "150482",
          description: "Eaton xEnergy Main LV switchgear XSFH20-I-D",
          contentType: "sku",
          completeUrl: "https://www.eaton.com/us/en-us/skuPage.150482.html"
        }
      ]
    });
    const exactHtml = `
      <html><head><title>284245 | Eaton xEnergy Main LV switchgear | Eaton</title></head><body>
        <div class="product-specification-item">
          <h2 class="product-specification-item__title">General specifications</h2>
          <table>
            <tr class="specification-row"><td class="specification-title"><strong>Product Name</strong></td><td class="specification-value">Eaton xEnergy Main LV switchgear</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Catalog Number</strong></td><td class="specification-value">284245</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Model Code</strong></td><td class="specification-value">XSFH20</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Height</strong></td><td class="specification-value">1910 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Width</strong></td><td class="specification-value">70.5 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Length/Depth</strong></td><td class="specification-value">40 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Weight</strong></td><td class="specification-value">21 kg</td></tr>
          </table>
        </div>
        <a href="https://www.eaton.com/us/en-us/skuPage.284245.pdf">Eaton Specification Sheet - 284245</a>
      </body></html>
    `;
    const siblingHtml = exactHtml
      .replaceAll("284245", "150482")
      .replace("XSFH20</td>", "XSFH20-I-D</td>")
      .replace("21 kg", "17.138 kg")
      .replace("70.5 mm", "65.5 mm");
    const context = {
      manufacturer: {
        id: "eaton",
        canonicalName: "Eaton",
        shortName: "EAT",
        rateLimitMs: 0,
        officialBaseUrls: ["https://www.eaton.com"],
        localizedUrlTemplates: [],
        fallbackSources: [],
        scrapeRecipe: { searchUrlTemplates: [searchUrl] }
      },
      http: {
        fetchText: async (url: string) => {
          if (url === searchUrl) return fetched(searchJson, url);
          if (/skuPage\.XSFH20\.html/i.test(url)) return fetched("<html><title>404 | Eaton</title><h1>404</h1></html>", url);
          if (url === "https://www.eaton.com/us/en-us/skuPage.284245.html") return fetched(exactHtml, url);
          if (url === "https://www.eaton.com/us/en-us/skuPage.150482.html") return fetched(siblingHtml, url);
          throw new Error(`Unexpected URL ${url}`);
        }
      },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: {
        scrape: async () => undefined
      }
    } as unknown as ScrapeContext;

    const result = await connector.scrape("XSFH20", context);

    expect(result.status).toBe("found");
    expect(result.productUrl).toBe("https://www.eaton.com/us/en-us/skuPage.284245.html");
    expect(result.attributes.some((attr) => attr.name === "Model Code" && attr.value === "XSFH20")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Model Code" && attr.value === "XSFH20-I-D")).toBe(false);
    expect(result.normalized.weight).toBe("21 kg");
    expect(result.documents).toContainEqual(
      expect.objectContaining({
        type: "datasheet",
        url: "https://www.eaton.com/us/en-us/skuPage.284245.pdf"
      })
    );
  });

  it("parses localized Eaton reader fields that are not in the fixed label list", () => {
    const markdown = `
Title: 197517 | Eaton Moeller® series EASY I/O expansion | Eaton
# 197517
Modellkode: EASY-E4-DC-4PE1P
Eaton Moeller® series EASY I/O expansion for easyE4 with temperature detection Pt100, Pt1000 or Ni1000, 24 VDC, analog inputs: 4, push-in
## General specifications
Product Name
Eaton Moeller® series EASY I/O expansion
Catalog Number
197517
EAN
4015081940950
Product Length/Depth
58 mm
Product Height
90 mm
Product Width
36 mm
Product Weight
0.1 kg
Certifications
UL Listed
CE
Model Code
EASY-E4-DC-4PE1P
## Miljøforhold
Ambient operating temperature - max
55 °C
Relative humidity
5 - 95 % (IEC 60068-2-30, IEC 60068-2-78)
## Kommunikasjon
Connection type
Push in terminals
## Elektrisk klassifisering
Power consumption
1 W
Rated operational voltage
20.4 - 28.8 V DC
24 V DC (-15 %/+ 20 % - power supply)
Supply voltage at DC - max
28.8 VDC
Supply voltage at DC - min
20.4 VDC
## Generell informasjon
Degree of protection
IP20
Protocol
MODBUS
Software
EASYSOFT-SWLIC/easySoft
Used with
easyE4
## Inn-/utgang
Input
Input type resistance sensor: Platinum sensor Pt100
Input current
40 mA
Number of inputs (analog)
4
Number of outputs (digital)
0
## Terminalkapasitet
Terminal capacity
0.2 - 2.5 mm² (22 - 12 AWG), flexible with ferrule
## Declarations of conformity
* [eaton-i-o-expansion-declaration-of-conformity-eu251486en.pdf](https://www.eaton.com/content/dam/eaton/products/industrialcontrols-drives-automation-sensors/easy-relays/eaton-i-o-expansion-declaration-of-conformity-eu251486en.pdf)
## eCAD model
* [DA-CE-ETN.EASY-E4-DC-4PE1P](https://www.eaton.com/content/dam/eaton/products/industrialcontrols-drives-automation-sensors/easy-relays/DA-CE-ETN.EASY-E4-DC-4PE1P)
    `;
    const result = parseEatonProductPage(
      "197517",
      fetched(markdown, "https://r.jina.ai/http://www.eaton.com/no/no-no/skuPage.197517.html"),
      "https://www.eaton.com/no/no-no/skuPage.197517.html"
    );

    expect(result.status).toBe("found");
    expect(result.normalized.dimensions).toBe("90 x 36 x 58 mm");
    expect(result.normalized.weight).toBe("0.1 kg");
    expect(result.normalized.voltage).toContain("20.4...28.8 V DC");
    expect(result.normalized.current).toBe("40 mA");
    expect(result.normalized.protection).toBe("IP20");
    expect(result.attributes.some((attr) => attr.name === "Supply voltage at DC - max" && attr.value === "28.8 VDC")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Number of inputs (analog)" && attr.value === "4")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Terminal capacity" && attr.value.includes("0.2 - 2.5 mm²"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "certificate" && doc.label.includes("declaration-of-conformity"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "cad" && doc.label.includes("DA-CE-ETN"))).toBe(true);
  });

  it("parses Eaton direct HTML specification sections and resources", () => {
    const html = `
      <html><head>
        <title>PDG23M0060TFFJ | Eaton Power Defense molded case circuit breaker | Eaton</title>
        <meta name="description" content="PDG23M0060TFFJ - Eaton Power Defense molded case circuit breaker, Frame 2, Three Pole, 60A, 65kA/480V" />
        <meta property="og:title" content="PDG23M0060TFFJ | Eaton Power Defense molded case circuit breaker | Eaton" />
      </head><body>
        <h1 class="module-product-detail-card-v2__title">PDG23M0060TFFJ</h1>
        <img src="https://www.eaton.com/mdmfiles/PDM60890391/PDG23P0225TFFN_BK/90x90_96dpi" alt="PDG23M0060TFFJ - Power Defense molded case circuit breaker" />
        <div class="product-specification-item">
          <h2 class="product-specification-item__title">General specifications</h2>
          <table>
            <tr class="specification-row"><td class="specification-title"><strong>Product Name</strong></td><td class="specification-value">Eaton Power Defense molded case circuit breaker</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Catalog Number</strong></td><td class="specification-value">PDG23M0060TFFJ</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Length/Depth</strong></td><td class="specification-value">88.9 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Height</strong></td><td class="specification-value">152.4 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Width</strong></td><td class="specification-value">104.6 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Weight</strong></td><td class="specification-value">1.82 kg</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Certifications</strong></td><td class="specification-value">CCC Marked<br>IEC 60947-2<br>UL 489<br>CSA</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Type</strong></td><td class="specification-value">Molded case circuit breaker</td></tr>
          </table>
        </div>
        <div class="product-specification-item">
          <h2 class="product-specification-item__title">Delivery program</h2>
          <table>
            <tr class="specification-row"><td class="specification-title"><strong>Amperage Rating</strong></td><td class="specification-value">60 A</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Number of poles</strong></td><td class="specification-value">Three-pole</td></tr>
          </table>
        </div>
        <div class="product-specification-item">
          <h2 class="product-specification-item__title">Technical data - Electrical</h2>
          <table>
            <tr class="specification-row"><td class="specification-title"><strong>Voltage rating</strong></td><td class="specification-value">600 Vac</td></tr>
          </table>
        </div>
        <a href="https://www.eaton.com/us/en-us/skuPage.PDG23M0060TFFJ.pdf">Eaton Specification Sheet - PDG23M0060TFFJ</a>
        <a href="https://www.eaton.com/content/dam/eaton/products/electrical-circuit-protection/molded-case-circuit-breakers/pdg23m0060tffj-3d.stp">3D drawing</a>
      </body></html>
    `;
    const result = parseEatonProductPage(
      "PDG23M0060TFFJ",
      fetched(html, "https://www.eaton.com/us/en-us/skuPage.PDG23M0060TFFJ.html"),
      "https://www.eaton.com/us/en-us/skuPage.PDG23M0060TFFJ.html"
    );

    expect(result.status).toBe("found");
    expect(result.normalized.weight).toBe("1.82 kg");
    expect(result.normalized.dimensions).toBe("152.4 x 104.6 x 88.9 mm");
    expect(result.normalized.voltage).toBe("600 V AC");
    expect(result.normalized.current).toBe("60 A");
    expect(result.attributes.some((attr) => attr.group === "Delivery program" && attr.name === "Amperage Rating")).toBe(true);
    expect(result.attributes.find((attr) => attr.name === "Certifications")?.value).toContain("UL 489");
    expect(result.documents.some((doc) => doc.type === "image" && doc.url.includes("dynamicmedia.eaton.com/is/image/eaton/PDG23P0225TFFN_BK"))).toBe(false);
    expect(result.documents.some((doc) => doc.type === "datasheet")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "cad")).toBe(true);
  });

  it("rejects an Eaton sibling gallery image while preserving related-product metadata", () => {
    const html = `
      <html><head>
        <title>002242 | Eaton xEffect Ci Enclosures Switch- & Controlgear Enclosure | Eaton</title>
      </head><body>
        <h1>002242</h1>
        <img class="hide gallery-item-img" src="https://www.eaton.com/mdmfiles/PDM89946573/VT50213_L/500x500_72dpi" alt="002242 - sku page" />
        <div class="product-specification-item">
          <h2 class="product-specification-item__title">General specifications</h2>
          <table>
            <tr class="specification-row"><td class="specification-title"><strong>Product Name</strong></td><td class="specification-value">Eaton xEffect Ci Enclosures Switch- & Controlgear Enclosure</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Catalog Number</strong></td><td class="specification-value">002242</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Length/Depth</strong></td><td class="specification-value">225 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Height</strong></td><td class="specification-value">296 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Width</strong></td><td class="specification-value">421 mm</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Weight</strong></td><td class="specification-value">3.099 kg</td></tr>
          </table>
        </div>
        <img src="/content/dam/eaton/resources/siteconfig/360.png" alt="360 product view" />
        <div class="resource-list-item">
          <h2 class="resource-list-item__title">Characteristic curve</h2>
          <a href="https://www.eaton.com/content/dam/eaton/products/control-drives-automation-sensors/eaton-electrical-timers-easy-control-relays-characteristic-curve-002.eps.thumb.580.580.png">timer characteristic curve</a>
          <img src="https://www.eaton.com/content/dam/eaton/products/control-drives-automation-sensors/eaton-electrical-timers-easy-control-relays-characteristic-curve-002.eps.thumb.580.580.png" alt="timer characteristic curve" />
        </div>
        <div class="module-related-products upsell-products">
          <div class="related-products-component__card">
            <a href="/us/en-us/skuPage.057621.html">057621</a>
            <img class="rendition__image img-responsive" src="https://www.eaton.com/mdmfiles/PDM89946002/3200PIC-261_C/220x220_96dpi" alt="" />
            <p>057621 Eaton xEnergy Safety Ci LV systems LV switchgear. Cable clamp, for 2 cables D=14-54mm</p>
          </div>
        </div>
      </body></html>
    `;
    const result = parseEatonProductPage(
      "002242",
      fetched(html, "https://www.eaton.com/us/en-us/skuPage.002242.html"),
      "https://www.eaton.com/us/en-us/skuPage.002242.html"
    );

    const images = result.documents.filter((doc) => doc.type === "image");
    expect(images).toHaveLength(0);
    expect(result.documents.some((doc) => doc.type === "other" && doc.label.includes("characteristic curve"))).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "Designed to work together" && attr.name === "Related Product" && attr.value.includes("057621"))).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Related Product" && attr.value.includes("Cable clamp"))).toBe(true);
  });

  it("parses Eaton structured product metadata, breadcrumbs, and fallback images", () => {
    const html = `
      <html><head>
        <title>ABC-LD | Eaton structured product | Eaton</title>
        <link rel="canonical" href="https://www.eaton.com/us/en-us/skuPage.ABC-LD.html" />
        <meta property="og:title" content="ABC-LD | Eaton structured product | Eaton" />
        <meta property="og:description" content="Structured product for controls" />
        <meta name="coveo:product_brand" content="Eaton" />
        <meta name="coveo:product_core_group" content="Industrial controls" />
        <meta property="og:image" content="https://www.eaton.com/mdmfiles/PDM123456/ABC-LD_MAIN/500x500_72dpi" />
        <script type="text/javascript">
          let dataLayerJson = {
            "country": "us",
            "language": "en-us",
            "pageType": "product sku",
            "productFamily": "sku page",
            "productSku": "ABC-LD",
            "productName": "000000||Control relays",
            "domain": "www.eaton.com"
          };
        </script>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "schema:Product",
            "sku": "ABC-LD",
            "name": "Eaton structured product",
            "brand": {"@type": "Brand", "name": "Eaton"},
            "category": "Control relays",
            "image": "https://www.eaton.com/mdmfiles/PDM123456/ABC-LD_MAIN/500x500_72dpi"
          }
        </script>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "BreadcrumbList",
            "itemListElement": [
              {"@type": "ListItem", "position": 1, "name": "Products"},
              {"@type": "ListItem", "position": 2, "name": "Industrial controls"},
              {"@type": "ListItem", "position": 3, "name": "Control relays"}
            ]
          }
        </script>
      </head><body>
        <nav class="breadcrumb"><a>Products</a><a>Industrial controls</a><a>Control relays</a></nav>
        <h1>ABC-LD</h1>
      </body></html>
    `;
    const result = parseEatonProductPage(
      "ABC-LD",
      fetched(html, "https://www.eaton.com/us/en-us/skuPage.ABC-LD.html"),
      "https://www.eaton.com/us/en-us/skuPage.ABC-LD.html"
    );

    expect(result.status).toBe("found");
    expect(result.attributes.some((attr) => attr.group === "Structured Product Data" && attr.name === "SKU" && attr.value === "ABC-LD")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Product Core Group" && attr.value === "Industrial controls")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "Eaton data layer" && attr.name === "Product SKU" && attr.value === "ABC-LD")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "Eaton data layer" && attr.name === "Product Name" && attr.value === "Control relays")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "Page metadata" && attr.name === "Open Graph Description" && attr.value === "Structured product for controls")).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "Page metadata" && attr.name === "Canonical URL" && attr.value.endsWith("/skuPage.ABC-LD.html"))).toBe(true);
    expect(result.attributes.some((attr) => attr.group === "Product hierarchy" && attr.name === "Breadcrumb" && attr.value.includes("Control relays"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "image" && doc.url.includes("ABC-LD_MAIN"))).toBe(true);
  });

  it("normalizes Eaton generated spec sheet labels and keeps resource categories", () => {
    const html = `
      <html><head><title>ABC-LD | Eaton test product | Eaton</title></head><body>
        <h1>ABC-LD</h1>
        <div class="product-specification-item">
          <h2 class="product-specification-item__title">General specifications</h2>
          <table>
            <tr class="specification-row"><td class="specification-title"><strong>Product Name</strong></td><td class="specification-value">Eaton test product</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Catalog Number</strong></td><td class="specification-value">ABC-LD</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Weight</strong></td><td class="specification-value">1 kg</td></tr>
          </table>
        </div>
        <a id="linktopdf" href="https://www.eaton.com/us/en-us/skuPage.ABC-LD.pdf">Product specifications</a>
        <div class="resource-list-item">
          <h2 class="resource-list-item__title">mCAD model</h2>
          <a class="resource-list__title-link" href="https://www.eaton.com/content/dam/eaton/cad/mcad/step/abc_ld.stp">abc_ld.stp</a>
        </div>
        <div class="resource-list-item">
          <h2 class="resource-list-item__title">Declarations of conformity</h2>
          <a class="resource-list__title-link" href="https://www.eaton.com/content/dam/eaton/products/controls/abc-declaration-of-conformity.pdf">abc-declaration-of-conformity.pdf</a>
        </div>
      </body></html>
    `;
    const result = parseEatonProductPage(
      "ABC-LD",
      fetched(html, "https://www.eaton.com/us/en-us/skuPage.ABC-LD.html"),
      "https://www.eaton.com/us/en-us/skuPage.ABC-LD.html"
    );

    expect(result.status).toBe("found");
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.label === "Eaton Specification Sheet - ABC-LD")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "cad" && doc.label === "abc_ld.stp (mCAD model)")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "certificate" && doc.label === "abc-declaration-of-conformity.pdf (Declarations of conformity)")).toBe(true);
  });

  it("extracts Eaton hidden resource payload documents from product HTML", () => {
    const html = `
      <html><head><title>ABC-LD | Eaton test product | Eaton</title></head><body>
        <h1>ABC-LD</h1>
        <div class="product-specification-item">
          <h2 class="product-specification-item__title">General specifications</h2>
          <table>
            <tr class="specification-row"><td class="specification-title"><strong>Product Name</strong></td><td class="specification-value">Eaton test product</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Catalog Number</strong></td><td class="specification-value">ABC-LD</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Product Weight</strong></td><td class="specification-value">1 kg</td></tr>
          </table>
        </div>
        <script>
          window.eatonResources = {
            "resources": [
              {
                "title": "Eaton Specification Sheet - ABC-LD",
                "documentType": "Product data sheet",
                "url": "https:\\/\\/www.eaton.com\\/us\\/en-us\\/skuPage.ABC-LD.pdf"
              },
              {
                "title": "abc-ld-declaration-of-conformity.pdf",
                "documentType": "Declarations of conformity",
                "downloadUrl": "\\/content\\/dam\\/eaton\\/products\\/controls\\/abc-ld-declaration-of-conformity.pdf"
              },
              {
                "resourceTitle": "ABC-LD 3D mCAD model",
                "downloadUrl": "\\/content\\/dam\\/eaton\\/cad\\/mcad\\/step\\/abc_ld.stp"
              }
            ]
          };
        </script>
      </body></html>
    `;
    const result = parseEatonProductPage(
      "ABC-LD",
      fetched(html, "https://www.eaton.com/us/en-us/skuPage.ABC-LD.html"),
      "https://www.eaton.com/us/en-us/skuPage.ABC-LD.html"
    );

    expect(result.status).toBe("found");
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.label === "Eaton Specification Sheet - ABC-LD")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "certificate" && doc.url.endsWith("/abc-ld-declaration-of-conformity.pdf"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "cad" && doc.label === "ABC-LD 3D mCAD model")).toBe(true);
  });

  it("extracts Eaton hidden PDF query resources without extension suffixes", () => {
    const html = `
      <html><body>
        <h1>ABC-LD</h1>
        <p>Catalog Number ABC-LD</p>
        <script>
          window.eatonResources = {
            "resources": [
              {
                "title": "ABC-LD technical datasheet",
                "documentType": "Product data sheet",
                "downloadUrl": "https:\\/\\/www.eaton.com\\/download?documentId=ABC-LD-SPEC&format=pdf&utm_source=search"
              },
              {
                "title": "ABC-LD installation instructions",
                "documentType": "Instruction sheet",
                "downloadUrl": "\\/download?documentId=ABC-LD-INSTALL&format=pdf"
              }
            ]
          };
        </script>
      </body></html>
    `;
    const result = parseEatonProductPage(
      "ABC-LD",
      fetched(html, "https://www.eaton.com/us/en-us/skuPage.ABC-LD.html"),
      "https://www.eaton.com/us/en-us/skuPage.ABC-LD.html"
    );

    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url.includes("documentId=ABC-LD-SPEC"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "manual" && doc.url.includes("documentId=ABC-LD-INSTALL"))).toBe(true);
  });

  it("deduplicates equivalent Eaton PDF links with reordered query strings and tracking params", () => {
    const html = `
      <html><body>
        <h1>ABC-LD</h1>
        <p>Catalog Number ABC-LD</p>
        <a href="https://www.eaton.com/download?documentId=ABC-LD&format=pdf&utm_source=search">ABC-LD datasheet</a>
        <a href="https://www.eaton.com/download?format=pdf&documentId=ABC-LD">Eaton Specification Sheet - ABC-LD</a>
      </body></html>
    `;
    const result = parseEatonProductPage(
      "ABC-LD",
      fetched(html, "https://www.eaton.com/us/en-us/skuPage.ABC-LD.html"),
      "https://www.eaton.com/us/en-us/skuPage.ABC-LD.html"
    );

    const matchingDocuments = result.documents.filter((doc) => /documentId=ABC-LD/.test(doc.url));
    expect(matchingDocuments).toHaveLength(1);
    expect(matchingDocuments[0]?.label).toBe("Eaton Specification Sheet - ABC-LD");
  });

  it("does not parse Eaton static HTML meta tags as markdown attributes", () => {
    const html = `
      <html><head>
        <meta property="og:title" content="220PC01A | Eaton pushbutton cap | Eaton" />
        <meta property="twitter:title" content="220PC01A | Eaton pushbutton cap | Eaton" />
      </head><body>
        <h1>220PC01A</h1>
        <div class="product-specification-item">
          <h2 class="product-specification-item__title">General specifications</h2>
          <table>
            <tr class="specification-row"><td class="specification-title"><strong>Product Name</strong></td><td class="specification-value">Eaton pushbutton cap</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Catalog Number</strong></td><td class="specification-value">220PC01A</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Type</strong></td><td class="specification-value">Clear cap</td></tr>
            <tr class="specification-row"><td class="specification-title"><strong>Illumination</strong></td><td class="specification-value">Illuminated</td></tr>
          </table>
        </div>
      </body></html>
    `;
    const result = parseEatonProductPage(
      "220PC01A",
      fetched(html, "https://www.eaton.com/us/en-us/skuPage.220PC01A.html"),
      "https://www.eaton.com/us/en-us/skuPage.220PC01A.html"
    );

    expect(result.status).toBe("found");
    expect(result.attributes.some((attr) => attr.name === "Type" && attr.value === "Clear cap")).toBe(true);
    expect(result.attributes.some((attr) => attr.name.includes("<meta") || attr.name === "220PC01A")).toBe(false);
  });

  it("prefers the discovered exact Schneider locale for ABL6TS and Harmony GXU pages", () => {
    expect(buildSchneiderOfficialUrls("ABL6TS06B")[0]).toBe("https://www.se.com/id/en/product/ABL6TS06B/");
    expect(buildSchneiderOfficialUrls("HMIGXU3512")[0]).toBe("https://www.se.com/id/en/product/HMIGXU3512/");
    expect(buildSchneiderOfficialUrls("XMLR010G0T26")[0]).toBe("https://telemecaniquesensors.com/global/en/product/reference/XMLR010G0T26");
    expect(buildSchneiderOfficialUrls("A9F74110")[0]).toBe("https://www.se.com/id/en/product/A9F74110/");
  });

  it("parses Schneider embedded product characteristics, documents, and images", () => {
    const html = `
      <html><head>
        <link rel="canonical" href="https://www.se.com/us/en/product/NSYS3D3215/wall-mounted-steel-enclosure/" />
      </head><body>
        &quot;productId&quot;:&quot;NSYS3D3215&quot;,&quot;productInfo&quot;:{&quot;brand&quot;:&quot;Schneider Electric&quot;,&quot;description&quot;:&quot;Wall mounted steel enclosure, PanelSeT S3D, plain door, without mounting plate, 300x200x150mm, IP66, IK10&quot;}
        &quot;characteristicName&quot;:&quot;Enclosure nominal height&quot;,&quot;characteristicValues&quot;:[{&quot;needUpperCase&quot;:true,&quot;labelText&quot;:&quot;11.8 in (300 mm)&quot;}]
        &quot;characteristicName&quot;:&quot;Enclosure nominal width&quot;,&quot;characteristicValues&quot;:[{&quot;needUpperCase&quot;:true,&quot;labelText&quot;:&quot;7.9 in (200 mm)&quot;}]
        &quot;characteristicName&quot;:&quot;Enclosure nominal depth&quot;,&quot;characteristicValues&quot;:[{&quot;needUpperCase&quot;:true,&quot;labelText&quot;:&quot;5.9 in (150 mm)&quot;}]
        &quot;characteristicName&quot;:&quot;Material&quot;,&quot;characteristicValues&quot;:[{&quot;needUpperCase&quot;:true,&quot;labelText&quot;:&quot;steel&quot;}]
        &quot;characteristicName&quot;:&quot;Product Certifications&quot;,&quot;characteristicValues&quot;:[{&quot;needUpperCase&quot;:true,&quot;labelText&quot;:&quot;BV&quot;},{&quot;needUpperCase&quot;:true,&quot;labelText&quot;:&quot;UL&quot;},{&quot;needUpperCase&quot;:true,&quot;labelText&quot;:&quot;cUL&quot;}]
        &quot;characteristicName&quot;:&quot;Product Weight&quot;,&quot;characteristicValues&quot;:[{&quot;needUpperCase&quot;:true,&quot;labelText&quot;:&quot;6.66 lb(US) (3.02 kg)&quot;}]
        &quot;characteristicName&quot;:&quot;IP degree of protection&quot;,&quot;characteristicValues&quot;:[{&quot;needUpperCase&quot;:true,&quot;labelText&quot;:&quot;IP66 IEC 60529&quot;}]
        &quot;url&quot;:&quot;https://download.schneider-electric.com/files?p_Doc_Ref=NSYS3D3215_IoPmain-ODA20&amp;p_File_Type=rendition_1500_jpg&quot;
        &quot;url&quot;:&quot;https://download.schneider-electric.com/files?p_File_Type=rendition_1500_jpg&amp;p_Doc_Ref=NSYS3D3215_IoPmain-ODA20&amp;utm_source=search&quot;
        &quot;url&quot;:&quot;/us/en/product/download-pdf/NSYS3D3215?filename=NSYS3D3215.pdf&quot;
        &quot;url&quot;:&quot;https://download.schneider-electric.com/files?p_enDocType=CAD&amp;p_File_Name=NSYS3D3215_3D-Simplified.stp&amp;p_Doc_Ref=NSYS3D3215_3D-CAD&quot;
      </body></html>
    `;
    const result = parseSchneiderProductPage("NSYS3D3215", fetched(html, "https://www.se.com/us/en/product/NSYS3D3215/"));

    expect(result.status).toBe("found");
    expect(result.normalized.weight).toBe("6.66 lb(US) (3.02 kg)");
    expect(result.normalized.dimensions).toBe("H 11.8 in (300 mm) x W 7.9 in (200 mm) x D 5.9 in (150 mm)");
    expect(result.normalized.material).toBe("steel");
    expect(result.normalized.protection).toContain("IP66 IEC 60529");
    expect(result.normalized.certificates).toContain("UL");
    expect(result.normalized.certificates).toContain("cUL");
    expect(result.documents.some((doc) => doc.type === "image")).toBe(true);
    expect(result.documents.filter((doc) => /NSYS3D3215_IoPmain-ODA20/.test(doc.url))).toHaveLength(1);
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url.includes("/download-pdf/NSYS3D3215"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "cad")).toBe(true);
  });

  it("accepts Schneider gallery images labeled for the exact SKU when the asset ref is shared", () => {
    const html = `
      <html><body>
        &quot;productId&quot;:&quot;A9R11240&quot;
        <img alt="A9R11240 Product picture Schneider Electric"
          src="https://download.schneider-electric.com/files?p_Doc_Ref=PB104472_IoP-Default&amp;p_File_Type=rendition_369_jpg" />
        <img alt="A9R11240 Product diagram Schneider Electric"
          src="https://download.schneider-electric.com/files?p_Doc_Ref=A9R11240_diagram&amp;p_File_Type=rendition_369_jpg" />
      </body></html>
    `;
    const result = parseSchneiderProductPage("A9R11240", fetched(html, "https://www.se.com/id/en/product/A9R11240/"));

    expect(result.documents.filter((doc) => doc.type === "image")).toEqual([
      expect.objectContaining({
        label: "A9R11240 Product picture Schneider Electric",
        url: expect.stringContaining("PB104472_IoP-Default")
      })
    ]);
  });

  it("accepts Schneider productMedia pictures whose shared asset ref is linked to the exact SKU", () => {
    const html = `
      <html><body>
        &quot;productId&quot;:&quot;TM221CE24T&quot;,
        &quot;productMedia&quot;:{&quot;zoomPictureDesktop&quot;:{&quot;title&quot;:&quot;Schneider Electric TM221CE24T Picture&quot;,
        &quot;url&quot;:&quot;https://download.schneider-electric.com/files?p_Doc_Ref=PF130230&amp;p_File_Type=rendition_1500_jpg&quot;}}
      </body></html>
    `;
    const result = parseSchneiderProductPage("TM221CE24T", fetched(html, "https://www.se.com/us/en/product/TM221CE24T/"));

    expect(result.documents.some((doc) => doc.type === "image" && doc.url.includes("PF130230"))).toBe(true);
  });

  it("rejects blocked Schneider pages before catalog-only extraction", () => {
    const html = `<html><head><title>Access Denied</title></head><body>Access Denied for /us/en/product/NSYS3D3215/</body></html>`;
    const result = parseSchneiderProductPage(
      "NSYS3D3215",
      { ...fetched(html, "https://www.se.com/us/en/product/NSYS3D3215/"), statusCode: 403 }
    );

    expect(result.status).toBe("failed");
    expect(result.attributes).toHaveLength(0);
    expect(result.error).toContain("blocked");
  });

  it("rejects Schneider country-selector pages as product matches", () => {
    const html = `
      <html>
        <head><title>Country Selector</title></head>
        <body>Choose your country for sourceId=XS618B1PAL2</body>
      </html>
    `;
    const result = parseSchneiderProductPage(
      "XS618B1PAL2",
      fetched(html, "https://www.se.com/ww/en/product-country-selector/?pageType=product&sourceId=XS618B1PAL2")
    );

    expect(result.status).toBe("failed");
    expect(result.attributes).toHaveLength(0);
    expect(result.error).toContain("selector");
  });

  it("parses Schneider readable datasheet markdown into key specifications", () => {
    const text = `
Title: GV2ME08.pdf

URL Source: https://www.se.com/us/en/product/download-pdf/GV2ME08

Markdown Content:
# TeSys Deca Manual Starter and Protector, thermal magnetic circuit protector, push buttons, 2.5 to 4 A, screw clamp GV2ME08

Product availability: Stock - Normally stocked in distribution facility Main Range TeSys Deca

Product name TeSys GV2

Product or Component Type Motor circuit breaker

Device short name GV2ME

## Complementary Poles description 3P

Motor power kW 1.1 kW 400/415 V AC 50/60 Hz 1.5 kW 500 V AC 50/60 Hz

Line Rated Current 4 A

Thermal protection adjustment range

2.5...4 A IEC 60947-2

Magnetic tripping current 74 A

[Ue] rated operational voltage 690 V AC 50/60 Hz IEC 60947-2

Width 1.8 in (45 mm)

Height 3.5 in (89 mm)

Depth 3.09 in (78.5 mm)

Product Weight 0.57 lb(US) (0.26 kg)

## Environment Standards EN/IEC 60947-2 EN/IEC 60947-4-1 UL 60947-4-1

Product Certi fi cations CCC UL CSA EAC ATEX BV UKCA

IP degree of protection IP20 IEC 60529

## Ordering and shipping details Category US10I1122367

GTIN 3389110343090
    `;
    const result = parseSchneiderDatasheetReaderPage(
      "GV2ME08",
      fetched(text, "https://r.jina.ai/http://https://www.se.com/us/en/product/download-pdf/GV2ME08")
    );

    expect(result.status).toBe("found");
    expect(result.title).toContain("TeSys Deca Manual Starter");
    expect(result.normalized.voltage).toBe("690 V AC 50/60 Hz IEC 60947-2");
    expect(result.normalized.current).toBe("2.5...4 A IEC 60947-2");
    expect(result.normalized.weight).toBe("0.57 lb(US) (0.26 kg)");
    expect(result.normalized.dimensions).toBe("H 3.5 in (89 mm) x W 1.8 in (45 mm) x D 3.09 in (78.5 mm)");
    expect(result.normalized.protection).toContain("IP20");
    expect(result.normalized.certificates).toContain("UL");
    expect(result.attributes.some((attr) => attr.name === "Product or Component Type" && attr.value === "Motor circuit breaker")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Main Range" && attr.value === "TeSys Deca")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "GTIN" && attr.value === "3389110343090")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url.includes("/download-pdf/GV2ME08"))).toBe(true);
  });

  it("parses Schneider readable datasheet markdown for discontinued power supplies", () => {
    const text = `
Title: ABL8REM24030.pdf

URL Source: https://www.se.com/us/en/product/download-pdf/ABL8REM24030

Markdown Content:
\uF322 Discontinued regulated power supply, Phaseo, 100 to 240 V, 24 V, 3 A ABL8REM24030

# \uF322 Discontinued on: Dec 1, 2020

Product availability: Non-Stock - Not normally stocked in distribution facility Main Range of Product Modicon Power Supply

Product or Component Type Power supply

Power supply type Regulated switch mode

Nominal input voltage 100...240 V AC phase to phase L1-L2 100...240 V AC single phase N-L1 110...220 V DC

Rated power in W 72 W

Output voltage 24 V DC

Power supply output current 3 A

## Complementary Input protection type Integrated fuse (not interchangeable)

Efficiency 84 %

Depth 4.7 in (120 mm)

Height 4.7 in (120 mm)

Width 1.06 in (27 mm)

Product Weight 1.15 lb(US) (0.52 kg)

## Product data sheet Marking CE

## Environment Standards UL 508 CSA C22.2 No 60950-1 EN/IEC 62368-1

Product Certi fi cations CSA 22-2 No 950 EAC RCM KC UL

IP degree of protection IP20 conforming to IEC 60529
    `;
    const result = parseSchneiderDatasheetReaderPage(
      "ABL8REM24030",
      fetched(text, "https://r.jina.ai/http://https://www.se.com/us/en/product/download-pdf/ABL8REM24030")
    );

    expect(result.status).toBe("found");
    expect(result.title).toContain("regulated power supply");
    expect(result.title).not.toContain("Discontinued on");
    expect(result.normalized.voltage).toBe("24 V DC");
    expect(result.normalized.current).toBe("3 A");
    expect(result.normalized.weight).toBe("1.15 lb(US) (0.52 kg)");
    expect(result.normalized.dimensions).toBe("H 4.7 in (120 mm) x W 1.06 in (27 mm) x D 4.7 in (120 mm)");
    expect(result.normalized.protection).toContain("IP20");
    expect(result.normalized.certificates).toContain("UL");
    expect(result.attributes.some((attr) => attr.group === "Schneider Lifecycle" && attr.name === "Discontinued on" && attr.value === "Dec 1, 2020")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Main Range of Product" && attr.value === "Modicon Power Supply")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Product or Component Type" && attr.value === "Power supply")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Rated power in W" && attr.value === "72 W")).toBe(true);
  });

  it("parses Schneider readable datasheets from non-US locales and split chained commercial labels", () => {
    const text = `
Title: LV429630.pdf

URL Source: https://www.se.com/uk/en/product/download-pdf/LV429630

Markdown Content:
# Discontinued Circuit breaker, ComPact NSX100F, 36kA/415VAC, TMD trip unit 100A, 3 poles 3d LV429630

Discontinued on: Jun 15, 2023

Product availability: Non-Stock - Not normally stocked in distribution facility Important message: This product has been switched to new ComPacT range and is no longer commercialized. Main Range ComPact

Product name ComPact NSX

Product or Component Type Circuit breaker

Line Rated Current 100 A 104 °F (40 °C)

[Ue] rated operational voltage 690 V AC 50/60 Hz

Height 161 mm

Width 105 mm

Depth 86 mm

Product Weight 2.05 kg
    `;
    const result = parseSchneiderDatasheetReaderPage(
      "LV429630",
      fetched(text, "https://r.jina.ai/http://https://www.se.com/uk/en/product/download-pdf/LV429630")
    );

    expect(result.status).toBe("found");
    expect(result.productUrl).toBe("https://www.se.com/uk/en/product/LV429630/");
    expect(result.normalized.voltage).toBe("690 V AC 50/60 Hz");
    expect(result.normalized.current).toBe("100 A 104 °F (40 °C)");
    expect(result.attributes.some((attr) => attr.group === "Schneider Lifecycle" && attr.name === "Discontinued on" && attr.value === "Jun 15, 2023")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Product availability" && attr.value === "Non-Stock - Not normally stocked in distribution facility")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Important message" && attr.value.includes("new ComPacT range"))).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Main Range" && attr.value === "ComPact")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url.includes("/uk/en/product/download-pdf/LV429630"))).toBe(true);
  });

  it("parses Schneider sensor datasheet labels from global readable markdown", () => {
    const text = `
Title: XS618B1PAL2.pdf

URL Source: https://www.se.com/ww/en/product/download-pdf/XS618B1PAL2

Markdown Content:
# Discontinued Inductive proximity sensors XS, inductive sensor XS6 M18, L62mm, brass, Sn8mm, 12...48 VDC, cable 2 m XS618B1PAL2

Range of product Telemecanique Inductive proximity sensors XS

Sensor type Inductive proximity sensor

Sensor design Cylindrical M18

[Sn] nominal sensing distance 8 mm

Discrete output type PNP

[Us] rated supply voltage 12...48 V DC with reverse polarity protection

Switching capacity in mA <= 200 mA DC with overload and short-circuit protection

Cable length 2 m

Enclosure material Nickel plated brass

IP degree of protection IP68 conforming to IEC 60529 IP69K conforming to DIN 40050
    `;
    const result = parseSchneiderDatasheetReaderPage(
      "XS618B1PAL2",
      fetched(text, "https://r.jina.ai/http://https://www.se.com/ww/en/product/download-pdf/XS618B1PAL2")
    );

    expect(result.status).toBe("found");
    expect(result.productUrl).toBe("https://www.se.com/ww/en/product/XS618B1PAL2/");
    expect(result.normalized.voltage).toBe("12...48 V DC with reverse polarity protection");
    expect(result.normalized.current).toBe("<= 200 mA DC with overload and short-circuit protection");
    expect(result.normalized.material).toBe("Nickel plated brass");
    expect(result.attributes.some((attr) => attr.name === "Range of Product" && attr.value === "Telemecanique Inductive proximity sensors XS")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "[Sn] nominal sensing distance" && attr.value === "8 mm")).toBe(true);
  });

  it("parses Telemecanique sensor pages as Schneider official product data", () => {
    const html = `
      <html>
        <head><title>XS618B1PAL2 - Inductive proximity sensors XS, inductive sensor XS6 M18, L62mm, brass, Sn8mm, 12...48 VDC, cable 2 m | Telemecanique Sensors</title></head>
        <body>
          <h1>XS618B1PAL2</h1>
          <img src="https://download.schneider-electric.com/files?p_Doc_Ref=103187&p_File_Type=rendition_4000_png" alt="XS618B1PAL2 product image" />
          <a href="https://downloads.telemecaniquesensors.com/dam/datasheets/en/XS618B1PAL2_EN.pdf">Download pdf datasheet</a>
          <a href="/global/en/download/dam/MCADID0004033_3D-CAD_9">Inductive sensor XS6 M18 - L62mm brass Sn8mm cable - 3D CAD (dxf)</a>
          Datasheet
          Main
          Range of product
          Telemecanique Inductive proximity sensors XS
          Sensor type
          Inductive proximity sensor
          Material
          Metal
          [Us] rated supply voltage
          12...48 V DC with reverse polarity protection
          Switching capacity in mA
          <= 200 mA DC with overload and short-circuit protection
          IP degree of protection
          IP68 double insulation conforming to IEC 60529, IP69K conforming to DIN 40050
          Complementary
          Enclosure material
          Nickel plated brass
          Cable composition
          3 x 0.34 mm²
          Environment
          Product certifications
          CSAE2UL
          Documents & Downloads
        </body>
      </html>
    `;
    const result = parseTelemecaniqueProductPage(
      "XS618B1PAL2",
      fetched(html, "https://telemecaniquesensors.com/us/en/product/reference/XS618B1PAL2")
    );

    expect(result.status).toBe("found");
    expect(result.title).toContain("Inductive proximity sensors XS");
    expect(result.normalized.voltage).toBe("12...48 V DC with reverse polarity protection");
    expect(result.normalized.current).toBe("<= 200 mA DC with overload and short-circuit protection");
    expect(result.normalized.protection).toContain("IP68");
    expect(result.normalized.material).toBe("Nickel plated brass");
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url.includes("XS618B1PAL2_EN.pdf"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "cad" && doc.url.includes("MCADID0004033"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "image" && doc.url.includes("p_Doc_Ref=103187"))).toBe(true);
    expect(result.attributes.find((attr) => attr.name === "Sensor type")?.parser).toBe("schneider-telemecanique-product-page");
  });

  it("extracts the exact light-curtain PDP image and safety specifications", () => {
    const html = `
      <html><body>
        <figure class="left-container"><img src="https://dam.telemecaniquesensors.com/addon/tmss/PF141791-preview" /></figure>
        <h1>XUSL4E30H091N</h1>
        <p>Safety light curtain type 4, hand protection, R30, protected height 910 mm, sensing range 4–12 m</p>
        <a href="https://downloads.telemecaniquesensors.com/dam/datasheets/en/XUSL4E30H091N_EN.pdf">Download pdf datasheet</a>
        Datasheet
        Main
        Range of product
        Telemecanique Safety light curtains XUSL
        Product or component type
        Safety light curtain type 4
        Output type
        2 safety outputs OSSD solid-state PNP (arc suppression)
        Complementary
        Response time
        12.5 ms
        [Us] rated supply voltage
        24 V DC +/- 20 %
      </body></html>`;
    const result = parseTelemecaniqueProductPage(
      "XUSL4E30H091N",
      fetched(html, "https://telemecaniquesensors.com/global/en/product/reference/XUSL4E30H091N")
    );

    expect(result.documents).toContainEqual(expect.objectContaining({
      type: "image",
      label: "XUSL4E30H091N Product image",
      url: "https://dam.telemecaniquesensors.com/addon/tmss/PF141791-preview"
    }));
    expect(result.attributes).toContainEqual(expect.objectContaining({ name: "Output type", value: "2 safety outputs OSSD solid-state PNP (arc suppression)" }));
    expect(result.attributes).toContainEqual(expect.objectContaining({ name: "Response time", value: "12.5 ms" }));
  });

  it("parses Schneider PES structured data payloads", () => {
    const allData = {
      metaTags: {
        title: "GV2ME08 - TeSys Deca Manual Starter and Protector | Schneider Electric USA",
        description:
          "Schneider Electric USA. GV2ME08 - TeSys Deca Manual Starter and Protector, thermal magnetic circuit protector, push buttons, 2.5 to 4 A, screw clamp.",
        productId: "GV2ME08",
        canonicalUrl: "/us/en/product/GV2ME08/tesys-deca-manual-starter-and-protector/"
      },
      breadcrumbs: [
        { itemType: "BUSINESS", name: "Industrial Automation and Control" },
        { itemType: "CATEGORY", name: "Contactors and Protection Relays" },
        { itemType: "RANGE", nameForChat: "TeSys Deca Manual Starters and Protectors GV2" }
      ],
      base: {
        productInfo: {
          brand: "Schneider Electric",
          description: "TeSys Deca Manual Starter and Protector, thermal magnetic circuit protector"
        },
        productId: "GV2ME08",
        productCR: "GV2ME08",
        highlightedCharacteristics: { all: [{ label: "Product availability", values: ["Stock"] }] },
        ctaArea: { price: "179.93", currency: "USD" },
        productMedia: {
          zoomPictureDesktop: {
            title: "GV2ME08 product image",
            url: "https://download.schneider-electric.com/files?p_Doc_Ref=GV2ME08_Image&p_File_Type=rendition_1500_jpg"
          }
        },
        variants: {
          chars: [
            {
              title: "Thermal protection adjustment range",
              variants: [{ value: "2.5...4 A", productId: "GV2ME08", type: "selected" }]
            }
          ]
        }
      },
      specifications: {
        longDescSentences: ["Manual starter and protector for motor applications."],
        characteristicTables: [
          {
            tableName: "Main",
            rows: [
              { characteristicName: "Product or Component Type", characteristicValues: [{ labelText: "Motor circuit breaker" }] },
              { characteristicName: "Range", characteristicValues: [{ labelText: "TeSys Deca" }] }
            ]
          },
          {
            tableName: "Complementary",
            rows: [
              { characteristicName: "[Ue] rated operational voltage", characteristicValues: [{ labelText: "690 V AC 50/60 Hz" }] },
              { characteristicName: "Rated Current", characteristicValues: [{ labelText: "2.5...4 A" }] },
              { characteristicName: "Product Weight", characteristicValues: [{ labelText: "0.57 lb(US) (0.26 kg)" }] }
            ]
          }
        ]
      },
      environmentalData: {
        data: {
          groups: [
            {
              subGroups: [
                {
                  characteristicRecords: [
                    { charName: { labelText: "Total lifecycle Carbon footprint" }, charValue: { labelText: "11 kg CO2 eq." } }
                  ]
                }
              ]
            }
          ]
        }
      },
      assetBarRelatedProducts: {
        assetBar: {
          documents: [
            {
              url: "/us/en/product/download-pdf/GV2ME08?filename=GV2ME08.pdf",
              title: "Product Datasheet",
              documentType: "Product Data Sheet"
            },
            {
              url: "https://download.schneider-electric.com/files?p_enDocType=User+guide&p_File_Name=1672546-08.pdf&p_Doc_Ref=1672546",
              title: "User guide",
              documentType: "User guide"
            }
          ],
          secondaryDocuments: []
        }
      }
    };
    const html = `<html><body><pes-app-spryker-pdp plain-all-data='${htmlAttributeJson(allData)}'></pes-app-spryker-pdp></body></html>`;
    const result = parseSchneiderProductPage("GV2ME08", fetched(html, "https://www.se.com/us/en/product/GV2ME08/"));

    expect(result.status).toBe("found");
    expect(result.title).toBe("TeSys Deca Manual Starter and Protector, thermal magnetic circuit protector");
    expect(result.productUrl).toBe("https://www.se.com/us/en/product/GV2ME08/tesys-deca-manual-starter-and-protector/");
    expect(result.normalized.current).toBe("2.5...4 A");
    expect(result.normalized.voltage).toBe("690 V AC 50/60 Hz");
    expect(result.normalized.weight).toBe("0.57 lb(US) (0.26 kg)");
    expect(result.attributes.some((attr) => attr.group === "Schneider Main" && attr.name === "Product or Component Type")).toBe(true);
    expect(result.attributes.find((attr) => attr.name === "Product or Component Type")?.sourceType).toBe("official");
    expect(result.attributes.find((attr) => attr.name === "Product or Component Type")?.parser).toBe("schneider-product-page");
    expect(result.attributes.some((attr) => attr.group === "Schneider Product Hierarchy" && attr.name === "Category")).toBe(true);
    expect(result.attributes.some((attr) => attr.name === "Total lifecycle Carbon footprint" && attr.value === "11 kg CO2 eq.")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "datasheet" && doc.url.includes("/download-pdf/GV2ME08"))).toBe(true);
    expect(result.documents.find((doc) => doc.type === "datasheet")?.sourceType).toBe("official");
    expect(result.documents.some((doc) => doc.type === "manual" && doc.url.includes("1672546-08.pdf"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "image" && doc.url.includes("GV2ME08_Image"))).toBe(true);
  });

  it("parses Schneider marketplace Astro props payloads", () => {
    const props = {
      sku: [0, "XB4BA21"],
      brand: [0, "Schneider Electric"],
      productName: [0, "Harmony 22mm push button, black flush, spring return"],
      productSpecs: [
        1,
        [
          [
            0,
            {
              tableName: [0, "Main"],
              rows: [
                1,
                [
                  [0, { characteristicName: [0, "Product or Component Type"], characteristicValues: [1, [[0, { labelText: [0, "Push-button"] }]]] }],
                  [0, { characteristicName: [0, "[Ue] rated operational voltage"], characteristicValues: [1, [[0, { labelText: [0, "600 V"] }]]] }],
                  [0, { characteristicName: [0, "Contacts type and composition"], characteristicValues: [1, [[0, { labelText: [0, "1 NO"] }]]] }]
                ]
              ]
            }
          ]
        ]
      ],
      productDocs: [
        1,
        [
          [
            0,
            {
              url: [0, "https://download.schneider-electric.com/files?p_enDocType=Instruction+sheet&p_File_Name=BRU46063_00.pdf&p_Doc_Ref=BRU46063"],
              title: [0, "Instruction sheet"],
              documentType: [0, "Instruction sheet"]
            }
          ]
        ]
      ],
      productMedia: [
        0,
        {
          zoomPictureDesktop: [
            0,
            {
              title: [0, "XB4BA21 product image"],
              url: [0, "https://download.schneider-electric.com/files?p_Doc_Ref=XB4BA21_DA19&p_File_Type=rendition_1500_jpg"]
            }
          ]
        }
      ]
    };
    const html = `<html><body><astro-island props='${htmlAttributeJson(props)}'></astro-island></body></html>`;
    const result = parseSchneiderProductPage("XB4BA21", fetched(html, "https://shop.se.com/pro/us/en/product/harmony-22mm-push-button/"));

    expect(result.status).toBe("found");
    expect(result.title).toBe("Harmony 22mm push button, black flush, spring return");
    expect(result.normalized.voltage).toBe("600 V");
    expect(result.attributes.some((attr) => attr.group === "Schneider Main" && attr.value === "Push-button")).toBe(true);
    expect(result.documents.some((doc) => doc.type === "manual" && doc.url.includes("BRU46063_00.pdf"))).toBe(true);
    expect(result.documents.some((doc) => doc.type === "image" && doc.url.includes("XB4BA21_DA19"))).toBe(true);
  });

  it("parses Siemens public API product details", () => {
    const result = parseSiemensProductApiResponse(
      "6AG4141-5BB04-0FA0",
      fetched(
        JSON.stringify({
          products: [
            {
              itemId: "1",
              articleNumber: "6AG4141-5BB04-0FA0",
              uiNetWeightValue: "3,00 Kg",
              uiPackagingDimension: "Not available",
              thumbnailUrl: "https://mall.industry.siemens.com/image.jpg?size=thumb&id=6AG4141&utm_source=search",
              imageUrl: "https://mall.industry.siemens.com/image.jpg?id=6AG4141&size=thumb",
              description: "SIMATIC IPC427E, 24 V DC industrial power supply",
              materialShortText: "SIMATIC IPC427E",
              countryOfOrigin: "DE",
              upc: "195125000292"
            }
          ]
        }),
        "https://sieportal.siemens.com/api/mall/SearchApi/GetProductsDetails"
      )
    );

    expect(result.status).toBe("found");
    expect(result.normalized.weight).toBe("3,00 Kg");
    expect(result.normalized.voltage).toBeUndefined();
    expect(result.description).toContain("24 V DC");
    expect(result.localizedUrls?.de).toContain("mall/de/WW/Catalog/Product");
    expect(result.documents.filter((doc) => doc.type === "image")).toHaveLength(1);
    expect(result.documents.find((doc) => doc.type === "image")?.label).toBe("Product image");
    expect(result.attributes.some((attr) => attr.name === "Country Of Origin" && attr.value === "DE")).toBe(true);
  });

  it("prefers Siemens supply ratings over PLC output limits", () => {
    const normalized = normalizeSiemensFields([
      { group: "Electrical", name: "Output voltage", value: "20...0.1 V", sourceType: "official-fallback" },
      { group: "Electrical", name: "Supply voltage", value: "24 V DC / 20.4 V / 28.8 V", sourceType: "official-fallback" },
      { group: "Electrical", name: "Output current", value: "000 mA", sourceType: "official-fallback" },
      { group: "Electrical", name: "Current consumption (rated value)", value: "400 mA; CPU only", sourceType: "official-fallback" }
    ], []);

    expect(normalized.voltage).toBe("24 V DC / 20.4 V / 28.8 V");
    expect(normalized.current).toBe("400 mA");
  });

  // Trimmed but structurally faithful excerpt of the real Industry Online Support product-view
  // payload (`/webapp/pview/WW/en/S55499-D820$/`) for a Building Technologies stock number.
  const SIEMENS_BT_PVIEW = `<product><actmilestone>LF</actmilestone><articles>` +
    `<article><type>man</type><label>Manual</label><number>2</number><url>https://support.industry.siemens.com/cs/ww/en/ps/S55499-D820/man</url></article>` +
    `<article><type>cert</type><label>Certificate</label><number>5</number><url>https://support.industry.siemens.com/cs/ww/en/ps/S55499-D820/cert</url></article>` +
    `<article><type>TechnicalData</type><label>TechnicalData</label><number>1</number><url>https://support.industry.siemens.com/cs/ww/en/ps/S55499-D820/td</url></article>` +
    `</articles><descriptionlong>Rotary air damper actuator 25 Nm, without spring return</descriptionlong>` +
    `<descriptionshort>GBB341.1E  Damper actuator</descriptionshort>` +
    `<td><![CDATA[<html><body><table>` +
    `<tr><td>Technical specifications</td></tr>` +
    `<tr><td>Torque</td><td>25 Nm</td></tr>` +
    `<tr><td>Operating voltage</td><td>AC 100...240 V</td></tr>` +
    `<tr><td>Degree of protection</td><td>IP54</td></tr>` +
    `<tr><td>Ambient temperature, operation</td><td>-32...55 &deg;C</td></tr>` +
    `<tr><td>Dimensions (W x H x D)</td><td>100 x 300 x 67.5 mm</td></tr>` +
    `<tr><td>Further information</td></tr>` +
    `<tr><td>Product Catalog - HVAC</td><td>https://www.siemens.com/download?A6V14672355</td></tr>` +
    `</table></body></html>]]></td>` +
    `<milestones>` +
    `<milestone><abbreviation>VF</abbreviation><label>Sales release</label><date/></milestone>` +
    `<milestone><abbreviation>LF</abbreviation><label>Delivery release</label><date>20250512</date></milestone>` +
    `</milestones><mlfb>S55499-D820</mlfb><mlfbId>1772103</mlfbId>` +
    `<productimageurl>https://support.industry.siemens.com/cs/images/products/P_BT01_XX_08235I.jpg</productimageurl>` +
    `<producturl>https://support.industry.siemens.com/cs/ww/en/pv/S55499-D820/pi</producturl>` +
    `<successorproduct/></product>`;

  it("parses a Siemens Building Technologies stock number from the Online Support product view", () => {
    const result = parseSiemensBuildingTechnologiesPview(
      "S55499-D820",
      fetched(SIEMENS_BT_PVIEW, "https://support.industry.siemens.com/webapp/pview/WW/en/S55499-D820$/")
    );
    expect(result).toBeDefined();
    expect(result!.status).toBe("found");
    expect(result!.title).toBe("GBB341.1E Damper actuator");
    expect(result!.description).toBe("Rotary air damper actuator 25 Nm, without spring return");
    // Product URL must be the browser-renderable SiePortal catalog detail page, NOT the pview
    // `/pv/<sn>/pi` API entry point (which only 302s to a generic Support landing → dead link).
    expect(result!.productUrl).toBe("https://sieportal.siemens.com/en-ww/products-services/detail/S55499-D820");
    // The pview API URL is still kept as a data source for provenance.
    expect(result!.sources.some((s) => s.parser === "siemens-ios-pview-api" && s.url.includes("/webapp/pview/"))).toBe(true);
    expect(result!.attributes.some((a) => a.name === "Article Number" && a.value === "S55499-D820")).toBe(true);
    expect(result!.attributes.some((a) => a.name === "Lifecycle Status" && a.value === "Delivery release (2025-05-12)")).toBe(true);
    expect(result!.documents.some((d) => d.type === "image" && d.url.includes("P_BT01_XX_08235I.jpg"))).toBe(true);
    // Technical-specifications table mined from the embedded <td> HTML → normalized fields.
    expect(result!.normalized.voltage).toBe("AC 100...240 V");
    expect(result!.normalized.protection).toBe("IP54");
    expect(result!.normalized.dimensions).toBe("100 x 300 x 67.5 mm");
    expect(result!.normalized.operatingTemperatureMin).toBe("-32");
    expect(result!.normalized.operatingTemperatureMax).toBe("55");
    expect(result!.attributes.some((a) => a.group === "Siemens Technical Data" && a.name === "Torque" && a.value === "25 Nm")).toBe(true);
    // The "Further information" catalog link must not leak in as a spec.
    expect(result!.attributes.some((a) => /Product Catalog/i.test(a.name) || /siemens\.com\/download/i.test(a.value))).toBe(false);
  });

  it("reads the GTIN out of a GetProductsAndPrices response, ignoring GetProductsDetails-shaped payloads that lack it", () => {
    const body = JSON.stringify({
      products: [
        {
          productInformation: {
            productIdentifiers: { articleNumber: "S55180-A179", ean: "4047625031152", upc: null }
          }
        }
      ]
    });
    expect(extractSiemensProductAndPricesEan(body, "S55180-A179")).toBe("4047625031152");
    // Wrong catalog number in the response must not match.
    expect(extractSiemensProductAndPricesEan(body, "S55499-D346")).toBeUndefined();
    // Missing/null ean, malformed JSON, and unexpected shapes must degrade to undefined, not throw.
    expect(extractSiemensProductAndPricesEan(JSON.stringify({ products: [{ productInformation: { productIdentifiers: { articleNumber: "S55180-A179", ean: null } } }] }), "S55180-A179")).toBeUndefined();
    expect(extractSiemensProductAndPricesEan("not json", "S55180-A179")).toBeUndefined();
    expect(extractSiemensProductAndPricesEan("{}", "S55180-A179")).toBeUndefined();
  });

  it("converts SiePortal European-formatted net weight to canonical dot-decimal without misreading it as thousands", () => {
    // The killer case: "1,866 Kg" is 1.866 kg — NOT 1866. A generic separator heuristic gets this wrong.
    expect(siemensEuropeanWeightToDot("1,866 Kg")).toBe("1.866 Kg");
    expect(siemensEuropeanWeightToDot("0,293 Kg")).toBe("0.293 Kg");
    // Dot-thousands + comma-decimal European form.
    expect(siemensEuropeanWeightToDot("1.234,5 Kg")).toBe("1234.5 Kg");
    // No comma → already dot-decimal/integer, must pass through untouched.
    expect(siemensEuropeanWeightToDot("12.5 Kg")).toBe("12.5 Kg");
    expect(siemensEuropeanWeightToDot("15 Kg")).toBe("15 Kg");
    expect(siemensEuropeanWeightToDot(undefined)).toBeUndefined();
  });

  it("extracts the Siemens technical-specifications table from the embedded pview <td> blob", () => {
    const xml =
      `<product><td><![CDATA[<html><body><table>` +
      `<tr><td>Technical specifications</td></tr>` +
      `<tr><td>Positioning force</td><td>300 N</td></tr>` +
      `<tr><td>Operating voltage</td><td>195.5...264.5 V; 230 V</td></tr>` +
      `<tr><td>Further information</td></tr>` +
      `<tr><td>Product Catalog</td><td>https://www.siemens.com/download?A6V1</td></tr>` +
      `</table></body></html>]]></td></product>`;
    const attrs = extractSiemensTechnicalData(xml, "src");
    expect(attrs.map((a) => a.name)).toEqual(["Positioning force", "Operating voltage"]);
    expect(attrs.every((a) => a.group === "Siemens Technical Data")).toBe(true);
    expect(extractSiemensTechnicalData("<product></product>", "src")).toEqual([]);
  });

  it("returns undefined for an Akamai access-denied / non-product Siemens response", () => {
    expect(
      parseSiemensBuildingTechnologiesPview("S55499-D820", fetched("<HTML><HEAD><TITLE>Access Denied</TITLE></HEAD></HTML>", "https://support.industry.siemens.com/x"))
    ).toBeUndefined();
  });

  it("extracts German short/long descriptions from the German pview view, keeping the leading MFN type designation", () => {
    // Trimmed but faithful excerpt of `/webapp/pview/WW/de/S55180-A179$/`. The German short
    // description leads with the type designation (MFN) "SSC331.09UT", exactly as the English view.
    const deXml =
      `<product><descriptionlong>Elektromotorischer Stellantrieb, 300 N, 1.2...6.5 mm, AC 230 V, 3-Punkt</descriptionlong>` +
      `<descriptionshort>SSC331.09UT Ventilantrieb 300N</descriptionshort><mlfb>S55180-A179</mlfb></product>`;
    const de = parseSiemensBuildingTechnologiesGermanDescriptions(
      fetched(deXml, "https://support.industry.siemens.com/webapp/pview/WW/de/S55180-A179$/")
    );
    expect(de).toEqual({
      title: "SSC331.09UT Ventilantrieb 300N",
      description: "Elektromotorischer Stellantrieb, 300 N, 1.2...6.5 mm, AC 230 V, 3-Punkt"
    });
  });

  it("returns undefined German descriptions for a denial / non-product German pview response", () => {
    expect(
      parseSiemensBuildingTechnologiesGermanDescriptions(fetched("<HTML><HEAD><TITLE>Access Denied</TITLE></HEAD></HTML>", "https://support.industry.siemens.com/x"))
    ).toBeUndefined();
    expect(
      parseSiemensBuildingTechnologiesGermanDescriptions(fetched("<product></product>", "https://support.industry.siemens.com/x"))
    ).toBeUndefined();
  });

  it("uses the documented Eaton MV model route before SKU-page discovery", async () => {
    const connector = new EatonConnector();
    const context = {
      manufacturer: { id: "eaton", canonicalName: "Eaton", shortName: "EAT", rateLimitMs: 0, officialBaseUrls: ["https://www.eaton.com"], localizedUrlTemplates: [], fallbackSources: [] },
      http: { fetchText: async () => { throw new Error("MV model route must not request a SKU page"); } },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: { scrape: async () => undefined }
    } as unknown as ScrapeContext;
    const result = await connector.scrape("E-VAC12/T1250-31.5", context);

    expect(result.status).toBe("found");
    expect(result.attributes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Rated voltage", value: "12 kV" }),
      expect.objectContaining({ name: "Rated current", value: "1250 A" }),
      expect.objectContaining({ name: "Rated short-circuit breaking current", value: "31.5 kA" })
    ]));
    expect(result.documents).toContainEqual(expect.objectContaining({ type: "datasheet", label: "Eaton E-VAC vacuum circuit breaker catalog" }));
    expect(result.documents).toContainEqual(expect.objectContaining({ type: "image", label: "Eaton E-VAC product-series device image" }));
  });

  it("never exposes the 360W-VACi32 manual PDF as the product URL", async () => {
    const connector = new EatonConnector();
    const context = {
      manufacturer: { id: "eaton", canonicalName: "Eaton", shortName: "EAT", rateLimitMs: 0, officialBaseUrls: ["https://www.eaton.com"], localizedUrlTemplates: [], fallbackSources: [] },
      http: { fetchText: async () => { throw new Error("MV model route must not request a SKU page"); } },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: { scrape: async () => undefined }
    } as unknown as ScrapeContext;
    const result = await connector.scrape("360W-VACi32", context);

    expect(result.status).toBe("found");
    expect(result.productUrl).toBe("https://www.eaton.com/my/en-us/catalog/medium-voltage-power-distribution-control-systems/eaton-w-vaci.html");
    expect(result.productUrl).not.toMatch(/\.pdf(?:$|[?#])/i);
    expect(result.documents).toContainEqual(expect.objectContaining({ url: expect.stringMatching(/mn131004en.*\.pdf$/i) }));
  });

  it("keeps only an identity-proven Eaton device image when page JSON and reader text include accessories", () => {
    const html = `
      <html><head>
        <title>ABC-123 | Eaton control relay | Eaton</title>
        <script type="application/ld+json">
          [
            {"@context":"https://schema.org","@type":"Product","sku":"ABC-123","name":"ABC-123 control relay","image":"https://www.eaton.com/mdmfiles/PDM1/ABC123_MAIN/500x500_72dpi"},
            {"@context":"https://schema.org","@type":"Product","sku":"ACC-456","name":"Accessory","image":"https://www.eaton.com/mdmfiles/PDM2/ACC456_MAIN/500x500_72dpi"}
          ]
        </script>
      </head><body>
        <h1>ABC-123</h1>
        <img class="product-gallery-image" src="https://www.eaton.com/mdmfiles/PDM1/ABC123_MAIN/500x500_72dpi" alt="ABC-123 control relay" />
        <img class="product-gallery-image" src="https://www.eaton.com/mdmfiles/PDM2/ACC456_MAIN/500x500_72dpi" alt="Accessory" />
      </body></html>
    `;
    const htmlResult = parseEatonProductPage(
      "ABC-123",
      fetched(html, "https://www.eaton.com/us/en-us/skuPage.ABC-123.html"),
      "https://www.eaton.com/us/en-us/skuPage.ABC-123.html"
    );
    expect(htmlResult.documents.filter((doc) => doc.type === "image").map((doc) => doc.url)).toEqual([
      "https://dynamicmedia.eaton.com/is/image/eaton/ABC123_MAIN?wid=500&hei=500"
    ]);

    const readerResult = parseEatonProductPage(
      "ABC-123",
      fetched(
        `# ABC-123\n![ABC-123 control relay](https://www.eaton.com/mdmfiles/PDM1/ABC123_MAIN/500x500_72dpi)\n![Accessory](https://www.eaton.com/mdmfiles/PDM2/ACC456_MAIN/500x500_72dpi)`,
        "https://r.jina.ai/http://www.eaton.com/us/en-us/skuPage.ABC-123.html"
      ),
      "https://www.eaton.com/us/en-us/skuPage.ABC-123.html"
    );
    expect(readerResult.documents.filter((doc) => doc.type === "image").map((doc) => doc.url)).toEqual([
      "https://dynamicmedia.eaton.com/is/image/eaton/ABC123_MAIN?wid=500&hei=500"
    ]);
  });

  it("rejects an Eaton exact-SKU gallery explicitly marked as a representative photo", () => {
    const sku = "XV-303-15-C00-A00-1D";
    const url = `https://www.eaton.com/us/en-us/skuPage.${sku}.html`;
    const result = parseEatonProductPage(
      sku,
      fetched(`
        <html><head><title>${sku} | Eaton HMI</title></head><body>
          <p>Photo is representative</p>
          <h1>${sku}</h1>
          <p>Eaton XV303 human machine interface</p>
          <img class="product-gallery-image" src="https://www.eaton.com/mdmfiles/PDM1/XV30315_C/500x500_72dpi" alt="${sku} - XV300 HMI" />
          <table><tr><th>Catalog Number</th><td>${sku}</td></tr><tr><th>Product Type</th><td>HMI</td></tr></table>
        </body></html>
      `, url),
      url
    );

    expect(result.productUrl).toBe(url);
    expect(result.documents.filter((doc) => doc.type === "image")).toEqual([]);
    expect(result.diagnostics?.notes).toContain("Eaton marked the PDP gallery photo as representative; omitted it as exact-device image evidence.");
  });

  it("rejects representative Eaton images when a localized page uses the German notice", () => {
    const sku = "5FTCKIT";
    const url = `https://www.eaton.com/de/de-de/skuPage.${sku}.html`;
    const result = parseEatonProductPage(
      sku,
      fetched(`
        <html><head><title>${sku} | Eaton</title></head><body>
          <p>Foto ist repräsentativ</p>
          <h1>${sku}</h1><p>Flex Shaft Handle Operator 60</p>
          <img src="https://www.eaton.com/mdmfiles/PDM1/OLI362FDJB-DOVP_C/500x500_72dpi" alt="${sku} - sku page" />
          <table><tr><th>Katalognummer</th><td>${sku}</td></tr></table>
        </body></html>
      `, url),
      url
    );

    expect(result.documents.filter((doc) => doc.type === "image")).toEqual([]);
    expect(result.diagnostics?.notes).toContain("Eaton marked the PDP gallery photo as representative; omitted it as exact-device image evidence.");
  });

  it("rejects representative Eaton images when a localized page uses the Chinese notice", () => {
    const sku = "5FTCKIT";
    const url = `https://www.eaton.com.cn/cn/zh-cn/skuPage.${sku}.html`;
    const result = parseEatonProductPage(
      sku,
      fetched(`
        <html><head><title>${sku} | Eaton</title></head><body>
          <p>图片仅供参考</p>
          <h1>${sku}</h1><p>Flex Shaft Handle Operator 60</p>
          <img src="https://www.eaton.com/mdmfiles/PDM1/OLI362FDJB-DOVP_C/500x500_72dpi" alt="${sku} - sku page" />
          <table><tr><th>Catalog Number</th><td>${sku}</td></tr></table>
        </body></html>
      `, url),
      url
    );

    expect(result.documents.filter((doc) => doc.type === "image")).toEqual([]);
    expect(result.diagnostics?.notes).toContain("Eaton marked the PDP gallery photo as representative; omitted it as exact-device image evidence.");
  });

  it("does not restore an Eaton family image after rejecting a representative HMI gallery", async () => {
    const sku = "XV-303-15-C00-A00-1D";
    const url = `https://www.eaton.com/us/en-us/skuPage.${sku}.html`;
    const page = fetched(`
      <html><head><title>${sku} | Eaton HMI</title></head><body>
        <p>Photo is representative</p>
        <h1>${sku}</h1>
        <p>Eaton XV303 human machine interface</p>
        <img class="product-gallery-image" src="https://www.eaton.com/mdmfiles/PDM1/XV30315_C/500x500_72dpi" alt="${sku} - XV300 HMI" />
        <table><tr><th>Catalog Number</th><td>${sku}</td></tr><tr><th>Product Type</th><td>HMI</td></tr></table>
      </body></html>
    `, url);
    const connector = new EatonConnector();
    const context = {
      manufacturer: { id: "eaton", canonicalName: "Eaton", shortName: "EAT", rateLimitMs: 0, officialBaseUrls: ["https://www.eaton.com"], localizedUrlTemplates: [], fallbackSources: [] },
      http: { fetchText: async () => page },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: { scrape: async () => undefined }
    } as unknown as ScrapeContext;

    const result = await connector.scrape(sku, context);

    expect(result.productUrl).toBe(url);
    expect(result.documents.filter((doc) => doc.type === "image")).toEqual([]);
    expect(result.diagnostics?.notes).toContain("Eaton marked the PDP gallery photo as representative; omitted it as exact-device image evidence.");
  });

  it("uses an Eaton alternate SKU only when EAN and the exact requested model code both match", async () => {
    const sku = "XV-303-15-C00-A00-1D";
    const exactUrl = `https://www.eaton.com/us/en-us/skuPage.${sku}.html`;
    const aliasUrl = "https://www.eaton.com/cr/es-mx/skuPage.191077.html";
    const exactPage = fetched(`
      <html><head><title>${sku} | Eaton XV300 HMI</title></head><body>
        <p>Photo is representative</p><h1>${sku}</h1><p>Eaton XV303 HMI</p>
        <table>
          <tr><th>Catalog Number</th><td>${sku}</td></tr>
          <tr><th>EAN</th><td>7640130099166</td></tr>
          <tr><th>Product Type</th><td>Advanced human machine interface (HMI)</td></tr>
          <tr><th>Product Height</th><td>4 in</td></tr><tr><th>Product Width</th><td>10 in</td></tr>
          <tr><th>Product Length/Depth</th><td>16 in</td></tr><tr><th>Product Weight</th><td>5 lb</td></tr>
        </table>
        <img class="product-gallery-image" src="https://www.eaton.com/mdmfiles/PDM1/XV30315_C/500x500_72dpi" alt="${sku}" />
      </body></html>
    `, exactUrl);
    const aliasPage = fetched(`
      <html><head><title>191077 | Eaton XV-303 HMI</title></head><body>
        <h1>191077</h1><p>Eaton XV-303 User interface, 24VDC</p>
        <table><tr><th>Catalog Number</th><td>191077</td></tr>
          <tr><th>EAN</th><td>7640130099166</td></tr>
          <tr><th>Supply voltage at AC, 50 Hz - min</th><td>0 VAC</td></tr>
          <tr><th>Supply voltage at AC, 50 Hz - max</th><td>0 VAC</td></tr>
          <tr><th>Rated operational voltage</th><td>24 V DC</td></tr></table>
        <p>eCAD model: DA-CE-ETN.${sku}</p>
      </body></html>
    `, aliasUrl);
    const searchUrl = buildEatonSearchApiUrlCandidates("7640130099166").find((url) => /\/us\/en-us\/site-search\//i.test(url));
    const connector = new EatonConnector();
    const context = {
      manufacturer: { id: "eaton", canonicalName: "Eaton", shortName: "EAT", rateLimitMs: 0, officialBaseUrls: ["https://www.eaton.com"], localizedUrlTemplates: [], fallbackSources: [] },
      http: { fetchText: async (url: string) => {
        if (url === searchUrl) return fetched(JSON.stringify({ siteSearchResults: [{
          contentType: "SKU",
          completeUrl: aliasUrl,
          title: "191077 | Eaton XV-303 HMI 7640130099166"
        }] }), url, "application/json");
        return url.includes("skuPage.191077.html") ? aliasPage : exactPage;
      } },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: { scrape: async () => undefined }
    } as unknown as ScrapeContext;

    const result = await connector.scrape(sku, context);
    const voltageAttribute = result.attributes.find((attribute) => attribute.name === "Rated operational voltage");

    expect(result.productUrl).toBe(exactUrl);
    expect(result.normalized.voltage).toBe("24 V DC");
    expect(voltageAttribute).toEqual(expect.objectContaining({
      value: "24 V DC",
      sourceUrl: aliasUrl,
      parser: "eaton-ean-crossreference",
      stage: "ean-cross-reference",
      matchLevel: "exact"
    }));
    expect(result.documents.filter((document) => document.type === "image")).toEqual([]);
  });

  it("rejects Eaton EAN aliases that do not repeat the requested model code", async () => {
    const sku = "XV-303-15-C00-A00-1D";
    const exactUrl = `https://www.eaton.com/us/en-us/skuPage.${sku}.html`;
    const aliasUrl = "https://www.eaton.com/us/en-us/skuPage.191077.html";
    const exactPage = fetched(`<html><body><h1>${sku}</h1><table>
      <tr><th>Catalog Number</th><td>${sku}</td></tr><tr><th>EAN</th><td>7640130099166</td></tr>
      <tr><th>Product Type</th><td>HMI</td></tr><tr><th>Product Height</th><td>4 in</td></tr>
      <tr><th>Product Width</th><td>10 in</td></tr><tr><th>Product Length/Depth</th><td>16 in</td></tr>
      <tr><th>Product Weight</th><td>5 lb</td></tr></table></body></html>`, exactUrl);
    const aliasPage = fetched(`<html><body><h1>191077</h1><table>
      <tr><th>Catalog Number</th><td>191077</td></tr><tr><th>EAN</th><td>7640130099166</td></tr>
      <tr><th>Rated operational voltage</th><td>24 V DC</td></tr></table></body></html>`, aliasUrl);
    const searchUrl = buildEatonSearchApiUrlCandidates("7640130099166").find((url) => /\/us\/en-us\/site-search\//i.test(url));
    const connector = new EatonConnector();
    const context = {
      manufacturer: { id: "eaton", canonicalName: "Eaton", shortName: "EAT", rateLimitMs: 0, officialBaseUrls: ["https://www.eaton.com"], localizedUrlTemplates: [], fallbackSources: [] },
      http: { fetchText: async (url: string) => url === searchUrl
        ? fetched(JSON.stringify({ siteSearchResults: [{ contentType: "SKU", completeUrl: aliasUrl, title: "191077 7640130099166" }] }), url, "application/json")
        : url.includes("skuPage.191077.html") ? aliasPage : exactPage },
      runDir: "",
      documentsDir: "",
      downloadDocument: async (doc: Parameters<ScrapeContext["downloadDocument"]>[0]) => doc,
      fallback: { scrape: async () => undefined }
    } as unknown as ScrapeContext;

    const result = await connector.scrape(sku, context);

    expect(result.normalized.voltage).toBeUndefined();
    expect(result.attributes.some((attribute) => attribute.parser === "eaton-ean-crossreference")).toBe(false);
  });

  it("reconstructs only aligned multiline table facts for the selected ordering option", () => {
    const result = parseGenericProductPage(
      "unseen-maker",
      "GN 6284-180-T-1-SU",
      fetched(`
        <html><body><h1>GN 6284-180-T-1-SU</h1><table><tr>
          <td colspan="3"><strong>Button</strong><br>Contacts<br>Contact material<br>Contact resistor<br>Contact voltages / current<br>Mech. contact lifespan<br><br>Lifespan<br>Actuation force / distance</td>
          <td colspan="5"><br>Changeover contact, slow-action contact<br>Silver alloy<br>25 mΩ<br>Max. 30 V / 2,5 A (plug)<br>Max. 250 V / 4 A (cable)<br>3600 cycles/hour as per DIN EN 60947-5-1<br>10⁷ switching cycles<br>30N (IP67) / 5 mm</td>
          <td colspan="4"><img alt="drawing"></td>
        </tr><tr>
          <td colspan="3">Connection type<br>Cable (KU)<br><br>Maximum bending radius<br>or<br>Plug (SU)<br>Protection class</td>
          <td colspan="5"><br>PUR cable with open stranded wires (2.5 or 5 m)<br>&gt; 70 mm<br><br><br>8-pin plug M12x1<br>IP 67</td>
        </tr></table></body></html>
      `, "https://example.test/GN-6284"),
      "official"
    );

    expect(result.attributes).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "Contact material", value: "Silver alloy" }),
      expect.objectContaining({ name: "Contact resistor", value: "25 mΩ" }),
      expect.objectContaining({ name: "Plug (SU)", value: "8-pin plug M12x1" })
    ]));
    expect(result.attributes.some((attribute) => attribute.name === "Cable (KU)")).toBe(false);
    expect(result.attributes.some((attribute) => attribute.name === "Mech. contact lifespan" && /250 V/i.test(attribute.value))).toBe(false);
  });
});

function fetched(text: string, effectiveUrl: string, contentType = "text/html"): FetchedText {
  return {
    requestedUrl: effectiveUrl,
    effectiveUrl,
    statusCode: 200,
    contentType,
    text,
    fetchedAt: "2026-05-13T00:00:00.000Z",
    fromCache: false
  };
}

function abbAttribute(attributeCode: string, attributeName: string, text: string) {
  return {
    type: "Text",
    attributeCode,
    attributeName,
    values: [{ text }],
    isInternal: false,
    internal: false,
    highlight: false
  };
}

function richAbbProductHtml(catalogNumber: string): string {
  const attributes: Record<string, ReturnType<typeof abbAttribute>> = {
    ProductId: abbAttribute("ProductId", "Product ID", catalogNumber),
    ExtendedProductType: abbAttribute("ExtendedProductType", "Extended Product Type", "OT200U03"),
    CatalogDescription: abbAttribute("CatalogDescription", "Catalog Description", "Switch-disconnector"),
    ProductNetWidth: abbAttribute("ProductNetWidth", "Product Net Width", "80 mm"),
    ProductNetHeight: abbAttribute("ProductNetHeight", "Product Net Height", "158.5 mm"),
    ProductNetDepth: abbAttribute("ProductNetDepth", "Product Net Depth / Length", "167 mm"),
    ProductNetWeight: abbAttribute("ProductNetWeight", "Product Net Weight", "0.8 kg"),
    RatOpeVol: abbAttribute("RatOpeVol", "Rated Operational Voltage", "Main Circuit 1000 V"),
    RatOpeCurAc23: abbAttribute("RatOpeCurAc23", "Rated Operational Current AC-23A", "(400 V) 200 A"),
    RoHSStatus: abbAttribute("RoHSStatus", "RoHS Information", "RoHS")
  };
  for (let index = 0; index < 20; index += 1) {
    attributes[`Extra${index}`] = abbAttribute(`Extra${index}`, `Extra Attribute ${index}`, `Value ${index}`);
  }
  return `
    <html><head>
      <title>${catalogNumber} | ABB</title>
      <link rel="canonical" href="https://new.abb.com/products/${catalogNumber}/product" />
    </head><body>
      <script>window.__ABB_PRODUCT__ = ${JSON.stringify({ productId: catalogNumber, attributes })};</script>
    </body></html>
  `;
}

function htmlAttributeJson(value: unknown): string {
  return JSON.stringify(value).replace(/&/g, "&amp;").replace(/'/g, "&#39;");
}

describe("SCE redesigned product page (partData JSON)", () => {
  it("reads specs and the product image from the hidden partData input when the labelled table is absent", () => {
    const data = {
      image: { file: "/images/sce-7kj0604ssst.png", alt: "SCE-7KJ0604SSST" },
      pnData: {
        Data: { PartNumber: "SCE-7KJ0604SSST", Description: "S.S. Sanitary Sloping Top Junction Enclosure", Hght: 6.5, Wdth: 5.5, Dpth: 4, PriceCode: "S8", CatalogPage: 266, ShipWeight: 5 },
        Price: "$882.82",
        Labels: [{ Label: "Gasket", Value: "FDA Guideline 21 CFR 177.2600" }]
      },
      indStand: { IndStand: "IS25", NEMA: "Type 3R, 4, 4X, 12 and Type 13" }
    };
    const encoded = JSON.stringify(data).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    const html = `<html><head><title>SCE-7KJ0604SSST Information</title></head><body><h1>SCE-7KJ0604SSST</h1><input type='hidden' id='partData' value='${encoded}'></body></html>`;
    const result = parseSceProductPage("SCE-7KJ0604SSST", fetched(html, "https://www.saginawcontrol.com/partnumber_info/?n=SCE-7KJ0604SSST"));

    expect(result.status).toBe("found");
    expect(result.attributes).toEqual(expect.arrayContaining([
      expect.objectContaining({ group: "Product Specifications", name: "Height", value: '6.50"' }),
      expect.objectContaining({ group: "Product Specifications", name: "Width", value: '5.50"' }),
      expect.objectContaining({ group: "Product Specifications", name: "Depth", value: '4.00"' }),
      expect.objectContaining({ name: "Weight", value: "5 lbs" }),
      expect.objectContaining({ name: "Gasket", value: "FDA Guideline 21 CFR 177.2600" }),
      expect.objectContaining({ group: "Industry Standards", name: "NEMA" })
    ]));
    expect(result.documents).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "image", url: "https://www.saginawcontrol.com/images/sce-7kj0604ssst.png" })
    ]));
  });
});
