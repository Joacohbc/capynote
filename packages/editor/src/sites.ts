export interface Site {
  name: string;
  domains: string[];
}

// The logo of each site is `icons/sites/<id>.svg`.
export const SITES: Record<string, Site> = {
  github: { name: "GitHub", domains: ["github.com"] },
  gitlab: { name: "GitLab", domains: ["gitlab.com"] },
  youtube: { name: "YouTube", domains: ["youtube.com", "youtu.be"] },
  wikipedia: { name: "Wikipedia", domains: ["wikipedia.org"] },
  stackoverflow: { name: "Stack Overflow", domains: ["stackoverflow.com"] },
  mdnwebdocs: { name: "MDN Web Docs", domains: ["developer.mozilla.org"] },
  npm: { name: "npm", domains: ["npmjs.com", "npmjs.org"] },
  python: { name: "Python", domains: ["python.org"] },
  docker: { name: "Docker", domains: ["docker.com", "docker.io"] },
  reddit: { name: "Reddit", domains: ["reddit.com", "redd.it"] },
  x: { name: "X", domains: ["x.com", "twitter.com"] },
  figma: { name: "Figma", domains: ["figma.com"] },
  notion: { name: "Notion", domains: ["notion.so", "notion.site"] },
  spotify: { name: "Spotify", domains: ["spotify.com", "spoti.fi"] },
  vimeo: { name: "Vimeo", domains: ["vimeo.com"] },
  twitch: { name: "Twitch", domains: ["twitch.tv"] },
  instagram: { name: "Instagram", domains: ["instagram.com", "instagr.am"] },
  facebook: { name: "Facebook", domains: ["facebook.com", "fb.com", "fb.me"] },
  whatsapp: { name: "WhatsApp", domains: ["whatsapp.com", "wa.me"] },
  telegram: { name: "Telegram", domains: ["telegram.org", "t.me", "telegram.me"] },
  discord: { name: "Discord", domains: ["discord.com", "discord.gg", "discordapp.com"] },
  medium: { name: "Medium", domains: ["medium.com"] },
  arxiv: { name: "arXiv", domains: ["arxiv.org"] },
  jira: { name: "Jira", domains: ["jira.atlassian.com"] },
  confluence: { name: "Confluence", domains: ["confluence.atlassian.com"] },
  trello: { name: "Trello", domains: ["trello.com"] },
  svelte: { name: "Svelte", domains: ["svelte.dev"] },
  typescript: { name: "TypeScript", domains: ["typescriptlang.org"] },
  huggingface: { name: "Hugging Face", domains: ["huggingface.co"] },
  googledrive: { name: "Google Drive", domains: ["drive.google.com"] },
  googlemaps: { name: "Google Maps", domains: ["maps.google.com", "maps.app.goo.gl"] },
};

export function siteOf(url: string): string | null {
  let host: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    host = parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!host) return null;
  for (const [id, site] of Object.entries(SITES)) {
    if (site.domains.some((domain) => host === domain || host.endsWith(`.${domain}`))) return id;
  }
  return null;
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function shorten(title: string): string {
  const chars = [...title];
  return chars.length <= 60 ? title : `${chars.slice(0, 59).join("")}…`;
}

export function linkTitle(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return shorten(url);
  }
  if (parsed.protocol === "mailto:") {
    return shorten(decodeSafe(parsed.pathname));
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return shorten(url);
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const path = decodeSafe(parsed.pathname).replace(/\/+$/, "");
  if (siteOf(url) === "wikipedia" && path.startsWith("/wiki/")) {
    const article = path.slice("/wiki/".length).replace(/_/g, " ");
    if (article) return shorten(article);
  }
  if (siteOf(url) === "github" || siteOf(url) === "gitlab") {
    const repoPath = path.replace(/^\/+/, "");
    return shorten(repoPath || host);
  }
  return shorten(path && path !== "/" ? `${host}${path}` : host);
}
