import { collapseWhitespace as clean, slugify } from "../text-util.js";
import fs from "node:fs";
import path from "node:path";
import type {
  CustomCoverageField,
  FallbackSourceConfig,
  FetchPolicyConfig,
  LocalizedUrlTemplate,
  ManufacturerConfig,
  ManufacturerId,
  MarkerExtractionRule,
  MatchPolicyConfig,
  ScrapeRecipeConfig
} from "../../shared/types.js";
import { templateContainsCatalogPlaceholder } from "../scrapers/catalog-number.js";

type DiscoveryUrlVariant = NonNullable<NonNullable<ScrapeRecipeConfig["discoveryPolicy"]>["urlVariants"]>[number];
type RequiredNormalizedField = NonNullable<NonNullable<ScrapeRecipeConfig["qualityPolicy"]>["requiredNormalizedFields"]>[number];
type RequiredFinalField = NonNullable<NonNullable<ScrapeRecipeConfig["qualityPolicy"]>["requiredFinalFields"]>[number];
type PreferredFinalField = NonNullable<NonNullable<ScrapeRecipeConfig["qualityPolicy"]>["preferredFinalFields"]>[number];
type RequiredDocumentType = NonNullable<NonNullable<ScrapeRecipeConfig["qualityPolicy"]>["requiredDocumentTypes"]>[number];

