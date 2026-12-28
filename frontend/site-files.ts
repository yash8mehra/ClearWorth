import type { Plugin } from "vite";

import { HOME, NOT_FOUND_TITLE, PUBLIC_PAGES, type PublicPage } from "./src/site.ts";

const MARKER = "<!-- page -->";
const PREVIEW_ALT =
  "The ClearWorth lake: a balance drawn as water, with a yellow buoy floating on today";

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/** The tags that search engines and link previews read. Neither of them waits for scripts. */
function head({ path, title, description }: PublicPage, site: string): string {
  return `<title>${escape(title)}</title>
    <meta name="description" content="${escape(description)}" />
    <link rel="canonical" href="${site}${path}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="ClearWorth" />
    <meta property="og:title" content="${escape(title)}" />
    <meta property="og:description" content="${escape(description)}" />
    <meta property="og:url" content="${site}${path}" />
    <meta property="og:image" content="${site}/preview.png" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${PREVIEW_ALT}" />
    <meta name="twitter:card" content="summary_large_image" />`;
}

/** Writes an HTML file per public page, 404.html, sitemap.xml and robots.txt. */
export function siteFiles(address = "http://localhost:8080", signupsOpen = true): Plugin {
  const site = address.replace(/\/+$/, "");
  const pages = Object.values(PUBLIC_PAGES);
  return {
    name: "site-files",
    enforce: "post",
    transformIndexHtml: (html, { server }) =>
      server ? html.replace(MARKER, head(HOME, site)) : html,
    generateBundle(_, bundle) {
      const index = bundle["index.html"];
      if (index?.type !== "asset" || !String(index.source).includes(MARKER)) {
        throw new Error(`index.html needs ${MARKER} in its head`);
      }
      const html = String(index.source);
      const emit = (fileName: string, source: string) =>
        this.emitFile({ type: "asset", fileName, source });

      index.source = html.replace(MARKER, head(HOME, site));
      for (const page of pages) {
        emit(`${page.path.slice(1)}.html`, html.replace(MARKER, head(page, site)));
      }
      emit(
        "404.html",
        html.replace(
          MARKER,
          `<title>${NOT_FOUND_TITLE}</title>\n    <meta name="robots" content="noindex" />`,
        ),
      );
      // Without sign-up these two only lead to the home page, so search engines can skip them.
      const listed = pages.filter(
        (page) => signupsOpen || (page !== PUBLIC_PAGES.login && page !== PUBLIC_PAGES.signup),
      );
      const urls = [HOME, ...listed].map(({ path }) => `  <url><loc>${site}${path}</loc></url>`);
      emit(
        "sitemap.xml",
        `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>
`,
      );
      emit("robots.txt", `User-agent: *\nDisallow: /api/\n\nSitemap: ${site}/sitemap.xml\n`);
    },
  };
}
