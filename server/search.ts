// Web search for the Research agent (replaces ctx.tool.web_search).
// Priority: Tavily if TAVILY_API_KEY is set (optional, paid/keyed).
// Otherwise DuckDuckGo HTML search — free, no key needed.
// If search fails, returns [] and the pipeline continues with context only,
// saying so in its output (never invented URLs).

export type SearchResult = { title: string; url: string; source: string; snippet: string };

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function stripTags(s: string): string {
  return decodeEntities(s.replace(/<[^>]+>/g, "")).trim();
}

async function duckDuckGo(query: string): Promise<SearchResult[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; MultiAgentOrchestra/1.0)" },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const html = await res.text();
    const out: SearchResult[] = [];
    const linkRe = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
    const snipRe = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
    const snippets = [...html.matchAll(snipRe)].map((m) => stripTags(m[1] ?? ""));
    let i = 0;
    for (const m of html.matchAll(linkRe)) {
      if (out.length >= 5) break;
      let href = decodeEntities(m[1] ?? "");
      // DuckDuckGo wraps links as /l/?uddg=<encoded real url>
      const uddg = href.match(/[?&]uddg=([^&]+)/);
      if (uddg) {
        try {
          href = decodeURIComponent(uddg[1] ?? "");
        } catch {
          /* keep wrapped href */
        }
      }
      if (!/^https?:\/\//.test(href)) continue;
      let host = "";
      try {
        host = new URL(href).hostname;
      } catch {
        /* ignore */
      }
      out.push({ title: stripTags(m[2] ?? ""), url: href, source: host, snippet: snippets[i] ?? "" });
      i += 1;
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function tavily(query: string, apiKey: string): Promise<SearchResult[]> {
  try {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ api_key: apiKey, query, max_results: 5, search_depth: "basic" }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: Array<{ title?: string; url?: string; content?: string }> };
    return (data.results ?? []).slice(0, 5).map((r) => ({
      title: r.title ?? "",
      url: r.url ?? "",
      source: (() => {
        try {
          return new URL(r.url ?? "").hostname;
        } catch {
          return "";
        }
      })(),
      snippet: (r.content ?? "").slice(0, 300),
    }));
  } catch {
    return [];
  }
}

export async function webSearch(query: string): Promise<SearchResult[]> {
  const tavilyKey = process.env.TAVILY_API_KEY;
  if (tavilyKey) {
    const results = await tavily(query, tavilyKey);
    if (results.length > 0) return results;
  }
  return duckDuckGo(query);
}