const builtInManufacturerConfigs: Record<string, ManufacturerConfig> = {
  abb: {
    id: "abb",
    canonicalName: "ABB",
    shortName: "ABB",
    rateLimitMs: 1500,
    concurrency: 4,
    officialBaseUrls: [
      "https://new.abb.com/products",
      "https://new.abb.com/smartlinks",
      "https://abb-control-products.partcommunity.com/3d-cad-models/?part={part}"
    ],
    homepageUrl: "https://global.abb/group/en",
    localizedUrlTemplates: [
      { locale: "en", urlTemplate: "https://new.abb.com/smartlinks/en?ProductId={part}&Language=en&PrintPreview=False&pid={part}" },
      { locale: "de", urlTemplate: "https://new.abb.com/smartlinks/de?ProductId={part}&Language=de&PrintPreview=False&pid={part}" }
    ],
    customCoverageFields: [
      {
        id: "abb-rated-control-voltage",
        label: "Rated/control voltage",
        pattern: "rated control circuit voltage|rated voltage|voltage rating|derived voltage range"
      },
      {
        id: "abb-rated-current",
        label: "Rated current",
        pattern: "rated operational current|rated current|conventional thermal current|current rating"
      },
      {
        id: "abb-power-loss-per-pole",
        label: "Power loss / pole",
        pattern: "power loss|power dissipation|power consumption"
      },
      {
        id: "abb-voltage-type",
        label: "Voltage type",
        pattern: "current type|voltage type|rated control circuit voltage|derived voltage type"
      }
    ],
    fallbackSources: [
      {
        id: "abb-empower",
        label: "ABB eCatalog / empower",
        enabled: false,
        sourceType: "official-fallback",
        directUrlTemplates: ["https://empower.abb.com/ecatalog/ec/EN_NA/p/{part}"]
      },
      {
        id: "abblvp-search",
        label: "ABBlvp product search",
        enabled: true,
        sourceType: "official-fallback",
        directUrlTemplates: ["https://abblvp.no/?s={part}"]
      },
      {
        id: "ipd-abb",
        label: "IPD distributor product page",
        enabled: true,
        sourceType: "distributor",
        directUrlTemplates: ["https://www.ipd.com.au/ProductDisplay.aspx?Product={part}"]
      }
    ],
    markerRules: [
      { group: "ABB Legacy Markers", name: "Extended Product Type", start: 'Extended Product Type","values":[{"text":"', end: '"}],"isInternal' },
      { group: "ABB Legacy Markers", name: "Product ID", start: 'Product ID","values":[{"text":"', end: '"}],"isInternal' },
      { group: "ABB Legacy Markers", name: "EAN", start: 'EAN","values":[{"text":"', end: '"}],"isInternal' },
      { group: "ABB Legacy Markers", name: "Catalog Description", start: 'Catalog Description","values":[{"text":"', end: '"}],"isInternal' },
      { group: "ABB Legacy Markers", name: "Long Description", start: 'Long Description","values":[{"text":"', end: '"}],"isInternal' },
      { group: "ABB Legacy Markers", name: "Product Net Width", start: 'Product Net Width","values":[{"text":"', end: '"}],"isInternal' },
      { group: "ABB Legacy Markers", name: "Product Net Height", start: 'Product Net Height","values":[{"text":"', end: '"}],"isInternal' },
      { group: "ABB Legacy Markers", name: "Product Net Depth / Length", start: 'Product Net Depth / Length","values":[{"text":"', end: '"}],"isInternal' },
      { group: "ABB Legacy Markers", name: "Product Net Weight", start: 'Product Net Weight","values":[{"text":"', end: '"}],"isInternal' },
      { group: "ABB Legacy Markers", name: "Rated Current", start: 'Rated Current","values":[{"text":"', end: '"}],"isInternal' },
      { group: "ABB Legacy Markers", name: "Rated Voltage", start: 'Rated Voltage","values":[{"text":"', end: '"}],"isInternal' },
      { group: "ABB Legacy Markers", name: "Product image", start: 'images":[{"url":"', end: '","thumbnailUrl', documentType: "image" }
    ]
  },
  sce: {
    id: "sce",
    canonicalName: "Saginaw Control and Engineering",
    shortName: "SCE",
    rateLimitMs: 1500,
    officialBaseUrls: ["https://www.saginawcontrol.com"],
    // Matches the manual SCE PDT MANUFACTURER_URL column (homepage with trailing slash).
    homepageUrl: "https://www.saginawcontrol.com/",
    localizedUrlTemplates: [
      { locale: "en", urlTemplate: "https://www.saginawcontrol.com/partnumber_info?n={part}" }
    ],
    fallbackSources: [
      {
        id: "kele-sce",
        label: "Kele distributor SKU page",
        enabled: true,
        sourceType: "distributor",
        directUrlTemplates: ["https://www.kele.com/product/sku?kid={partCompact}"]
      }
    ],
    markerRules: [
      { group: "SCE Legacy Markers", name: "Part Number", start: "PartNumber=", end: "' >" },
      { group: "SCE Legacy Markers", name: "Description", start: 'description">', end: "</span" },
      { group: "SCE Legacy Markers", name: "Height", start: "Height</strong>:", end: "</p" },
      { group: "SCE Legacy Markers", name: "Width", start: "Width</strong>:", end: "</p" },
      { group: "SCE Legacy Markers", name: "Depth", start: "Depth</strong>:", end: "</p" },
      { group: "SCE Legacy Markers", name: "Price Code", start: "Price Code</strong>:", end: "</p" },
      { group: "SCE Legacy Markers", name: "List Price", start: "List Price</strong>:", end: "</p" },
      { group: "SCE Legacy Markers", name: "Catalog Page", start: "Catalog Page</strong>:", end: "</p" },
      { group: "SCE Legacy Markers", name: "Est. Ship Weight", start: "Est. Ship Weight</strong>:", end: "</p" },
      { name: "Product image", start: "/images/", end: ".png", documentType: "image", urlPrefix: "https://www.saginawcontrol.com/images/", urlSuffix: ".png" }
    ]
  },
  balluff: {
    id: "balluff",
    canonicalName: "Balluff",
    shortName: "BAL",
    rateLimitMs: 1200,
    // Balluff uses heavy Playwright/Livewire drawers; two workers is a practical throughput/responsiveness balance.
    concurrency: 2,
    officialBaseUrls: ["https://www.balluff.com/en-gb/products"],
    homepageUrl: "https://www.balluff.com/en-gb",
    localizedUrlTemplates: [
      { locale: "en", urlTemplate: "https://www.balluff.com/en-gb/products/{part}" },
      { locale: "de", urlTemplate: "https://www.balluff.com/de-de/products/{part}" }
    ],
    fetchPolicy: {
      timeoutMs: 20000,
      acceptLanguage: "en-GB,en;q=0.9,en-US;q=0.8,de;q=0.6",
      referer: "https://www.balluff.com/en-gb/products",
      fallbackUserAgents: [
        "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
      ],
      minContentLength: 1000
    },
    fallbackSources: []
  },
  nvent: {
    id: "nvent",
    canonicalName: "nVent",
    shortName: "NVE",
    rateLimitMs: 1500,
    officialBaseUrls: ["https://www.nvent.com", "https://www.chemelex.com"],
    homepageUrl: "https://www.nvent.com/en-us",
    fetchPolicy: {
      timeoutMs: 30000,
      acceptLanguage: "en-US,en;q=0.9",
      referer: "https://www.nvent.com/",
      minContentLength: 50000,
      fallbackUserAgents: [
        // nVent's WAF rejects the Googlebot UA used by the legacy profile; a
        // neutral browser UA is accepted for the same official product page.
        "Mozilla/5.0"
      ]
    },
    fallbackSources: [
      {
        id: "nvent-products",
        label: "nVent product page",
        enabled: true,
        sourceType: "official-fallback",
        // Canonical Hoffman enclosure URL first (verified resolver), then one template per remaining
        // brand line. Redundant `/pdf`, `efs`, and non-en-us duplicate variants were removed: they
        // multiplied sequential rate-limited fetches per part without adding coverage the brand
        // base templates don't already provide.
        directUrlTemplates: [
          "https://www.nvent.com/en-us/hoffman/products/enc{partLower}/",
          "https://hoffman.nvent.com/en-us/products/enc{partLower}",
          "https://www.nvent.com/en-us/hoffman/products/{partLower}",
          "https://www.nvent.com/en-us/caddy/products/{partLower}",
          "https://www.nvent.com/en-us/erico/products/{partLower}",
          "https://www.nvent.com/en-us/eriflex/products/{partLower}",
          "https://www.nvent.com/en-us/schroff/products/{partLower}",
          "https://www.nvent.com/en-us/raychem/products/{partLower}"
        ]
      }
    ]
  },
  rittal: {
    id: "rittal",
    canonicalName: "Rittal",
    shortName: "RIT",
    rateLimitMs: 1500,
    concurrency: 2,
    officialBaseUrls: ["https://www.rittal.com/com-en"],
    homepageUrl: "https://www.rittal.com/com-en/",
    localizedUrlTemplates: [
      { locale: "en", urlTemplate: "https://www.rittal.com/com-en/products/show/{part}" },
      { locale: "de", urlTemplate: "https://www.rittal.com/de-de/products/show/{part}" }
    ],
    fetchPolicy: {
      timeoutMs: 30000,
      acceptLanguage: "en-GB,en;q=0.9,de;q=0.7",
      referer: "https://www.rittal.com/com-en/",
      minContentLength: 1000
    },
    fallbackSources: [],
    scrapeRecipe: {
      discoveryPolicy: {
        allowedOfficialDomains: ["rittal.com"],
        enableRobotsSitemaps: true,
        maxCandidates: 16
      },
      extractionPolicy: {
        maxRawAttributes: 160,
        maxDocuments: 80
      },
      fallbackPolicy: {
        documentDownloadProfile: "quality"
      },
      confidenceRules: {
        foundMinScore: 76,
        partialMaxConfidence: 0.72,
        distributorMaxConfidence: 0.45
      }
    }
  },
  schmersal: {
    id: "schmersal",
    canonicalName: "Schmersal",
    shortName: "SCH",
    rateLimitMs: 1500,
    concurrency: 4,
    officialBaseUrls: ["https://products.schmersal.com"],
    homepageUrl: "https://www.schmersal.com/en/",
    localizedUrlTemplates: [
      { locale: "en", urlTemplate: "https://products.schmersal.com/en_US/search?query={part}" },
      { locale: "de", urlTemplate: "https://products.schmersal.com/de_DE/search?query={part}" }
    ],
    markerRules: [
      { group: "Schmersal Legacy Markers", name: "Product type description", start: 'Product type description"">', end: "</p" },
      { group: "Schmersal Legacy Markers", name: "Article number (order number)", start: 'Article number (order number)"">', end: "</p" },
      { group: "Schmersal Legacy Markers", name: "EAN (European Article Number)", start: 'EAN (European Article Number)"">', end: "</p" },
      { group: "Schmersal Legacy Markers", name: "eCl@ss number, version 12.0", start: 'eCl@ss number, version 12.0"">', end: "</p" },
      { name: "Product image", start: 'img-responsive center rounded" src="', end: ".png", documentType: "image", urlSuffix: ".png" }
    ],
    fallbackSources: [
      {
        id: "schmersal-product-search",
        label: "Schmersal product search",
        enabled: true,
        sourceType: "official-fallback",
        directUrlTemplates: [
          "https://products.schmersal.com/en_US/search?query={part}",
          "https://products.schmersal.com/en_GB/search?query={part}",
          "https://products.schmersal.com/de_DE/search?query={part}"
        ],
        confidence: 0.72,
        fetchPolicy: { timeoutMs: 30000, minContentLength: 1000 }
      }
    ]
  },
  spelsberg: {
    id: "spelsberg",
    canonicalName: "Spelsberg",
    shortName: "SPE",
    rateLimitMs: 1500,
    officialBaseUrls: ["https://www.spelsberg.com", "https://www.spelsberg.de"],
    homepageUrl: "https://www.spelsberg.com/en/",
    localizedUrlTemplates: [
      { locale: "en", urlTemplate: "https://www.spelsberg.com/product-finder/?query={part}" },
      { locale: "de", urlTemplate: "https://www.spelsberg.de/produktfinder/?query={part}" }
    ],
    fallbackSources: [
      {
        id: "spelsberg-product-finder",
        label: "Spelsberg product finder",
        enabled: true,
        sourceType: "official-fallback",
        directUrlTemplates: [
          "https://www.spelsberg.com/product-finder/?query={part}",
          "https://www.spelsberg.com/search?query={part}"
        ],
        confidence: 0.72,
        fetchPolicy: { timeoutMs: 30000, minContentLength: 1000 }
      }
    ]
  },
  scame: {
    id: "scame",
    canonicalName: "SCAME",
    shortName: "SCA",
    // 1500/3 = 500ms per-host interval, matching Saginaw. Techsheet PDFs are cheap direct fetches.
    rateLimitMs: 1500,
    concurrency: 3,
    officialBaseUrls: ["https://www.scame.com", "https://techsheet.scame.com"],
    homepageUrl: "https://www.scame.com/web/scame-uk/home",
    localizedUrlTemplates: [
      { locale: "en", urlTemplate: "https://techsheet.scame.com/infodata/en/{partLower}.pdf" }
    ],
    fetchPolicy: {
      timeoutMs: 30000,
      acceptLanguage: "en-GB,en;q=0.9,en-US;q=0.8",
      referer: "https://www.scame.com/web/scame-uk/home",
      minContentLength: 1000
    },
    fallbackSources: []
  },
  turck: {
    id: "turck",
    canonicalName: "Turck",
    shortName: "TUR",
    // Effective per-host interval = rateLimitMs / concurrency (run-manager wiring). 1500/3 = 500ms,
    // identical to Saginaw (sce). The old 2500/1 gave a 2500ms interval — 5x slower — for no
    // documented reason; the adaptive per-host throttle (http-client) still backs off on 429/503,
    // so quality/reliability is preserved. Concurrency only overlaps parsing; the throttle keeps
    // network requests to turck.com serialized 500ms apart.
    rateLimitMs: 1500,
    concurrency: 3,
    officialBaseUrls: ["https://www.turck.com/de/en/shop"],
    homepageUrl: "https://www.turck.com/de/en",
    fetchPolicy: {
      timeoutMs: 10000,
      acceptLanguage: "en-US,en;q=0.9,de;q=0.7",
      referer: "https://www.turck.com/de/en/shop",
      fallbackUserAgents: [
        "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"
      ],
      minContentLength: 1000
    },
    fallbackSources: [
      {
        id: "turck-shop-search",
        label: "Turck shop search",
        enabled: true,
        sourceType: "official-fallback",
        directUrlTemplates: ["https://www.turck.com/de/en/shop/search?q={part}"],
        confidence: 0.72
      },
      {
        id: "turck-shop-product",
        label: "Turck shop product page",
        enabled: true,
        sourceType: "official-fallback",
        directUrlTemplates: ["https://www.turck.com/de/en/shop/p/{part}"],
        confidence: 0.76
      }
    ]
  },
  doepke: {
    id: "doepke",
    canonicalName: "Doepke Schaltgeräte GmbH",
    shortName: "DOE",
    rateLimitMs: 1500,
    concurrency: 3,
    officialBaseUrls: ["https://www.doepke.de"],
    homepageUrl: "https://www.doepke.de/en/",
    // Doepke keys its entire catalog off a legacy `prodext.php` endpoint that takes the raw
    // article number directly (no search/discovery needed) and serves the same static template
    // for every product family (RCCB, RCBO, accessories, ...). English is tried first because its
    // technical-data labels ("Weight", "Width", "Rated voltage (AC)", ...) match the ontology
    // synonyms directly; German is a same-content fallback for older articles.
    localizedUrlTemplates: [
      { locale: "en", urlTemplate: "https://www.doepke.de/source/prodext.php?ARTNR={part}&lang=en" },
      { locale: "de", urlTemplate: "https://www.doepke.de/source/prodext.php?ARTNR={part}&lang=de" }
    ],
    fetchPolicy: {
      timeoutMs: 15000,
      acceptLanguage: "en-US,en;q=0.9,de;q=0.7",
      referer: "https://www.doepke.de/en/",
      minContentLength: 300
    },
    fallbackSources: []
  },
  rockwell: {
    id: "rockwell",
    canonicalName: "Rockwell Automation",
    shortName: "RA",
    // 1500/3 = 500ms per-host interval, matching Saginaw (was 1800 → 600ms).
    rateLimitMs: 1500,
    officialBaseUrls: [
      "https://www.rockwellautomation.com/en-us/products",
      "https://configurator.rockwellautomation.com",
      "https://literature.rockwellautomation.com"
    ],
    // Matches MANUFACTURER_URL in the manual Rockwell PDTs.
    homepageUrl: "https://www.rockwellautomation.com/en-us.html",
    localizedUrlTemplates: [
      { locale: "en", urlTemplate: "https://www.rockwellautomation.com/en-us/products/details.{part}.html" },
      { locale: "de", urlTemplate: "https://www.rockwellautomation.com/de-de/products/details.{part}.html" }
    ],
    fallbackSources: [
      {
        id: "rockwell-product-details",
        label: "Rockwell Automation product details",
        enabled: true,
        sourceType: "official-fallback",
        directUrlTemplates: ["https://www.rockwellautomation.com/en-us/products/details.{part}.html"]
      }
    ]
  },
  fath: {
    id: "fath",
    canonicalName: "FATH GmbH",
    shortName: "FATH",
    rateLimitMs: 1500,
    officialBaseUrls: ["https://www.fath24.com"],
    homepageUrl: "https://www.fath.com/en/",
    localizedUrlTemplates: [
      { locale: "en", urlTemplate: "https://www.fath24.com/en/search?search={part}" },
      { locale: "de", urlTemplate: "https://www.fath24.com/de/search?search={part}" }
    ],
    fallbackSources: [
      {
        id: "fath-search",
        label: "FATH24 shop search",
        enabled: true,
        sourceType: "official-fallback",
        directUrlTemplates: ["https://www.fath24.com/en/search?search={part}"],
        confidence: 0.72,
        fetchPolicy: { timeoutMs: 25000, minContentLength: 500 }
      }
    ]
  },
  eaton: {
    id: "eaton",
    canonicalName: "Eaton",
    shortName: "ETN",
    rateLimitMs: 1500,
    // Eaton's connector fans each SKU lookup across a small, bounded group of official
    // endpoints. Five workers retain a 300 ms per-host interval while avoiding the long
    // idle gaps that made large, otherwise cacheable numeric-SKU imports take days.
    concurrency: 5,
    officialBaseUrls: ["https://www.eaton.com", "https://www.eaton.com.cn"],
    // Matches MANUFACTURER_URL in the manual Eaton PDTs (CAD + manual variants).
    homepageUrl: "https://www.eaton.com/gb/en-gb.html",
    localizedUrlTemplates: [
      { locale: "en", urlTemplate: "https://www.eaton.com/gb/en-gb/skuPage.{partSlashBraces}.html" },
      { locale: "de", urlTemplate: "https://www.eaton.com/de/de-de/skuPage.{partSlashBraces}.html" },
      { locale: "zh", urlTemplate: "https://www.eaton.com.cn/cn/zh-cn/skuPage.{partSlashBraces}.html" }
    ],
    fallbackSources: [
      {
        id: "eaton-sku-page",
        label: "Eaton SKU page",
        enabled: true,
        sourceType: "official-fallback",
        directUrlTemplates: [
          "https://www.eaton.com/us/en-us/skuPage.{partSlashBraces}.html",
          "https://images.eaton.com/us/en-us/skuPage.{partSlashBraces}.html"
        ]
      }
    ]
  },
  eta: {
    id: "eta",
    canonicalName: "E-T-A",
    shortName: "ETA",
    rateLimitMs: 1000,
    officialBaseUrls: ["https://www.e-t-a.com/products", "https://www.e-t-a.de"],
    homepageUrl: "https://www.e-t-a.com/",
    fallbackSources: [
      {
        id: "eta-product-pages",
        label: "E-T-A product pages",
        enabled: true,
        sourceType: "official-fallback",
        directUrlTemplates: [
          "https://www.e-t-a.com/products/circuit_protection_devices/thermal_magnetic_overcurrent_circuit_breakers/p/{partSnake}/",
          "https://www.e-t-a.com/products/circuit_protection_devices/thermal_overcurrent_circuit_breakers/p/{partSnake}/",
          "https://www.e-t-a.com/products/circuit_protection_devices/electronic_overcurrent_protection/p/{partSnake}/",
          "https://www.e-t-a.com/products/circuit_protection_devices/high_performance_circuit_breakers/p/{partSnake}/"
        ]
      }
    ]
  },
  phoenix: {
    id: "phoenix",
    canonicalName: "Phoenix Contact",
    shortName: "PHX",
    rateLimitMs: 1500,
    officialBaseUrls: ["https://www.phoenixcontact.com"],
    homepageUrl: "https://www.phoenixcontact.com/",
    localizedUrlTemplates: [
      { locale: "en", urlTemplate: "https://www.phoenixcontact.com/product/{part}" }
    ],
    fallbackSources: [
      {
        id: "phoenix-product-number",
        label: "Phoenix Contact product page",
        enabled: true,
        sourceType: "official-fallback",
        directUrlTemplates: [
          "https://r.jina.ai/http://www.phoenixcontact.com/product/{part}",
          "https://r.jina.ai/http://www.phoenixcontact.com/us/products/{part}",
          "https://www.phoenixcontact.com/product/{part}",
          "https://www.phoenixcontact.com/us/products/{part}",
          "https://www.phoenixcontact.com/en-us/products/{part}"
        ],
        confidence: 0.72,
        fetchPolicy: {
          timeoutMs: 30000,
          minContentLength: 1000,
          // Phoenix's reader proxy rejects the shared current-Chrome UA with HTTP 403.
          fallbackUserAgents: ["Mozilla/5.0"]
        }
      }
    ]
  },
  schneider: {
    id: "schneider",
    canonicalName: "Schneider Electric",
    shortName: "SE",
    // 1500/3 = 500ms per-host interval, matching Saginaw (was 1800 → 600ms).
    rateLimitMs: 1500,
    officialBaseUrls: ["https://www.se.com", "https://www.telemecaniquesensors.com"],
    homepageUrl: "https://www.se.com/ww/en/",
    localizedUrlTemplates: [
      { locale: "en", urlTemplate: "https://www.se.com/ww/en/product/{part}/" },
      { locale: "de", urlTemplate: "https://www.se.com/de/de/product/{part}/" }
    ],
    fallbackSources: [
      {
        id: "schneider-product-pages",
        label: "Schneider Electric product page",
        enabled: true,
        sourceType: "official-fallback",
        directUrlTemplates: [
          "https://www.se.com/us/en/product/{part}/",
          "https://www.se.com/ww/en/product/{part}/",
          "https://www.se.com/ww/products/US/en/products/{part}"
        ]
      },
      {
        id: "schneider-reader-product-pages",
        label: "Schneider Electric readable product page",
        enabled: true,
        sourceType: "official-fallback",
        // se.com intermittently returns a bot challenge to the shared Chrome UA;
        // the reader proxy serves the same official page with a neutral browser UA.
        fetchPolicy: { timeoutMs: 30000, fallbackUserAgents: ["Mozilla/5.0"] },
        directUrlTemplates: [
          "https://r.jina.ai/http://www.se.com/us/en/product/{part}/",
          "https://r.jina.ai/http://www.se.com/ww/en/product/{part}/",
          "https://r.jina.ai/http://www.se.com/ww/products/US/en/products/{part}"
        ]
      }
    ]
  },
  siemens: {
    id: "siemens",
    canonicalName: "Siemens",
    shortName: "SIE",
    // 1500/3 = 500ms per-host interval, matching Saginaw (was 1800 → 600ms).
    rateLimitMs: 1500,
    officialBaseUrls: ["https://mall.industry.siemens.com", "https://www.siemens.com/en-gb/"],
    homepageUrl: "https://www.siemens.com/en-gb/",
    localizedUrlTemplates: [
      { locale: "en", urlTemplate: "https://mall.industry.siemens.com/mall/en/WW/Catalog/Product?mlfb={part}" },
      { locale: "de", urlTemplate: "https://mall.industry.siemens.com/mall/de/WW/Catalog/Product?mlfb={part}" }
    ],
    fallbackSources: [
      {
        id: "siemens-mmpdata",
        label: "Siemens Industry Mall product data",
        enabled: true,
        sourceType: "official-fallback",
        directUrlTemplates: ["https://mall.industry.siemens.com/goos/catalog/Pages/mmpdata.ashx?MLFB1={part}&lang=en"],
        confidence: 0.82,
        fetchPolicy: { timeoutMs: 12000, maxAttempts: 1 }
      },
      {
        id: "siemens-industry-mall",
        label: "Siemens Industry Mall product page",
        enabled: true,
        sourceType: "official-fallback",
        directUrlTemplates: [
          "https://mall.industry.siemens.com/mall/en/us/Catalog/Product?SiepCountryCode=US&mlfb={part}",
          "https://mall.industry.siemens.com/mall/en/WW/Catalog/Product?mlfb={part}",
          "https://mall.industry.siemens.com/mall/en/us/Catalog/Product?SiepCountryCode=US&mlfb={partCompact}",
          "https://mall.industry.siemens.com/mall/en/WW/Catalog/Product?mlfb={partCompact}",
          "https://mall.industry.siemens.com/mall/en/us/Catalog/Product/{part}"
        ]
      },
      {
        id: "kontrolyum-siemens",
        label: "Kontrolyum Siemens distributor page",
        enabled: true,
        sourceType: "distributor",
        directUrlTemplates: [
          "https://www.kontrolyum.com/{partAfterColonLower}-siemens-field-control-equipment",
          "https://www.kontrolyum.com/{partAfterColonLower}-bpz-{partAfterColonLower}-siemens-fark-basinc-vanasi"
        ]
      }
    ]
  },
  gan: {
    id: "gan",
    canonicalName: "Ganter Norm",
    shortName: "GAN",
    // ganternorm.com rate-limits an IP after a short burst (observed: ~37 rapid requests → the site
    // starts dropping connections / timing out, cascading the rest of a large BOM into failures). Keep
    // the request rate low and serial so a full 191-row run stays under the throttle: one request at a
    // time, ~3s apart. Slower per row, but it completes instead of blocking mid-run.
    rateLimitMs: 3000,
    concurrency: 1,
    officialBaseUrls: ["https://www.ganternorm.com"],
    homepageUrl: "https://www.ganternorm.com/en/home",
    // Ganter's quick-finder (`/en/products/quick-finder?q=...`) redirects a bare family number
    // ("GN 449.5") straight to the family's product page — it does not index full ordering codes
    // with a variant suffix, so the connector always tries the family number as a fallback query.
    fetchPolicy: {
      timeoutMs: 15000,
      // A single transient timeout on the quick-finder fetch otherwise drops the row into the slow
      // generic discovery fallback (which re-crawls the site and can hit the 60s per-item cap).
      // One retry lets the connector resolve the page itself instead.
      maxAttempts: 2,
      retryBackoffMs: 1000,
      acceptLanguage: "en-GB,en;q=0.9",
      referer: "https://www.ganternorm.com/en/home"
    },
    fallbackSources: []
  },
  ico: {
    id: "ico",
    canonicalName: "icotek",
    shortName: "ICO",
    rateLimitMs: 1000,
    concurrency: 3,
    // Product pages are found through the public sitemaps (never the robots-disallowed /search); each
    // page carries the full Shopware product record in its __NUXT_DATA__ payload — see scrapers/icotek.ts.
    officialBaseUrls: ["https://www.icotek.com", "https://pim.icotek.com"],
    homepageUrl: "https://www.icotek.com/en",
    fetchPolicy: {
      timeoutMs: 20000,
      maxAttempts: 2,
      retryBackoffMs: 500,
      acceptLanguage: "en-GB,en;q=0.9",
      referer: "https://www.icotek.com/en"
    },
    fallbackSources: []
  },
  reer: {
    id: "reer",
    canonicalName: "ReeR Safety",
    shortName: "REER",
    rateLimitMs: 1000,
    concurrency: 5,
    officialBaseUrls: ["https://www.reersafety.com"],
    homepageUrl: "https://www.reersafety.com/en/",
    fetchPolicy: {
      timeoutMs: 20000,
      maxAttempts: 2,
      retryBackoffMs: 300,
      acceptLanguage: "en-US,en;q=0.9",
      referer: "https://www.reersafety.com/en/",
      minContentLength: 1000
    },
    fallbackSources: []
  },
  woehner: {
    id: "woehner",
    canonicalName: "Wöhner",
    shortName: "WOE",
    rateLimitMs: 1000,
    concurrency: 2,
    // Wöhner PDPs use internal article IDs, so discovery must resolve an exact catalog number
    // through the official PIM rather than guessing a product URL from the requested number.
    officialBaseUrls: ["https://pim.woehner.de/EN/EN/System"],
    homepageUrl: "https://www.woehner.de/en/",
    fallbackSources: [],
    scrapeRecipe: {
      // The PIM redirects exact `searchPattern` requests to the canonical article page. Generic
      // `search=`, `q=`, and `query=` guesses do not resolve Wöhner catalog numbers.
      searchUrlTemplates: ["https://pim.woehner.de/EN/EN/suchergebnis?searchPattern={part}"],
      interactionPolicy: {
        closeOverlaySelectors: ["button:has-text('Use necessary cookies only')"],
        gotoTimeoutMs: 15000,
        gotoWaitUntil: "domcontentloaded",
        networkIdleTimeoutMs: 100,
        waitForSelectors: ["h1"],
        scrollPasses: 0,
        maxClicks: 0
      }
    }
  }
};

