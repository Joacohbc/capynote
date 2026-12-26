import { describe, expect, it } from "vitest";
import { LOGOS } from "@/ui/icons.ts";
import { SITES, linkTitle, siteOf } from "@/editor/sites.ts";

describe("sites", () => {
  it("recognizes a site by its domain and subdomains only", () => {
    expect(siteOf("https://github.com/a/b")).toBe("github");
    expect(siteOf("https://es.wikipedia.org/wiki/Carpincho")).toBe("wikipedia");
    expect(siteOf("https://youtu.be/abc")).toBe("youtube");
    expect(siteOf("https://WWW.YouTube.com/watch?v=abc")).toBe("youtube");
    expect(siteOf("https://notgithub.com/")).toBeNull();
    expect(siteOf("https://github.com.evil.test/")).toBeNull();
    expect(siteOf("mailto:a@github.com")).toBeNull();
    expect(siteOf("no es una url")).toBeNull();
  });

  it("has a name, a domain and one 24-unit path per site, with no domain repeated", () => {
    const domains = Object.values(SITES).flatMap((site) => site.domains);
    expect(new Set(domains).size).toBe(domains.length);
    expect(Object.keys(SITES).length).toBeGreaterThanOrEqual(25);
    for (const [id, site] of Object.entries(SITES)) {
      expect(id).toMatch(/^[a-z0-9]+$/);
      expect(site.name).toBeTruthy();
      expect(site.domains.length).toBeGreaterThan(0);
      expect(LOGOS[id]).toMatch(/^<path d="[Mm][\d\s.,a-zA-Z-]+" \/>$/);
    }
  });

  it("suggests a readable title from the address alone", () => {
    expect(linkTitle("https://github.com/a/b")).toBe("a/b");
    expect(linkTitle("https://github.com/a/b/issues/3?x=1")).toBe("a/b/issues/3");
    expect(linkTitle("https://github.com/")).toBe("github.com");
    expect(linkTitle("https://es.wikipedia.org/wiki/Capibara_(animal)")).toBe("Capibara (animal)");
    expect(linkTitle("https://es.wikipedia.org/wiki/Le%C3%B3n")).toBe("León");
    expect(linkTitle("https://www.example.com/")).toBe("example.com");
    expect(linkTitle("https://www.example.com/docs/intro/?q=1#x")).toBe("example.com/docs/intro");
    expect(linkTitle("https://www.youtube.com/watch?v=abc")).toBe("youtube.com/watch");
    expect(linkTitle("mailto:ana@example.com?subject=hola")).toBe("ana@example.com");
    expect(linkTitle("https://example.com/%E0%A4%A")).toBe("example.com/%E0%A4%A");
    expect(linkTitle("no es una url")).toBe("no es una url");
  });

  it("shortens long titles to 60 characters", () => {
    const title = linkTitle(`https://example.com/${"a".repeat(200)}`);
    expect([...title]).toHaveLength(60);
    expect(title.endsWith("…")).toBe(true);
  });
});
