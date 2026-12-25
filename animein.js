const TMDB_API_KEY = "98ae14df2b8d8f8f8136499daf79f0e0";
const GATE_URL = "https://nextanimelist.com";
const DEFAULT_API_BASE = "https://animein.net";
const ALT_API_BASE = "https://animein.net";
const APK_VER = "5.3.1";

const API_HEADERS = {
  "User-Agent": "okhttp/4.12.0",
  "apk_ver": APK_VER,
  "Accept": "application/json"
};

const PLAYBACK_HEADERS = {
  "User-Agent": "okhttp/4.12.0"
};

let resolvedApiBase = null;

function authParams() {
  return "id_user=0&key_client=guest&apk_ver=" + APK_VER;
}

function fixUrl(u, base) {
  if (!u || typeof u !== "string") return null;
  const s = u.trim();
  if (!s || s.toLowerCase() === "null") return null;
  if (s.startsWith("//")) return "https:" + s;
  if (s.includes("://")) {
    const idx = s.indexOf("://");
    return s.slice(0, idx + 3) + s.slice(idx + 3).replace(/\/+/g, "/");
  }
  const cleanBase = base.replace(/\/+$/, "");
  const cleanPath = s.replace(/^\/+/, "");
  return cleanBase + "/" + cleanPath;
}

async function fetchJson(url, headers = API_HEADERS) {
  try {
    const res = await fetch(url, { headers });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text.trim().startsWith("{")) return null;
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

async function getApiBase() {
  if (resolvedApiBase) return resolvedApiBase;
  const hosts = [DEFAULT_API_BASE, ALT_API_BASE, GATE_URL];
  for (const host of hosts) {
    const json = await fetchJson(host + "/data/setup/data?" + authParams());
    const val = json && json.data && json.data.domain_api && json.data.domain_api.value;
    if (val && typeof val === "string" && val.toLowerCase() !== "null") {
      resolvedApiBase = val.startsWith("http")
        ? val.replace(/\/+$/, "")
        : "https://" + val.replace(/\/+$/, "");
      return resolvedApiBase;
    }
  }
  resolvedApiBase = DEFAULT_API_BASE;
  return resolvedApiBase;
}

async function apiGet(path, params = {}) {
  const base = await getApiBase();
  const extra = Object.entries(params)
    .map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v))
    .join("&");
  const queryStr = extra ? authParams() + "&" + extra : authParams();
  const cleanPath = path.replace(/^\/+/, "");

  const candidates = [base, DEFAULT_API_BASE, ALT_API_BASE].filter(
    (v, i, a) => a.indexOf(v) === i
  );
  for (const host of candidates) {
    const json = await fetchJson(host + "/" + cleanPath + "?" + queryStr);
    if (json && !json.error) {
      resolvedApiBase = host;
      return json;
    }
  }
  return null;
}

function normalizeTitle(str) {
  return (str || "")
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, " ")
    .replace(/subtitle indonesia|sub indo|season\s*\d+/gi, " ")
    .replace(/[^a-z0-9]/g, "");
}

async function getTmdbInfo(tmdbId, mediaType) {
  const type = mediaType === "movie" ? "movie" : "tv";
  const url = "https://themoviedb.org" + type + "/" + tmdbId + "?api_key=" + TMDB_API_KEY + "&append_to_response=alternative_titles";
  const data = await fetchJson(url, {});
  if (!data) return { titles: [], year: null };

  const titles = new Set();
  if (data.title) titles.add(data.title);
  if (data.name) titles.add(data.name);
  if (data.original_title) titles.add(data.original_title);
  if (data.original_name) titles.add(data.original_name);

  const altList = (data.alternative_titles && (data.alternative_titles.titles || data.alternative_titles.results)) || [];
  for (const item of altList) {
    if (item.title) titles.add(item.title);
  }

  const releaseDate = data.release_date || data.first_air_date || "";
  const year = releaseDate ? parseInt(releaseDate.slice(0, 4), 10) : null;

  return { titles: Array.from(titles), year };
}