attachBuiltInScrapeRecipes();

function attachBuiltInScrapeRecipes() {
  const accordionSelectors = [
    "button[aria-expanded='false']",
    "[role='button'][aria-expanded='false']",
    "summary",
    ".accordion button",
    ".accordion__trigger",
    "[data-accordion] button",
    "[data-testid*='accordion'] button",
    "[data-testid*='tab']",
    "[role='tab']",
    "button.show-more",
    "button[class*='show']"
  ];

  builtInManufacturerConfigs.balluff.scrapeRecipe = {
    searchUrlTemplates: [
      "https://www.balluff.com/en-gb/search?query={part}",
      "https://www.balluff.com/de-de/search?query={part}"
    ],
    canonicalParamDenylist: ["pm", "pf", "attrs"],
    // Balluff exposes these areas as optional, product-family-specific modal dialogs.  Requiring
    // both made otherwise identity-confirmed products (for example IO-Link masters) enter the
    // generic fallback path merely because a particular PDP does not publish one of the dialogs.
    // Concrete source-backed attributes and the datasheet remain the quality requirements.
    requiredAttributes: [
      "sku|mpn|product id|product label|product variant|catalog number|alternateName|artikelnummer",
      "product group|product family|series|style|principle|function|interface|dimension|measuring range|measuring length|range|connection|operating voltage|material",
      "eclass|etim|unspsc|approval|conformity|zulassung|konformitat|konformit"
    ],
    requiredDocuments: ["datasheet"],
    minAttributes: 8,
    minDocuments: 1,
    expandSelectors: accordionSelectors,
    dynamicFramework: ["livewire", "json-ld", "embedded-json"],
    fallbackPolicy: {
      officialFirst: true,
      readerOnQualityFailure: true,
      browserOnQualityFailure: true,
      documentDownloadProfile: "quality",
      rationales: {
        documentDownloadProfile: "Balluff official pages expose source PDF datasheets that are useful for PDT enrichment; keep a quality-profile document path without saving every document."
      },
      distributorFallback: false,
      maxReaderAttempts: 1,
      maxBrowserAttempts: 1
    },
    confidenceRules: { foundMinScore: 85, partialMaxConfidence: 0.78 }
  };

  builtInManufacturerConfigs.schneider.scrapeRecipe = {
    searchUrlTemplates: [
      "https://www.se.com/ww/en/search/{part}",
      "https://www.se.com/ww/en/search/?q={part}",
      "https://www.se.com/us/en/search/{part}"
    ],
    canonicalParamDenylist: ["selected-node-id", "range"],
    requiredAttributes: [
      "product id|catalog number|range",
      "material|product weight|ip degree|enclosure nominal|voltage|current"
    ],
    requiredDocuments: ["datasheet|image"],
    minAttributes: 4,
    expandSelectors: accordionSelectors,
    dynamicFramework: ["embedded-json", "json-ld"],
    fallbackPolicy: {
      officialFirst: true,
      readerOnQualityFailure: true,
      // se.com product pages are Cloudflare-protected; browser/distributor retries
      // add minutes without improving the official reader result.
      browserOnQualityFailure: false,
      distributorFallback: false,
      distributorConfidenceCap: 0.45
    },
    confidenceRules: { foundMinScore: 78, partialMaxConfidence: 0.74, distributorMaxConfidence: 0.45 }
  };

  builtInManufacturerConfigs.siemens.scrapeRecipe = {
    searchUrlTemplates: [
      "https://mall.industry.siemens.com/mall/en/WW/Catalog/Search?searchTerm={part}",
      "https://mall.industry.siemens.com/mall/en/WW/Catalog/Product?mlfb={part}"
    ],
    canonicalParamDenylist: ["SiepCountryCode"],
    // Recognized as official WITHOUT being added to officialBaseUrls: that list also drives
    // discovery's per-origin sitemap crawl + URL-variant guessing (discovery.ts), and adding two
    // more origins there pushed the generic discovery fallback past its 60s ceiling on a live
    // fixture (confirmed via benchmark). sieportal.siemens.com is the SiemensConnector's own
    // primary data source (OAuth-backed product API + detail page — see siemens.ts);
    // support.industry.siemens.com (SIOS) is Siemens's official documentation/datasheet portal.
    discoveryPolicy: {
      allowedOfficialDomains: ["sieportal.siemens.com", "support.industry.siemens.com"]
    },
    requiredAttributes: ["article number|mlfb|product short text|description|catalog number|product details|product type|type code|model code"],
    minAttributes: 3,
    minDocuments: 1,
    expandSelectors: accordionSelectors,
    dynamicFramework: ["api", "embedded-json"],
    extractionPolicy: {
      // Siemens exposes tiny certificate glyphs next to the real PDF. They are neither a
      // datasheet nor a product image and must never become the primary document/photo.
      ignoredDocumentUrlPatterns: ["(?:/|\\\\)certificateimages(?:/|\\\\)", "(?:/|\\\\)art\\d+(?:hi)?\\.gif(?:[?#]|$)"],
      ignoredImageUrlPatterns: ["(?:/|\\\\)certificateimages(?:/|\\\\)", "(?:/|\\\\)art\\d+(?:hi)?\\.gif(?:[?#]|$)"]
    },
    qualityPolicy: {
      requiredDocumentTypes: ["datasheet", "image"]
    },
    fallbackPolicy: {
      officialFirst: true,
      readerOnQualityFailure: true,
      browserOnQualityFailure: true,
      distributorFallback: true,
      distributorConfidenceCap: 0.42
    },
    confidenceRules: { foundMinScore: 76, partialMaxConfidence: 0.72, distributorMaxConfidence: 0.42 }
  };

  builtInManufacturerConfigs.abb.scrapeRecipe = {
    searchUrlTemplates: [
      "https://new.abb.com/search/results#query={part}",
      "https://new.abb.com/products/{part}"
    ],
    requiredAttributes: ["product id|extended product type|catalog description|long description"],
    requiredDocuments: ["image"],
    minAttributes: 3,
    expandSelectors: accordionSelectors,
    dynamicFramework: ["json-ld", "embedded-json"],
    qualityPolicy: {
      preferredFinalFields: ["material"],
      rationales: {
        preferredFinalFields: "ABB official contactor pages and manual PDT examples prioritize source-backed electrical facts; material is optional for active electrical rows to avoid false required-field failures."
      }
    },
    fallbackPolicy: {
      officialFirst: true,
      readerOnQualityFailure: true,
      browserOnQualityFailure: true,
      distributorFallback: true,
      distributorConfidenceCap: 0.45
    },
    confidenceRules: { foundMinScore: 76, partialMaxConfidence: 0.74, distributorMaxConfidence: 0.45 }
  };

  builtInManufacturerConfigs.sce.scrapeRecipe = {
    searchUrlTemplates: ["https://www.saginawcontrol.com/partnumber_info?n={part}"],
    requiredAttributes: ["part number|description|height|width|depth|weight"],
    requiredDocuments: ["image"],
    minAttributes: 4,
    qualityPolicy: {
      requiredFinalFields: ["weight", "dimensions", "material"],
      rationales: {
        requiredFinalFields: "Saginaw enclosure manual PDT examples depend on source-backed physical facts, so weight, dimensions, and material remain required final fields."
      }
    },
    fallbackPolicy: {
      officialFirst: true,
      readerOnQualityFailure: true,
      browserOnQualityFailure: false,
      distributorFallback: true,
      distributorConfidenceCap: 0.45
    },
    confidenceRules: { foundMinScore: 78, partialMaxConfidence: 0.72, distributorMaxConfidence: 0.45 }
  };

  builtInManufacturerConfigs.eaton.scrapeRecipe = {
    searchUrlTemplates: [
      "https://www.eaton.com/content/eaton/us/en-us/site-search/jcr:content/root/responsivegrid/search_results.searchTerm${part}.SortBy$relevance.Facets$.startDate$.endDate$.loadMore$.json",
      "https://www.eaton.com.cn/content/eaton/cn/zh-cn/site-search/jcr:content/root/responsivegrid/search_results.searchTerm${part}.SortBy$relevance.Facets$.startDate$.endDate$.loadMore$.json",
      "https://www.eaton.com/content/eaton/gb/en-gb/site-search/jcr:content/root/responsivegrid/search_results.searchTerm${part}.SortBy$relevance.Facets$.startDate$.endDate$.loadMore$.json",
      "https://www.eaton.com/content/eaton/de/de-de/site-search/jcr:content/root/responsivegrid/search_results.searchTerm${part}.SortBy$relevance.Facets$.startDate$.endDate$.loadMore$.json",
      "https://www.eaton.com/content/eaton/no/no-no/site-search/jcr:content/root/responsivegrid/search_results.searchTerm${part}.SortBy$relevance.Facets$.startDate$.endDate$.loadMore$.json",
      "https://www.eaton.com/us/en-us/skuPage.{partSlashBraces}.html"
    ],
    requiredAttributes: ["catalog number|product name|product weight|dimensions|certifications|type"],
    requiredDocuments: ["datasheet|technical data sheet|specification sheet|skuPage"],
    minAttributes: 4,
    expandSelectors: accordionSelectors,
    dynamicFramework: ["json-ld", "embedded-json"],
    fallbackPolicy: {
      officialFirst: true,
      readerOnQualityFailure: true,
      browserOnQualityFailure: true,
      distributorFallback: true,
      distributorConfidenceCap: 0.45
    },
    confidenceRules: { foundMinScore: 76, partialMaxConfidence: 0.72, distributorMaxConfidence: 0.45 }
  };

  for (const id of ["nvent", "rockwell", "schmersal", "spelsberg", "eta", "phoenix"] as const) {
    builtInManufacturerConfigs[id].scrapeRecipe = {
      searchUrlTemplates: [`${builtInManufacturerConfigs[id].officialBaseUrls[0]}`].filter(templateContainsCatalogPlaceholder),
      requiredAttributes: ["catalog|article|part|product|description|material|dimensions|weight|certification|approval"],
      minAttributes: 3,
      minDocuments: 1,
      expandSelectors: accordionSelectors,
      dynamicFramework: ["json-ld", "embedded-json"],
      fallbackPolicy: {
        officialFirst: true,
        readerOnQualityFailure: true,
        browserOnQualityFailure: true,
        distributorFallback: true,
        distributorConfidenceCap: 0.45
      },
      confidenceRules: { foundMinScore: 74, partialMaxConfidence: 0.72, distributorMaxConfidence: 0.45 }
    };
  }

  builtInManufacturerConfigs.rockwell.scrapeRecipe = {
    requiredAttributes: ["catalog|article|part|product|description"],
    minAttributes: 3,
    minDocuments: 0,
    expandSelectors: accordionSelectors,
    dynamicFramework: ["json-ld", "embedded-json", "api"],
    extractionPolicy: {
      documentUrlPatterns: [
        "literature\\.rockwellautomation\\.com/.+\\.(?:pdf|zip)$",
        "configurator\\.rockwellautomation\\.com/api/Product/.+/(?:cutsheet|drawings)"
      ],
      ignoredImageUrlPatterns: ["logo|favicon|sprite|placeholder|icon"]
    },
    qualityPolicy: {
      typeCodeFallback: "catalogNumber",
      rationales: {
        typeCodeFallback: "Rockwell official product pages and manual PDT examples use catalog number as the final type code when no dedicated type-code attribute is published."
      }
    },
    fallbackPolicy: {
      officialFirst: true,
      readerOnQualityFailure: true,
      browserOnQualityFailure: false,
      documentDownloadProfile: "quality",
      // Rockwell shared manuals are large and repeatedly re-entered for optional
      // final fields; preserve required retries but skip preferred-only loops.
      skipPreferredFinalCompletenessRetry: true,
      rationales: {
        documentDownloadProfile: "Rockwell official pages and source PDFs use large shared manuals; quality-profile downloads retain PDT enrichment evidence without saving every document.",
        skipPreferredFinalCompletenessRetry: "Rockwell official product pages expose large shared manuals; manual PDT parity showed preferred-only final retries loop without improving source-backed cells."
      },
      distributorFallback: false,
      maxReaderAttempts: 1,
      maxBrowserAttempts: 0
    },
    confidenceRules: { foundMinScore: 74, partialMaxConfidence: 0.72, distributorMaxConfidence: 0.45 }
  };

  builtInManufacturerConfigs.schmersal.scrapeRecipe = {
    searchUrlTemplates: [
      "https://products.schmersal.com/en_US/search?query={part}",
      "https://products.schmersal.com/en_GB/search?query={part}",
      "https://products.schmersal.com/de_DE/search?query={part}"
    ],
    requiredAttributes: ["article|order number|product type|description", "certificate|approval|standard|classification|ecl@ss"],
    requiredDocuments: ["image"],
    minAttributes: 3,
    minDocuments: 1,
    expandSelectors: accordionSelectors,
    dynamicFramework: ["next", "embedded-json", "json-ld"],
    discoveryPolicy: {
      searchUrlTemplates: [
        "https://products.schmersal.com/en_US/search?query={part}",
        "https://products.schmersal.com/en_GB/search?query={part}",
        "https://products.schmersal.com/de_DE/search?query={part}"
      ],
      allowedOfficialDomains: ["products.schmersal.com"],
      urlVariants: ["partLower", "part", "partUpper"],
      maxCandidates: 10
    },
    extractionPolicy: {
      ignoredImageUrlPatterns: ["logo|favicon|sprite|placeholder|icon"]
    },
    fallbackPolicy: {
      officialFirst: true,
      readerOnQualityFailure: true,
      browserOnQualityFailure: true,
      distributorFallback: true,
      distributorConfidenceCap: 0.45,
      maxReaderAttempts: 1,
      maxBrowserAttempts: 1
    },
    confidenceRules: { foundMinScore: 74, partialMaxConfidence: 0.72, distributorMaxConfidence: 0.45 }
  };

  builtInManufacturerConfigs.spelsberg.scrapeRecipe = {
    searchUrlTemplates: [
      "https://www.spelsberg.com/product-finder/?query={part}",
      "https://www.spelsberg.com/search?query={part}",
      "https://www.spelsberg.de/produktfinder/?query={part}"
    ],
    requiredAttributes: ["product|article|part|description", "material|dimensions|weight|protection|certification|approval"],
    requiredDocuments: ["datasheet"],
    minAttributes: 4,
    minDocuments: 1,
    expandSelectors: accordionSelectors,
    dynamicFramework: ["embedded-json", "json-ld"],
    discoveryPolicy: {
      searchUrlTemplates: [
        "https://www.spelsberg.com/product-finder/?query={part}",
        "https://www.spelsberg.com/search?query={part}",
        "https://www.spelsberg.de/produktfinder/?query={part}"
      ],
      allowedOfficialDomains: ["spelsberg.com", "spelsberg.de"],
      urlVariants: ["partLower", "partDash", "part", "partUpper"],
      maxCandidates: 10
    },
    extractionPolicy: {
      documentUrlPatterns: [
        "\\.download\\?file=.+\\.pdf",
        "/p/\\d+\\.pdf",
        "\\b(data.?sheet|technical.?data|download)\\b"
      ],
      ignoredImageUrlPatterns: ["logo|favicon|sprite|placeholder|icon"]
    },
    fallbackPolicy: {
      officialFirst: true,
      readerOnQualityFailure: true,
      browserOnQualityFailure: true,
      distributorFallback: true,
      distributorConfidenceCap: 0.45,
      maxReaderAttempts: 1,
      maxBrowserAttempts: 1
    },
    confidenceRules: { foundMinScore: 74, partialMaxConfidence: 0.72, distributorMaxConfidence: 0.45 }
  };

  builtInManufacturerConfigs.scame.scrapeRecipe = {
    requiredAttributes: [
      "catalog|article|part|product|description|commercial series",
      "material|dimensions|voltage|current|protection|colour|color|certification|approval"
    ],
    requiredDocuments: ["datasheet"],
    minAttributes: 3,
    minDocuments: 1,
    dynamicFramework: ["api", "embedded-json"],
    discoveryPolicy: {
      allowedOfficialDomains: ["scame.com", "techsheet.scame.com"],
      urlVariants: ["partLower", "part", "partCompact", "partAfterColon"],
      maxCandidates: 8
    },
    extractionPolicy: {
      documentUrlPatterns: [
        "techsheet\\.scame\\.com/infodata/.+\\.pdf",
        "techsheet\\.scame\\.com/Download/dms/cad/pdf/.+\\.pdf"
      ],
      ignoredImageUrlPatterns: ["logo|favicon|sprite|placeholder|icon"]
    },
    fallbackPolicy: {
      officialFirst: true,
      readerOnQualityFailure: false,
      browserOnQualityFailure: true,
      documentDownloadProfile: "quality",
      distributorFallback: false,
      maxReaderAttempts: 0,
      maxBrowserAttempts: 1,
      rationales: {
        documentDownloadProfile: "SCAME publishes official product facts in techsheet PDFs; keep the first source PDF for PDT enrichment without downloading every linked CAD asset."
      }
    },
    confidenceRules: { foundMinScore: 74, partialMaxConfidence: 0.74, distributorMaxConfidence: 0.4 }
  };

  builtInManufacturerConfigs.gan.scrapeRecipe = {
    // Ganter Norm pages are fully server-rendered and the dedicated connector already extracts every
    // published fact; the "standard sheet" PDFs are non-enrichable multi-variant catalogs (see
    // gan.ts). Every network fallback here re-hits the SAME authoritative page and can never surface
    // a field the connector left blank on purpose — it only burns time (and the browser render
    // previously crashed inside generic parsing on Ganter's giant mega-menu <h2>).
    qualityPolicy: {
      // Weight/dimensions/material/protection/certificates come from the connector when Ganter
      // publishes them structured; when it doesn't (e.g. dimensions for a multi-variant family it
      // can't unambiguously resolve, or IP protection / certificates that only appear as prose in
      // the family PDF), no discovery re-mine of the same page can fill them. Mark them preferred so
      // a blank one does not force a fruitless, slow final-completeness network retry.
      preferredFinalFields: ["weight", "dimensions", "material", "protection", "certificates", "color", "operatingTemperature"]
    },
    fallbackPolicy: {
      officialFirst: true,
      readerOnQualityFailure: false,
      browserOnQualityFailure: false,
      distributorFallback: false,
      skipPreferredFinalCompletenessRetry: true,
      maxReaderAttempts: 0,
      maxBrowserAttempts: 0
    }
  };

  builtInManufacturerConfigs.turck.scrapeRecipe = {
    searchUrlTemplates: [
      "https://www.turck.com/de/en/shop/search?q={part}",
      "https://www.turck.com/de/de/shop/search?q={part}"
    ],
    canonicalParamDenylist: ["q", "query"],
    requiredAttributes: [
      "order id|sku|product sku|product id",
      "technical data|switching distance|operating voltage|output function|connection|mounting|housing|protection"
    ],
    requiredDocuments: ["image"],
    minAttributes: 4,
    minDocuments: 1,
    expandSelectors: accordionSelectors,
    dynamicFramework: ["next", "embedded-json", "api"],
    discoveryPolicy: {
      allowedOfficialDomains: ["turck.com", "hansturck.azureedge.net"],
      searchUrlTemplates: [
        "https://www.turck.com/de/en/shop/search?q={part}",
        "https://www.turck.com/de/de/shop/search?q={part}"
      ],
      urlVariants: [],
      maxCandidates: 10
    },
    interactionPolicy: {
      expandSelectors: accordionSelectors,
      tabSelectors: [
        "button:has-text('Technical Data')",
        "button:has-text('Downloads')",
        "button:has-text('CAD')",
        "[role='tab']"
      ],
      waitForSelectors: ["body"],
      scrollPasses: 2,
      maxClicks: 45,
      networkIdleTimeoutMs: 15000
    },
    extractionPolicy: {
      labelAliases: {
        "Order ID no.": "Order ID",
        "Product SKU": "Order ID",
        "Product ID": "Order ID"
      },
      documentUrlPatterns: [
        "turck\\.com/.+\\.(?:pdf|zip|step|stp|dxf|dwg)",
        "azureedge\\.net/.+\\.(?:png|jpe?g|webp|pdf|zip|step|stp|dxf|dwg)"
      ],
      embeddedProductTableNames: ["product", "productDetail", "technicalData", "attributes", "specifications"],
      embeddedResourceTableNames: ["downloads", "documents", "assets", "resources"]
    },
    qualityPolicy: {
      // The Turck shop page exposes a "Type" spec row that is exactly the catalog number
      // (e.g. NI12U-EG18SK-VP4X), so use the catalog number as the type code when no explicit
      // type-code label is parsed. Keeps the PDT Type Code column populated for every Turck part.
      typeCodeFallback: "catalogNumber"
    },
    fallbackPolicy: {
      officialFirst: true,
      readerOnQualityFailure: false,
      // The shop page only carries price/stock; the datasheet PDF and the Approvals/Declarations
      // certificate documents live behind the "Downloads"/"Approvals" tabs. Allow ONE browser
      // render on quality failure so the interaction explorer expands those tabs and surfaces the
      // datasheet/certificate links — the existing document enrichment then reads voltage, current,
      // power dissipation and certificates straight out of the PDF. This is self-limiting: it only
      // fires when required fields (e.g. voltage for a sensor) are still missing after the cheaper
      // static + deep-mining stages, so parts that already resolve stay fast.
      browserOnQualityFailure: true,
      documentDownloadProfile: "quality",
      distributorFallback: false,
      maxBrowserAttempts: 1
    },
    confidenceRules: { foundMinScore: 78, partialMaxConfidence: 0.74 }
  };

  builtInManufacturerConfigs.doepke.scrapeRecipe = {
    requiredAttributes: [
      "catalog number|type code|article",
      "rated current|rated voltage|residual current|number of poles|width|height|depth|weight"
    ],
    // Some exact Doepke article pages publish only their article-specific operating manual,
    // whose technical-data section carries the same model-linked evidence as a separate sheet.
    requiredDocuments: ["datasheet|manual|3931177\\.pdf"],
    minAttributes: 4,
    minDocuments: 1,
    dynamicFramework: [],
    discoveryPolicy: {
      allowedOfficialDomains: ["doepke.de"],
      urlVariants: [],
      maxCandidates: 6
    },
    extractionPolicy: {
      documentUrlPatterns: [
        "doepke\\.de/uploads/tx_doepkeproducts/(?:datenblatt|masszeichnung|anschlussschema|cad)/.+\\.(?:pdf|jpe?g|png|stp|step)",
        "doepke\\.de/produktbilder/.+\\.(?:png|jpe?g)"
      ],
      ignoredImageUrlPatterns: ["logo|favicon|flaggen|sprite|placeholder|icon"]
    },
    fallbackPolicy: {
      officialFirst: true,
      // prodext.php is a static server-rendered template (no client-side JS) and the datasheet PDF
      // carries every physical/electrical fact Doepke publishes, so neither a text-reader pass nor
      // a browser render adds coverage — they would only slow every part down.
      readerOnQualityFailure: false,
      browserOnQualityFailure: false,
      documentDownloadProfile: "quality",
      distributorFallback: false,
      maxReaderAttempts: 0,
      maxBrowserAttempts: 0
    },
    confidenceRules: { foundMinScore: 80, partialMaxConfidence: 0.76 }
  };

  builtInManufacturerConfigs.reer.scrapeRecipe = {
    requiredAttributes: ["catalog number|product code|article|sku|product name|title", "description|function|safety|power supply|voltage|dimensions|range|resolution|protection|temperature|product"],
    requiredDocuments: ["image"],
    // ReeR accessory PDPs can legitimately publish only title, description, catalog number,
    // product class and customs tariff. Requiring a sixth synthetic field sends exact passive
    // products such as PI-SAFE through a 40+ second discovery/fallback crawl that cannot add
    // source-backed data. Identity, description and the real product image remain mandatory.
    minAttributes: 5,
    minDocuments: 1,
    dynamicFramework: ["embedded-json"],
    discoveryPolicy: {
      searchUrlTemplates: ["https://www.reersafety.com/wp-json/wp/v2/product?search={part}&per_page=20&_fields=link,slug,title,content"],
      allowedOfficialDomains: ["reersafety.com"],
      urlVariants: ["part", "partCompact"],
      maxCandidates: 4,
      verifyTemplatesBeforeSearch: false
    },
    extractionPolicy: {
      ignoredImageUrlPatterns: ["logo|favicon|sprite|placeholder|icon|certificate|banner"],
      maxDocuments: 80
    },
    fallbackPolicy: {
      officialFirst: true,
      readerOnQualityFailure: false,
      browserOnQualityFailure: true,
      documentDownloadProfile: "quality",
      distributorFallback: false,
      maxReaderAttempts: 0,
      maxBrowserAttempts: 1
    },
    confidenceRules: { foundMinScore: 78, partialMaxConfidence: 0.74 }
  };

  builtInManufacturerConfigs.nvent.scrapeRecipe = {
    requiredAttributes: ["catalog|article|part|product|description|material|dimensions|weight|certification|approval"],
    requiredDocuments: ["image"],
    minAttributes: 6,
    minDocuments: 1,
    expandSelectors: accordionSelectors,
    dynamicFramework: ["embedded-json", "json-ld"],
    discoveryPolicy: {
      searchUrlTemplates: [
        "https://www.nvent.com/en-us/search?text={part}"
      ],
      allowedOfficialDomains: ["nvent.com", "hoffman.nvent.com", "chemelex.com"],
      // Sitemaps disabled: nVent's per-host sitemaps are large and were fetched/scanned on every
      // catalog number before the (now reliable) direct enc{partLower} templates ran. The direct
      // templates + search URL resolve nVent products, so sitemap discovery was pure latency.
      sitemapUrls: [],
      enableRobotsSitemaps: false,
      urlVariants: ["partLower", "part"],
      maxCandidates: 12
    },
    extractionPolicy: {
      documentUrlPatterns: [
        "/sites/default/files/.+\\.(pdf|zip)$",
        "/products/.+/pdf(?:\\?|$)",
        "\\b(spec|data.?sheet|certificate|declaration|manual|instruction|catalog|brochure|flyer|handbook|guide|test.?report|engineering.?specification|cad|dxf|step)\\b"
      ],
      ignoredImageUrlPatterns: [
        "logo|favicon|sprite|placeholder|footer|mobile[_-]?menu"
      ]
    },
    fallbackPolicy: {
      officialFirst: true,
      readerOnQualityFailure: true,
      browserOnQualityFailure: true,
      distributorFallback: true,
      distributorConfidenceCap: 0.45,
      maxReaderAttempts: 1,
      maxBrowserAttempts: 1,
      // nVent product pages link ~25-30 documents (declarations, manuals, certs). Downloading and
      // parsing all of them dominated per-part time. "quality" caps downloads (images + a few
      // datasheets/certs/manuals); the Additional Documents sheet still lists every discovered link,
      // and the core specs (dimensions, weight, material, NEMA, IP, certificates) come from the HTML.
      documentDownloadProfile: "quality"
    },
    confidenceRules: { foundMinScore: 76, partialMaxConfidence: 0.72, distributorMaxConfidence: 0.45 }
  };
}

