import type { ManufacturerId } from "../../shared/types.js";
import type { ManufacturerConnector, ScrapeContext } from "./types.js";
import { emptyResult } from "./normalizer.js";
import { scrapeDiscoveredFallback, withDiscoveryFallbackDiagnostics } from "./discovery-fallback.js";

const connectorLoaders: Record<string, () => Promise<ManufacturerConnector>> = {
  abb: async () => new (await import("./abb.js")).ABBConnector(),
  balluff: async () => new (await import("./balluff.js")).BalluffConnector(),
  doepke: async () => new (await import("./doepke.js")).DoepkeConnector(),
  eaton: async () => new (await import("./eaton.js")).EatonConnector(),
  eta: async () => new (await import("./eta.js")).ETAConnector(),
  fath: async () => new (await import("./fath.js")).FathConnector(),
  gan: async () => new (await import("./gan.js")).GanterNormConnector(),
  ico: async () => new (await import("./icotek.js")).IcotekConnector(),
  lapp: async () => new (await import("./lapp.js")).LappConnector(),
  nvent: async () => new (await import("./nvent.js")).NventConnector(),
  rockwell: async () => new (await import("./rockwell.js")).RockwellConnector(),
  rittal: async () => new (await import("./rittal.js")).RittalConnector(),
  reer: async () => new (await import("./reer.js")).ReerConnector(),
  sce: async () => new (await import("./sce.js")).SCEConnector(),
  scame: async () => new (await import("./scame.js")).ScameConnector(),
  schmersal: async () => new (await import("./schmersal.js")).SchmersalConnector(),
  schneider: async () => new (await import("./schneider.js")).SchneiderConnector(),
  siemens: async () => new (await import("./siemens.js")).SiemensConnector(),
  spelsberg: async () => new (await import("./spelsberg.js")).SpelsbergConnector(),
  turck: async () => new (await import("./turck.js")).TurckConnector(),
  woehner: async () => new (await import("./woehner.js")).WoehnerConnector()
};
const connectorPromises = new Map<string, Promise<ManufacturerConnector>>();

export function getConnector(manufacturerId: ManufacturerId): ManufacturerConnector {
  const load = connectorLoaders[manufacturerId];
  return load ? new LazyManufacturerConnector(manufacturerId, load) : new ConfiguredManufacturerConnector(manufacturerId);
}

class LazyManufacturerConnector implements ManufacturerConnector {
  constructor(
    readonly id: ManufacturerId,
    private readonly load: () => Promise<ManufacturerConnector>
  ) {}

  async scrape(catalogNumber: string, context: ScrapeContext) {
    const connector = await this.resolveConnector();
    return connector.scrape(catalogNumber, context);
  }

  async enrichDocuments(catalogNumber: string, result: import("../../shared/types.js").ProductResult, context: ScrapeContext) {
    const connector = await this.resolveConnector();
    return connector.enrichDocuments ? connector.enrichDocuments(catalogNumber, result, context) : result;
  }

  private async resolveConnector(): Promise<ManufacturerConnector> {
    let connectorPromise = connectorPromises.get(this.id);
    if (!connectorPromise) {
      connectorPromise = this.load();
      connectorPromises.set(this.id, connectorPromise);
    }
    return connectorPromise;
  }
}

class ConfiguredManufacturerConnector implements ManufacturerConnector {
  constructor(readonly id: ManufacturerId) {}

  async scrape(catalogNumber: string, context: ScrapeContext) {
    // Phoenix Contact has a stable official reader-backed product-number endpoint configured in
    // fallbackSources. Try that exact source before the broad discovery crawler; discovery walks
    // many unrelated Phoenix links sequentially and adds tens of seconds after a valid product page
    // is already available. If the direct source fails, retain discovery as the safe fallback.
    if (this.id === "phoenix" && context.manufacturer.fallbackSources.length) {
      const direct = await context.fallback.scrape(catalogNumber, context.manufacturer.fallbackSources);
      if (direct && direct.status !== "failed") return direct;
    }
    const { result, discovery } = await scrapeDiscoveredFallback(catalogNumber, context);
    if (result) {
      return withDiscoveryFallbackDiagnostics(result, discovery);
    }

    return withDiscoveryFallbackDiagnostics(
      emptyResult(
        this.id,
        catalogNumber,
        `No configured URL template found a page for ${catalogNumber}. Add a source URL template containing {part}.`
      ),
      discovery
    );
  }
}