function extractArray(root, keys) {
  if (!root) return [];
  const data = root.data;
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") {
    for (const k of keys) {
      if (Array.isArray(data[k])) return data[k];
    }
  }
  for (const k of keys) {
    if (Array.isArray(root[k])) return root[k];
  }
  return [];
}

async function searchAnimein(titles, season, mediaType) {
  const queries = [];
  for (const t of titles) {
    if (t) {
      queries.push(t);
      if (mediaType === "tv" && season && season > 1) {
        queries.push(t + " Season " + season);
        queries.push(t + " " + season);
      }
    }
  }

  const uniqueQueries = Array.from(new Set(queries)).slice(0, 4);
  const wantedNormalized = titles.map(normalizeTitle).filter(Boolean);

  let bestMatch = null;
  let bestScore = -1;

  for (const q of uniqueQueries) {
    const res = await apiGet("data/movie/find", { page: "1", query: q });
    const list = extractArray(res, ["movie", "movies", "list", "items", "results"]);
    if (!list.length) continue;

    for (const item of list) {
      const id = item.id || item.id_movie;
      const itemTitle = item.title || item.movie_title || "";
      if (!id || !itemTitle) continue;

      const normItem = normalizeTitle(itemTitle);
      let score = 0;

      for (const w of wantedNormalized) {
        if (normItem === w) score += 10;
        else if (normItem.includes(w) || w.includes(normItem)) score += 5;
      }

      if (mediaType === "tv" && season && season > 1) {
        const lowerTitle = itemTitle.toLowerCase();
        if (
          lowerTitle.includes("season " + season) ||
          lowerTitle.includes("s" + season) ||
          lowerTitle.endsWith(" " + season)
        ) {
          score += 8;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestMatch = id;
      }
    }

    if (bestScore >= 10) break;
  }

  return bestMatch;
}

async function getStreams(tmdbId, mediaType, season, episode) {
  try {
    const { titles } = await getTmdbInfo(tmdbId, mediaType);
    if (!titles.length) return [];

    const movieId = await searchAnimein(titles, season, mediaType);
    if (!movieId) return [];

    const epRes = await apiGet("3/2/movie/episode/" + movieId);
    const episodes = extractArray(epRes, ["episode", "episodes", "list"]);
    if (!episodes.length) return [];

    const targetEpNum = mediaType === "movie" ? 1 : Number(episode || 1);
    let targetEp = episodes.find((ep, idx) => {
      const num = parseInt(ep.index || ep.episode || ep.number || idx + 1, 10);
      return num === targetEpNum;
    });

    if (!targetEp && mediaType === "movie") {
      targetEp = episodes[0];
    }
    if (!targetEp || !targetEp.id) return [];

    const streamRes = await apiGet("3/2/episode/streamnew/" + targetEp.id);
    const servers = streamRes && streamRes.data && streamRes.data.server;
    if (!Array.isArray(servers) || !servers.length) return [];

    const base = await getApiBase();
    const seenUrls = new Set();
    const streams = [];

    for (const s of servers) {
      const rawLink = s.link || s.url;
      const link = fixUrl(rawLink, base);
      if (!link || seenUrls.has(link)) continue;
      seenUrls.add(link);

      const serverName = s.name || "Animein";
      const qualityLabel = s.quality ? String(s.quality) : "Auto";
      const serverType = (s.type || "").toLowerCase();

      const isDirect =
        serverType === "direct" ||
        /\.(mp4|m3u8|mkv)(\?|$)/i.test(link) ||
        link.includes("googlevideo") ||
        link.includes("storages.animein") ||
        link.includes("assets_xyz");

      if (isDirect) {
        streams.push({
          name: "Animein",
          title: serverName + " - " + qualityLabel + " (Sub Indo)",
          url: link,
          quality: qualityLabel,
          headers: {
            ...PLAYBACK_HEADERS,
            "Referer": base + "/"
          }
        });
      }
    }

    return streams;
  } catch (err) {
    console.error("[Animein] Error:", err);
    return [];
  }
}

module.exports = { getStreams };