const legacyManufacturerAliases: Record<string, string> = {
  newabb: "abb",
  saginawcontrol: "sce",
  schneiderelectric: "schneider",
  scameparre: "scame",
  scameuk: "scame",
  nventhoffman: "nvent",
  eldon: "nvent"
};

let customManufacturerConfigs: Record<string, ManufacturerConfig> = {};
let customConfigPath: string | undefined;

export function initializeManufacturerConfig(dataDir: string) {
  customConfigPath = path.join(dataDir, "manufacturers.json");
  fs.mkdirSync(path.dirname(customConfigPath), { recursive: true });
  if (!fs.existsSync(customConfigPath)) {
    customManufacturerConfigs = {};
    return;
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(customConfigPath, "utf8")) as unknown;
    const entries = Array.isArray(parsed) ? parsed : Object.values(parsed as Record<string, unknown>);
    customManufacturerConfigs = Object.fromEntries(
      entries
        .map((entry) => sanitizeManufacturerConfig(entry))
        .filter((entry): entry is ManufacturerConfig => Boolean(entry))
        .map((entry) => [entry.id, entry])
    );
  } catch {
    customManufacturerConfigs = {};
  }
}

export function listManufacturerConfigs(): ManufacturerConfig[] {
  const ids = new Set([...Object.keys(builtInManufacturerConfigs), ...Object.keys(customManufacturerConfigs)]);
  return [...ids]
    .flatMap((id) => {
      const config = getManufacturerConfig(id);
      return config ? [withManufacturerOrigin(config)] : [];
    })
    .sort((left, right) => left.shortName.localeCompare(right.shortName, undefined, { sensitivity: "base" }));
}

