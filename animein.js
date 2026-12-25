const TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
const API_BASES = [
  "https://animein.net",
  "https://animein.net"
];
const GATE_URL = "https://nextanimelist.com";
const APK_VER = "5.2.2";
const AUTH_PARAMS = "id_user=0&key_client=guest&apk_ver=" + APK_VER;

const API_HEADERS = {
  "User-Agent": "okhttp/4.12.0",
  "apk_ver": APK_VER,
  "Accept": "application/json"
};

async function httpGetJson(url, headers) {
  const reqHeaders = headers || API_HEADERS;
  if (typeof fetch === "function") {
    const res = await fetch(url, { headers: reqHeaders });
    const text = await res.text();
    if (!text || !text.trim().startsWith("{")) return null;
    try {
      return JSON.parse(text);
    } catch (e) {
      return null;
    }
  } else if (typeof axios !== "undefined") {
    const res = await axios.get(url, { headers: reqHeaders, validateStatus: () => true });
    return res.data && typeof res.data === "object" ? res.data : null;
  }
  return null;
}

// Cari domain API aktif persis seperti resolveBase() di Animein.kt
async function getActiveBases() {
  const bases = [...API_BASES];
  const checkHosts = [API_BASES[0], API_BASES[1], GATE_URL];
  for (const host of checkHosts) {
    const json = await httpGetJson(host + "/data/setup/data?" + AUTH_PARAMS);
    const dynamicDomain = json?.data?.domain_api?.value;
    if (typeof dynamicDomain === "string" && dynamicDomain.trim()) {
      const clean = dynamicDomain.trim().replace(/\/+$/, "");
      const formatted = clean.startsWith("http") ? clean : "https://" + clean;
      if (!bases.includes(formatted)) bases.unshift(formatted);
      break;
    }
  }
  return bases;
}

async function animeinApi(bases, path, paramsObj) {
  const extra = Object.entries(paramsObj || {})
    .map(([k, v]) => encodeURIComponent(k) + "=" + encodeURIComponent(v))
    .join("&");
  const queryStr = AUTH_PARAMS + (extra ? "&" + extra : "");

  for (const base of bases) {
    const url = base + "/" + path.replace(/^\/+/, "") + "?" + queryStr;
    const json = await httpGetJson(url);
    if (json && !json.error) {
      return { json, base };
    }
  }
  return null;
}

async function getAnimeTitles(tmdbId, mediaType) {
  const titles = new Set();
  try {
    const type = mediaType === "movie" ? "movie" : "tv";
    const tmdbUrl = "https://api." + "themoviedb.org/3/" + type + "/" + tmdbId + "?api_key=" + TMDB_API_KEY;
    const tmdbData = await httpGetJson(tmdbUrl, { "Accept": "application/json" });

    if (tmdbData) {
      const mainTitle = tmdbData.title || tmdbData.name;
      const origTitle = tmdbData.original_title || tmdbData.original_name;
      if (mainTitle) titles.add(mainTitle);
      if (origTitle) titles.add(origTitle);

      if (mainTitle) {
        const jikanUrl = "https://api." + "jikan.moe/v4/anime?q=" + encodeURIComponent(mainTitle) + "&limit=2";
        const jikanData = await httpGetJson(jikanUrl, { "Accept": "application/json" });
        if (jikanData && Array.isArray(jikanData.data)) {
          for (const anime of jikanData.data) {
            if (anime.title) titles.add(anime.title);
            if (anime.title_english) titles.add(anime.title_english);
          }
        }
      }
    }
  } catch (e) {}
  return Array.from(titles);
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

async function getStreams(tmdbId, mediaType, season, episode) {
  const streams = [];
  const epNum = mediaType === "movie" ? 1 : Number(episode) || 1;
  const seasonNum = Number(season) || 1;

  try {
    const titles = await getAnimeTitles(tmdbId, mediaType);
    if (titles.length === 0) return [];

    const bases = await getActiveBases();
    let matchedMovie = null;
    let activeBase = bases[0];

    // 1. Cari anime menggunakan path asli: data/movie/find & 3/2/explore/movie
    const searchPaths = ["data/movie/find", "3/2/explore/movie"];
    for (const rawTitle of titles) {
      const queries = seasonNum > 1
        ? [rawTitle + " Season " + seasonNum, rawTitle]
        : [rawTitle];

      for (const q of queries) {
        for (const path of searchPaths) {
          const res = await animeinApi(bases, path, { page: "1", query: q });
          if (!res) continue;
          const list = extractArray(res.json, ["movie", "movies", "list", "items", "results"]);
          if (list.length > 0) {
            matchedMovie = list[0];
            activeBase = res.base;
            break;
          }
        }
        if (matchedMovie) break;
      }
      if (matchedMovie) break;
    }

    const movieId = matchedMovie && (matchedMovie.id || matchedMovie.id_movie);
    if (!movieId) return [];

    // 2. Ambil daftar episode menggunakan path asli: 3/2/movie/episode/{id}
    const epRes = await animeinApi([activeBase, ...bases], "3/2/movie/episode/" + movieId, {});
    const episodes = extractArray(epRes && epRes.json, ["episode", "episodes", "list"]);

    const targetEp = episodes.find((ep, idx) => {
      const num = Number(ep.index || ep.episode || ep.number);
      return (!isNaN(num) ? num : idx + 1) === epNum;
    });

    if (!targetEp || !targetEp.id) return [];

    // 3. Ambil stream link menggunakan path asli: 3/2/episode/streamnew/{episodeId}
    const streamRes = await animeinApi([activeBase, ...bases], "3/2/episode/streamnew/" + targetEp.id, {});
    const servers = streamRes?.json?.data?.server || [];

    const seen = new Set();
    for (const srv of servers) {
      let link = (srv.link || srv.url || "").trim();
      if (!link || link === "null") continue;
      if (link.startsWith("//")) link = "https:" + link;
      else if (!link.includes("://")) link = activeBase + "/" + link.replace(/^\/+/, "");

      if (seen.has(link)) continue;
      seen.add(link);

      const serverName = srv.name || "Animein";
      const quality = srv.quality || "720p";

      streams.push({
        name: "AnimeIn (" + serverName + ")",
        title: (matchedMovie.title || "Anime") + " - Ep " + epNum + " [Sub Indo]",
        url: link,
        quality: String(quality),
        headers: {
          "User-Agent": "okhttp/4.12.0",
          "Referer": activeBase + "/"
        }
      });
    }
  } catch (err) {}

  return streams;
}

module.exports = { getStreams };
