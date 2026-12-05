import type { SitePalette } from "@/domain/site-palette";

/** Port de lecture d'un site pour l'assistance IA (ADR-0038). */

export type WebsiteCrawlOptions = {
  /** Nombre de pages maximum (1..20). */
  maxPages: number;
  /** Profondeur de liens (0..3). */
  maxDepth: number;
  /** Budget total de caractères (4000..200000). */
  maxChars?: number;
  /** Taille maximale par page HTML (1..5 Mio). */
  maxPageBytes?: number;
  /** Timeout réseau (5000..60000 ms). */
  timeoutMs?: number;
};

export type CrawledPage = {
  url: string;
  title: string;
  text: string;
};

export type WebsiteContext = {
  startUrl: string;
  pages: CrawledPage[];
  chars: number;
  truncated: boolean;
  warnings: string[];
  /** Palette heuristique extraite des HTML/CSS accessibles. */
  palette: SitePalette;
};

export interface WebsiteContextReader {
  read(url: string, options: WebsiteCrawlOptions): Promise<WebsiteContext>;
}