export function getManufacturerConfig(id: string): ManufacturerConfig | undefined {
  const normalizedId = normalizeManufacturerId(id);
  return customManufacturerConfigs[id] ?? customManufacturerConfigs[normalizedId] ?? builtInManufacturerConfigs[normalizedId];
}

export async function saveManufacturerConfig(input: unknown): Promise<ManufacturerConfig> {
  if (!customConfigPath) throw new Error("Manufacturer config store was not initialized.");
  const config = parseManufacturerConfig(input);
  customManufacturerConfigs = {
    ...customManufacturerConfigs,
    [config.id]: config
  };
  await fs.promises.writeFile(customConfigPath, JSON.stringify(Object.values(customManufacturerConfigs), null, 2), "utf8");
  return withManufacturerOrigin(config);
}

export function parseManufacturerConfig(input: unknown): ManufacturerConfig {
  const config = sanitizeManufacturerConfig(input);
  if (!config) throw new Error("Manufacturer config is invalid.");
  return config;
}

export async function resetManufacturerOverride(id: ManufacturerId): Promise<ManufacturerConfig> {
  if (!customConfigPath) throw new Error("Manufacturer config store was not initialized.");
  const normalizedId = normalizeManufacturerId(id);
  if (!builtInManufacturerConfigs[normalizedId]) throw new Error("Only built-in manufacturers can be reset.");
  if (customManufacturerConfigs[normalizedId]) {
    const { [normalizedId]: _removed, ...remaining } = customManufacturerConfigs;
    customManufacturerConfigs = remaining;
    await fs.promises.writeFile(customConfigPath, JSON.stringify(Object.values(customManufacturerConfigs), null, 2), "utf8");
  }
  return withManufacturerOrigin(builtInManufacturerConfigs[normalizedId]);
}

function withManufacturerOrigin(config: ManufacturerConfig): ManufacturerConfig {
  const id = normalizeManufacturerId(config.id);
  const builtIn = Boolean(builtInManufacturerConfigs[id]);
  const hasOverride = Boolean(customManufacturerConfigs[id]);
  return {
    ...config,
    origin: builtIn ? hasOverride ? "override" : "built-in" : "custom",
    isBuiltIn: builtIn,
    hasOverride
  };
}

function normalizeManufacturerId(id: string): string {
  const normalized = id.toLowerCase().trim();
  return legacyManufacturerAliases[normalized] ?? normalized;
}

function sanitizeManufacturerConfig(input: unknown): ManufacturerConfig | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as Partial<ManufacturerConfig>;
  const id = slugify(String(record.id ?? ""));
  const canonicalName = clean(String(record.canonicalName ?? ""));
  const shortName = clean(String(record.shortName ?? "")).toUpperCase();
  const rateLimitMs = clampInteger(Number(record.rateLimitMs ?? 1500), 250, 10000);
  const concurrency = record.concurrency !== undefined ? clampInteger(Number(record.concurrency), 1, 8) : undefined;
  const officialBaseUrls = sanitizeStringList(record.officialBaseUrls);
  const localizedUrlTemplates = sanitizeLocalizedUrlTemplates(record.localizedUrlTemplates);
  const fallbackSources = sanitizeFallbackSources(record.fallbackSources, id);
  const match = sanitizeMatchPolicy(record.match);
  const fetchPolicy = sanitizeFetchPolicy(record.fetchPolicy);
  const markerRules = sanitizeMarkerRules(record.markerRules);
  const scrapeRecipe = sanitizeScrapeRecipe(record.scrapeRecipe);
  const customCoverageFields = sanitizeCustomCoverageFields(record.customCoverageFields);

  if (!id || !canonicalName || !shortName) return undefined;
  return {
    id,
    canonicalName,
    shortName,
    rateLimitMs,
    ...(concurrency !== undefined ? { concurrency } : {}),
    officialBaseUrls,
    fallbackSources,
    ...(localizedUrlTemplates.length ? { localizedUrlTemplates } : {}),
    ...(match ? { match } : {}),
    ...(fetchPolicy ? { fetchPolicy } : {}),
    ...(markerRules.length ? { markerRules } : {}),
    ...(scrapeRecipe ? { scrapeRecipe } : {}),
    ...(customCoverageFields.length ? { customCoverageFields } : {})
  };
}

function sanitizeCustomCoverageFields(input: unknown): CustomCoverageField[] {
  if (!Array.isArray(input)) return [];
  const seenIds = new Set<string>();
  const cleaned: CustomCoverageField[] = [];
  for (const entry of input) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as { id?: unknown; label?: unknown; pattern?: unknown };
    const label = clean(String(raw.label ?? ""));
    const pattern = clean(String(raw.pattern ?? ""));
    const id = slugify(String(raw.id ?? label));
    if (!id || !label || !pattern) continue;
    if (seenIds.has(id)) continue;
    // Reject patterns the regex engine cannot compile — we surface the failure here
    // rather than letting it become a silent "always missing" tile at run-time.
    try {
      new RegExp(pattern, "i");
    } catch {
      continue;
    }
    seenIds.add(id);
    cleaned.push({ id, label, pattern });
    if (cleaned.length >= 32) break;
  }
  return cleaned;
}

function sanitizeFallbackSources(input: unknown, manufacturerId: string): FallbackSourceConfig[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((source, index) => {
      if (!source || typeof source !== "object") return undefined;
      const record = source as Partial<FallbackSourceConfig>;
      const label = clean(String(record.label ?? `Source ${index + 1}`));
      const id = slugify(String(record.id ?? (label || `${manufacturerId}-source-${index + 1}`)));
      const sourceType = record.sourceType === "distributor" ? "distributor" : "official-fallback";
      const directUrlTemplates = sanitizeStringList(record.directUrlTemplates).filter(templateContainsCatalogPlaceholder);
      const match = sanitizeMatchPolicy(record.match);
      const fetchPolicy = sanitizeFetchPolicy(record.fetchPolicy);
      const confidence = clampOptionalNumber(record.confidence, 0.05, 0.95);
      const markerRules = sanitizeMarkerRules(record.markerRules);
      if (!id || !label || directUrlTemplates.length === 0) return undefined;
      return {
        id,
        label,
        enabled: record.enabled !== false,
        sourceType,
        directUrlTemplates,
        ...(match ? { match } : {}),
        ...(fetchPolicy ? { fetchPolicy } : {}),
        ...(confidence !== undefined ? { confidence } : {}),
        ...(markerRules.length ? { markerRules } : {})
      } satisfies FallbackSourceConfig;
    })
    .filter((source): source is FallbackSourceConfig => Boolean(source));
}

function sanitizeLocalizedUrlTemplates(input: unknown): LocalizedUrlTemplate[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => {
      if (!item || typeof item !== "object") return undefined;
      const record = item as Partial<LocalizedUrlTemplate>;
      const locale = record.locale === "de" ? "de" : record.locale === "en" ? "en" : record.locale === "zh" ? "zh" : undefined;
      const urlTemplate = clean(String(record.urlTemplate ?? ""));
      if (!locale || !templateContainsCatalogPlaceholder(urlTemplate)) return undefined;
      return { locale, urlTemplate } satisfies LocalizedUrlTemplate;
    })
    .filter((item): item is LocalizedUrlTemplate => Boolean(item));
}

function sanitizeMatchPolicy(input: unknown): MatchPolicyConfig | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as Partial<MatchPolicyConfig>;
  const aliases = sanitizeStringList(record.aliases);
  const policy: MatchPolicyConfig = {
    ...(aliases.length ? { aliases } : {}),
    ...(typeof record.ignoreCase === "boolean" ? { ignoreCase: record.ignoreCase } : {}),
    ...(typeof record.compact === "boolean" ? { compact: record.compact } : {}),
    ...(typeof record.afterColon === "boolean" ? { afterColon: record.afterColon } : {}),
    ...(typeof record.requireCatalogNumber === "boolean" ? { requireCatalogNumber: record.requireCatalogNumber } : {})
  };
  return Object.keys(policy).length ? policy : undefined;
}

function sanitizeFetchPolicy(input: unknown): FetchPolicyConfig | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as Partial<FetchPolicyConfig>;
  const fallbackUserAgents = sanitizeStringList(record.fallbackUserAgents).slice(0, 5);
  const policy: FetchPolicyConfig = {
    ...(record.timeoutMs !== undefined ? { timeoutMs: clampInteger(Number(record.timeoutMs), 1000, 180000) } : {}),
    ...(record.cacheTtlMs !== undefined ? { cacheTtlMs: clampInteger(Number(record.cacheTtlMs), 0, 30 * 24 * 60 * 60 * 1000) } : {}),
    ...(record.maxAttempts !== undefined ? { maxAttempts: clampInteger(Number(record.maxAttempts), 1, 5) } : {}),
    ...(record.retryBackoffMs !== undefined ? { retryBackoffMs: clampInteger(Number(record.retryBackoffMs), 100, 10000) } : {}),
    ...(record.userAgent ? { userAgent: clean(String(record.userAgent)).slice(0, 500) } : {}),
    ...(record.acceptLanguage ? { acceptLanguage: clean(String(record.acceptLanguage)).slice(0, 200) } : {}),
    ...(record.referer ? { referer: clean(String(record.referer)).slice(0, 500) } : {}),
    ...(fallbackUserAgents.length ? { fallbackUserAgents } : {}),
    ...(record.minContentLength !== undefined ? { minContentLength: clampInteger(Number(record.minContentLength), 0, 250000) } : {})
  };
  return Object.keys(policy).length ? policy : undefined;
}

function sanitizeMarkerRules(input: unknown): MarkerExtractionRule[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => {
      if (!item || typeof item !== "object") return undefined;
      const record = item as Partial<MarkerExtractionRule>;
      const name = clean(String(record.name ?? ""));
      const start = String(record.start ?? "");
      const end = record.end === undefined ? undefined : String(record.end);
      const group = record.group ? clean(String(record.group)) : undefined;
      const documentType = record.documentType;
      const urlPrefix = record.urlPrefix ? clean(String(record.urlPrefix)) : undefined;
      const urlSuffix = record.urlSuffix ? clean(String(record.urlSuffix)) : undefined;
      const caseSensitive = typeof record.caseSensitive === "boolean" ? record.caseSensitive : undefined;
      if (!name || !start) return undefined;
      if (documentType && !["datasheet", "certificate", "manual", "cad", "image", "other"].includes(documentType)) return undefined;
      return {
        name,
        start,
        ...(end !== undefined ? { end } : {}),
        ...(group ? { group } : {}),
        ...(documentType ? { documentType } : {}),
        ...(urlPrefix ? { urlPrefix } : {}),
        ...(urlSuffix ? { urlSuffix } : {}),
        ...(caseSensitive !== undefined ? { caseSensitive } : {})
      } satisfies MarkerExtractionRule;
    })
    .filter((item): item is MarkerExtractionRule => Boolean(item));
}

function sanitizeScrapeRecipe(input: unknown): ScrapeRecipeConfig | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as Partial<ScrapeRecipeConfig>;
  const searchUrlTemplates = sanitizeStringList(record.searchUrlTemplates).filter(templateContainsCatalogPlaceholder);
  const canonicalParamDenylist = sanitizeStringList(record.canonicalParamDenylist).slice(0, 50);
  const requiredSections = sanitizeStringList(record.requiredSections).slice(0, 50);
  const requiredAttributes = sanitizeStringList(record.requiredAttributes).slice(0, 100);
  const requiredDocuments = sanitizeStringList(record.requiredDocuments).slice(0, 50);
  const expandSelectors = sanitizeStringList(record.expandSelectors).slice(0, 50);
  const dynamicFramework = sanitizeDynamicFramework(record.dynamicFramework);
  const discoveryPolicy = sanitizeDiscoveryPolicy(record.discoveryPolicy);
  const interactionPolicy = sanitizeInteractionPolicy(record.interactionPolicy);
  const extractionPolicy = sanitizeExtractionPolicy(record.extractionPolicy);
  const qualityPolicy = sanitizeQualityPolicy(record.qualityPolicy);
  const fallbackPolicy = sanitizeFallbackPolicy(record.fallbackPolicy);
  const confidenceRules = sanitizeConfidenceRules(record.confidenceRules);
  const recipe: ScrapeRecipeConfig = {
    ...(searchUrlTemplates.length ? { searchUrlTemplates } : {}),
    ...(canonicalParamDenylist.length ? { canonicalParamDenylist } : {}),
    ...(requiredSections.length ? { requiredSections } : {}),
    ...(requiredAttributes.length ? { requiredAttributes } : {}),
    ...(requiredDocuments.length ? { requiredDocuments } : {}),
    ...(record.minAttributes !== undefined ? { minAttributes: clampInteger(Number(record.minAttributes), 0, 1000) } : {}),
    ...(record.minDocuments !== undefined ? { minDocuments: clampInteger(Number(record.minDocuments), 0, 100) } : {}),
    ...(expandSelectors.length ? { expandSelectors } : {}),
    ...(dynamicFramework ? { dynamicFramework } : {}),
    ...(discoveryPolicy ? { discoveryPolicy } : {}),
    ...(interactionPolicy ? { interactionPolicy } : {}),
    ...(extractionPolicy ? { extractionPolicy } : {}),
    ...(qualityPolicy ? { qualityPolicy } : {}),
    ...(fallbackPolicy ? { fallbackPolicy } : {}),
    ...(confidenceRules ? { confidenceRules } : {})
  };
  return Object.keys(recipe).length ? recipe : undefined;
}

function sanitizeDiscoveryPolicy(input: unknown): ScrapeRecipeConfig["discoveryPolicy"] | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as NonNullable<ScrapeRecipeConfig["discoveryPolicy"]>;
  const searchUrlTemplates = sanitizeStringList(record.searchUrlTemplates).filter(templateContainsCatalogPlaceholder).slice(0, 40);
  const sitemapUrls = sanitizeStringList(record.sitemapUrls).filter(isHttpUrl).slice(0, 20);
  const allowedOfficialDomains = sanitizeStringList(record.allowedOfficialDomains).slice(0, 30);
  const allowedVariants = new Set(["part", "partUpper", "partLower", "partCompact", "partSnake", "partDash", "partAfterColon", "partAfterColonCompact"]);
  const urlVariants = Array.isArray(record.urlVariants)
    ? record.urlVariants.filter((item): item is DiscoveryUrlVariant => typeof item === "string" && allowedVariants.has(item))
    : [];
  const policy: NonNullable<ScrapeRecipeConfig["discoveryPolicy"]> = {
    ...(searchUrlTemplates.length ? { searchUrlTemplates } : {}),
    ...(sitemapUrls.length ? { sitemapUrls } : {}),
    ...(typeof record.enableRobotsSitemaps === "boolean" ? { enableRobotsSitemaps: record.enableRobotsSitemaps } : {}),
    ...(urlVariants.length ? { urlVariants: [...new Set(urlVariants)] } : {}),
    ...(allowedOfficialDomains.length ? { allowedOfficialDomains } : {}),
    ...(record.maxCandidates !== undefined ? { maxCandidates: clampInteger(Number(record.maxCandidates), 1, 50) } : {})
  };
  return Object.keys(policy).length ? policy : undefined;
}

function sanitizeInteractionPolicy(input: unknown): ScrapeRecipeConfig["interactionPolicy"] | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as NonNullable<ScrapeRecipeConfig["interactionPolicy"]>;
  const policy: NonNullable<ScrapeRecipeConfig["interactionPolicy"]> = {
    ...nonEmptyList("closeOverlaySelectors", sanitizeStringList(record.closeOverlaySelectors).slice(0, 50)),
    ...nonEmptyList("expandSelectors", sanitizeStringList(record.expandSelectors).slice(0, 80)),
    ...nonEmptyList("localeSelectors", sanitizeStringList(record.localeSelectors).slice(0, 30)),
    ...nonEmptyList("tabSelectors", sanitizeStringList(record.tabSelectors).slice(0, 50)),
    ...nonEmptyList("paginationSelectors", sanitizeStringList(record.paginationSelectors).slice(0, 50)),
    ...nonEmptyList("downloadSectionSelectors", sanitizeStringList(record.downloadSectionSelectors).slice(0, 50)),
    ...nonEmptyList("waitForSelectors", sanitizeStringList(record.waitForSelectors).slice(0, 50)),
    ...(record.maxClicks !== undefined ? { maxClicks: clampInteger(Number(record.maxClicks), 1, 200) } : {}),
    ...(record.scrollPasses !== undefined ? { scrollPasses: clampInteger(Number(record.scrollPasses), 1, 6) } : {}),
    ...(record.networkIdleTimeoutMs !== undefined ? { networkIdleTimeoutMs: clampInteger(Number(record.networkIdleTimeoutMs), 1000, 60000) } : {})
  };
  return Object.keys(policy).length ? policy : undefined;
}

function sanitizeExtractionPolicy(input: unknown): ScrapeRecipeConfig["extractionPolicy"] | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as NonNullable<ScrapeRecipeConfig["extractionPolicy"]>;
  const labelAliases = sanitizeStringRecord(record.labelAliases);
  const policy: NonNullable<ScrapeRecipeConfig["extractionPolicy"]> = {
    ...(Object.keys(labelAliases).length ? { labelAliases } : {}),
    ...nonEmptyList("requiredSections", sanitizeStringList(record.requiredSections).slice(0, 80)),
    ...nonEmptyList("documentUrlPatterns", sanitizeStringList(record.documentUrlPatterns).slice(0, 80)),
    ...nonEmptyList("ignoredDocumentUrlPatterns", sanitizeStringList(record.ignoredDocumentUrlPatterns).slice(0, 80)),
    ...nonEmptyList("ignoredImageUrlPatterns", sanitizeStringList(record.ignoredImageUrlPatterns).slice(0, 80)),
    ...nonEmptyList("embeddedProductTableNames", sanitizeStringList(record.embeddedProductTableNames).slice(0, 80)),
    ...nonEmptyList("embeddedResourceTableNames", sanitizeStringList(record.embeddedResourceTableNames).slice(0, 80)),
    ...(record.maxRawAttributes !== undefined ? { maxRawAttributes: clampInteger(Number(record.maxRawAttributes), 1, 2000) } : {}),
    ...(record.maxDocuments !== undefined ? { maxDocuments: clampInteger(Number(record.maxDocuments), 1, 300) } : {})
  };
  return Object.keys(policy).length ? policy : undefined;
}

function sanitizeQualityPolicy(input: unknown): ScrapeRecipeConfig["qualityPolicy"] | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as NonNullable<ScrapeRecipeConfig["qualityPolicy"]>;
  const normalizedFields = new Set([
    "weight",
    "dimensions",
    "material",
    "wallThickness",
    "finish",
    "color",
    "voltage",
    "current",
    "protection",
    "certificates",
    "operatingTemperatureMin",
    "operatingTemperatureMax"
  ]);
  const finalFields = new Set([
    "image",
    "weight",
    "dimensions",
    "material",
    "certificates",
    "voltage",
    "current",
    "color",
    "protection",
    "operatingTemperature",
    "typeCode"
  ]);
  const documentTypes = new Set(["datasheet", "certificate", "manual", "cad", "image", "other"]);
  const requiredNormalizedFields = Array.isArray(record.requiredNormalizedFields)
    ? record.requiredNormalizedFields.filter((item): item is RequiredNormalizedField => typeof item === "string" && normalizedFields.has(item))
    : [];
  const requiredFinalFields = Array.isArray(record.requiredFinalFields)
    ? record.requiredFinalFields.filter((item): item is RequiredFinalField => typeof item === "string" && finalFields.has(item))
    : [];
  const preferredFinalFields = Array.isArray(record.preferredFinalFields)
    ? record.preferredFinalFields.filter((item): item is PreferredFinalField => typeof item === "string" && finalFields.has(item))
    : [];
  const requiredDocumentTypes = Array.isArray(record.requiredDocumentTypes)
    ? record.requiredDocumentTypes.filter((item): item is RequiredDocumentType => typeof item === "string" && documentTypes.has(item))
    : [];
  // Explicit "this field is not needed" opt-out. Kept through sanitisation so a saved override can
  // carry it per manufacturer, the same way a run carries it via its hidden coverage tiles.
  const notApplicableFields = Array.isArray(record.notApplicableFields)
    ? record.notApplicableFields.filter((item): item is RequiredFinalField => typeof item === "string" && finalFields.has(item))
    : [];
  const rationales = sanitizeStringRecord(record.rationales);
  const allowedRationales = pickRecord(rationales, ["requiredFinalFields", "preferredFinalFields", "typeCodeFallback"]);
  const policy: NonNullable<ScrapeRecipeConfig["qualityPolicy"]> = {
    ...(requiredNormalizedFields.length ? { requiredNormalizedFields: [...new Set(requiredNormalizedFields)] } : {}),
    ...(requiredFinalFields.length ? { requiredFinalFields: [...new Set(requiredFinalFields)] } : {}),
    ...(preferredFinalFields.length ? { preferredFinalFields: [...new Set(preferredFinalFields)] } : {}),
    ...(notApplicableFields.length ? { notApplicableFields: [...new Set(notApplicableFields)] } : {}),
    ...(record.typeCodeFallback === "catalogNumber" ? { typeCodeFallback: "catalogNumber" } : {}),
    ...(Object.keys(allowedRationales).length ? { rationales: allowedRationales } : {}),
    ...(record.minRawAttributes !== undefined ? { minRawAttributes: clampInteger(Number(record.minRawAttributes), 0, 2000) } : {}),
    ...(requiredDocumentTypes.length ? { requiredDocumentTypes: [...new Set(requiredDocumentTypes)] } : {}),
    ...(record.officialSourceConfidenceFloor !== undefined ? { officialSourceConfidenceFloor: clampOptionalNumber(record.officialSourceConfidenceFloor, 0.05, 0.99) } : {}),
    ...(record.partialConfidenceCap !== undefined ? { partialConfidenceCap: clampOptionalNumber(record.partialConfidenceCap, 0.05, 0.99) } : {}),
    ...(record.distributorConfidenceCap !== undefined ? { distributorConfidenceCap: clampOptionalNumber(record.distributorConfidenceCap, 0.05, 0.95) } : {})
  };
  return Object.keys(policy).length ? policy : undefined;
}

function sanitizeDynamicFramework(input: ScrapeRecipeConfig["dynamicFramework"]): ScrapeRecipeConfig["dynamicFramework"] | undefined {
  const allowed = new Set(["generic", "json-ld", "embedded-json", "next", "nuxt", "astro", "livewire", "api"]);
  if (Array.isArray(input)) {
    const values = input.filter((item) => typeof item === "string" && allowed.has(item));
    return values.length ? [...new Set(values)] as ScrapeRecipeConfig["dynamicFramework"] : undefined;
  }
  return typeof input === "string" && allowed.has(input) ? input : undefined;
}

function sanitizeFallbackPolicy(input: unknown): ScrapeRecipeConfig["fallbackPolicy"] | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as NonNullable<ScrapeRecipeConfig["fallbackPolicy"]>;
  const rationales = pickRecord(sanitizeStringRecord(record.rationales), ["documentDownloadProfile", "skipPreferredFinalCompletenessRetry"]);
  const policy: NonNullable<ScrapeRecipeConfig["fallbackPolicy"]> = {
    ...(typeof record.officialFirst === "boolean" ? { officialFirst: record.officialFirst } : {}),
    ...(typeof record.readerOnQualityFailure === "boolean" ? { readerOnQualityFailure: record.readerOnQualityFailure } : {}),
    ...(typeof record.browserOnQualityFailure === "boolean" ? { browserOnQualityFailure: record.browserOnQualityFailure } : {}),
    ...(isDocumentDownloadProfile(record.documentDownloadProfile) ? { documentDownloadProfile: record.documentDownloadProfile } : {}),
    ...(typeof record.skipPreferredFinalCompletenessRetry === "boolean" ? { skipPreferredFinalCompletenessRetry: record.skipPreferredFinalCompletenessRetry } : {}),
    ...(Object.keys(rationales).length ? { rationales } : {}),
    ...(typeof record.distributorFallback === "boolean" ? { distributorFallback: record.distributorFallback } : {}),
    ...(record.distributorConfidenceCap !== undefined ? { distributorConfidenceCap: clampOptionalNumber(record.distributorConfidenceCap, 0.05, 0.95) } : {}),
    ...(record.maxReaderAttempts !== undefined ? { maxReaderAttempts: clampInteger(Number(record.maxReaderAttempts), 0, 5) } : {}),
    ...(record.maxBrowserAttempts !== undefined ? { maxBrowserAttempts: clampInteger(Number(record.maxBrowserAttempts), 0, 3) } : {})
  };
  return Object.keys(policy).length ? policy : undefined;
}

function isDocumentDownloadProfile(value: unknown): value is NonNullable<ScrapeRecipeConfig["fallbackPolicy"]>["documentDownloadProfile"] {
  return value === "full" || value === "quality" || value === "images-only";
}

function sanitizeConfidenceRules(input: unknown): ScrapeRecipeConfig["confidenceRules"] | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as NonNullable<ScrapeRecipeConfig["confidenceRules"]>;
  const rules: NonNullable<ScrapeRecipeConfig["confidenceRules"]> = {
    ...(record.foundMinScore !== undefined ? { foundMinScore: clampOptionalNumber(record.foundMinScore, 0, 100) } : {}),
    ...(record.partialMaxConfidence !== undefined ? { partialMaxConfidence: clampOptionalNumber(record.partialMaxConfidence, 0.05, 0.95) } : {}),
    ...(record.distributorMaxConfidence !== undefined ? { distributorMaxConfidence: clampOptionalNumber(record.distributorMaxConfidence, 0.05, 0.95) } : {}),
    ...(record.officialDocumentBonus !== undefined ? { officialDocumentBonus: clampOptionalNumber(record.officialDocumentBonus, 0, 20) } : {}),
    ...(record.browserPenalty !== undefined ? { browserPenalty: clampOptionalNumber(record.browserPenalty, 0, 20) } : {}),
    ...(record.readerPenalty !== undefined ? { readerPenalty: clampOptionalNumber(record.readerPenalty, 0, 20) } : {})
  };
  return Object.keys(rules).length ? rules : undefined;
}

function sanitizeStringList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return [...new Set(input.map((item) => clean(String(item))).filter(Boolean))];
}

function sanitizeStringRecord(input: unknown): Record<string, string> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  return Object.fromEntries(
    Object.entries(input as Record<string, unknown>)
      .map(([key, value]) => [clean(key), clean(String(value))] as const)
      .filter(([key, value]) => key && value)
  );
}

function pickRecord<const Key extends string>(record: Record<string, string>, keys: readonly Key[]): Partial<Record<Key, string>> {
  const allowed = new Set<string>(keys);
  return Object.fromEntries(Object.entries(record).filter(([key]) => allowed.has(key))) as Partial<Record<Key, string>>;
}

function nonEmptyList<Key extends string, Value>(key: Key, value: Value[]): Record<Key, Value[]> | {} {
  return value.length ? { [key]: value } as Record<Key, Value[]> : {};
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function clampInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampOptionalNumber(value: unknown, min: number, max: number): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) return undefined;
  return Math.max(min, Math.min(max, numberValue));
}
